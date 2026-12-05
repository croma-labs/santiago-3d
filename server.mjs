import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { answer } from "./lib/croma.mjs";

const PORT = Number(process.env.PORT ?? 5229);
const PUBLIC = fileURLToPath(new URL("./public", import.meta.url));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".jpg": "image/jpeg",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

function send(res, status, body, type) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

async function answerFile(pathname, res) {
  const file = normalize(join(PUBLIC, pathname === "/" ? "index.html" : pathname));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + sep)) return send(res, 403, "Forbidden", TYPES[".txt"]);
  try {
    send(res, 200, await readFile(file), TYPES[extname(file)] ?? "application/octet-stream");
  } catch {
    send(res, 404, "Not found", TYPES[".txt"]);
  }
}

if (!process.env.CROMA_API_KEY) throw new Error("CROMA_API_KEY is required. Copy .env.example to .env and add your key.");

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (!url.pathname.startsWith("/api/")) return answerFile(decodeURIComponent(url.pathname), res);
  const { status, body, headers } = await answer(url.pathname.slice(5), url.searchParams);
  res.writeHead(status, headers);
  res.end(body);
}).listen(PORT, () => console.log(`Santiago on http://localhost:${PORT}`));
