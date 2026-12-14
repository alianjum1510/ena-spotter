import { memo } from "react";
import { formatTime } from "../lib/format";
import { levelColor } from "../lib/risk";
import type { Checkpoint } from "../lib/types";

interface Props {
  checkpoints: Checkpoint[];
  focused: number | null;
  onFocus: (index: number) => void;
}

export const CheckpointTable = memo(function CheckpointTable({ checkpoints, focused, onFocus }: Props) {
  return (
    <div className="cp-table-wrap">
      <table className="cp-table">
        <thead>
          <tr>
            <th>Mile</th>
            <th>ETA</th>
            <th>Risk</th>
            <th title="Sustained wind (gust)">Wind</th>
            <th title="Rain in/hr">Rain</th>
            <th title="Snow in/hr">Snow</th>
          </tr>
        </thead>
        <tbody>
          {checkpoints.map((c) => (
            <tr key={c.index} className={focused === c.index ? "focused" : ""} onClick={() => onFocus(c.index)}>
              <td>{c.mile.toFixed(0)}</td>
              <td>{formatTime(c.eta)}</td>
              <td>
                <span className="pill" style={{ background: levelColor(c.risk?.level) }}>
                  {c.risk?.label ?? "n/a"}
                </span>
              </td>
              <td>
                {c.weather ? `${c.weather.wind_mph.toFixed(0)}` : "–"}
                {c.weather && <small> ({c.weather.gust_mph.toFixed(0)})</small>}
              </td>
              <td>{c.weather ? c.weather.rain_in_hr.toFixed(2) : "–"}</td>
              <td>{c.weather ? c.weather.snow_in_hr.toFixed(2) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
