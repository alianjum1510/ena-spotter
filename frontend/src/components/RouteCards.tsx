import { type CSSProperties, memo } from "react";
import { formatDateTime, formatDuration, formatMiles } from "../lib/format";
import { levelColor } from "../lib/risk";
import { abbr } from "../lib/states";
import type { Analysis, RouteInfo } from "../lib/types";
import { RiskBar } from "./RiskBar";

interface Props {
  routes: RouteInfo[];
  analysis: Analysis;
  selected: string;
  onSelect: (id: string) => void;
  crossed: Record<string, string[]>; // states per route, in driving order
}

// Memoised: playback re-renders the app every animation frame, and the cards don't depend on time.
export const RouteCards = memo(function RouteCards({ routes, analysis, selected, onSelect, crossed }: Props) {
  const byId = Object.fromEntries(routes.map((r) => [r.id, r]));
  return (
    <div className="route-cards">
      {analysis.ranking.map((id, rank) => {
        const r = byId[id];
        const s = analysis.summaries[id];
        const recommended = id === analysis.recommended;
        const m = s.miles_by_level;
        return (
          <button
            key={id}
            className={`route-card${selected === id ? " selected" : ""}${recommended ? " recommended" : ""}`}
            onClick={() => onSelect(id)}
            aria-pressed={selected === id}
            style={{ "--risk": levelColor(s.max_level) } as CSSProperties}
          >
            <div className="card-head">
              <span className="route-badge">{id}</span>
              <strong>{r.via}</strong>
              {recommended ? <em className="tag">Recommended</em> : <em className="rank">#{rank + 1}</em>}
            </div>
            <div className="stats">
              <span>{formatMiles(r.distance_mi)}</span>
              <span>{formatDuration(r.duration_s)}</span>
              <span>arrive {formatDateTime(r.arrival)}</span>
            </div>
            {crossed[id]?.length > 0 && (
              <div className="states-crossed" title={crossed[id].join(" → ")}>
                {crossed[id].map(abbr).join(" → ")}
              </div>
            )}
            <RiskBar summary={s} />
            <div className="stats small">
              <span>
                Worst: <b style={{ color: levelColor(s.max_level) }}>{s.max_label}</b>
              </span>
              <span>Severe {m["Severe"].toFixed(0)} mi</span>
              <span>High {m["High"].toFixed(0)} mi</span>
              <span>Avg {s.avg_risk.toFixed(2)}</span>
              {m["No Travel"] > 0 && <span className="danger">No Travel {m["No Travel"].toFixed(0)} mi</span>}
            </div>
          </button>
        );
      })}
    </div>
  );
});
