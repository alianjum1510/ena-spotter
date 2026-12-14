"""Nationwide weather overview: a coarse CONUS land grid, hourly from now to +50 h.

Shown on the map before any trip is planned and underneath trip corridors. It is shared by
all visitors and cached for 90 minutes, so it costs about 270 Open-Meteo calls per refresh.
The cell list (`data/conus_cells.json`) is generated from us-atlas state outlines by
`frontend/scripts/make_land_cells.mjs`, so no calls are spent on ocean or Canada.

Risk depends on load only through the wind rules, which change at 30,000 lb and 40,000 lb.
Three load classes therefore cover every case; the frontend picks the class for the load
the user entered.
"""

from __future__ import annotations

import json
import threading
from datetime import UTC, datetime, timedelta
from functools import cache as memoize
from pathlib import Path

from django.core.cache import cache

from .risk import LOAD_NO_TRAVEL_LB, LOAD_SEVERE_LB, assess
from .weather import fetch_hourly, floor_hour

CELLS_FILE = Path(__file__).resolve().parent.parent / "data" / "conus_cells.json"
HOURS = 51  # 0…50: still a full 48 h ahead when the 90-minute cache is at its oldest
CACHE_KEY = "national:v1"
REFRESH_AFTER = timedelta(minutes=90)
CACHE_TTL_S = 3 * 3600  # keep a stale copy as a fallback if a refresh fails

# A representative load inside each class: ≤30k, 30k–40k, >40k lb.
LOAD_CLASSES = {
    "light": LOAD_NO_TRAVEL_LB,
    "medium": LOAD_SEVERE_LB,
    "heavy": LOAD_SEVERE_LB + 1,
}

_refresh_lock = threading.Lock()


@memoize
def land_cells() -> tuple[float, list[tuple[int, int]]]:
    data = json.loads(CELLS_FILE.read_text())
    return float(data["deg"]), [tuple(c) for c in data["cells"]]


def _is_fresh(hit: dict | None, now: datetime) -> bool:
    return bool(hit) and now - datetime.fromisoformat(hit["fetched_at"]) < REFRESH_AFTER


def national_overview(now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    hit = cache.get(CACHE_KEY)
    if _is_fresh(hit, now):
        return hit
    # One refresh at a time; concurrent visitors get the stale copy (or wait for the first).
    if not _refresh_lock.acquire(blocking=hit is None):
        return hit
    try:
        hit = cache.get(CACHE_KEY)
        if _is_fresh(hit, now):
            return hit
        try:
            fresh = {**_build(floor_hour(now)), "fetched_at": now.isoformat()}
        except Exception:
            if hit:
                return hit  # serve stale rather than fail
            raise
        cache.set(CACHE_KEY, fresh, CACHE_TTL_S)
        return fresh
    finally:
        _refresh_lock.release()


def _build(start: datetime) -> dict:
    deg, cells = land_cells()
    points = [(i * deg, j * deg) for i, j in cells]
    series = fetch_hourly(points, start, start + timedelta(hours=HOURS - 1))
    values: dict[str, list[list[float | None]]] = {"wind": [], "rain": [], "snow": []}
    risk: dict[str, list[list[int | None]]] = {k: [] for k in LOAD_CLASSES}
    for s in series:
        rows = {k: [] for k in values}
        risk_rows: dict[str, list[int | None]] = {k: [] for k in LOAD_CLASSES}
        for h in range(HOURS):
            c = s.at(start + timedelta(hours=h))
            if c is None:
                for k in rows:
                    rows[k].append(None)
                for k in risk_rows:
                    risk_rows[k].append(None)
                continue
            rows["wind"].append(round(c.wind_mph, 1))
            rows["rain"].append(round(c.rain_in_hr, 3))
            rows["snow"].append(round(c.snow_in_hr, 3))
            for cls, load in LOAD_CLASSES.items():
                risk_rows[cls].append(
                    int(assess(c.wind_mph, c.rain_in_hr, c.snow_in_hr, load).level)
                )
        for k in values:
            values[k].append(rows[k])
        for k in risk:
            risk[k].append(risk_rows[k])
    return {
        "start": start.isoformat(),
        "hours": HOURS,
        "cell_deg": deg,
        "step_mi": round(deg * 69.0, 1),
        "points": [[j * deg, i * deg] for i, j in cells],
        "values": values,
        "risk_by_load": risk,
        "load_classes": {
            "light": "≤30,000 lb",
            "medium": "30,001–40,000 lb",
            "heavy": ">40,000 lb",
        },
    }
