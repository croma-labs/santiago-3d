import { writeFile } from "node:fs/promises";

const KEY = process.env.CROMA_API_KEY;
if (!KEY) throw new Error("CROMA_API_KEY is required");

const API = "https://api.croma.run/cl/red-movilidad";
const OUT = new URL("../public/network.json", import.meta.url);
const SYSTEMS = ["metro", "tren"];

async function croma(path, body) {
  const res = await fetch(`${API}/${path}/v1`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return (await res.json()).data;
}

const round = (n) => Math.round(n * 1e5) / 1e5;

function longestPattern(route) {
  return route.patterns
    .filter((pattern) => pattern.geometry)
    .sort((a, b) => b.length_m - a.length_m)[0];
}

async function lineOf(summary) {
  const { route } = await croma("route", { route_id: summary.route_id, include_geometry: true });
  const pattern = longestPattern(route);
  return {
    id: route.route_id,
    code: route.short_name,
    name: route.long_name,
    system: route.system,
    color: route.color,
    text_color: route.text_color,
    first_departure: route.first_departure,
    last_departure: route.last_departure,
    length_m: pattern.length_m,
    coordinates: pattern.geometry.coordinates.map(([lon, lat]) => [round(lon), round(lat)]),
  };
}

async function stationsOf(line) {
  const { stops } = await croma("stops-search", { route: line.code, kind: "station", per_page: 50 });
  return stops.map((stop) => ({
    id: stop.stop_id,
    name: stop.name,
    latitude: round(stop.latitude),
    longitude: round(stop.longitude),
    lines: stop.route_codes,
  }));
}

function mergeByName(stations) {
  const byName = new Map();
  for (const station of stations) {
    const known = byName.get(station.name);
    if (!known) {
      byName.set(station.name, { ...station, lines: [...station.lines] });
      continue;
    }
    const lines = [...new Set([...known.lines, ...station.lines])];
    const base = station.lines.length > known.lines.length ? station : known;
    byName.set(station.name, { ...base, lines });
  }
  return [...byName.values()];
}

const summaries = [];
for (const system of SYSTEMS) {
  const { routes } = await croma("routes-search", { system, per_page: 50 });
  summaries.push(...routes);
}

const lines = [];
const stations = [];
for (const summary of summaries) {
  const line = await lineOf(summary);
  lines.push(line);
  stations.push(...(await stationsOf(line)));
}

const network = {
  generated_at: new Date().toISOString(),
  source: "Red Movilidad, through the Croma API",
  lines,
  stations: mergeByName(stations),
};

await writeFile(OUT, JSON.stringify(network));
console.log(`${network.lines.length} lines, ${network.stations.length} stations`);
