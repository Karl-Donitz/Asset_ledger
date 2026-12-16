// Local-only adapter for the same static application and review handler as the site.
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {extname} from "node:path";
import review from "./dist/server/index.js";

const host = "127.0.0.1";
const port = 8787;
const origin = "http://" + host + ":" + port;
const types = {".html":"text/html; charset=utf-8",".js":"text/javascript",".mjs":"text/javascript",
  ".gz":"application/octet-stream",".wasm":"application/wasm",".txt":"text/plain; charset=utf-8"};

export const server = createServer(async (req,res) => {
  const fail = code => { res.writeHead(code); res.end(); };
  if (req.headers.host !== host + ":" + port || (req.headers.origin && req.headers.origin !== origin)) return fail(403);
  try {
    const url = new URL(req.url, origin);
    if (url.origin !== origin) return fail(403);
    if (url.pathname === "/api/ocr-review") {
      if (req.method !== "GET" && (req.method !== "POST" || req.headers.origin !== origin)) return fail(403);
      let length = 0;
      const chunks = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 10 * 1024 * 1024 + 65536) return fail(413);
        chunks.push(chunk);
      }
      const controller = new AbortController();
      res.on("close",() => { if (!res.writableEnded) controller.abort(); });
      const headers = new Headers();
      for (const k of ["origin","content-type"]) if (req.headers[k]) headers.set(k,req.headers[k]);
      headers.set("oai-authenticated-user-id","local-ledger");
      const request = new Request(url,{method:req.method,headers,signal:controller.signal,
        body:req.method === "POST" ? Buffer.concat(chunks) : undefined});
      const response = await review.fetch(request,{
        DEEPSEEK_API_KEY:process.env.DEEPSEEK_API_KEY,
        GEMINI_API_KEY:process.env.GEMINI_API_KEY
      });
      res.writeHead(response.status,Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    if (!["GET","HEAD"].includes(req.method)) return fail(405);
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    if (!/^\/[a-zA-Z0-9_./-]+$/.test(path) || path.includes("/.")) return fail(404);
    const bytes = await readFile(new URL("./dist/client" + path,import.meta.url));
    res.writeHead(200,{"Content-Type":types[extname(path)] || "application/octet-stream","Cache-Control":"no-store",
      "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"});
    res.end(req.method === "HEAD" ? undefined : bytes);
  } catch (error) {
    if (!res.headersSent) fail(["ENOENT","EISDIR"].includes(error.code) ? 404 : 500);
    else res.end();
  }
});
server.listen(port,host,()=>console.log("投资账本已启动，请打开 " + origin));
