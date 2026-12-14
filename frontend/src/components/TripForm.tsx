import { useState } from "react";
import { toLocalInputValue } from "../lib/format";
import type { Place, PlanRequest } from "../lib/types";
import { PlaceInput } from "./PlaceInput";

const DEFAULT_ORIGIN: Place = { label: "Chicago, Illinois", lat: 41.8755, lon: -87.6244 };
const DEFAULT_DEST: Place = { label: "Denver, Colorado", lat: 39.7392, lon: -104.9849 };
const LOAD_PRESETS = [20_000, 35_000, 45_000];

function nextHour(): Date {
  const d = new Date();
  d.setHours(d.getHours() + 1, 0, 0, 0);
  return d;
}

export const DEFAULT_LOAD_LB = 38_000;

interface Props {
  loading: boolean;
  onSubmit: (req: PlanRequest) => void;
  onLoadChange?: (loadLb: number) => void; // live, so the nationwide risk map follows the load
}

export function TripForm({ loading, onSubmit, onLoadChange }: Props) {
  const [origin, setOrigin] = useState<Place | null>(DEFAULT_ORIGIN);
  const [dest, setDest] = useState<Place | null>(DEFAULT_DEST);
  const [departure, setDeparture] = useState(toLocalInputValue(nextHour()));
  const [load, setLoadText] = useState(String(DEFAULT_LOAD_LB));
  const setLoad = (v: string) => {
    setLoadText(v);
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) onLoadChange?.(n);
  };

  const loadLb = Number(load);
  const valid = origin && dest && departure && Number.isFinite(loadLb) && loadLb >= 0;

  return (
    <form
      className="trip-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onSubmit({
          origin,
          destination: dest,
          departure: new Date(departure).toISOString(),
          load_lb: loadLb,
        });
      }}
    >
      <PlaceInput label="Origin" value={origin} onChange={setOrigin} />
      <PlaceInput label="Destination" value={dest} onChange={setDest} />
      <div className="row">
        <label className="field">
          <span>Departure</span>
          <input
            type="datetime-local"
            value={departure}
            min={toLocalInputValue(new Date())}
            onChange={(e) => setDeparture(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Load weight (lb)</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={80000}
            step={500}
            value={load}
            onChange={(e) => setLoad(e.target.value)}
            required
          />
        </label>
      </div>
      <div className="presets" aria-label="Load presets">
        {LOAD_PRESETS.map((p) => (
          <button type="button" key={p} className={loadLb === p ? "chip on" : "chip"} onClick={() => setLoad(String(p))}>
            {p.toLocaleString()} lb
          </button>
        ))}
      </div>
      <button className="primary" type="submit" disabled={!valid || loading}>
        {loading ? "Planning…" : "Plan routes"}
      </button>
      {(!origin || !dest) && <p className="hint">Pick origin and destination from the suggestions.</p>}
    </form>
  );
}
