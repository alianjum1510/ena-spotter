import type { HeatLayer, LoadClass } from "./types";

export const LEVELS = ["Low", "Moderate", "High", "Severe", "No Travel"] as const;
export const LEVEL_COLORS = ["#16a34a", "#eab308", "#f97316", "#dc2626", "#7e22ce"];
export const UNKNOWN_COLOR = "#94a3b8";

export const levelColor = (level: number | null | undefined) =>
  level == null ? UNKNOWN_COLOR : LEVEL_COLORS[level];

/**
 * Band edges from the client's table: the value at which each level starts.
 * Index i is the start of level i+1 (Moderate, High, Severe, No Travel).
 */
export const BAND_EDGES: Record<Exclude<HeatLayer, "risk">, number[]> = {
  wind: [25, 35, 45, 55],
  rain: [0.1, 0.25, 0.5, 1.0],
  snow: [0.5, 1.0, 2.0, 3.0],
};

/**
 * Maps a raw value onto a continuous 0–4 "band index" so every heatmap layer shares the
 * risk colour scale: wind 25 mph → 1.0 (Moderate starts), 40 mph → 2.5, 55 mph → 4.
 */
export function bandIndex(layer: HeatLayer, value: number | null): number {
  if (value == null) return 0;
  if (layer === "risk") return value;
  const edges = BAND_EDGES[layer];
  if (value <= 0) return 0;
  if (value < edges[0]) return value / edges[0];
  for (let i = 1; i < edges.length; i++) {
    if (value < edges[i]) return i + (value - edges[i - 1]) / (edges[i] - edges[i - 1]);
  }
  return 4;
}

/** The national grid precomputes risk for the three load bands the load rules distinguish. */
export function loadClass(loadLb: number): LoadClass {
  if (loadLb > 40_000) return "heavy";
  if (loadLb > 30_000) return "medium";
  return "light";
}

export const LAYER_META: Record<HeatLayer, { label: string; unit: string; digits: number }> = {
  risk: { label: "Risk (load-aware)", unit: "", digits: 0 },
  wind: { label: "Wind", unit: "mph", digits: 0 },
  rain: { label: "Rain", unit: "in/hr", digits: 2 },
  snow: { label: "Snow", unit: "in/hr", digits: 2 },
};
