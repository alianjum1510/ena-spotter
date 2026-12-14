"""One weather grid per trip, shared by the checkpoints and the heatmap.

Why a grid: Open-Meteo's free tier counts every location as an API call (600/min,
10,000/day). Fetching each checkpoint separately (3 routes × 3 intervals) costs ~700 calls
per plan. Instead we fetch an hourly series for each cell of a regular lat/lon lattice
covering the trip corridor (≤ MAX_CELLS calls), then:

  * checkpoints read the grid by bilinear interpolation at their exact position and ETA, so
    sampling every 10/25/50 miles still varies smoothly along the road;
  * the heatmap shows the very same cells for hours 0–48, so what the slider shows is
    exactly what the risk scores were computed from.

The lattice is as fine as the call budget allows: 0.1° (~7 mi) for regional trips, up to
0.5° for coast-to-coast. Raise WEATHER_MAX_CELLS when using a paid or self-hosted
Open-Meteo for finer grids.
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass
from datetime import datetime, timedelta

from .geo import LatLon, haversine_mi, resample
from .risk import assess
from .routing import Route
from .weather import Conditions, HourlySeries, fetch_hourly, floor_hour

HEATMAP_HOURS = 49  # hour 0 … hour 48 after departure
MAX_CELLS = int(os.environ.get("WEATHER_MAX_CELLS", "250"))
CELL_SIZES_DEG = (0.1, 0.125, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1.0)
MIN_HALF_WIDTH_MI = 25.0

Cell = tuple[int, int]


def corridor_cells(routes: list[Route], deg: float) -> set[Cell]:
    """Lattice cells whose centre is within the corridor half-width of any route."""
    cell_mi = deg * 69.0
    half_width = max(MIN_HALF_WIDTH_MI, 1.6 * cell_mi)  # always covers interpolation corners
    cells: set[Cell] = set()
    reach_i = math.ceil(half_width / cell_mi) + 1
    for r in routes:
        for lat, lon in resample(r.coords, r.cum_miles, cell_mi / 2):
            ci, cj = round(lat / deg), round(lon / deg)
            reach_j = math.ceil(reach_i / max(0.2, math.cos(math.radians(lat))))
            for i in range(ci - reach_i, ci + reach_i + 1):
                for j in range(cj - reach_j, cj + reach_j + 1):
                    if (i, j) in cells:
                        continue
                    if haversine_mi((lat, lon), (i * deg, j * deg)) <= half_width:
                        cells.add((i, j))
    return cells


def choose_lattice(routes: list[Route], max_cells: int = MAX_CELLS) -> tuple[float, set[Cell]]:
    """The finest cell size whose corridor fits in the call budget."""
    for deg in CELL_SIZES_DEG:
        cells = corridor_cells(routes, deg)
        if len(cells) <= max_cells:
            return deg, cells
    return deg, cells  # pathological (e.g. >3,000-mile trips): accept the coarsest


@dataclass
class WeatherGrid:
    deg: float
    cells: list[Cell]
    series: dict[Cell, HourlySeries]
    start: datetime  # hour 0 = departure, floored to the hour

    @classmethod
    def fetch(cls, routes: list[Route], departure: datetime) -> WeatherGrid:
        deg, cell_set = choose_lattice(routes)
        cells = sorted(cell_set)
        start = floor_hour(departure)
        longest_h = max(r.duration_s for r in routes) / 3600
        end = start + timedelta(hours=max(HEATMAP_HOURS - 1, math.ceil(longest_h) + 2))
        points = [(i * deg, j * deg) for i, j in cells]
        series = fetch_hourly(points, start, end)
        return cls(deg, cells, dict(zip(cells, series, strict=True)), start)

    def conditions_at(self, p: LatLon, t: datetime) -> Conditions | None:
        """Bilinear blend of the four surrounding cells at time t (missing corners dropped)."""
        fi, fj = p[0] / self.deg, p[1] / self.deg
        i0, j0 = math.floor(fi), math.floor(fj)
        ti, tj = fi - i0, fj - j0
        parts: list[tuple[float, Conditions]] = []
        for di, dj, w in (
            (0, 0, (1 - ti) * (1 - tj)),
            (1, 0, ti * (1 - tj)),
            (0, 1, (1 - ti) * tj),
            (1, 1, ti * tj),
        ):
            s = self.series.get((i0 + di, j0 + dj))
            c = s.at(t) if s else None
            if c is not None and w > 0:
                parts.append((w, c))
        if not parts:
            return None
        return blend(parts)

    def heatmap(self, load_lb: float) -> dict:
        """Compact arrays for the frontend: values[layer][cell][hour]."""
        names = ("risk", "wind", "rain", "snow")
        layers: dict[str, list[list[float | None]]] = {k: [] for k in names}
        for cell in self.cells:
            s = self.series[cell]
            row: dict[str, list[float | None]] = {k: [] for k in layers}
            for h in range(HEATMAP_HOURS):
                c = s.at(self.start + timedelta(hours=h))
                if c is None:
                    for k in row:
                        row[k].append(None)
                    continue
                level = assess(c.wind_mph, c.rain_in_hr, c.snow_in_hr, load_lb).level
                row["risk"].append(int(level))
                row["wind"].append(round(c.wind_mph, 1))
                row["rain"].append(round(c.rain_in_hr, 3))
                row["snow"].append(round(c.snow_in_hr, 3))
            for k in layers:
                layers[k].append(row[k])
        return {
            "start": self.start.isoformat(),
            "hours": HEATMAP_HOURS,
            "cell_deg": self.deg,
            "step_mi": round(self.deg * 69.0, 1),
            "points": [[round(j * self.deg, 4), round(i * self.deg, 4)] for i, j in self.cells],
            "values": layers,
        }


def blend(parts: list[tuple[float, Conditions]]) -> Conditions:
    """Weighted average of the numeric fields; time and weather code from the heaviest part."""
    total = sum(w for w, _ in parts)

    def avg(attr: str) -> float:
        return sum(w * getattr(c, attr) for w, c in parts) / total

    temps = [(w, c.temperature_f) for w, c in parts if c.temperature_f is not None]
    dominant = max(parts, key=lambda wc: wc[0])[1]
    return Conditions(
        time=dominant.time,
        wind_mph=avg("wind_mph"),
        gust_mph=avg("gust_mph"),
        rain_in_hr=avg("rain_in_hr"),
        snow_in_hr=avg("snow_in_hr"),
        temperature_f=(sum(w * v for w, v in temps) / sum(w for w, _ in temps)) if temps else None,
        weather_code=dominant.weather_code,
    )
