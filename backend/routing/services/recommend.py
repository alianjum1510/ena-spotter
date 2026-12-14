"""Route summaries and the recommendation, using the client's order of preference.

Ranking key, compared left to right:
    1. No Travel miles   (assumption: a No Travel stretch is strictly worse than Severe)
    2. Severe miles      (client rule 1)
    3. High miles        (client rule 2)
    4. Average risk      (client rule 3; distance-weighted 0–4 score, compared at 0.05 steps
                          so a negligible difference lets travel time decide)
    5. Travel time       (client rule 4)
Miles are compared at 0.1-mile resolution to avoid floating-point ties.
"""

from __future__ import annotations

from dataclasses import dataclass

from .risk import LEVEL_LABELS, Level

AVG_RISK_STEP = 0.05


@dataclass
class RouteSummary:
    route_id: str
    distance_mi: float
    duration_s: float
    miles_by_level: dict[Level, float]
    unknown_miles: float
    avg_risk: float
    max_level: Level

    def rank_key(self) -> tuple:
        return (
            round(self.miles_by_level[Level.NO_TRAVEL], 1),
            round(self.miles_by_level[Level.SEVERE], 1),
            round(self.miles_by_level[Level.HIGH], 1),
            round(self.avg_risk / AVG_RISK_STEP),
            round(self.duration_s),
        )

    def to_dict(self) -> dict:
        return {
            "route_id": self.route_id,
            "distance_mi": round(self.distance_mi, 1),
            "duration_s": round(self.duration_s),
            "miles_by_level": {
                LEVEL_LABELS[lv]: round(m, 1) for lv, m in self.miles_by_level.items()
            },
            "unknown_miles": round(self.unknown_miles, 1),
            "avg_risk": round(self.avg_risk, 2),
            "max_level": int(self.max_level),
            "max_label": self.max_level.label,
        }


def summarize(
    route_id: str,
    distance_mi: float,
    duration_s: float,
    segments: list[tuple[float, Level | None]],
) -> RouteSummary:
    """segments: (miles covered, level or None if no forecast) for each checkpoint."""
    by_level = {lv: 0.0 for lv in Level}
    unknown = 0.0
    weighted = 0.0
    for miles, level in segments:
        if level is None:
            unknown += miles
            continue
        by_level[level] += miles
        weighted += miles * int(level)
    known = sum(by_level.values())
    avg = weighted / known if known else 0.0
    present = [lv for lv in Level if by_level[lv] > 0]
    return RouteSummary(
        route_id,
        distance_mi,
        duration_s,
        by_level,
        unknown,
        avg,
        max(present) if present else Level.LOW,
    )


CRITERIA = (
    ("No Travel miles", lambda s: s.miles_by_level[Level.NO_TRAVEL], "mi"),
    ("Severe miles", lambda s: s.miles_by_level[Level.SEVERE], "mi"),
    ("High miles", lambda s: s.miles_by_level[Level.HIGH], "mi"),
    ("average risk", lambda s: s.avg_risk, ""),
    ("travel time", lambda s: s.duration_s, "s"),
)


def rank(summaries: list[RouteSummary]) -> tuple[list[str], str]:
    """Route ids best-first, plus a one-sentence reason for the winner."""
    ordered = sorted(summaries, key=lambda s: s.rank_key())
    if len(ordered) < 2:
        return [s.route_id for s in ordered], "Only one route was available."
    best, runner = ordered[0], ordered[1]
    bk, rk = best.rank_key(), runner.rank_key()
    for pos, (name, get, unit) in enumerate(CRITERIA):
        if bk[pos] != rk[pos]:
            reason = (
                f"Route {best.route_id} wins on {name}: "
                f"{_fmt(get(best), unit)} vs {_fmt(get(runner), unit)} on Route {runner.route_id}"
            )
            if pos > 0:
                reason += f" (tied on {', '.join(c[0] for c in CRITERIA[:pos])})"
            return [s.route_id for s in ordered], reason + "."
    return [
        s.route_id for s in ordered
    ], f"Routes {best.route_id} and {runner.route_id} tie on every criterion."


def _fmt(v: float, unit: str) -> str:
    if unit == "mi":
        return f"{v:.0f} mi" if v >= 10 else f"{v:.1f} mi"
    if unit == "s":
        h, m = divmod(round(v / 60), 60)
        return f"{h}h {m:02d}m"
    return f"{v:.2f}"
