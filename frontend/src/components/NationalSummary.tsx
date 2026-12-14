import { formatDateTime } from "../lib/format";
import { LEVELS, LEVEL_COLORS } from "../lib/risk";
import type { Corridor } from "../lib/types";

interface Props {
  national: Corridor;
  hour: number | null; // index into the national grid, null outside its window
  time: number;
  loadLb: number;
}

/** Share of the contiguous US at each risk level at the slider hour, for the current load. */
export function NationalSummary({ national, hour, time, loadLb }: Props) {
  if (hour == null) return null;
  const counts = [0, 0, 0, 0, 0];
  let known = 0;
  for (const row of national.values.risk) {
    const v = row[hour];
    if (v == null) continue;
    counts[v] += 1;
    known += 1;
  }
  if (!known) return null;
  const hazardous = counts[2] + counts[3] + counts[4];
  return (
    <div className="national-summary">
      <div className="ns-head">
        <b>US weather · {formatDateTime(new Date(time))}</b>
        <small>for a {Math.round(loadLb).toLocaleString()} lb load</small>
      </div>
      <div className="riskbar tall" role="img" aria-label="Share of the US at each risk level">
        {counts.map((c, i) =>
          c ? <span key={i} style={{ width: `${(c / known) * 100}%`, background: LEVEL_COLORS[i] }} title={`${LEVELS[i]}: ${c} areas`} /> : null,
        )}
      </div>
      <p className="ns-line">
        {hazardous
          ? `${Math.round((hazardous / known) * 100)}% of the country is High risk or worse at this hour.`
          : "No High-risk weather anywhere in the contiguous US at this hour."}
      </p>
    </div>
  );
}
