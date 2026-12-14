from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest
from django.core.cache import cache

from routing.services import national
from routing.services.weather import HourlySeries

NOW = datetime(2026, 1, 5, 10, 25, tzinfo=UTC)


def fake_fetch(points, start, end):
    """Wind = 40 mph in the first cell, 50 mph elsewhere; dry."""
    hours = int((end - start).total_seconds() // 3600) + 1
    times = [start + timedelta(hours=h) for h in range(hours)]
    out = []
    for k, _ in enumerate(points):
        wind = 40.0 if k == 0 else 50.0
        out.append(
            HourlySeries(
                times,
                {
                    "wind_speed_10m": [wind] * hours,
                    "wind_gusts_10m": [wind] * hours,
                    "rain": [0.0] * hours,
                    "showers": [0.0] * hours,
                    "snowfall": [0.0] * hours,
                    "temperature_2m": [30.0] * hours,
                    "weather_code": [0] * hours,
                },
            )
        )
    return out


@pytest.fixture(autouse=True)
def clear_cache():
    cache.clear()
    yield
    cache.clear()


def test_land_cells_cover_conus_only():
    deg, cells = national.land_cells()
    assert deg == 2.0
    assert 200 < len(cells) < 320
    lats = [i * deg for i, _ in cells]
    lons = [j * deg for _, j in cells]
    assert min(lats) >= 23 and max(lats) <= 50
    assert min(lons) >= -126 and max(lons) <= -66


@patch("routing.services.national.fetch_hourly", side_effect=fake_fetch)
def test_risk_per_load_class(mock_fetch):
    data = national.national_overview(NOW)
    assert data["start"] == "2026-01-05T10:00:00+00:00"
    assert len(data["values"]["wind"][0]) == national.HOURS
    r = data["risk_by_load"]
    # 40 mph (High band): only >40,000 lb is upgraded to Severe.
    assert (r["light"][0][0], r["medium"][0][0], r["heavy"][0][0]) == (2, 2, 3)
    # 50 mph (Severe band): >30,000 lb is upgraded to No Travel.
    assert (r["light"][1][0], r["medium"][1][0], r["heavy"][1][0]) == (3, 4, 4)


@patch("routing.services.national.fetch_hourly", side_effect=fake_fetch)
def test_cached_for_90_minutes(mock_fetch):
    national.national_overview(NOW)
    national.national_overview(NOW + timedelta(minutes=80))
    assert mock_fetch.call_count == 1
    national.national_overview(NOW + timedelta(minutes=100))
    assert mock_fetch.call_count == 2


def test_serves_stale_copy_when_refresh_fails():
    with patch("routing.services.national.fetch_hourly", side_effect=fake_fetch):
        first = national.national_overview(NOW)
    with patch("routing.services.national.fetch_hourly", side_effect=RuntimeError("down")):
        again = national.national_overview(NOW + timedelta(hours=2))
    assert again == first
