import { useEffect, useRef } from "react";
import { formatDateTime } from "../lib/format";
import { LAYER_META, LEVELS, LEVEL_COLORS } from "../lib/risk";
import type { HeatLayer } from "../lib/types";

interface Props {
  start: string; // ISO time of slider hour 0
  departure: string | null; // set once a trip is planned
  hours: number; // 49 → slider 0…48
  hour: number;
  onHour: (h: number) => void;
  layer: HeatLayer;
  onLayer: (l: HeatLayer) => void;
  showTrip: boolean | null; // null: no trip planned yet
  onShowTrip: (v: boolean) => void;
  showNational: boolean | null; // null: nationwide data unavailable
  onShowNational: (v: boolean) => void;
  playing: boolean;
  onPlaying: (v: boolean) => void;
}

const LEGEND_TICKS: Record<HeatLayer, string[]> = {
  risk: [...LEVELS],
  wind: ["<25", "25", "35", "45", "≥55 mph"],
  rain: ["<0.1", "0.1", "0.25", "0.5", ">1 in/hr"],
  snow: ["<0.5", "0.5", "1", "2", ">3 in/hr"],
};

const PLAY_HOURS_PER_SECOND = 2.5;

/** "+7h", "+7h 30m": the slider moves continuously, so show minutes when not on the hour. */
function formatOffset(hour: number): string {
  const total = Math.round(hour * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `+${h}h ${String(m).padStart(2, "0")}m` : `+${h}h`;
}

export function HeatmapControls(p: Props) {
  const { hours, hour, onHour, playing, onPlaying } = p;
  const time = new Date(Date.parse(p.start) + hour * 3600_000);
  const sinceDeparture = p.departure ? Math.round((time.getTime() - Date.parse(p.departure)) / 3600_000) : null;
  const max = hours - 1;

  // Playback runs on animation frames in continuous time (2.5 forecast hours a second), so
  // trucks glide and the heatmap morphs between hours instead of stepping. Stops at the end.
  const hourRef = useRef(hour);
  hourRef.current = hour;
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    let last = 0;
    const frame = (now: number) => {
      const dt = last ? Math.min(now - last, 100) / 1000 : 0; // clamp after a background tab
      last = now;
      const next = Math.min(max, hourRef.current + dt * PLAY_HOURS_PER_SECOND);
      onHour(next);
      if (next >= max) onPlaying(false);
      else id = requestAnimationFrame(frame);
    };
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, [playing, max, onHour, onPlaying]);

  const nudge = (delta: number) => {
    onPlaying(false);
    onHour(Math.min(max, Math.max(0, Math.round(hourRef.current) + delta)));
  };

  return (
    <div className="heat-controls">
      <div className="heat-row">
        <button
          className="icon"
          aria-label={playing ? "Pause" : "Play forecast"}
          onClick={() => {
            if (!playing && hour >= max) onHour(0);
            onPlaying(!playing);
          }}
        >
          {playing ? "❚❚" : "▶"}
        </button>
        <input
          type="range"
          min={0}
          max={max}
          step="any"
          value={hour}
          aria-label="Forecast hour"
          aria-valuetext={`${Math.floor(hour)} hours ${Math.round((hour % 1) * 60)} minutes`}
          onChange={(e) => {
            onPlaying(false);
            onHour(Number(e.target.value));
          }}
          onKeyDown={(e) => {
            // Arrow keys step whole hours; the slider itself is continuous.
            const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
            if (d) {
              e.preventDefault();
              nudge(d);
            }
          }}
        />
        <div className="heat-time">
          <b>{formatOffset(hour)}</b>
          <span>{formatDateTime(time)}</span>
          <small>
            {sinceDeparture == null
              ? "from now"
              : sinceDeparture >= 0
                ? `${sinceDeparture}h after departure`
                : `${-sinceDeparture}h before departure`}
          </small>
        </div>
      </div>
      <div className="heat-row">
        {p.showNational != null && (
          <label className="toggle">
            <input type="checkbox" checked={p.showNational} onChange={(e) => p.onShowNational(e.target.checked)} />{" "}
            Nationwide
          </label>
        )}
        {p.showTrip != null && (
          <label className="toggle">
            <input type="checkbox" checked={p.showTrip} onChange={(e) => p.onShowTrip(e.target.checked)} /> Trip
            corridor
          </label>
        )}
        <div className="segmented" role="radiogroup" aria-label="Heatmap layer">
          {(Object.keys(LAYER_META) as HeatLayer[]).map((l) => (
            <button
              key={l}
              role="radio"
              aria-checked={p.layer === l}
              className={p.layer === l ? "on" : ""}
              onClick={() => p.onLayer(l)}
            >
              {LAYER_META[l].label}
            </button>
          ))}
        </div>
        <div className="legend" aria-label="Legend">
          {LEGEND_TICKS[p.layer].map((t, i) => (
            <span key={t}>
              <i style={{ background: LEVEL_COLORS[i] }} />
              {t}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
