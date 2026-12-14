"""Hourly forecasts from Open-Meteo (free, no key), in mph and inches, on UTC hours.

Units and meaning (Open-Meteo hourly fields):
  wind_speed_10m   sustained wind at 10 m, instantaneous at the hour   -> used for the wind band
  wind_gusts_10m   max gust in the preceding hour                      -> shown, not classified
  rain + showers   liquid precipitation of the preceding hour (in)     -> rain rate in/hr
  snowfall         snowfall depth of the preceding hour (in)           -> snow rate in/hr

Picking the hour for an ETA t:
  - wind is instantaneous, so we take the nearest hour;
  - precipitation at hour H covers (H-1h, H], so we take the first hour H >= t.
"""

from __future__ import annotations

import hashlib
import logging
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime

import requests
from django.conf import settings
from django.core.cache import cache

from .geo import LatLon

log = logging.getLogger(__name__)

HOURLY_FIELDS = (
    "wind_speed_10m",
    "wind_gusts_10m",
    "rain",
    "showers",
    "snowfall",
    "temperature_2m",
    "weather_code",
)
BATCH_SIZE = 100  # locations per Open-Meteo request
CACHE_TTL_S = 30 * 60
MAX_WORKERS = 2
# Open-Meteo's free tier rejects bursts of concurrent requests (HTTP 429), so all requests
# from this process share one small concurrency limit and back off on 429.
_IN_FLIGHT = threading.BoundedSemaphore(1)
RETRY_DELAYS_S = (1.0, 2.0, 4.0)


class WeatherError(Exception):
    pass


@dataclass(frozen=True)
class Conditions:
    time: datetime
    wind_mph: float
    gust_mph: float
    rain_in_hr: float
    snow_in_hr: float
    temperature_f: float | None
    weather_code: int | None

    def to_dict(self) -> dict:
        return {
            "time": self.time.isoformat(),
            "wind_mph": round(self.wind_mph, 1),
            "gust_mph": round(self.gust_mph, 1),
            "rain_in_hr": round(self.rain_in_hr, 3),
            "snow_in_hr": round(self.snow_in_hr, 3),
            "temperature_f": None if self.temperature_f is None else round(self.temperature_f),
            "weather_code": self.weather_code,
        }


@dataclass
class HourlySeries:
    """One location's forecast. times[i] is a UTC hour; values are lists aligned with times."""

    times: list[datetime]
    values: dict[str, list[float | None]]

    def _idx_nearest(self, t: datetime) -> int | None:
        if not self.times:
            return None
        i = round((t - self.times[0]).total_seconds() / 3600)
        return i if 0 <= i < len(self.times) else None

    def _idx_ceil(self, t: datetime) -> int | None:
        if not self.times:
            return None
        i = math.ceil((t - self.times[0]).total_seconds() / 3600 - 1e-9)
        return i if 0 <= i < len(self.times) else None

    def _get(self, name: str, i: int | None) -> float | None:
        if i is None:
            return None
        return self.values.get(name, [None] * len(self.times))[i]

    def at(self, t: datetime) -> Conditions | None:
        """Conditions the truck meets at time t, or None if t is outside the forecast."""
        iw, ip = self._idx_nearest(t), self._idx_ceil(t)
        wind = self._get("wind_speed_10m", iw)
        rain, showers = self._get("rain", ip), self._get("showers", ip)
        snow = self._get("snowfall", ip)
        if wind is None or (rain is None and showers is None) or snow is None:
            return None
        return Conditions(
            time=self.times[iw] if iw is not None else t,
            wind_mph=wind,
            gust_mph=self._get("wind_gusts_10m", iw) or wind,
            rain_in_hr=(rain or 0.0) + (showers or 0.0),
            snow_in_hr=snow,
            temperature_f=self._get("temperature_2m", iw),
            weather_code=_int_or_none(self._get("weather_code", iw)),
        )

    def hour(self, i: int) -> Conditions | None:
        """Conditions at hour index i (used by the corridor heatmap)."""
        if not 0 <= i < len(self.times):
            return None
        return self.at(self.times[i])


def _int_or_none(v: float | None) -> int | None:
    return None if v is None else int(v)


def floor_hour(t: datetime) -> datetime:
    return t.astimezone(UTC).replace(minute=0, second=0, microsecond=0)


def _cache_key(batch: list[LatLon], start: datetime, end: datetime) -> str:
    raw = f"{start:%Y%m%d%H}-{end:%Y%m%d%H}-" + ";".join(f"{a:.2f},{b:.2f}" for a, b in batch)
    return "wx:" + hashlib.sha1(raw.encode()).hexdigest()


def _fetch_batch(batch: list[LatLon], start: datetime, end: datetime) -> list[HourlySeries]:
    key = _cache_key(batch, start, end)
    cached = cache.get(key)
    if cached is not None:
        return cached
    params = {
        "latitude": ",".join(f"{lat:.4f}" for lat, _ in batch),
        "longitude": ",".join(f"{lon:.4f}" for _, lon in batch),
        "hourly": ",".join(HOURLY_FIELDS),
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "temperature_unit": "fahrenheit",
        "timezone": "GMT",
        "start_hour": start.strftime("%Y-%m-%dT%H:%M"),
        "end_hour": end.strftime("%Y-%m-%dT%H:%M"),
    }
    resp = _get_with_backoff(params)
    if resp.status_code != 200:
        raise WeatherError(f"Open-Meteo {resp.status_code}: {resp.text[:200]}")
    payload = resp.json()
    items = payload if isinstance(payload, list) else [payload]
    series = [_parse(item) for item in items]
    if len(series) != len(batch):
        raise WeatherError("Open-Meteo returned an unexpected number of locations")
    cache.set(key, series, CACHE_TTL_S)
    return series


def _get_with_backoff(params: dict) -> requests.Response:
    for attempt in range(len(RETRY_DELAYS_S) + 1):
        try:
            with _IN_FLIGHT:
                resp = requests.get(
                    settings.OPEN_METEO_URL,
                    params=params,
                    timeout=settings.HTTP_TIMEOUT_S,
                    headers={"User-Agent": settings.HTTP_USER_AGENT},
                )
        except requests.RequestException as exc:
            raise WeatherError(f"Weather service unreachable: {exc}") from exc
        if resp.status_code != 429 or attempt == len(RETRY_DELAYS_S):
            return resp
        log.info("Open-Meteo 429, retrying in %.0fs", RETRY_DELAYS_S[attempt])
        time.sleep(RETRY_DELAYS_S[attempt])
    return resp


def _parse(item: dict) -> HourlySeries:
    hourly = item.get("hourly", {})
    units = item.get("hourly_units", {})
    times = [datetime.fromisoformat(t).replace(tzinfo=UTC) for t in hourly.get("time", [])]
    values = {name: hourly.get(name, [None] * len(times)) for name in HOURLY_FIELDS}
    # Defensive unit check: snowfall should be inches with precipitation_unit=inch.
    if units.get("snowfall") == "cm":
        values["snowfall"] = [None if v is None else v / 2.54 for v in values["snowfall"]]
    return HourlySeries(times, values)


def fetch_hourly(points: list[LatLon], start: datetime, end: datetime) -> list[HourlySeries]:
    """Hourly series for each point between start and end (inclusive, UTC hours)."""
    start, end = floor_hour(start), floor_hour(end)
    batches = [points[i : i + BATCH_SIZE] for i in range(0, len(points), BATCH_SIZE)]
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        results = list(pool.map(lambda b: _fetch_batch(b, start, end), batches))
    return [s for batch in results for s in batch]
