"""Small geometry helpers. Coordinates are (lat, lon) tuples in degrees."""

from __future__ import annotations

import math
from bisect import bisect_left
from collections.abc import Sequence

LatLon = tuple[float, float]

EARTH_RADIUS_MI = 3958.7613
METERS_PER_MILE = 1609.344


def haversine_mi(a: LatLon, b: LatLon) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(min(1.0, math.sqrt(h)))


def cumulative_miles(coords: Sequence[LatLon]) -> list[float]:
    out = [0.0]
    for i in range(1, len(coords)):
        out.append(out[-1] + haversine_mi(coords[i - 1], coords[i]))
    return out


def decode_polyline(encoded: str, precision: int = 6) -> list[LatLon]:
    """Decode a Google-style encoded polyline (Valhalla uses precision 6)."""
    coords: list[LatLon] = []
    index = lat = lon = 0
    factor = 10**precision
    while index < len(encoded):
        for is_lat in (True, False):
            result = shift = 0
            while True:
                b = ord(encoded[index]) - 63
                index += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if result & 1 else result >> 1
            if is_lat:
                lat += delta
            else:
                lon += delta
        coords.append((lat / factor, lon / factor))
    return coords


def interpolate(xs: Sequence[float], ys: Sequence[float], x: float) -> float:
    """Piecewise-linear y(x) for increasing xs; clamps outside the range."""
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    i = bisect_left(xs, x)
    x0, x1 = xs[i - 1], xs[i]
    t = 0.0 if x1 == x0 else (x - x0) / (x1 - x0)
    return ys[i - 1] + t * (ys[i] - ys[i - 1])


def point_at(coords: Sequence[LatLon], cum: Sequence[float], x: float) -> LatLon:
    """Position at cumulative value x (miles or seconds) along the polyline."""
    if x <= cum[0]:
        return coords[0]
    if x >= cum[-1]:
        return coords[-1]
    i = bisect_left(cum, x)
    x0, x1 = cum[i - 1], cum[i]
    t = 0.0 if x1 == x0 else (x - x0) / (x1 - x0)
    (la0, lo0), (la1, lo1) = coords[i - 1], coords[i]
    return (la0 + t * (la1 - la0), lo0 + t * (lo1 - lo0))


def simplify_indices(coords: Sequence[LatLon], tolerance_deg: float) -> list[int]:
    """Ramer–Douglas–Peucker (iterative). Returns indices of kept vertices."""
    n = len(coords)
    if n < 3:
        return list(range(n))
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    tol2 = tolerance_deg**2
    while stack:
        start, end = stack.pop()
        (ay, ax), (by, bx) = coords[start], coords[end]
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        best_i, best_d = -1, tol2
        for i in range(start + 1, end):
            py, px = coords[i]
            if seg2 == 0:
                d = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg2))
                d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d > best_d:
                best_i, best_d = i, d
        if best_i != -1:
            keep[best_i] = True
            stack.append((start, best_i))
            stack.append((best_i, end))
    return [i for i, k in enumerate(keep) if k]


def resample(coords: Sequence[LatLon], cum: Sequence[float], step_mi: float) -> list[LatLon]:
    """Points every `step_mi` along the line (always includes both ends)."""
    total = cum[-1]
    n = max(1, int(total // step_mi))
    pts = [point_at(coords, cum, i * step_mi) for i in range(n + 1)]
    if total - n * step_mi > 1e-6:
        pts.append(coords[-1])
    return pts
