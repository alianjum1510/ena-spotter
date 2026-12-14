from datetime import UTC, datetime, timedelta

import pytest

from routing.services.corridor import WeatherGrid, choose_lattice
from routing.services.geo import cumulative_miles
from routing.services.routing import Route
from routing.services.weather import HourlySeries

T0 = datetime(2026, 1, 5, 0, tzinfo=UTC)


def line_route(lat0, lon0, lat1, lon1, n=100):
    coords = [(lat0 + (lat1 - lat0) * k / n, lon0 + (lon1 - lon0) * k / n) for k in range(n + 1)]
    cum = cumulative_miles(coords)
    return Route(coords, cum, [m / 55 * 3600 for m in cum], "test")


def flat_series(wind, rain=0.0, snow=0.0, hours=3):
    times = [T0 + timedelta(hours=h) for h in range(hours)]
    return HourlySeries(
        times,
        {
            "wind_speed_10m": [wind] * hours,
            "wind_gusts_10m": [wind + 10] * hours,
            "rain": [rain] * hours,
            "showers": [0.0] * hours,
            "snowfall": [snow] * hours,
            "temperature_2m": [30.0] * hours,
            "weather_code": [0] * hours,
        },
    )


@pytest.mark.parametrize(
    "route,max_cells",
    [
        (line_route(41.9, -87.6, 43.1, -89.4), 250),  # Chicago -> Madison, ~150 mi
        (line_route(41.9, -87.6, 39.7, -105.0), 250),  # Chicago -> Denver, ~1,000 mi
        (line_route(40.7, -74.0, 34.0, -118.2), 250),  # NYC -> LA, ~2,500 mi
    ],
)
def test_lattice_respects_call_budget(route, max_cells):
    deg, cells = choose_lattice([route], max_cells)
    assert len(cells) <= max_cells
    # Every route vertex has all four interpolation corners inside the corridor.
    for lat, lon in route.coords[::10]:
        i0, j0 = int(lat // deg), int(lon // deg)
        assert {(i0, j0), (i0 + 1, j0), (i0, j0 + 1), (i0 + 1, j0 + 1)} <= cells


def test_short_trip_gets_fine_grid():
    deg, _ = choose_lattice([line_route(41.9, -87.6, 43.1, -89.4)], 250)
    assert deg <= 0.15


def test_bilinear_interpolation_between_cells():
    deg = 1.0
    grid = WeatherGrid(
        deg,
        [(40, -100), (41, -100), (40, -99), (41, -99)],
        {
            (40, -100): flat_series(10),
            (41, -100): flat_series(30),
            (40, -99): flat_series(10),
            (41, -99): flat_series(30),
        },
        T0,
    )
    c = grid.conditions_at((40.25, -99.5), T0 + timedelta(minutes=30))
    assert c.wind_mph == pytest.approx(15)  # 10 + 0.25 * (30 - 10)


def test_missing_corners_are_dropped_not_zeroed():
    grid = WeatherGrid(1.0, [(40, -100)], {(40, -100): flat_series(20, rain=0.3)}, T0)
    c = grid.conditions_at((40.5, -99.5), T0)
    assert c.wind_mph == 20 and c.rain_in_hr == pytest.approx(0.3)


def test_heatmap_shape_and_risk():
    grid = WeatherGrid(1.0, [(40, -100)], {(40, -100): flat_series(50, hours=60)}, T0)
    hm = grid.heatmap(load_lb=35_000)
    assert hm["points"] == [[-100.0, 40.0]]
    assert len(hm["values"]["risk"][0]) == 49
    assert hm["values"]["risk"][0][0] == 4  # 50 mph + >30,000 lb -> No Travel
    assert hm["values"]["wind"][0][48] == 50
