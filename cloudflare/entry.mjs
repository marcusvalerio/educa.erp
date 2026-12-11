// Entrada do Worker do ATLAS.ERP na Cloudflare. Os arquivos estáticos (.open-next/assets) ficam
// no KV ASSETS_KV (ver upload-assets.py); aqui eles são servidos antes do Next, como o binding de
// assets faria, e o mesmo leitor substitui env.ASSETS para o OpenNext.
import next from "../.open-next/worker.js";
import manifest from "./assets-manifest.json";
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "../.open-next/worker.js";

function resolve(path) {
  if (manifest[path]) return path;
  const idx = path.endsWith("/") ? path + "index.html" : path + "/index.html";
  if (manifest[idx]) return idx;
  if (manifest[path + ".html"]) return path + ".html";
  return null;
}

async function serve(req, kv) {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const url = new URL(req.url);
  let path;
  try { path = resolve(decodeURIComponent(url.pathname)); } catch { return null; }
  if (!path) return null;
  // cacheTtl: a borda da Cloudflare guarda a leitura, poupando o limite diário do KV.
  const body = await kv.get(path, { type: "arrayBuffer", cacheTtl: 86400 });
  if (!body) return null;
  const immutable = path.startsWith("/_next/static/");
  return new Response(req.method === "HEAD" ? null : body, {
    headers: {
      "content-type": manifest[path],
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate",
    },
  });
}

export default {
  async fetch(req, env, ctx) {
    // Banco (Supabase) via Hyperdrive: o client.ts lê DATABASE_URL de process.env.
    if (env.HYPERDRIVE) process.env.DATABASE_URL = env.HYPERDRIVE.connectionString;
    const hit = await serve(req, env.ASSETS_KV);
    if (hit) return hit;
    const assets = { fetch: async (r) => (await serve(new Request(r), env.ASSETS_KV)) ?? new Response("Not found", { status: 404 }) };
    const res = await next.fetch(req, { ...env, ASSETS: assets }, ctx);
    // O rewrite "/" -> /landing/index.html do next.config não chega aos estáticos no OpenNext:
    // quando o Next responde 404 em "/", serve a landing (o proxy já mandou quem tem sessão para /app).
    if (res.status === 404 && new URL(req.url).pathname === "/") {
      const landing = await serve(new Request(new URL("/landing/index.html", req.url), req), env.ASSETS_KV);
      if (landing) return landing;
    }
    return res;
  },
};
