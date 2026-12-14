import maplibregl, { type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDateTime } from "../lib/format";
import { measureAt, pointAt, slice } from "../lib/geometry";
import { LEVELS, levelColor } from "../lib/risk";
import { type StatesIndex, stateAt } from "../lib/states";
import type { Analysis, Checkpoint, Corridor, HeatLayer, Plan } from "../lib/types";
import { useSmoothTime } from "../lib/useSmoothTime";
import { WeatherRaster, hourIndex, hourPosition, nearestCell } from "../lib/weatherRaster";

// Voyager: coloured land and water. Weather rasters are inserted *beneath* its water layer,
// so seas and lakes stay blue and the weather is clipped cleanly at every coastline.
const STYLE_URL = "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";
const WATER_LAYER = "water";
const SEA_BLUE = "#8fc3ea";
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const ROUTE_LABEL_AT = { A: 0.45, B: 0.55, C: 0.35 } as Record<string, number>;
// Top-down tractor-trailer pointing along +x; it is rotated to the road's heading each frame.
// The cab takes the risk colour of the stretch the truck is on.
const TRUCK_SVG = `<svg class="rig" viewBox="0 0 66 24" aria-hidden="true">
  <rect x="3" y="5" width="62" height="17" rx="4" fill="#0f172a" opacity=".22"/>
  <rect x="1" y="3" width="44" height="18" rx="2" fill="#f8fafc" stroke="#0f172a" stroke-width="1.3"/>
  <path d="M8 4.5v15M16 4.5v15M24 4.5v15M32 4.5v15M40 4.5v15" stroke="#cbd5e1" stroke-width="1"/>
  <rect x="45" y="9" width="4" height="6" fill="#334155"/>
  <rect x="48" y="4" width="16" height="16" rx="4" style="fill:var(--risk)" stroke="#0f172a" stroke-width="1.3"/>
  <rect x="58.5" y="6" width="3.5" height="12" rx="1.2" fill="#0f172a" opacity=".85"/>
  <rect x="51" y="7" width="5" height="10" rx="1" fill="#fff" opacity=".35"/>
  <rect x="56" y="1.5" width="2.5" height="2.5" rx=".6" fill="#0f172a"/><rect x="56" y="20" width="2.5" height="2.5" rx=".6" fill="#0f172a"/>
</svg>`;
// Heading is measured over ±1.5 mi so the truck turns smoothly through simplified vertices.
const HEADING_SPAN_MI = 1.5;
const HEAT_STEP_MS = 3_600_000 / 8;

interface Props {
  plan: Plan | null;
  analysis: Analysis | null;
  selected: string;
  onSelect: (id: string) => void;
  hour: number;
  heatLayer: HeatLayer;
  showHeat: boolean;
  focused: number | null;
  onFocus: (index: number) => void;
  states: StatesIndex | null;
  crossedStates: string[];
  national: Corridor | null; // nationwide grid (risk already chosen for the current load)
  showNational: boolean;
  timeStart: string; // absolute time of slider hour 0
}

/**
 * One MapLibre map, created once. Data changes update GeoJSON sources in place. Weather is
 * drawn as two GPU-smoothed rasters (nationwide, then the finer trip corridor) with one pixel
 * per grid cell; moving the slider repaints a few hundred pixels locally, with no network.
 */
export function MapView(props: Props) {
  const { plan, analysis, selected, onSelect, hour, heatLayer, showHeat, focused, onFocus, states, crossedStates } =
    props;
  const { national, showNational, timeStart } = props;
  const timeMs = Date.parse(timeStart) + hour * 3_600_000;
  const smoothMs = useSmoothTime(timeMs); // eases big slider jumps; trucks + heatmap follow it
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const markers = useRef<maplibregl.Marker[]>([]);
  const labels = useRef<Record<string, HTMLElement>>({});
  const trucks = useRef<Record<string, maplibregl.Marker>>({});
  const popup = useRef(new maplibregl.Popup({ closeButton: true, maxWidth: "280px", offset: 10 }));
  const tooltip = useRef<HTMLDivElement>(null);
  const tripRaster = useRef<WeatherRaster | null>(null);
  const nationalRaster = useRef<WeatherRaster | null>(null);
  const [rasterVersion, setRasterVersion] = useState(0);
  // Latest values for map event handlers registered once.
  const live = useRef({ onSelect, onFocus, timeMs, plan, national, states, showHeat, showNational });
  live.current = { onSelect, onFocus, timeMs, plan, national, states, showHeat, showNational };

  // ---------------------------------------------------------------- init (once)
  useEffect(() => {
    const map = new maplibregl.Map({
      container: container.current!,
      style: STYLE_URL,
      center: [-96, 39],
      zoom: 3.6,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "imperial" }), "bottom-right");

    map.on("load", () => {
      for (const id of [WATER_LAYER, "water_shadow"])
        if (map.getLayer(id)) map.setPaintProperty(id, "fill-color", SEA_BLUE);
      map.addSource("states", { type: "geojson", data: EMPTY });
      map.addSource("routes", { type: "geojson", data: EMPTY });
      map.addSource("segments", { type: "geojson", data: EMPTY });
      map.addSource("checkpoints", { type: "geojson", data: EMPTY });

      // Layer order, bottom to top: land, weather rasters (national, trip), water, crossed-state
      // tint, state outlines, routes, checkpoints, place labels.
      const firstSymbol = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
      map.addLayer(
        {
          id: "state-fill",
          type: "fill",
          source: "states",
          filter: ["in", ["get", "name"], ["literal", []]],
          paint: { "fill-color": "#2563eb", "fill-opacity": 0.05 },
        },
        firstSymbol,
      );
      map.addLayer(
        {
          id: "state-lines",
          type: "line",
          source: "states",
          layout: { "line-join": "round" },
          paint: {
            "line-color": "#475569",
            "line-opacity": 0.55,
            "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.7, 6, 1.2, 10, 2],
          },
        },
        firstSymbol,
      );
      map.addLayer(
        {
          id: "routes-base",
          type: "line",
          source: "routes",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-color": "#475569", "line-width": 5, "line-opacity": 0.45 },
        },
        firstSymbol,
      );
      map.addLayer({
        id: "route-casing",
        type: "line",
        source: "segments",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#0f172a", "line-width": 9 },
      });
      map.addLayer({
        id: "route-risk",
        type: "line",
        source: "segments",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 5 },
      });
      map.addLayer({
        id: "checkpoints",
        type: "circle",
        source: "checkpoints",
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["case", ["get", "selected"], 6, 3.5],
          "circle-opacity": ["case", ["get", "selected"], 1, 0.75],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": ["case", ["get", "selected"], 2, 1],
        },
      });
      setReady(true);
    });

    // Interactions
    const pointer = () => (map.getCanvas().style.cursor = "pointer");
    const unpointer = () => (map.getCanvas().style.cursor = "");
    for (const id of ["routes-base", "checkpoints"]) {
      map.on("mouseenter", id, pointer);
      map.on("mouseleave", id, unpointer);
    }
    map.on("click", "routes-base", (e: MapLayerMouseEvent) => {
      const hit = map.queryRenderedFeatures(e.point, { layers: ["checkpoints"] });
      if (!hit.length) live.current.onSelect(String(e.features?.[0]?.properties?.id));
    });
    map.on("click", "checkpoints", (e: MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties;
      if (!p) return;
      if (p.route !== undefined) live.current.onSelect(String(p.route));
      live.current.onFocus(Number(p.index));
    });
    map.on("mousemove", (e) => showHeatTooltip(e.lngLat, e.point));
    map.on("mouseout", () => tooltip.current && (tooltip.current.style.display = "none"));

    // Hover anywhere: the finest grid covering the point (trip corridor, else nationwide).
    function showHeatTooltip(ll: maplibregl.LngLat, pt: maplibregl.Point) {
      const el = tooltip.current;
      if (!el) return;
      const { plan, national, states, timeMs, showHeat, showNational } = live.current;
      const candidates: Corridor[] = [];
      if (plan && showHeat) candidates.push(plan.corridor);
      if (national && showNational) candidates.push(national);
      let hit: { grid: Corridor; cell: number; h: number } | null = null;
      for (const grid of candidates) {
        const cell = nearestCell(grid, ll.lng, ll.lat);
        const h = hourIndex(grid, timeMs);
        if (cell != null && h != null) {
          hit = { grid, cell, h };
          break;
        }
      }
      const water = map.queryRenderedFeatures(pt, { layers: [WATER_LAYER] }).length > 0;
      if (!hit || water) {
        el.style.display = "none";
        return;
      }
      const v = (layer: HeatLayer) => hit.grid.values[layer][hit.cell][hit.h];
      const risk = v("risk");
      const place = states ? stateAt(states, [ll.lng, ll.lat]) : null;
      el.innerHTML =
        `<div class="tt-head">${place ?? "Weather"}<span>${formatDateTime(new Date(timeMs))}</span></div>` +
        `<div class="tt-risk" style="background:${levelColor(risk)}">${risk == null ? "No forecast" : LEVELS[risk]}</div>` +
        `<div class="tt-grid"><span>Wind</span><b>${fmt(v("wind"), 0)} mph</b>` +
        `<span>Rain</span><b>${fmt(v("rain"), 2)} in/hr</b>` +
        `<span>Snow</span><b>${fmt(v("snow"), 2)} in/hr</b></div>`;
      el.style.display = "block";
      el.style.transform = `translate(${pt.x + 14}px, ${pt.y + 14}px)`;
    }

    return () => map.remove();
  }, []);

  // ---------------------------------------------------------------- derived data
  const routeData = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: "FeatureCollection",
      features: (plan?.routes ?? []).map((r) => ({
        type: "Feature",
        properties: { id: r.id },
        geometry: { type: "LineString", coordinates: r.geometry },
      })),
    }),
    [plan],
  );

  // Selected route split into stretches coloured by the checkpoint that covers them.
  const segmentData = useMemo<GeoJSON.FeatureCollection>(() => {
    const route = plan?.routes.find((r) => r.id === selected);
    const cps = analysis?.checkpoints[selected];
    if (!route || !cps) return EMPTY;
    return {
      type: "FeatureCollection",
      features: cps.map((cp) => ({
        type: "Feature",
        properties: { color: levelColor(cp.risk?.level) },
        geometry: {
          type: "LineString",
          coordinates: slice(route.geometry, route.vertex_miles, cp.covers_mi[0], cp.covers_mi[1]),
        },
      })),
    };
  }, [plan, analysis, selected]);

  const checkpointData = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!analysis) return EMPTY;
    const features: GeoJSON.Feature[] = [];
    // Unselected routes first so the selected route's checkpoints render on top.
    const ids = Object.keys(analysis.checkpoints).sort((a, b) => Number(a === selected) - Number(b === selected));
    for (const id of ids) {
      for (const cp of analysis.checkpoints[id]) {
        features.push({
          type: "Feature",
          properties: { route: id, index: cp.index, selected: id === selected, color: levelColor(cp.risk?.level) },
          geometry: { type: "Point", coordinates: [cp.lon, cp.lat] },
        });
      }
    }
    return { type: "FeatureCollection", features };
  }, [analysis, selected]);

  // ---------------------------------------------------------------- sync sources
  const source = (id: string) => mapRef.current?.getSource(id) as GeoJSONSource | undefined;

  // State outlines (loaded once) and a light tint on the states the selected route crosses.
  useEffect(() => {
    if (ready && states) source("states")?.setData(states.collection);
  }, [ready, states]);

  useEffect(() => {
    if (ready) mapRef.current?.setFilter("state-fill", ["in", ["get", "name"], ["literal", crossedStates]]);
  }, [ready, crossedStates]);

  // Weather rasters, rebuilt only when their grid changes (nationwide: on load or when the
  // load class changes; corridor: per plan). Both sit beneath the water layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    nationalRaster.current?.remove();
    // 4× finer than the 2° grid and masked to US states, so it stops cleanly at the
    // Canadian and Mexican borders (coasts are clipped by the water layer above it).
    nationalRaster.current = national?.points.length
      ? new WeatherRaster(map, "weather-national", national, {
          opacity: 0.7,
          beforeId: map.getLayer("weather-trip") ? "weather-trip" : WATER_LAYER,
          upsample: 4,
          mask: states ? (lon, lat) => stateAt(states, [lon, lat]) !== null : undefined,
        })
      : null;
    setRasterVersion((v) => v + 1);
  }, [ready, national, states]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    tripRaster.current?.remove();
    tripRaster.current = plan?.corridor.points.length
      ? new WeatherRaster(map, "weather-trip", plan.corridor, { opacity: 0.9, beforeId: WATER_LAYER, upsample: 2 })
      : null;
    setRasterVersion((v) => v + 1);
  }, [ready, plan]);

  // Slider / layer / toggles: repaint both rasters for the slider's absolute time. The blend
  // between forecast hours is stepped in 1/8 h, so playback repaints the GL map ~20 times a
  // second (still a continuous-looking morph) while the trucks move on every frame.
  const heatMs = Math.round(smoothMs / HEAT_STEP_MS) * HEAT_STEP_MS;
  useEffect(() => {
    if (!ready) return;
    const nat = nationalRaster.current;
    const trip = tripRaster.current;
    nat?.paint(heatLayer, hourPosition(nat.grid, heatMs), showNational);
    trip?.paint(heatLayer, hourPosition(trip.grid, heatMs), showHeat);
  }, [ready, heatMs, heatLayer, showHeat, showNational, rasterVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    source("routes")?.setData(routeData);
    markers.current.forEach((m) => m.remove());
    markers.current = [];
    labels.current = {};
    Object.values(trucks.current).forEach((m) => m.remove());
    trucks.current = {};
    popup.current.remove();
    if (!plan) return;

    const { origin, destination } = plan.request;
    markers.current.push(
      new maplibregl.Marker({ color: "#0f172a" }).setLngLat([origin.lon, origin.lat]).addTo(map),
      new maplibregl.Marker({ color: "#2563eb" }).setLngLat([destination.lon, destination.lat]).addTo(map),
    );
    for (const r of plan.routes) {
      const el = document.createElement("button");
      el.className = "route-label";
      el.textContent = r.id;
      labels.current[r.id] = el;
      el.onclick = (ev) => {
        ev.stopPropagation();
        live.current.onSelect(r.id);
      };
      const at = pointAt(r.geometry, r.vertex_miles, r.distance_mi * (ROUTE_LABEL_AT[r.id] ?? 0.5));
      markers.current.push(new maplibregl.Marker({ element: el }).setLngLat(at).addTo(map));

      const truck = document.createElement("div");
      truck.className = "truck";
      truck.innerHTML = `${TRUCK_SVG}<b></b>`;
      trucks.current[r.id] = new maplibregl.Marker({ element: truck })
        .setLngLat(r.geometry[0])
        .addTo(map);
    }

    const bounds = new maplibregl.LngLatBounds();
    plan.routes.forEach((r) => r.geometry.forEach((c) => bounds.extend(c)));
    map.fitBounds(bounds, { padding: { top: 60, bottom: 170, left: 60, right: 60 }, duration: 900 });
  }, [ready, plan, routeData]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    source("segments")?.setData(segmentData);
    source("checkpoints")?.setData(checkpointData);
    map.setPaintProperty("routes-base", "line-opacity", ["case", ["==", ["get", "id"], selected], 0, 0.45]);
    for (const [id, el] of Object.entries(labels.current)) {
      el.classList.toggle("on", id === selected);
      el.classList.toggle("best", id === analysis?.recommended);
    }
  }, [ready, plan, segmentData, checkpointData, selected, analysis]);

  // Trucks: where each one would be at the (smoothed) slider time, facing along the road and
  // tinted by the risk of the stretch it is on. Before departure it waits at the origin;
  // after arrival it parks at the destination. Runs every animation frame during playback.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !plan) return;
    const elapsed = (smoothMs - Date.parse(plan.request.departure)) / 1000;
    for (const r of plan.routes) {
      const m = trucks.current[r.id];
      if (!m) continue;
      const t = Math.min(Math.max(elapsed, 0), r.duration_s);
      const mile = measureAt(r.vertex_seconds, r.vertex_miles, t);
      const cp = analysis?.checkpoints[r.id]?.find((c) => mile >= c.covers_mi[0] && mile <= c.covers_mi[1]);
      const el = m.getElement();
      const on = r.id === selected;
      const state = elapsed < 0 ? "waiting" : elapsed > r.duration_s ? "arrived" : `mile ${mile.toFixed(0)}`;
      const pos = pointAt(r.geometry, r.vertex_seconds, t);
      // Heading in screen space (Mercator is conformal, so it holds at every zoom).
      const a = map.project(pointAt(r.geometry, r.vertex_miles, Math.max(0, mile - HEADING_SPAN_MI)));
      const b = map.project(pointAt(r.geometry, r.vertex_miles, Math.min(r.distance_mi, mile + HEADING_SPAN_MI)));
      const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      (el.querySelector(".rig") as SVGElement).style.transform = `rotate(${deg.toFixed(1)}deg)`;
      m.setLngLat(pos);
      el.classList.toggle("on", on);
      el.style.setProperty("--risk", levelColor(cp?.risk?.level));
      el.querySelector("b")!.textContent = on ? `${r.id} · ${state} · ${cp?.risk?.label ?? "No forecast"}` : r.id;
      el.title = `Route ${r.id}: ${state}`;
    }
  }, [ready, smoothMs, plan, analysis, selected]);

  // Focused checkpoint: popup + gentle pan.
  useEffect(() => {
    const map = mapRef.current;
    const cp = focused == null ? undefined : analysis?.checkpoints[selected]?.[focused];
    if (!ready || !map || !cp) {
      popup.current.remove();
      return;
    }
    popup.current.setLngLat([cp.lon, cp.lat]).setHTML(popupHtml(selected, cp)).addTo(map);
    if (!map.getBounds().contains([cp.lon, cp.lat])) map.easeTo({ center: [cp.lon, cp.lat], duration: 500 });
  }, [ready, focused, analysis, selected]);

  return (
    <div className="map-wrap">
      <div ref={container} className="map" />
      <div ref={tooltip} className="heat-tooltip" />
    </div>
  );
}

const fmt = (v: number | null, digits: number) => (v == null ? "–" : v.toFixed(digits));

function popupHtml(routeId: string, cp: Checkpoint): string {
  const w = cp.weather;
  const r = cp.risk;
  const head = `<div class="pop-head"><span class="pill" style="background:${levelColor(r?.level)}">${r?.label ?? "No forecast"}</span>
    <b>Route ${routeId} · mile ${cp.mile.toFixed(0)}</b></div>
    <div class="pop-eta">ETA ${formatDateTime(cp.eta)}</div>`;
  if (!w || !r) return head + `<p>No forecast available for this ETA.</p>`;
  const lv = (n: number) => `<i style="background:${levelColor(n)}"></i>`;
  return (
    head +
    `<table class="pop-table">
      <tr><td>${lv(r.wind_level)}Wind</td><td>${w.wind_mph.toFixed(0)} mph <small>gust ${w.gust_mph.toFixed(0)}</small></td></tr>
      <tr><td>${lv(r.rain_level)}Rain</td><td>${w.rain_in_hr.toFixed(2)} in/hr</td></tr>
      <tr><td>${lv(r.snow_level)}Snow</td><td>${w.snow_in_hr.toFixed(2)} in/hr</td></tr>
      ${w.temperature_f != null ? `<tr><td>Temp</td><td>${w.temperature_f}°F</td></tr>` : ""}
    </table>` +
    (r.drivers.length ? `<p class="pop-why">Driven by ${r.drivers.join(" + ")}</p>` : "") +
    (r.load_rule ? `<p class="pop-rule">⚖️ ${r.load_rule}</p>` : "")
  );
}
