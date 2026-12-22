import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { attachRooms } from "./rooms.ts";

/** Serves the built game and its rooms from one port: `npm run host`. Set PORT to change it. */
const root = resolve(import.meta.dirname, "../dist"), port = Number(process.env.PORT) || 8080;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".json": "application/json", ".png": "image/png" };
if (!existsSync(join(root, "index.html"))) {
  console.error("There is no build yet. Run `npm run build` first.");
  process.exit(1);
}

/** Text is squeezed once and kept: a build is under a megabyte */
const squeezed = new Map<string, Buffer>();
const server = createServer((req, res) => {
  let path = "/";
  try {
    path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  } catch { /* A broken address gets the front page */ }
  if (path === "/health") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, rooms: rooms.count() }));
  let file = normalize(join(root, path));
  if (file !== root && !file.startsWith(root + sep)) return void res.writeHead(403).end();
  if (!existsSync(file) || statSync(file).isDirectory()) file = extname(path) ? "" : join(root, "index.html");
  if (!file || (req.method !== "GET" && req.method !== "HEAD")) return void res.writeHead(404).end();
  const kept = path.startsWith("/assets/");
  const type = TYPES[extname(file)] ?? "application/octet-stream", text = /text|json|svg/.test(type) && /\bgzip\b/.test(String(req.headers["accept-encoding"]));
  if (text) {
    const at = `${file} ${statSync(file).mtimeMs}`;
    let body = squeezed.get(at);
    if (!body) squeezed.set(at, (body = gzipSync(readFileSync(file))));
    res.writeHead(200, { "content-type": type, "content-encoding": "gzip", "content-length": body.length, vary: "accept-encoding", "cache-control": kept ? "public, max-age=31536000, immutable" : "no-cache", "x-content-type-options": "nosniff" });
    return void res.end(req.method === "HEAD" ? undefined : body);
  }
  res.writeHead(200, { "content-type": type, vary: "accept-encoding", "cache-control": kept ? "public, max-age=31536000, immutable" : "no-cache", "x-content-type-options": "nosniff" });
  if (req.method === "HEAD") return void res.end();
  createReadStream(file).on("error", () => res.destroy()).pipe(res);
});
// Render sets RENDER by itself. Behind any other proxy, set TRUST_PROXY=1
const rooms = attachRooms(server, "/rooms", !!process.env.RENDER || process.env.TRUST_PROXY === "1");
server.listen(port, () => {
  const near = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => `http://${n!.address}:${port}`);
  console.log(`Skerry is open at http://localhost:${port}${near.length ? `\nOthers on this network can play at ${near.join(" or ")}` : ""}`);
});
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => {
  rooms.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
});
