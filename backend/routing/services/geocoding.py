"""Place search: Photon (OSM, fast autocomplete) with Nominatim as fallback. No API keys."""

from __future__ import annotations

import logging

import requests
from django.conf import settings
from django.core.cache import cache

log = logging.getLogger(__name__)

CACHE_TTL_S = 24 * 3600
# Bias towards the continental US (the routing and weather coverage the app targets).
US_BIAS = {"lat": 39.5, "lon": -98.35}


def _label(props: dict) -> str:
    parts = [props.get("name")]
    for key in ("city", "county", "state"):
        v = props.get(key)
        if v and v not in parts:
            parts.append(v)
    if props.get("countrycode") and props["countrycode"] != "US":
        parts.append(props.get("country"))
    return ", ".join(p for p in parts if p)


def _photon(query: str, limit: int) -> list[dict]:
    resp = requests.get(
        settings.PHOTON_URL,
        params={"q": query, "limit": limit, "lang": "en", **US_BIAS},
        headers={"User-Agent": settings.HTTP_USER_AGENT},
        timeout=10,
    )
    resp.raise_for_status()
    out = []
    for f in resp.json().get("features", []):
        lon, lat = f["geometry"]["coordinates"]
        out.append({"label": _label(f["properties"]), "lat": lat, "lon": lon})
    return out


def _nominatim(query: str, limit: int) -> list[dict]:
    resp = requests.get(
        settings.NOMINATIM_URL,
        params={"q": query, "format": "json", "limit": limit},
        headers={"User-Agent": settings.HTTP_USER_AGENT},
        timeout=10,
    )
    resp.raise_for_status()
    return [
        {"label": r["display_name"], "lat": float(r["lat"]), "lon": float(r["lon"])}
        for r in resp.json()
    ]


def search(query: str, limit: int = 6) -> list[dict]:
    query = query.strip()
    key = f"geo:{limit}:{query.lower()}"
    if (hit := cache.get(key)) is not None:
        return hit
    results: list[dict] = []
    for provider in (_photon, _nominatim):
        try:
            results = provider(query, limit)
        except (requests.RequestException, KeyError, ValueError) as exc:
            log.warning("Geocoder %s failed: %s", provider.__name__, exc)
            continue
        if results:
            break
    # De-duplicate identical labels (Photon often returns a city and its boundary).
    seen, unique = set(), []
    for r in results:
        if r["label"] not in seen:
            seen.add(r["label"])
            unique.append(r)
    cache.set(key, unique, CACHE_TTL_S)
    return unique
