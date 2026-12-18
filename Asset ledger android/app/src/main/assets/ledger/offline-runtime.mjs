import review from "./review-worker.mjs";

// LedgerActivity already places the WebView below the status bar and cutout.
document.getElementById("asset-toolbar").style.top = "0px";

const localFetch = window.fetch.bind(window);
const providers = new Map([
  ["https://generativelanguage.googleapis.com/v1beta/interactions", "gemini"],
  ["https://api.deepseek.com/chat/completions", "deepseek"],
  ["https://api.deepseek.com/v1/tools/search", "deepseek-search"]
]);
const pending = new Map();
let nextId = 0;
let port;
const connection = new Promise(resolve => {
  window.addEventListener("message", event => {
    if (port || event.data !== "asset-ledger-native-v1" || event.ports.length !== 1) return;
    port = event.ports[0];
    port.onmessage = response => {
      const message = JSON.parse(response.data);
      const operation = pending.get(message.id);
      if (!operation) return;
      if (message.ok) operation.resolve(message.result);
      else operation.reject(new DOMException("Native operation failed",message.error || "NetworkError"));
    };
    resolve(port);
  });
});

async function nativeCall(action, data = {}, signal) {
  let channel = port;
  if (!channel) {
    let timeout;
    try {
      const noConnection = new Promise((resolve,reject) => {
        timeout = setTimeout(() => reject(new DOMException("Local channel unavailable","NetworkError")),5000);
      });
      channel = await Promise.race([connection,noConnection]);
    } finally {
      clearTimeout(timeout);
    }
  }
  if (signal?.aborted) throw signal.reason || new DOMException("Cancelled","AbortError");
  const id = String(++nextId);
  let abort;
  try {
    return await new Promise((resolve,reject) => {
      pending.set(id,{resolve,reject});
      abort = () => {
        channel.postMessage(JSON.stringify({action:"cancel",id}));
        reject(signal.reason || new DOMException("Cancelled","AbortError"));
      };
      signal?.addEventListener("abort",abort,{once:true});
      channel.postMessage(JSON.stringify({action,id,...data}));
    });
  } finally {
    pending.delete(id);
    if (abort) signal?.removeEventListener("abort",abort);
  }
}

window.ledgerOffline = {
  openSettings:() => { void nativeCall("settings").catch(() => {}); },
  exportBackup:backup => nativeCall("export",{backup}),
  exportMovements:csv => nativeCall("exportMovements",{csv})
};
document.getElementById("offline-api-settings").hidden = false;

window.fetch = async function(input, options) {
  const url = new URL(typeof input === "string" ? input : input.url ?? input.href,location.href);
  const provider = providers.get(url.href);
  if (provider && options?.method === "POST" && typeof options.body === "string") {
    const result = await nativeCall("request",{provider,body:options.body},options.signal);
    return new Response([204,205,304].includes(result.status) ? null : result.body,{status:result.status});
  }
  if (url.origin === location.origin && url.pathname === "/api/ocr-review") {
    const request = new Request(url,options);
    const status = await nativeCall("status",{},request.signal);
    const headers = new Headers(request.headers);
    headers.set("oai-authenticated-user-id","local-ledger");
    headers.set("origin",location.origin);
    // These flags only enable the shared review workflow. Keys stay in Android.
    const env = {
      GEMINI_API_KEY:status.gemini ? "configured" : "",
      DEEPSEEK_API_KEY:status.deepseek ? "configured" : ""
    };
    return review.fetch({
      method:request.method,url:request.url,signal:request.signal,headers,formData:() => request.formData()
    },env);
  }
  return localFetch(input,options);
};
