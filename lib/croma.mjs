const API = "https://api.croma.run/cl/red-movilidad";
const DAY = 24 * 60 * 60;
const GRID = 0.004;
const CACHE_LIMIT = 2000;
const JSON_TYPE = "application/json; charset=utf-8";

class BadRequest extends Error {}

const snap = (value) => {
  const n = Number(value);
  if (value === null || !Number.isFinite(n)) throw new BadRequest("a coordinate is required");
  return Number((Math.round(n / GRID) * GRID).toFixed(3));
};

const identifier = (value) => {
  if (!/^[A-Za-z0-9_-]{1,24}$/.test(value ?? "")) throw new BadRequest("an id is required");
  return value;
};

const ENDPOINTS = {
  stops: {
    path: "stops-search",
    maxAge: DAY,
    body: (q) => ({ latitude: snap(q.get("lat")), longitude: snap(q.get("lon")), radius_m: 700, per_page: 50 }),
  },
  arrivals: {
    path: "stop-arrivals",
    maxAge: 15,
    body: (q) => ({ stop_id: identifier(q.get("stop_id")), limit: 10 }),
  },
  route: {
    path: "route",
    maxAge: DAY,
    body: (q) => ({ route_id: identifier(q.get("route_id")), include_geometry: true }),
  },
};

const cache = new Map();

async function read(endpoint, body) {
  const key = `${endpoint.path}:${JSON.stringify(body)}`;
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.data;

  const res = await fetch(`${API}/${endpoint.path}/v1`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.CROMA_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${endpoint.path} answered ${res.status}`);

  const { data } = await res.json();
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, { data, until: Date.now() + endpoint.maxAge * 1000 });
  return data;
}

const reply = (status, payload, cacheControl = "no-store") => ({
  status,
  body: JSON.stringify(payload),
  headers: { "Content-Type": JSON_TYPE, "Cache-Control": cacheControl },
});

export async function answer(name, query) {
  const endpoint = Object.hasOwn(ENDPOINTS, name) ? ENDPOINTS[name] : null;
  if (!endpoint) return reply(404, { error: "not_found" });
  try {
    const data = await read(endpoint, endpoint.body(query));
    return reply(200, data, `public, s-maxage=${endpoint.maxAge}, stale-while-revalidate=${endpoint.maxAge}`);
  } catch (error) {
    if (error instanceof BadRequest) return reply(400, { error: error.message });
    console.error(error);
    return reply(502, { error: "unavailable" });
  }
}
