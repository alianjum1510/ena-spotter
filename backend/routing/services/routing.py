"""Route generation: always returns three distinct truck routes.

Provider chain:
  1. Valhalla (public FOSSGIS server), `truck` costing with the gross vehicle weight and
     `alternates=2`. Gives truck-legal roads and truck speeds.
  2. OSRM (public demo server), car profile with `alternatives=3`. Segment speeds are capped
     at TRUCK_MAX_MPH so the ETAs are believable for a loaded truck.
If the provider returns fewer than three distinct routes, detours through via-points offset
to either side of the trip are requested until there are three.
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field

import requests
from django.conf import settings

from .geo import (
    METERS_PER_MILE,
    LatLon,
    cumulative_miles,
    decode_polyline,
    haversine_mi,
    point_at,
    resample,
)

log = logging.getLogger(__name__)

TRUCK_MAX_MPH = 65.0
TRACTOR_TRAILER_TARE_LB = 35_000  # empty tractor + 53' trailer, for the routing weight limit
LB_PER_METRIC_TON = 2204.62
DUPLICATE_OVERLAP = 0.85  # routes sharing more of their length than this count as the same
ROUTE_COUNT = 3


class RoutingError(Exception):
    pass


@dataclass
class Route:
    coords: list[LatLon]
    cum_miles: list[float]
    cum_seconds: list[float]
    provider: str
    roads: list[str] = field(default_factory=list)  # main roads, longest first
    id: str = ""

    @property
    def distance_mi(self) -> float:
        return self.cum_miles[-1]

    @property
    def duration_s(self) -> float:
        return self.cum_seconds[-1]

    @property
    def via_label(self) -> str:
        return "via " + " / ".join(self.roads[:2]) if self.roads else "fastest available"


def _session() -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = settings.HTTP_USER_AGENT
    return s


# --------------------------------------------------------------------------- Valhalla


def _valhalla_request(locations: list[dict], load_lb: float, alternates: int) -> list[Route]:
    gross_tons = (TRACTOR_TRAILER_TARE_LB + load_lb) / LB_PER_METRIC_TON
    body = {
        "locations": locations,
        "costing": "truck",
        "costing_options": {"truck": {"weight": round(gross_tons, 1)}},
        "units": "miles",
        "directions_type": "maneuvers",
    }
    if alternates:
        body["alternates"] = alternates
    resp = _session().post(settings.VALHALLA_URL, json=body, timeout=settings.HTTP_TIMEOUT_S)
    if resp.status_code != 200:
        raise RoutingError(f"Valhalla {resp.status_code}: {resp.text[:200]}")
    data = resp.json()
    trips = [data["trip"]] + [a["trip"] for a in data.get("alternates", [])]
    return [_route_from_valhalla_trip(t) for t in trips]


def _route_from_valhalla_trip(trip: dict) -> Route:
    """Spread each maneuver's time over its shape points in proportion to distance."""
    coords: list[LatLon] = []
    seconds: list[float] = []
    road_miles: dict[str, float] = {}
    t_offset = 0.0
    for leg in trip["legs"]:
        shape = decode_polyline(leg["shape"], 6)
        cum = cumulative_miles(shape)
        leg_secs = [0.0] * len(shape)
        for m in leg["maneuvers"]:
            b, e = m["begin_shape_index"], m["end_shape_index"]
            span = cum[e] - cum[b]
            for i in range(b + 1, e + 1):
                frac = (cum[i] - cum[i - 1]) / span if span > 0 else 1.0 / max(1, e - b)
                leg_secs[i] = leg_secs[i - 1] + frac * m["time"]
            for name in m.get("street_names") or []:
                road_miles[name] = road_miles.get(name, 0.0) + m.get("length", 0.0)
        start = 1 if coords else 0  # legs share their joining point
        coords.extend(shape[start:])
        seconds.extend(t_offset + s for s in leg_secs[start:])
        t_offset = seconds[-1]
    roads = _main_roads(road_miles)
    return Route(coords, cumulative_miles(coords), seconds, "valhalla-truck", roads)


def _main_roads(road_miles: dict[str, float]) -> list[str]:
    ranked = sorted(road_miles.items(), key=lambda kv: -kv[1])
    # Prefer numbered highways (I-80, US 30) over street names for labels.
    numbered = [n for n, _ in ranked if any(ch.isdigit() for ch in n)]
    return (numbered or [n for n, _ in ranked])[:3]


def valhalla_routes(origin: LatLon, dest: LatLon, load_lb: float) -> list[Route]:
    locs = [{"lat": origin[0], "lon": origin[1]}, {"lat": dest[0], "lon": dest[1]}]
    return _valhalla_request(locs, load_lb, alternates=ROUTE_COUNT - 1)


def valhalla_via(origin: LatLon, via: LatLon, dest: LatLon, load_lb: float) -> Route:
    locs = [
        {"lat": origin[0], "lon": origin[1]},
        {"lat": via[0], "lon": via[1], "type": "through", "radius": 15000},
        {"lat": dest[0], "lon": dest[1]},
    ]
    return _valhalla_request(locs, load_lb, alternates=0)[0]


# --------------------------------------------------------------------------- OSRM


def _osrm_request(points: list[LatLon], alternatives: bool) -> list[Route]:
    path = ";".join(f"{lon},{lat}" for lat, lon in points)
    params = {
        "alternatives": "3" if alternatives else "false",
        "overview": "full",
        "geometries": "geojson",
        "annotations": "duration,distance",
        "steps": "true",
    }
    resp = _session().get(
        f"{settings.OSRM_URL}/{path}", params=params, timeout=settings.HTTP_TIMEOUT_S
    )
    data = (
        resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
    )
    if resp.status_code != 200 or data.get("code") != "Ok":
        raise RoutingError(f"OSRM {resp.status_code}: {data.get('message', resp.text[:200])}")
    return [_route_from_osrm(r) for r in data["routes"]]


def _route_from_osrm(r: dict) -> Route:
    coords = [(lat, lon) for lon, lat in r["geometry"]["coordinates"]]
    seconds = [0.0]
    road_miles: dict[str, float] = {}
    for leg in r["legs"]:
        ann = leg["annotation"]
        for dist_m, dur in zip(ann["distance"], ann["duration"]):
            miles = dist_m / METERS_PER_MILE
            truck_min_s = miles / TRUCK_MAX_MPH * 3600  # car profile -> truck speed cap
            seconds.append(seconds[-1] + max(dur, truck_min_s))
        for step in leg.get("steps", []):
            name = step.get("ref") or step.get("name")
            if name:
                road_miles[name] = road_miles.get(name, 0.0) + step["distance"] / METERS_PER_MILE
    cum = cumulative_miles(coords)
    if len(seconds) != len(coords):
        # Multi-leg geometries can disagree with the annotation count by a vertex; fall back
        # to spreading the (truck-capped) total time in proportion to distance.
        total = max(r["duration"], cum[-1] / TRUCK_MAX_MPH * 3600)
        seconds = [total * m / cum[-1] if cum[-1] else 0.0 for m in cum]
    return Route(coords, cum, seconds, "osrm", _main_roads(road_miles))


# --------------------------------------------------------------------------- orchestration


def overlap_ratio(a: Route, b: Route, step_mi: float = 5.0, tol_mi: float = 1.5) -> float:
    """Share of route `a` (sampled every step_mi) lying within tol_mi of route `b`."""
    pa = resample(a.coords, a.cum_miles, step_mi)
    pb = resample(b.coords, b.cum_miles, step_mi / 3)
    cell = tol_mi / 69.0  # ~degrees latitude
    grid: dict[tuple[int, int], list[LatLon]] = {}
    for p in pb:
        grid.setdefault((int(p[0] // cell), int(p[1] // cell)), []).append(p)

    def near(p: LatLon) -> bool:
        ci, cj = int(p[0] // cell), int(p[1] // cell)
        for di in (-1, 0, 1):
            for dj in (-2, -1, 0, 1, 2):  # longitude degrees are shorter
                for q in grid.get((ci + di, cj + dj), ()):
                    if haversine_mi(p, q) <= tol_mi:
                        return True
        return False

    return sum(near(p) for p in pa) / len(pa)


def is_duplicate(candidate: Route, existing: list[Route]) -> bool:
    return any(
        overlap_ratio(candidate, r) > DUPLICATE_OVERLAP
        and overlap_ratio(r, candidate) > DUPLICATE_OVERLAP
        for r in existing
    )


def detour_points(origin: LatLon, dest: LatLon, base: Route) -> list[LatLon]:
    """Via-points offset perpendicular to the trip, either side, at a few positions."""
    straight = haversine_mi(origin, dest)
    lat_scale = 69.0
    lon_scale = 69.0 * math.cos(math.radians((origin[0] + dest[0]) / 2))
    dx = (dest[1] - origin[1]) * lon_scale
    dy = (dest[0] - origin[0]) * lat_scale
    norm = math.hypot(dx, dy) or 1.0
    px, py = -dy / norm, dx / norm  # unit perpendicular (miles space)
    out: list[LatLon] = []
    for frac, k in ((0.5, 0.15), (0.5, 0.3), (0.35, 0.2), (0.65, 0.2)):
        offset = min(150.0, max(12.0, k * straight))
        mid = point_at(base.coords, base.cum_miles, base.distance_mi * frac)
        for sign in (1, -1):
            out.append(
                (mid[0] + sign * py * offset / lat_scale, mid[1] + sign * px * offset / lon_scale)
            )
    return out


def _detour(
    origin: LatLon, via: LatLon, dest: LatLon, load_lb: float, use_valhalla: bool
) -> Route | None:
    """Route forced through `via`: Valhalla truck first, OSRM if that fails."""
    if use_valhalla:
        try:
            return valhalla_via(origin, via, dest, load_lb)
        except (RoutingError, requests.RequestException, KeyError, ValueError) as exc:
            log.info("Valhalla detour via %s failed: %s", via, exc)
    try:
        return _osrm_request([origin, via, dest], alternatives=False)[0]
    except (RoutingError, requests.RequestException, KeyError, ValueError) as exc:
        log.info("OSRM detour via %s failed: %s", via, exc)
    return None


def get_routes(origin: LatLon, dest: LatLon, load_lb: float) -> list[Route]:
    routes: list[Route] = []
    use_valhalla = True
    try:
        candidates = valhalla_routes(origin, dest, load_lb)
    except (RoutingError, requests.RequestException, KeyError, ValueError) as exc:
        log.warning("Valhalla failed (%s); falling back to OSRM", exc)
        use_valhalla = False
        try:
            candidates = _osrm_request([origin, dest], alternatives=True)
        except (requests.RequestException, KeyError, ValueError) as exc2:
            raise RoutingError("No routing provider could find a route") from exc2

    def add(r: Route) -> None:
        # Reject near-duplicates and detours absurdly longer than the main route.
        too_long = bool(routes) and r.distance_mi > routes[0].distance_mi * 1.6
        if len(r.coords) >= 2 and not too_long and not is_duplicate(r, routes):
            routes.append(r)

    for c in candidates:
        add(c)
    if not routes:
        raise RoutingError("No drivable route found between these points")

    # Still short of three? Try OSRM's own alternatives before inventing detours.
    if len(routes) < ROUTE_COUNT and use_valhalla:
        try:
            for c in _osrm_request([origin, dest], alternatives=True):
                if len(routes) < ROUTE_COUNT:
                    add(c)
        except (RoutingError, requests.RequestException, KeyError, ValueError) as exc:
            log.info("OSRM alternatives failed: %s", exc)

    # Last resort: force a route through a via-point to either side of the trip. The public
    # Valhalla server caps via-point truck routes at 1,500 km, so OSRM is the fallback.
    for via in detour_points(origin, dest, routes[0]):
        if len(routes) >= ROUTE_COUNT:
            break
        detour = _detour(origin, via, dest, load_lb, use_valhalla)
        if detour:
            add(detour)

    for i, r in enumerate(routes):
        r.id = "ABC"[i]
    return routes
