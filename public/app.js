const STYLE = "https://tiles.openfreemap.org/styles/dark";
const HOME = { center: [-70.635, -33.445], zoom: 12.3, pitch: 62, bearing: -18 };
const STOPS_ZOOM = 14.6;
const STOPS_GRID = 0.004;
const REFRESH_MS = 20_000;
const COLUMN = { radius: 70, height: 320, hubHeight: 560 };
const POST = { radius: 14, height: 70, hubHeight: 110 };
const CLOSE_ZOOM = 14.4;
const PIN = { radius: 7, height: 26 };
const INK = "#fafafa";
const GROUND = "#0a0a0a";

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const api = async (name, params) => {
  const res = await fetch(`/api/${name}?${new URLSearchParams(params)}`);
  if (!res.ok) throw new Error(`${name} answered ${res.status}`);
  return res.json();
};

const collection = (features = []) => ({ type: "FeatureCollection", features });

function lift(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (luminance > 0.25) return hex;
  const mix = (channel) => Math.round(channel + (255 - channel) * 0.42);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

function ring([lon, lat], radius, sides = 20) {
  const dLat = radius / 111_320;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  const points = Array.from({ length: sides + 1 }, (_, i) => {
    const angle = (i / sides) * 2 * Math.PI;
    return [lon + dLon * Math.cos(angle), lat + dLat * Math.sin(angle)];
  });
  return [points];
}

function boundsOf(coordinates) {
  return coordinates.reduce(
    (bounds, point) => bounds.extend(point),
    new maplibregl.LngLatBounds(coordinates[0], coordinates[0]),
  );
}

const map = new maplibregl.Map({
  container: "map",
  style: STYLE,
  ...HOME,
  maxPitch: 75,
  hash: true,
  attributionControl: { compact: true },
});

const state = {
  colors: new Map(),
  stops: new Map(),
  asked: new Set(),
  selected: null,
  timer: null,
  marker: null,
  routeKey: null,
};

function addBuildings() {
  if (!map.getSource("openmaptiles")) return;
  const firstLabel = map.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
  map.addLayer(
    {
      id: "buildings-3d",
      type: "fill-extrusion",
      source: "openmaptiles",
      "source-layer": "building",
      minzoom: 13,
      paint: {
        "fill-extrusion-color": "#1f1f1f",
        "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": 0.85,
      },
    },
    firstLabel,
  );
}

function addNetwork({ lines, stations }) {
  for (const line of lines) state.colors.set(line.code, lift(line.color));

  map.addSource("lines", {
    type: "geojson",
    data: collection(
      lines.map((line) => ({
        type: "Feature",
        properties: { code: line.code, color: state.colors.get(line.code) },
        geometry: { type: "LineString", coordinates: line.coordinates },
      })),
    ),
  });
  const rounded = { "line-cap": "round", "line-join": "round" };
  map.addLayer({
    id: "lines-glow",
    type: "line",
    source: "lines",
    layout: rounded,
    paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 10, 12, 16, 26], "line-blur": 14, "line-opacity": 0.45 },
  });
  map.addLayer({
    id: "lines-core",
    type: "line",
    source: "lines",
    layout: rounded,
    paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3, 16, 8] },
  });

  const columnOf = (size) => (station) => {
    const hub = station.lines.length > 1;
    return {
      type: "Feature",
      properties: {
        id: station.id,
        name: station.name,
        color: hub ? INK : (state.colors.get(station.lines[0]) ?? INK),
        height: hub ? size.hubHeight : size.height,
      },
      geometry: { type: "Polygon", coordinates: ring([station.longitude, station.latitude], size.radius) },
    };
  };
  const paint = {
    "fill-extrusion-color": ["get", "color"],
    "fill-extrusion-height": ["get", "height"],
    "fill-extrusion-opacity": 0.9,
  };
  map.addSource("stations", { type: "geojson", data: collection(stations.map(columnOf(COLUMN))) });
  map.addSource("stations-close", { type: "geojson", data: collection(stations.map(columnOf(POST))) });
  map.addLayer({ id: "stations", type: "fill-extrusion", source: "stations", maxzoom: CLOSE_ZOOM, paint });
  map.addLayer({ id: "stations-close", type: "fill-extrusion", source: "stations-close", minzoom: CLOSE_ZOOM, paint });

  const font = map.getStyle().layers.find((layer) => layer.layout?.["text-font"])?.layout["text-font"];
  map.addSource("station-names", {
    type: "geojson",
    data: collection(
      stations.map((station) => ({
        type: "Feature",
        properties: { name: station.name },
        geometry: { type: "Point", coordinates: [station.longitude, station.latitude] },
      })),
    ),
  });
  map.addLayer({
    id: "station-names",
    type: "symbol",
    source: "station-names",
    minzoom: 12.8,
    layout: {
      "text-field": ["get", "name"],
      "text-size": 11,
      "text-letter-spacing": 0.02,
      "text-offset": [0, 1.1],
      "text-anchor": "top",
      ...(font ? { "text-font": font } : {}),
    },
    paint: { "text-color": INK, "text-opacity": 0.82, "text-halo-color": GROUND, "text-halo-width": 1.4 },
  });

  for (const line of lines) {
    const chip = el("button", "line", line.code);
    chip.style.setProperty("--swatch", state.colors.get(line.code));
    chip.title = line.name;
    chip.addEventListener("click", () =>
      map.fitBounds(boundsOf(line.coordinates), { padding: 90, pitch: 58, duration: 1600 }),
    );
    $("lines").append(chip);
  }
}

function addStopsAndRoute() {
  map.addSource("route", { type: "geojson", data: collection() });
  map.addLayer({
    id: "route-glow",
    type: "line",
    source: "route",
    paint: { "line-color": INK, "line-width": 12, "line-blur": 10, "line-opacity": 0.35 },
  });
  map.addLayer({
    id: "route-core",
    type: "line",
    source: "route",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": INK, "line-width": 2.5 },
  });

  map.addSource("stops", { type: "geojson", data: collection() });
  map.addLayer({
    id: "stops",
    type: "fill-extrusion",
    source: "stops",
    minzoom: STOPS_ZOOM - 0.4,
    paint: {
      "fill-extrusion-color": INK,
      "fill-extrusion-height": PIN.height,
      "fill-extrusion-opacity": 0.7,
    },
  });
}

async function loadStops() {
  if (map.getZoom() < STOPS_ZOOM) return;
  const { lng, lat } = map.getCenter();
  const key = `${Math.round(lat / STOPS_GRID)}:${Math.round(lng / STOPS_GRID)}`;
  if (state.asked.has(key)) return;
  state.asked.add(key);

  try {
    const cell = (value) => (Math.round(value / STOPS_GRID) * STOPS_GRID).toFixed(3);
    const { stops } = await api("stops", { lat: cell(lat), lon: cell(lng) });
    for (const stop of stops) {
      if (!stop.code) continue;
      state.stops.set(stop.stop_id, {
        type: "Feature",
        properties: { id: stop.stop_id, name: stop.name },
        geometry: { type: "Polygon", coordinates: ring([stop.longitude, stop.latitude], PIN.radius, 12) },
      });
    }
    map.getSource("stops").setData(collection([...state.stops.values()]));
  } catch {
    state.asked.delete(key);
  }
}

function waitOf(arrival) {
  if (arrival.minutes_away === null) return ["", ""];
  if (arrival.minutes_away === 0) return ["Ya", ""];
  if (arrival.minutes_away > 59) return [arrival.predicted_at.slice(11, 16), ""];
  return [String(arrival.minutes_away), " min"];
}

function detailOf(arrival) {
  if (arrival.basis !== "predicted") return arrival.route_name ?? "";
  const distance = arrival.distance_m === null ? null : `${arrival.distance_m.toLocaleString("es-CL")} m`;
  return [distance, arrival.license_plate].filter(Boolean).join(" · ");
}

function arrivalRow(arrival) {
  const key = `${arrival.route_id}:${arrival.headsign}`;
  const row = el("button", `arrival${state.routeKey === key ? " on" : ""}`);
  const badge = el("span", "badge", arrival.route_code);
  const lineColor = state.colors.get(arrival.route_code);
  if (lineColor) badge.style.setProperty("--swatch", lineColor);

  const where = el("span", "where");
  where.append(el("strong", null, arrival.headsign ?? arrival.route_name ?? ""), el("span", null, detailOf(arrival)));

  const [amount, unit] = waitOf(arrival);
  const when = el("span", "when", amount);
  if (unit) when.append(el("small", null, unit));

  row.append(badge, where, when);
  row.addEventListener("click", () => showRoute(arrival, key));
  return row;
}

function renderPanel(stop, data) {
  const body = $("panel-body");
  body.replaceChildren();
  body.append(el("h2", null, stop.name));

  const meta = el("p", "meta");
  meta.append(el("span", `dot${data.live ? " live" : ""}`), el("span", data.live ? "live-label" : null, data.live ? "En vivo" : "Horario"));
  if (stop.code) meta.append(el("span", null, stop.code));
  body.append(meta);

  if (data.arrivals.length === 0) {
    body.append(el("p", "quiet", "Nada en camino ahora."));
    return;
  }
  const list = el("div", "arrivals");
  list.append(...data.arrivals.map(arrivalRow));
  body.append(list);
}

async function refreshPanel(stop) {
  try {
    const data = await api("arrivals", { stop_id: stop.id });
    if (state.selected?.id === stop.id) renderPanel(stop, data);
  } catch {
    if (state.selected?.id !== stop.id) return;
    $("panel-body").replaceChildren(el("h2", null, stop.name), el("p", "quiet", "No pudimos leer las llegadas."));
  }
}

function openStop(stop, lngLat) {
  closePanel();
  $("about").hidden = true;
  state.selected = stop;
  $("hint").classList.add("gone");
  $("panel").hidden = false;
  $("panel-body").replaceChildren(el("h2", null, stop.name), el("p", "quiet", "Leyendo…"));
  state.marker = new maplibregl.Marker({ element: el("div", "pin") }).setLngLat(lngLat).addTo(map);
  refreshPanel(stop);
  state.timer = setInterval(() => refreshPanel(stop), REFRESH_MS);
}

function closePanel() {
  clearInterval(state.timer);
  state.marker?.remove();
  state.selected = null;
  state.routeKey = null;
  $("panel").hidden = true;
  map.getSource("route")?.setData(collection());
}

async function showRoute(arrival, key) {
  if (!arrival.route_id) return;
  const { route } = await api("route", { route_id: arrival.route_id });
  const drawn = route?.patterns.filter((pattern) => pattern.geometry) ?? [];
  const pattern = drawn.find((candidate) => candidate.headsign === arrival.headsign) ?? drawn[0];
  if (!pattern) return;

  state.routeKey = key;
  map.getSource("route").setData(collection([{ type: "Feature", properties: {}, geometry: pattern.geometry }]));
  map.fitBounds(boundsOf(pattern.geometry.coordinates), { padding: 110, pitch: 55, duration: 1800 });
  if (state.selected) refreshPanel(state.selected);
}

function orbit() {
  let turning = true;
  const rest = () => (turning = false);
  for (const event of ["pointerdown", "wheel", "keydown", "touchstart"]) {
    window.addEventListener(event, rest, { once: true, passive: true });
  }
  const step = () => {
    if (!turning) return;
    map.setBearing(map.getBearing() + 0.025);
    requestAnimationFrame(step);
  };
  step();
}

function wire() {
  const pick = (layer, toStop) => {
    map.on("click", layer, (event) => {
      const feature = event.features[0];
      openStop(toStop(feature.properties), event.lngLat);
    });
    map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
  };
  pick("stations", ({ id, name }) => ({ id, name, code: null }));
  pick("stations-close", ({ id, name }) => ({ id, name, code: null }));
  pick("stops", ({ id, name }) => ({ id, name, code: id }));

  map.on("moveend", loadStops);
  document.querySelector('[data-close="panel"]').addEventListener("click", closePanel);
}

$("about-open").addEventListener("click", () => {
  closePanel();
  $("about").hidden = false;
});
document.querySelector('[data-close="about"]').addEventListener("click", () => ($("about").hidden = true));

map.on("load", async () => {
  addBuildings();
  addNetwork(await (await fetch("/network.json")).json());
  addStopsAndRoute();
  wire();
  loadStops();
  if (!location.hash) orbit();
});
