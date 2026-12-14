import { bandIndex } from "./risk";
import type { Corridor, HeatLayer } from "./types";

/**
 * Weather grids are regular lat/lon lattices, so a heatmap is drawn as a small image that
 * MapLibre stretches over the map with GPU bilinear filtering. The image is `upsample`× finer
 * than the grid: each pixel blends its four surrounding cells in *value* space (band index),
 * then takes its colour from the risk ramp. Optionally a mask (e.g. "inside the US") hides
 * pixels, which gives clean edges at land borders. The colour is the actual value, not point
 * density as in a classic heatmap.
 */
export interface RasterLayout {
  width: number;
  height: number;
  /** per pixel: the 4 surrounding cell indices (-1 if absent) and their bilinear weights */
  corners: Int32Array; // length width*height*4
  weights: Float32Array; // length width*height*4
  visible: Uint8Array; // per pixel: 1 if painted (inside mask), else 0
  /** image corners for a MapLibre image/canvas source: TL, TR, BR, BL as [lon, lat] */
  coordinates: [[number, number], [number, number], [number, number], [number, number]];
}

export function rasterLayout(
  c: Corridor,
  upsample = 1,
  mask?: (lon: number, lat: number) => boolean,
): RasterLayout {
  const deg = c.cell_deg;
  const index = new Map<string, number>();
  let [iMin, iMax, jMin, jMax] = [Infinity, -Infinity, Infinity, -Infinity];
  c.points.forEach(([lon, lat], k) => {
    const i = Math.round(lat / deg);
    const j = Math.round(lon / deg);
    index.set(`${i},${j}`, k);
    [iMin, iMax, jMin, jMax] = [Math.min(iMin, i), Math.max(iMax, i), Math.min(jMin, j), Math.max(jMax, j)];
  });
  const width = (jMax - jMin + 1) * upsample;
  const height = (iMax - iMin + 1) * upsample;
  const west = (jMin - 0.5) * deg;
  const east = (jMax + 0.5) * deg;
  const north = (iMax + 0.5) * deg;
  const south = (iMin - 0.5) * deg;
  const px = deg / upsample;

  const corners = new Int32Array(width * height * 4).fill(-1);
  const weights = new Float32Array(width * height * 4);
  const visible = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const lat = north - (y + 0.5) * px;
    for (let x = 0; x < width; x++) {
      const lon = west + (x + 0.5) * px;
      const p = y * width + x;
      const fi = lat / deg;
      const fj = lon / deg;
      const i0 = Math.floor(fi);
      const j0 = Math.floor(fj);
      const ti = fi - i0;
      const tj = fj - j0;
      const quad: [number, number, number][] = [
        [i0, j0, (1 - ti) * (1 - tj)],
        [i0 + 1, j0, ti * (1 - tj)],
        [i0, j0 + 1, (1 - ti) * tj],
        [i0 + 1, j0 + 1, ti * tj],
      ];
      let any = false;
      quad.forEach(([i, j, w], q) => {
        const k = index.get(`${i},${j}`);
        if (k !== undefined && w > 0) {
          corners[p * 4 + q] = k;
          weights[p * 4 + q] = w;
          any = true;
        }
      });
      visible[p] = any && (!mask || mask(lon, lat)) ? 1 : 0;
    }
  }
  return {
    width,
    height,
    corners,
    weights,
    visible,
    coordinates: [[west, north], [east, north], [east, south], [west, south]],
  };
}

/** RGBA stops on the 0–4 band index; Low is a faint tint so the coverage stays visible. */
const STOPS: [number, [number, number, number, number]][] = [
  [0, [22, 163, 74, 0.08]],
  [0.99, [22, 163, 74, 0.3]],
  [1, [234, 179, 8, 0.55]],
  [2, [249, 115, 22, 0.62]],
  [3, [220, 38, 38, 0.68]],
  [4, [126, 34, 206, 0.74]],
];

export function rampColor(x: number): [number, number, number, number] {
  if (x <= STOPS[0][0]) return STOPS[0][1];
  for (let s = 1; s < STOPS.length; s++) {
    const [x1, c1] = STOPS[s];
    if (x <= x1) {
      const [x0, c0] = STOPS[s - 1];
      const t = (x - x0) / (x1 - x0);
      return [0, 1, 2, 3].map((k) => c0[k] + t * (c1[k] - c0[k])) as [number, number, number, number];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

/**
 * Paint one layer into an RGBA buffer at a forecast hour. A fractional hour (e.g. 6.4)
 * blends the two neighbouring hours in band space, so playback morphs smoothly instead of
 * stepping once per hour.
 */
export function paintHour(
  out: Uint8ClampedArray,
  layout: RasterLayout,
  c: Corridor,
  layer: HeatLayer,
  hour: number,
): void {
  const rows = c.values[layer];
  const h0 = Math.max(0, Math.floor(hour));
  const h1 = Math.min(h0 + 1, c.hours - 1);
  const f = hour - h0;
  // Band index per cell for this time (NaN = no data), computed once, not per pixel.
  const cellBand = new Float32Array(rows.length);
  for (let k = 0; k < rows.length; k++) {
    const a = rows[k][h0];
    const b = f > 0 ? rows[k][h1] : a;
    const ba = a == null ? NaN : bandIndex(layer, a);
    const bb = b == null ? NaN : bandIndex(layer, b);
    cellBand[k] = Number.isNaN(ba) ? bb : Number.isNaN(bb) ? ba : ba + f * (bb - ba);
  }
  const n = layout.width * layout.height;
  for (let p = 0; p < n; p++) {
    const o = p * 4;
    // Empty pixels: transparent, but Low-green underneath so GPU filtering never blends to black.
    out[o] = 22;
    out[o + 1] = 163;
    out[o + 2] = 74;
    out[o + 3] = 0;
    if (!layout.visible[p]) continue;
    let sum = 0;
    let wsum = 0;
    for (let q = 0; q < 4; q++) {
      const k = layout.corners[o + q];
      if (k < 0) continue;
      const b = cellBand[k];
      if (Number.isNaN(b)) continue;
      const w = layout.weights[o + q];
      sum += w * b;
      wsum += w;
    }
    if (wsum === 0) continue;
    const [r, g, b, a] = rampColor(sum / wsum);
    out[o] = r;
    out[o + 1] = g;
    out[o + 2] = b;
    out[o + 3] = Math.round(a * 255);
  }
}
