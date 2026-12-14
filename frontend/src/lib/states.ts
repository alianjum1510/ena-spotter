import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";

export type StateFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, { name: string }>;

export interface StatesIndex {
  collection: GeoJSON.FeatureCollection;
  shapes: { name: string; bbox: [number, number, number, number]; polygons: number[][][][] }[];
}

/** US state boundaries (us-atlas, 1:10m), loaded on demand so they don't slow the first paint. */
export async function loadStates(): Promise<StatesIndex> {
  const topo = (await import("us-atlas/states-10m.json")).default as unknown as Topology<{
    states: GeometryCollection<{ name: string }>;
  }>;
  const collection = feature(topo, topo.objects.states) as GeoJSON.FeatureCollection;
  const shapes = (collection.features as StateFeature[]).map((f) => {
    const polygons =
      f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const poly of polygons)
      for (const [x, y] of poly[0]) {
        w = Math.min(w, x);
        e = Math.max(e, x);
        s = Math.min(s, y);
        n = Math.max(n, y);
      }
    return { name: f.properties.name, bbox: [w, s, e, n] as [number, number, number, number], polygons };
  });
  return { collection, shapes };
}

/** Even–odd ray casting; the first ring is the outline, later rings are holes. */
function inPolygon(x: number, y: number, rings: number[][][]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export function stateAt(index: StatesIndex, [x, y]: [number, number]): string | null {
  for (const s of index.shapes) {
    const [w, so, e, n] = s.bbox;
    if (x < w || x > e || y < so || y > n) continue;
    if (s.polygons.some((rings) => inPolygon(x, y, rings))) return s.name;
  }
  return null;
}

/** States a line passes through, in driving order. */
export function statesCrossed(index: StatesIndex, line: [number, number][]): string[] {
  const out: string[] = [];
  let last: string | null = null;
  for (const p of line) {
    const s = stateAt(index, p);
    if (s && s !== last) {
      if (!out.includes(s)) out.push(s);
      last = s;
    }
  }
  return out;
}

export const STATE_ABBR: Record<string, string> = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO",
  Connecticut: "CT", Delaware: "DE", "District of Columbia": "DC", Florida: "FL", Georgia: "GA",
  Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS",
  Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA",
  Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT",
  Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM",
  "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK",
  Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC",
  "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA",
  Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY",
  "Puerto Rico": "PR",
};

export const abbr = (name: string) => STATE_ABBR[name] ?? name;
