"""Weather risk classification: the client's threshold table and load rules, verbatim.

Band edges are read lower-inclusive, matching how the brief writes the ranges:

    Level         Low     Moderate    High        Severe      No Travel
    Wind (mph)    <25     25–34       35–44       45–54       >=55
    Rain (in/hr)  <0.10   0.10–0.25   0.25–0.50   0.50–1.00   >1.00
    Snow (in/hr)  <0.5    0.5–1.0     1.0–2.0     2.0–3.0     >3.0

For rain and snow, "No Travel" starts strictly above the top value (">1.00", ">3.0"),
so exactly 1.00 in/hr rain is still Severe. Shared edges such as 0.25 go to the higher band.

Load rules (applied to the wind band only):
    >=55 mph                  -> No Travel for any load (already the base band)
    45–54 mph and >30,000 lb  -> No Travel
    35–44 mph and >40,000 lb  -> Severe
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import IntEnum


class Level(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return LEVEL_LABELS[self]


LEVEL_LABELS = {
    Level.LOW: "Low",
    Level.MODERATE: "Moderate",
    Level.HIGH: "High",
    Level.SEVERE: "Severe",
    Level.NO_TRAVEL: "No Travel",
}

LOAD_NO_TRAVEL_LB = 30_000  # with Severe-band wind (45–54 mph)
LOAD_SEVERE_LB = 40_000  # with High-band wind (35–44 mph)


def wind_level(mph: float) -> Level:
    if mph >= 55:
        return Level.NO_TRAVEL
    if mph >= 45:
        return Level.SEVERE
    if mph >= 35:
        return Level.HIGH
    if mph >= 25:
        return Level.MODERATE
    return Level.LOW


def rain_level(in_per_hr: float) -> Level:
    if in_per_hr > 1.00:
        return Level.NO_TRAVEL
    if in_per_hr >= 0.50:
        return Level.SEVERE
    if in_per_hr >= 0.25:
        return Level.HIGH
    if in_per_hr >= 0.10:
        return Level.MODERATE
    return Level.LOW


def snow_level(in_per_hr: float) -> Level:
    if in_per_hr > 3.0:
        return Level.NO_TRAVEL
    if in_per_hr >= 2.0:
        return Level.SEVERE
    if in_per_hr >= 1.0:
        return Level.HIGH
    if in_per_hr >= 0.5:
        return Level.MODERATE
    return Level.LOW


def load_adjusted_wind_level(mph: float, load_lb: float) -> tuple[Level, str | None]:
    """Wind band after the load rules. Returns (level, rule text if a load rule fired)."""
    base = wind_level(mph)
    if base == Level.SEVERE and load_lb > LOAD_NO_TRAVEL_LB:
        return Level.NO_TRAVEL, "45–54 mph wind with load >30,000 lb → No Travel"
    if base == Level.HIGH and load_lb > LOAD_SEVERE_LB:
        return Level.SEVERE, "35–44 mph wind with load >40,000 lb → Severe"
    return base, None


@dataclass(frozen=True)
class Assessment:
    level: Level
    wind: Level
    rain: Level
    snow: Level
    drivers: list[str] = field(default_factory=list)  # factors that set the final level
    load_rule: str | None = None

    def to_dict(self) -> dict:
        return {
            "level": int(self.level),
            "label": self.level.label,
            "wind_level": int(self.wind),
            "rain_level": int(self.rain),
            "snow_level": int(self.snow),
            "drivers": self.drivers,
            "load_rule": self.load_rule,
        }


def assess(wind_mph: float, rain_in_hr: float, snow_in_hr: float, load_lb: float) -> Assessment:
    """Overall checkpoint risk = worst of the (load-adjusted) wind, rain and snow bands."""
    wind, load_rule = load_adjusted_wind_level(wind_mph, load_lb)
    rain = rain_level(rain_in_hr)
    snow = snow_level(snow_in_hr)
    level = max(wind, rain, snow)
    drivers = (
        [name for name, lv in (("wind", wind), ("rain", rain), ("snow", snow)) if lv == level]
        if level > Level.LOW
        else []
    )
    return Assessment(level, wind, rain, snow, drivers, load_rule)
