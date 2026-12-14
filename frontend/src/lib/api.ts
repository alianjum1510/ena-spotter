import type { National, Place, Plan, PlanRequest } from "./types";

async function asJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorMessage(body) || `Request failed (${res.status})`);
  return body as T;
}

/** Flattens DRF validation errors ({field: [msg]}) into one readable line. */
function errorMessage(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const obj = body as Record<string, unknown>;
  if (typeof obj.detail === "string") return obj.detail;
  return Object.entries(obj)
    .map(([k, v]) => `${k === "non_field_errors" ? "" : k + ": "}${flatten(v)}`)
    .join(" · ");
}

function flatten(v: unknown): string {
  if (Array.isArray(v)) return v.map(flatten).join(", ");
  if (v && typeof v === "object") return Object.values(v).map(flatten).join(", ");
  return String(v);
}

export async function searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]> {
  const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`, { signal });
  return (await asJson<{ results: Place[] }>(res)).results;
}

export async function fetchNational(signal?: AbortSignal): Promise<National> {
  return asJson<National>(await fetch("/api/weather/national", { signal }));
}

export async function planTrip(req: PlanRequest, signal?: AbortSignal): Promise<Plan> {
  const res = await fetch("/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });
  return asJson<Plan>(res);
}
