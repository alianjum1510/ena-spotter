import { LEVELS, LEVEL_COLORS, UNKNOWN_COLOR } from "../lib/risk";
import type { RouteSummary } from "../lib/types";

/** Stacked bar: share of route miles at each risk level. */
export function RiskBar({ summary }: { summary: RouteSummary }) {
  const total = summary.distance_mi || 1;
  const parts: { label: string; color: string; miles: number }[] = LEVELS.map((label, i) => ({
    label,
    color: LEVEL_COLORS[i],
    miles: summary.miles_by_level[label] ?? 0,
  }));
  if (summary.unknown_miles > 0) parts.push({ label: "No forecast", color: UNKNOWN_COLOR, miles: summary.unknown_miles });
  return (
    <div className="riskbar" role="img" aria-label={parts.map((p) => `${p.label} ${p.miles} mi`).join(", ")}>
      {parts
        .filter((p) => p.miles > 0)
        .map((p) => (
          <span
            key={p.label}
            style={{ width: `${(p.miles / total) * 100}%`, background: p.color }}
            title={`${p.label}: ${p.miles.toFixed(1)} mi`}
          />
        ))}
    </div>
  );
}
