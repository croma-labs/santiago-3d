import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT ?? 5229);
const KEY = process.env.CROMA_API_KEY;
const API = "https://api.croma.run/cl/red-movilidad";
const PUBLIC = fileURLToPath(new URL("./public", import.meta.url));

const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;
const GRID = 0.004;
const CACHE_LIMIT = 2000;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

class BadRequest extends Error {}

const snap = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new BadRequest("a coordinate is required");
  return Math.round(n / GRID) * GRID;
};

const identifier = (value) => {
  if (!/^[\w-]{1,40}$/.test(value ?? "")) throw new BadRequest("an id is required");
  return value;
};

const ENDPOINTS = {
  stops: {
    path: "stops-search",
    ttl: DAY,
    body: (q) => ({ latitude: snap(q.get("lat")), longitude: snap(q.get("lon")), radius_m: 700, per_page: 50 }),
  },
  arrivals: {
    path: "stop-arrivals",
    ttl: 15 * SECOND,
    body: (q) => ({ stop_id: identifier(q.get("stop_id")), limit: 10 }),
  },
  route: {
    path: "route",
    ttl: DAY,
    body: (q) => ({ route_id: identifier(q.get("route_id")), include_geometry: true }),
  },
};

const cache = new Map();

async function croma(endpoint, body) {
  const key = `${endpoint.path}:${JSON.stringify(body)}`;
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.data;

  const res = await fetch(`${API}/${endpoint.path}/v1`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${endpoint.path} answered ${res.status}`);

  const { data } = await res.json();
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, { data, until: Date.now() + endpoint.ttl });
  return data;
}

function send(res, status, body, type = TYPES[".json"]) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

async function answerApi(name, query, res) {
  const endpoint = ENDPOINTS[name];
  if (!endpoint) return send(res, 404, JSON.stringify({ error: "not_found" }));
  try {
    send(res, 200, JSON.stringify(await croma(endpoint, endpoint.body(query))));
  } catch (error) {
    if (error instanceof BadRequest) return send(res, 400, JSON.stringify({ error: error.message }));
    console.error(error);
    send(res, 502, JSON.stringify({ error: "unavailable" }));
  }
}

async function answerFile(pathname, res) {
  const file = normalize(join(PUBLIC, pathname === "/" ? "index.html" : pathname));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + sep)) return send(res, 403, "Forbidden", "text/plain");
  try {
    send(res, 200, await readFile(file), TYPES[extname(file)] ?? "application/octet-stream");
  } catch {
    send(res, 404, "Not found", "text/plain");
  }
}

if (!KEY) throw new Error("CROMA_API_KEY is required. Copy .env.example to .env and add your key.");

createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname.startsWith("/api/")) return answerApi(url.pathname.slice(5), url.searchParams, res);
  return answerFile(decodeURIComponent(url.pathname), res);
}).listen(PORT, () => console.log(`Santiago 3D on http://localhost:${PORT}`));
