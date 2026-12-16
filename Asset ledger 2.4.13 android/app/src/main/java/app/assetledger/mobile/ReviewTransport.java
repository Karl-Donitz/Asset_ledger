package app.assetledger.mobile;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** The page sends a provider name. Only this class chooses the endpoint and attaches credentials. */
final class ReviewTransport {
    private static final int MAX_ACTIVE = 4;
    private static final int REQUEST_LIMIT = 15 * 1024 * 1024;
    private static final int RESPONSE_LIMIT = 3 * 1024 * 1024;
    private final Reply reply;
    private final KeyVault vault;
    private final ExecutorService executor = Executors.newFixedThreadPool(MAX_ACTIVE);
    private final Map<String, Operation> active = new ConcurrentHashMap<>();

    private static final class Operation {
        volatile boolean cancelled;
        volatile HttpsURLConnection connection;
    }

    interface Reply {
        void send(String id, JSONObject result, String error);
    }

    ReviewTransport(KeyVault vault, Reply reply) {
        this.vault = vault;
        this.reply = reply;
    }

    private String readResponse(InputStream input, Operation operation) throws Exception {
        if (input == null) return "";
        try (InputStream stream = input; ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
            byte[] bytes = new byte[8192];
            int n;
            while ((n = stream.read(bytes)) != -1) {
                if (operation.cancelled) throw new InterruptedException("Request cancelled");
                if (buffer.size() + n > RESPONSE_LIMIT) throw new IllegalStateException("Response too large");
                buffer.write(bytes, 0, n);
            }
            return buffer.toString("UTF-8");
        }
    }

    private JSONObject send(Operation op, String provider, String endpoint, String body) throws Exception {
        String key = vault.get("deepseek-search".equals(provider) ? "deepseek" : provider);
        if (key == null) return new JSONObject().put("status", 401).put("body", "");
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > REQUEST_LIMIT) throw new IllegalArgumentException("Request too large");
        HttpsURLConnection conn = (HttpsURLConnection) new URL(endpoint).openConnection();
        op.connection = conn;
        if (op.cancelled) throw new InterruptedException("Request cancelled");
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(62000);
        conn.setRequestMethod("POST");
        conn.setRequestProperty("Content-Type","application/json");
        if ("gemini".equals(provider)) {
            conn.setRequestProperty("x-goog-api-key",key);
            conn.setRequestProperty("Api-Revision","2026-05-20");
        } else {
            conn.setRequestProperty("Authorization","Bearer " + key);
        }
        conn.setDoOutput(true);
        conn.setFixedLengthStreamingMode(bytes.length);
        try (OutputStream stream = conn.getOutputStream()) {
            stream.write(bytes);
        }
        int status = conn.getResponseCode();
        String result = readResponse(status >= 400 ? conn.getErrorStream() : conn.getInputStream(), op);
        return new JSONObject().put("status",status).put("body",result);
    }

    void cancel(String id) {
        Operation op = active.remove(id);
        if (op == null) return;
        op.cancelled = true;
        final HttpsURLConnection conn = op.connection;
        if (conn != null) {
            new Thread(new Runnable() {
                @Override public void run() { conn.disconnect(); }
            }, "cancel-review").start();
        }
    }

    void close() {
        for (String id : active.keySet()) cancel(id);
        executor.shutdownNow();
    }

    void request(final String id, final String provider, final String body) {
        final String endpoint;
        switch (provider) {
            case "gemini": endpoint = "https://generativelanguage.googleapis.com/v1beta/interactions"; break;
            case "deepseek": endpoint = "https://api.deepseek.com/chat/completions"; break;
            case "deepseek-search": endpoint = "https://api.deepseek.com/v1/tools/search"; break;
            default: reply.send(id,null,"NetworkError"); return;
        }
        final Operation operation = new Operation();
        if (active.size() >= MAX_ACTIVE || body.length() > REQUEST_LIMIT ||
                active.putIfAbsent(id,operation) != null) {
            reply.send(id,null,"NetworkError");
            return;
        }
        executor.execute(new Runnable() {
            @Override public void run() {
                JSONObject result = null;
                String error = null;
                try {
                    if (operation.cancelled) return;
                    result = send(operation,provider,endpoint,body);
                } catch (Exception failure) {
                    error = "NetworkError";
                } finally {
                    active.remove(id,operation);
                    if (operation.connection != null) operation.connection.disconnect();
                }
                if (!operation.cancelled) reply.send(id,result,error);
            }
        });
    }
}
