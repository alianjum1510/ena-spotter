from routing.services.recommend import rank, summarize
from routing.services.risk import Level

L, M, H, S, NT = Level.LOW, Level.MODERATE, Level.HIGH, Level.SEVERE, Level.NO_TRAVEL


def s(rid, segments, hours=10.0):
    return summarize(rid, sum(m for m, _ in segments), hours * 3600, segments)


def test_miles_by_level_and_distance_weighted_average():
    summ = s("A", [(10, L), (30, H), (10, None)])
    assert summ.miles_by_level[H] == 30
    assert summ.unknown_miles == 10
    assert summ.avg_risk == (0 * 10 + 2 * 30) / 40
    assert summ.max_level == H


def test_fewest_severe_miles_beats_faster_route():
    fast = s("A", [(20, S), (80, L)], hours=8)
    slow = s("B", [(5, S), (95, H)], hours=12)
    order, reason = rank([fast, slow])
    assert order[0] == "B"
    assert "Severe miles" in reason


def test_high_miles_break_severe_tie():
    a = s("A", [(10, S), (40, H), (50, L)])
    b = s("B", [(10, S), (20, H), (70, M)])
    assert rank([a, b])[0][0] == "B"


def test_average_risk_breaks_high_tie():
    a = s("A", [(50, M), (50, L)], hours=9)
    b = s("B", [(10, M), (90, L)], hours=10)
    assert rank([a, b])[0][0] == "B"


def test_travel_time_decides_when_risk_equal():
    a = s("A", [(100, L)], hours=10)
    b = s("B", [(100, L)], hours=9)
    order, reason = rank([a, b])
    assert order[0] == "B" and "travel time" in reason


def test_no_travel_ranks_worse_than_severe():
    a = s("A", [(1, NT), (99, L)])
    b = s("B", [(50, S), (50, L)])
    assert rank([a, b])[0][0] == "B"


def test_three_routes_full_order():
    a = s("A", [(10, H), (90, L)], hours=8)
    b = s("B", [(100, L)], hours=11)
    c = s("C", [(100, L)], hours=9)
    assert rank([a, b, c])[0] == ["C", "B", "A"]
