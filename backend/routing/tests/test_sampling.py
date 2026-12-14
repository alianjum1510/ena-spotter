from datetime import UTC, datetime, timedelta

import pytest

from routing.services.geo import cumulative_miles, decode_polyline, haversine_mi
from routing.services.routing import Route
from routing.services.sampling import build_checkpoints, checkpoint_miles

DEP = datetime(2026, 1, 5, 8, 0, tzinfo=UTC)


def straight_route(miles: float, mph: float) -> Route:
    """A due-north line of the given length, driven at constant speed."""
    n = 200
    deg = miles / 69.0
    coords = [(40 + deg * i / n, -100.0) for i in range(n + 1)]
    cum = cumulative_miles(coords)
    return Route(coords, cum, [m / mph * 3600 for m in cum], "test")


def test_checkpoint_miles_includes_start_and_destination():
    assert checkpoint_miles(100, 25) == [0, 25, 50, 75, 100]
    assert checkpoint_miles(112, 25) == [0, 25, 50, 75, 100, 112]


def test_short_tail_merges_into_destination():
    # 103 - 100 = 3 < 25/4, so the destination replaces the 100-mile stop.
    assert checkpoint_miles(103, 25) == [0, 25, 50, 75, 103]


def test_route_shorter_than_interval():
    assert checkpoint_miles(7, 10) == [0, 7]


@pytest.mark.parametrize("interval", [10, 25, 50])
def test_eta_uses_travel_time_to_checkpoint(interval):
    route = straight_route(200, mph=50)
    cps = build_checkpoints(route, interval, DEP)
    for cp in cps:
        expected = DEP + timedelta(hours=cp.mile / 50)
        assert abs((cp.eta - expected).total_seconds()) < 60
    assert cps[1].mile == pytest.approx(interval)


def test_coverage_partitions_the_route():
    route = straight_route(137, mph=55)
    cps = build_checkpoints(route, 25, DEP)
    assert cps[0].covers_from_mi == 0
    assert cps[-1].covers_to_mi == pytest.approx(route.distance_mi)
    assert sum(cp.covered_miles for cp in cps) == pytest.approx(route.distance_mi)
    for a, b in zip(cps, cps[1:]):
        assert a.covers_to_mi == pytest.approx(b.covers_from_mi)


def test_checkpoint_position_is_on_route_at_mile():
    route = straight_route(100, mph=60)
    cp = build_checkpoints(route, 50, DEP)[1]
    assert haversine_mi(route.coords[0], cp.position) == pytest.approx(50, rel=1e-3)


def test_decode_polyline_reference_example():
    # Google's documented example (precision 5).
    assert decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@", 5) == [
        (38.5, -120.2),
        (40.7, -120.95),
        (43.252, -126.453),
    ]
