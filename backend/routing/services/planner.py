"""Orchestrates one trip plan: routes → checkpoints → weather at ETA → risk → ranking."""

from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from django.core.cache import cache

from .corridor import WeatherGrid
from .geo import LatLon, simplify_indices
from .recommend import rank, summarize
from .risk import Level, assess
from .routing import Route, get_routes
from .sampling import INTERVALS_MI, Checkpoint, build_checkpoints
from .weather import Conditions

log = logging.getLogger(__name__)

PLAN_CACHE_TTL_S = 15 * 60
GEOMETRY_TOLERANCE_DEG = 0.0004  # ~40 m; keeps the map payload small


@dataclass(frozen=True)
class TripRequest:
    origin: LatLon
    destination: LatLon
    origin_label: str
    destination_label: str
    departure: datetime
    load_lb: float


def plan_trip(req: TripRequest) -> dict:
    key = (
        "plan:"
        + hashlib.sha1(
            json.dumps(
                [req.origin, req.destination, req.departure.isoformat(), req.load_lb],
                default=str,
            ).encode()
        ).hexdigest()
    )
    if (hit := cache.get(key)) is not None:
        return hit
    result = _plan(req)
    cache.set(key, result, PLAN_CACHE_TTL_S)
    return result


def _plan(req: TripRequest) -> dict:
    routes = get_routes(req.origin, req.destination, req.load_lb)
    warnings: list[str] = []
    if len(routes) < 3:
        warnings.append(
            f"Only {len(routes)} distinct route(s) exist between these points; "
            "the road network offers no reasonable third alternative."
        )

    # One forecast fetch for the whole corridor; checkpoints and heatmap both read it.
    grid = WeatherGrid.fetch(routes, req.departure)

    # All three intervals are computed up front so the UI can switch instantly.
    analyses = {}
    unrated = False
    for interval in INTERVALS_MI:
        per_route_cps: dict[str, list[dict]] = {}
        summaries = []
        for route in routes:
            rows, segments = [], []
            for cp in build_checkpoints(route, interval, req.departure):
                cond = grid.conditions_at(cp.position, cp.eta)
                unrated |= cond is None
                row, level = _checkpoint_row(cp, cond, req.load_lb)
                rows.append(row)
                segments.append((cp.covered_miles, level))
            per_route_cps[route.id] = rows
            summaries.append(summarize(route.id, route.distance_mi, route.duration_s, segments))
        order, reason = rank(summaries)
        analyses[str(interval)] = {
            "checkpoints": per_route_cps,
            "summaries": {s.route_id: s.to_dict() for s in summaries},
            "ranking": order,
            "recommended": order[0],
            "reason": reason,
        }

    if unrated:
        warnings.append("Some checkpoints fall outside the forecast window and are unrated.")

    return {
        "request": {
            "origin": {"lat": req.origin[0], "lon": req.origin[1], "label": req.origin_label},
            "destination": {
                "lat": req.destination[0],
                "lon": req.destination[1],
                "label": req.destination_label,
            },
            "departure": req.departure.isoformat(),
            "load_lb": req.load_lb,
        },
        "generated_at": datetime.now(UTC).isoformat(),
        "intervals": list(INTERVALS_MI),
        "routes": [_route_dict(r, req.departure) for r in routes],
        "analyses": analyses,
        "corridor": grid.heatmap(req.load_lb),
        "warnings": warnings,
    }


def _checkpoint_row(
    cp: Checkpoint, cond: Conditions | None, load_lb: float
) -> tuple[dict, Level | None]:
    base = {
        "index": cp.index,
        "mile": round(cp.mile, 1),
        "lat": round(cp.position[0], 5),
        "lon": round(cp.position[1], 5),
        "eta": cp.eta.isoformat(),
        "covers_mi": [round(cp.covers_from_mi, 1), round(cp.covers_to_mi, 1)],
    }
    if cond is None:
        return {**base, "weather": None, "risk": None}, None
    a = assess(cond.wind_mph, cond.rain_in_hr, cond.snow_in_hr, load_lb)
    return {**base, "weather": cond.to_dict(), "risk": a.to_dict()}, a.level


def _route_dict(r: Route, departure: datetime) -> dict:
    keep = simplify_indices(r.coords, GEOMETRY_TOLERANCE_DEG)
    return {
        "id": r.id,
        "provider": r.provider,
        "via": r.via_label,
        "roads": r.roads,
        "distance_mi": round(r.distance_mi, 1),
        "duration_s": round(r.duration_s),
        "arrival": (departure + timedelta(seconds=r.duration_s)).isoformat(),
        # [lon, lat] for the map, plus elapsed time and distance at each vertex
        # (truck playback and risk-coloured route segments).
        "geometry": [[round(r.coords[i][1], 5), round(r.coords[i][0], 5)] for i in keep],
        "vertex_seconds": [round(r.cum_seconds[i]) for i in keep],
        "vertex_miles": [round(r.cum_miles[i], 2) for i in keep],
    }
