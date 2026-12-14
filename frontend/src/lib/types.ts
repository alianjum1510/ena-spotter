// Mirrors the JSON returned by POST /api/plan (backend/routing/services/planner.py).

export interface Place {
  lat: number;
  lon: number;
  label: string;
}

export interface Weather {
  time: string;
  wind_mph: number;
  gust_mph: number;
  rain_in_hr: number;
  snow_in_hr: number;
  temperature_f: number | null;
  weather_code: number | null;
}

export interface Risk {
  level: number; // 0 Low … 4 No Travel
  label: string;
  wind_level: number;
  rain_level: number;
  snow_level: number;
  drivers: string[];
  load_rule: string | null;
}

export interface Checkpoint {
  index: number;
  mile: number;
  lat: number;
  lon: number;
  eta: string;
  covers_mi: [number, number];
  weather: Weather | null;
  risk: Risk | null;
}

export interface RouteSummary {
  route_id: string;
  distance_mi: number;
  duration_s: number;
  miles_by_level: Record<string, number>;
  unknown_miles: number;
  avg_risk: number;
  max_level: number;
  max_label: string;
}

export interface RouteInfo {
  id: string;
  provider: string;
  via: string;
  roads: string[];
  distance_mi: number;
  duration_s: number;
  arrival: string;
  geometry: [number, number][]; // [lon, lat]
  vertex_seconds: number[];
  vertex_miles: number[];
}

export interface Analysis {
  checkpoints: Record<string, Checkpoint[]>;
  summaries: Record<string, RouteSummary>;
  ranking: string[];
  recommended: string;
  reason: string;
}

export type HeatLayer = "risk" | "wind" | "rain" | "snow";

export interface Corridor {
  start: string;
  hours: number;
  cell_deg: number; // lattice spacing in degrees
  step_mi: number;
  points: [number, number][]; // [lon, lat]
  values: Record<HeatLayer, (number | null)[][]>; // [point][hour]
}

/** GET /api/weather/national: coarse CONUS grid, hourly from the current hour. */
export interface National {
  start: string;
  fetched_at: string;
  hours: number;
  cell_deg: number;
  step_mi: number;
  points: [number, number][];
  values: Record<Exclude<HeatLayer, "risk">, (number | null)[][]>;
  risk_by_load: Record<LoadClass, (number | null)[][]>;
}

export type LoadClass = "light" | "medium" | "heavy";

export interface Plan {
  request: { origin: Place; destination: Place; departure: string; load_lb: number };
  generated_at: string;
  intervals: number[];
  routes: RouteInfo[];
  analyses: Record<string, Analysis>;
  corridor: Corridor;
  warnings: string[];
}

export interface PlanRequest {
  origin: Place;
  destination: Place;
  departure: string;
  load_lb: number;
}
