from datetime import UTC, datetime, timedelta

from routing.services.weather import HourlySeries

T0 = datetime(2026, 1, 5, 0, 0, tzinfo=UTC)


def series():
    times = [T0 + timedelta(hours=h) for h in range(4)]
    return HourlySeries(
        times,
        {
            "wind_speed_10m": [10, 20, 30, 40],
            "wind_gusts_10m": [15, 25, 35, 45],
            "rain": [0.0, 0.1, 0.2, 0.3],
            "showers": [0.0, 0.0, 0.05, 0.0],
            "snowfall": [0.0, 0.0, 0.0, 1.0],
            "temperature_2m": [30, 31, 32, 33],
            "weather_code": [0, 61, 63, 73],
        },
    )


def test_wind_uses_nearest_hour():
    c = series().at(T0 + timedelta(minutes=95))  # 01:35 -> nearest 02:00
    assert c.wind_mph == 30


def test_precip_uses_hour_ending_after_eta():
    c = series().at(T0 + timedelta(minutes=65))  # 01:05 -> interval ending 02:00
    assert c.rain_in_hr == 0.25  # rain + showers
    exact = series().at(T0 + timedelta(hours=1))
    assert exact.rain_in_hr == 0.1


def test_outside_forecast_is_none():
    assert series().at(T0 + timedelta(hours=10)) is None
