package app.assetledger.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import org.json.JSONException;
import org.json.JSONObject;

public final class LedgerActivity extends Activity {
    private static final int BACKUP_LIMIT = 8388608;
    private static final String HOME = "https://appassets.androidplatform.net/ledger/index.html";
    private static final String HOST = "appassets.androidplatform.net";
    private static final int OPEN_FILE = 201;
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final int SAVE_BACKUP = 202;
    private byte[] backupBytes;
    private String backupId;
    private boolean chooseMultipleFiles;
    private ValueCallback<Uri[]> chosenFile;
    private WebMessagePort nativePort;
    private int navBottomCssPx;
    private ReviewTransport transport;
    private KeyVault vault;
    private WebView web;

    private WebResourceResponse blocked(int i, String str) {
        return new WebResourceResponse("text/plain", "UTF-8", i, str, Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private void configureWebView() {
        WebSettings settings = this.web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        this.web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> valueCallback, WebChromeClient.FileChooserParams params) {
                if (LedgerActivity.this.chosenFile != null) {
                    LedgerActivity.this.chosenFile.onReceiveValue(null);
                }
                LedgerActivity.this.chosenFile = valueCallback;
                boolean images = false;
                for (String type : params.getAcceptTypes()) {
                    if (type.startsWith("image/")) images = true;
                }
                chooseMultipleFiles = images && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                Intent type = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType(images ? "image/*" : "*/*");
                if (LedgerActivity.this.chooseMultipleFiles) {
                    type.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                try {
                    LedgerActivity.this.startActivityForResult(type, LedgerActivity.OPEN_FILE);
                } catch (ActivityNotFoundException unused) {
                    LedgerActivity.this.finishFile(null);
                    LedgerActivity.this.toast("无法打开文件选择器。");
                }
                return true;
            }
        });
        this.web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView webView, String str) {
                if (LedgerActivity.HOME.equals(str) && LedgerActivity.this.nativePort == null) {
                    LedgerActivity.this.connectToPage(webView);
                }
                LedgerActivity.this.syncSafeBottom(webView);
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView webView, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (LedgerActivity.isLocal(url) && "GET".equals(request.getMethod())) {
                    return LedgerActivity.this.localAsset(url);
                }
                String scheme = url.getScheme();
                if ("about".equals(scheme) || "blob".equals(scheme) || "data".equals(scheme)) {
                    return null;
                }
                return LedgerActivity.this.blocked(403, "Forbidden");
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView webView, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (LedgerActivity.isLocal(url) && LedgerActivity.HOME.equals(url.toString())) {
                    return false;
                }
                if (request.isForMainFrame() && "https".equals(url.getScheme()) && !LedgerActivity.isLocal(url)) {
                    try {
                        LedgerActivity.this.startActivity(new Intent("android.intent.action.VIEW", url).addCategory("android.intent.category.BROWSABLE"));
                    } catch (ActivityNotFoundException unused) {
                        LedgerActivity.this.toast("请安装浏览器以查看来源。");
                    }
                }
                return !"about".equals(url.getScheme()) || request.isForMainFrame();
            }
        });
    }

    private void connectToPage(WebView webView) {
        WebMessagePort[] ports = webView.createWebMessageChannel();
        WebMessagePort webMessagePort = ports[0];
        this.nativePort = webMessagePort;
        webMessagePort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override
            public void onMessage(WebMessagePort port, WebMessage webMessage) {
                LedgerActivity.this.receive(webMessage.getData());
            }
        });
        webView.postWebMessage(new WebMessage("asset-ledger-native-v1", new WebMessagePort[]{ports[1]}), Uri.parse(ORIGIN));
    }

    private void editKey(final String provider, String name) {
        final EditText editText = new EditText(this);
        editText.setSingleLine(true);
        editText.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        editText.setHint(this.vault.has(provider) ? "输入新密钥以替换" : "输入 API 密钥");
        final AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(name + " API 密钥")
            .setView(editText)
            .setPositiveButton("保存", null)
            .setNegativeButton("取消", null)
            .setNeutralButton("清除", new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface dialogInterface, int i) {
                LedgerActivity.this.vault.remove(provider);
                LedgerActivity.this.toast("已清除密钥");
            }
        }).create();
        dialog.show();
        dialog.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View view) {
                String key = editText.getText().toString().trim();
                if (!key.matches("[!-~]{8,512}")) {
                    editText.setError("请输入有效的 API 密钥。");
                    return;
                }
                try {
                    LedgerActivity.this.vault.put(provider, key);
                    dialog.dismiss();
                    LedgerActivity.this.toast("密钥已保存到本机");
                } catch (Exception unused) {
                    editText.setError("当前设备未能加密保存密钥。");
                }
            }
        });
    }

    private void exportDocument(String id, String text, String mime, String filename) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (this.backupId != null || bytes.length > BACKUP_LIMIT) {
            reply(id, null, "InvalidStateError");
            return;
        }
        this.backupId = id;
        this.backupBytes = bytes;
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE, filename), SAVE_BACKUP);
        } catch (ActivityNotFoundException unused) {
            finishBackup(null);
        }
    }

    private void finishBackup(Uri uri) {
        String id = backupId;
        byte[] payload = backupBytes;
        backupId = null;
        backupBytes = null;
        if (id == null) return;
        if (uri == null) {
            reply(id, null, "AbortError");
            return;
        }
        try (OutputStream stream = getContentResolver().openOutputStream(uri, "wt")) {
            if (stream == null) throw new IOException("Output is unavailable");
            stream.write(payload);
        } catch (IOException | SecurityException error) {
            reply(id, null, "NotWritableError");
            return;
        }
        reply(id, null, null);
    }

    private void finishFile(Uri[] uriArr) {
        ValueCallback<Uri[]> valueCallback = this.chosenFile;
        this.chosenFile = null;
        this.chooseMultipleFiles = false;
        if (valueCallback != null) {
            valueCallback.onReceiveValue(uriArr);
        }
    }

    private static boolean isLocal(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost()) && uri.getPort() == -1;
    }

    private WebResourceResponse localAsset(Uri uri) {
        String path = uri.getPath();
        if (path == null || !path.matches("/ledger/[A-Za-z0-9_./-]+") ||
                path.contains("/.") || path.contains("//")) return blocked(404,"Not Found");
        String asset = path.substring(1);
        String mime;
        String encoding = "UTF-8";
        if (asset.endsWith(".html")) {
            mime = "text/html";
        } else if (asset.endsWith(".js") || asset.endsWith(".mjs")) {
            mime = "application/javascript";
        } else {
            encoding = null;
            mime = asset.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
        }
        try {
            HashMap<String,String> map = new HashMap<>();
            map.put("X-Content-Type-Options", "nosniff");
            if (asset.endsWith(".html")) {
                map.put("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob:; frame-src 'self' about:; object-src 'none'; form-action 'none'");
            }
            return new WebResourceResponse(mime, encoding, 200, "OK", map, getAssets().open(asset));
        } catch (IOException unused) {
            return blocked(404, "Not Found");
        }
    }

    // Messages are accepted only from the private port handed to the local page.
    private void receive(String raw) {
        if (raw == null || raw.length() > 16 * 1024 * 1024) return;
        String id = null;
        try {
            JSONObject data = new JSONObject(raw);
            id = data.getString("id");
            if (!id.matches("[0-9]{1,12}")) return;
            switch (data.getString("action")) {
                case "status":
                    reply(id, new JSONObject().put("gemini",vault.has("gemini"))
                            .put("deepseek",vault.has("deepseek")), null);
                    break;
                case "settings":
                    showApiSettings();
                    reply(id, null, null);
                    break;
                case "export":
                    exportDocument(id,data.getString("backup"),"application/json","asset-ledger-backup.json");
                    break;
                case "exportMovements":
                    exportDocument(id,data.getString("csv"),"text/csv","动账记录.csv");
                    break;
                case "request":
                    transport.request(id,data.getString("provider"),data.getString("body"));
                    break;
                case "cancel":
                    transport.cancel(id);
                    break;
                default:
                    reply(id,null,"NotSupportedError");
            }
        } catch (JSONException malformed) {
            if (id != null) reply(id,null,"DataError");
        }
    }

    private void reply(final String id, final JSONObject result, final String error) {
        runOnUiThread(new Runnable() {
            @Override public void run() {
                if (nativePort == null) return;
                try {
                    JSONObject message = new JSONObject().put("id",id).put("ok",error == null);
                    if (error == null) message.put("result",result == null ? JSONObject.NULL : result);
                    else message.put("error",error);
                    nativePort.postMessage(new WebMessage(message.toString()));
                } catch (IllegalStateException | JSONException ignored) {
                    // The page may already have closed.
                }
            }
        });
    }

    private Uri[] selectedFiles(Intent intent) {
        if (intent == null) {
            return null;
        }
        LinkedHashSet<Uri> files = new LinkedHashSet<>();
        ClipData clipData = intent.getClipData();
        if (clipData != null) {
            for (int i = 0; i < clipData.getItemCount(); i++) {
                Uri uri = clipData.getItemAt(i).getUri();
                if (uri != null && "content".equals(uri.getScheme())) {
                    files.add(uri);
                    if (!this.chooseMultipleFiles) {
                        break;
                    }
                }
            }
        }
        Uri data = intent.getData();
        if ((this.chooseMultipleFiles || files.isEmpty()) && data != null && "content".equals(data.getScheme())) {
            files.add(data);
        }
        if (files.isEmpty()) {
            return null;
        }
        return files.toArray(new Uri[0]);
    }

    private void showApiSettings() {
        new AlertDialog.Builder(this).setTitle("联网复核密钥").setItems(new String[]{"Gemini".concat(this.vault.has("gemini") ? " · 已设置" : " · 未设置"), "DeepSeek".concat(this.vault.has("deepseek") ? " · 已设置" : " · 未设置")}, new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface dialogInterface, int i) {
                LedgerActivity.this.editKey(i == 0 ? "gemini" : "deepseek", i == 0 ? "Gemini" : "DeepSeek");
            }
        }).setNegativeButton("关闭", (DialogInterface.OnClickListener) null).show();
    }

    private void syncSafeBottom(WebView webView) {
        if (webView == null) return;
        webView.evaluateJavascript("if(document.documentElement){document.documentElement.style.setProperty('--safe-bottom','" + this.navBottomCssPx + "px');if(typeof scheduleDashboardFit==='function')scheduleDashboardFit();}", null);
    }

    private void toast(String str) {
        Toast.makeText(this, str, Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent intent) {
        super.onActivityResult(requestCode, resultCode, intent);
        Uri data = (resultCode != RESULT_OK || intent == null) ? null : intent.getData();
        if (data != null && !"content".equals(data.getScheme())) {
            data = null;
        }
        if (requestCode == OPEN_FILE) {
            finishFile(resultCode == RESULT_OK ? selectedFiles(intent) : null);
        } else if (requestCode == SAVE_BACKUP) {
            finishBackup(data);
        }
    }

    @Override
    public void onBackPressed() {
        WebView webView = this.web;
        if (webView != null) {
            webView.evaluateJavascript("(function(){if (document.querySelector('.overlay:not([hidden])')) {document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));return true;}return typeof closeLedgerSettings === 'function' && closeLedgerSettings();})()", new ValueCallback<String>() {
                @Override
                public void onReceiveValue(String str) {
                    if ("true".equals(str)) {
                        return;
                    }
                    LedgerActivity.super.onBackPressed();
                }
            });
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onCreate(Bundle bundle) {
        super.onCreate(bundle);
        KeyVault keyVault = new KeyVault(this);
        this.vault = keyVault;
        this.transport = new ReviewTransport(keyVault, new ReviewTransport.Reply() {
            @Override
            public void send(String str, JSONObject jSONObject, String str2) {
                LedgerActivity.this.reply(str, jSONObject, str2);
            }
        });
        this.web = new WebView(this);
        configureWebView();
        this.web.setBackgroundColor(Color.rgb(242, 244, 240));
        FrameLayout frameLayout = new FrameLayout(this);
        frameLayout.setBackgroundColor(Color.rgb(242, 244, 240));
        frameLayout.addView(this.web, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 35) {
            frameLayout.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
                @Override
                public WindowInsets onApplyWindowInsets(View view, WindowInsets windowInsets) {
                    Insets insets = windowInsets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    int imeBottom = windowInsets.getInsets(WindowInsets.Type.ime()).bottom;
                    // Pad top/sides/IME on the container, but let the WebView extend behind the
                    // bottom gesture bar so the white navigation bar fills cleanly to the bottom edge.
                    view.setPadding(insets.left, insets.top, insets.right, imeBottom);
                    float density = getResources().getDisplayMetrics().density;
                    LedgerActivity.this.navBottomCssPx = imeBottom > 0 ? 0 : Math.round(insets.bottom / Math.max(1f, density));
                    LedgerActivity.this.syncSafeBottom(LedgerActivity.this.web);
                    return windowInsets.inset(insets.left, insets.top, insets.right, imeBottom);
                }
            });
        }
        setContentView(frameLayout);
        this.web.loadUrl(HOME);
    }

    @Override
    protected void onDestroy() {
        finishFile(null);
        WebMessagePort webMessagePort = this.nativePort;
        if (webMessagePort != null) {
            webMessagePort.close();
            this.nativePort = null;
        }
        this.transport.close();
        this.web.destroy();
        super.onDestroy();
    }
}
