from datetime import timedelta
from unittest.mock import patch

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from routing.services.geo import cumulative_miles
from routing.services.routing import Route
from routing.services.weather import Conditions


def fake_routes(origin, dest, load_lb):
    out = []
    for i, (lon_off, mph) in enumerate([(0.0, 60), (0.3, 55), (-0.3, 50)]):
        coords = [(40 + k * 0.05, -100 + lon_off * (1 - abs(k - 20) / 20)) for k in range(41)]
        cum = cumulative_miles(coords)
        out.append(Route(coords, cum, [m / mph * 3600 for m in cum], "test", ["I-00"], "ABC"[i]))
    return out


def in_storm(p):
    # 50 mph wind over the middle of the straight route A only (B and C bulge around it).
    return 40.5 < p[0] < 41.5 and abs(p[1] + 100) < 0.05


class FakeGrid:
    """Stands in for WeatherGrid: a storm defined by position, no HTTP."""

    @classmethod
    def fetch(cls, routes, departure):
        return cls()

    def conditions_at(self, p, t):
        return Conditions(t, 50 if in_storm(p) else 5, 60, 0.0, 0.0, 30, 0)

    def heatmap(self, load_lb):
        return {"start": "", "hours": 49, "points": [], "values": {}}


@pytest.fixture
def client():
    return APIClient()


def payload(**over):
    body = {
        "origin": {"lat": 40.0, "lon": -100.0, "label": "A"},
        "destination": {"lat": 42.0, "lon": -100.0, "label": "B"},
        "departure": (timezone.now() + timedelta(hours=1)).isoformat(),
        "load_lb": 35_000,
    }
    body.update(over)
    return body


@patch("routing.services.planner.WeatherGrid", FakeGrid)
@patch("routing.services.planner.get_routes", fake_routes)
def test_plan_end_to_end(client):
    res = client.post("/api/plan", payload(), format="json")
    assert res.status_code == 200, res.content
    data = res.json()
    assert len(data["routes"]) == 3
    assert set(data["analyses"]) == {"10", "25", "50"}
    a10 = data["analyses"]["10"]
    cps = a10["checkpoints"]["A"]
    assert cps[0]["mile"] == 0 and cps[1]["mile"] == 10
    # 50 mph wind with a 35,000 lb load -> No Travel (load rule), Low elsewhere.
    stormy = [c for c in cps if in_storm((c["lat"], c["lon"]))]
    assert stormy and all(c["risk"]["label"] == "No Travel" for c in stormy)
    assert all(c["risk"]["label"] == "Low" for c in cps if c not in stormy)
    assert a10["summaries"]["A"]["miles_by_level"]["No Travel"] > 0
    # A is fastest but crosses the storm; B (55 mph) beats C (50 mph) on time.
    assert a10["ranking"] == ["B", "C", "A"]


def test_rejects_past_departure(client):
    res = client.post(
        "/api/plan",
        payload(departure=(timezone.now() - timedelta(days=1)).isoformat()),
        format="json",
    )
    assert res.status_code == 400
    assert "departure" in res.json()


def test_rejects_same_origin_and_destination(client):
    res = client.post("/api/plan", payload(destination={"lat": 40.0, "lon": -100.0}), format="json")
    assert res.status_code == 400


def test_rejects_negative_load(client):
    assert client.post("/api/plan", payload(load_lb=-1), format="json").status_code == 400
