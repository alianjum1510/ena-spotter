"""Checkpoints along a route, each with the truck's estimated arrival time."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from .geo import LatLon, interpolate, point_at
from .routing import Route

INTERVALS_MI = (10, 25, 50)


@dataclass(frozen=True)
class Checkpoint:
    index: int
    mile: float
    position: LatLon
    eta: datetime
    covers_from_mi: float  # the stretch of road this checkpoint stands for
    covers_to_mi: float

    @property
    def covered_miles(self) -> float:
        return self.covers_to_mi - self.covers_from_mi


def checkpoint_miles(total_mi: float, interval_mi: float) -> list[float]:
    """0, interval, 2*interval, … and the destination.

    The destination is always included. A final stop closer than a quarter interval to the
    previous checkpoint is merged into the destination, so it does not double-count.
    """
    miles = [0.0]
    m = float(interval_mi)
    while m < total_mi:
        miles.append(m)
        m += interval_mi
    if total_mi - miles[-1] < interval_mi * 0.25 and len(miles) > 1:
        miles[-1] = total_mi
    else:
        miles.append(total_mi)
    return miles


def build_checkpoints(route: Route, interval_mi: float, departure: datetime) -> list[Checkpoint]:
    miles = checkpoint_miles(route.distance_mi, interval_mi)
    out: list[Checkpoint] = []
    for i, mile in enumerate(miles):
        # Each checkpoint "owns" the road from halfway-to-previous to halfway-to-next.
        lo = 0.0 if i == 0 else (miles[i - 1] + mile) / 2
        hi = route.distance_mi if i == len(miles) - 1 else (mile + miles[i + 1]) / 2
        seconds = interpolate(route.cum_miles, route.cum_seconds, mile)
        out.append(
            Checkpoint(
                index=i,
                mile=mile,
                position=point_at(route.coords, route.cum_miles, mile),
                eta=departure + timedelta(seconds=round(seconds)),
                covers_from_mi=lo,
                covers_to_mi=hi,
            )
        )
    return out
