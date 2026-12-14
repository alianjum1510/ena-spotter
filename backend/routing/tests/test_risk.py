import pytest

from routing.services.risk import Level, assess, rain_level, snow_level, wind_level

L, M, H, S, NT = Level.LOW, Level.MODERATE, Level.HIGH, Level.SEVERE, Level.NO_TRAVEL


@pytest.mark.parametrize(
    "mph,expected",
    [
        (0, L),
        (24.9, L),
        (25, M),
        (34.9, M),
        (35, H),
        (44.9, H),
        (45, S),
        (54.9, S),
        (55, NT),
        (80, NT),
    ],
)
def test_wind_bands(mph, expected):
    assert wind_level(mph) == expected


@pytest.mark.parametrize(
    "rate,expected",
    [
        (0, L),
        (0.099, L),
        (0.10, M),
        (0.249, M),
        (0.25, H),
        (0.499, H),
        (0.50, S),
        (1.00, S),
        (1.001, NT),
    ],
)
def test_rain_bands(rate, expected):
    assert rain_level(rate) == expected


@pytest.mark.parametrize(
    "rate,expected",
    [(0, L), (0.49, L), (0.5, M), (0.99, M), (1.0, H), (1.99, H), (2.0, S), (3.0, S), (3.01, NT)],
)
def test_snow_bands(rate, expected):
    assert snow_level(rate) == expected


class TestLoadRules:
    def test_55_mph_is_no_travel_for_any_load(self):
        assert assess(55, 0, 0, load_lb=0).level == NT

    def test_45_to_54_mph_over_30k_is_no_travel(self):
        a = assess(50, 0, 0, load_lb=30_001)
        assert a.level == NT
        assert a.load_rule is not None

    def test_45_to_54_mph_at_exactly_30k_stays_severe(self):
        assert assess(50, 0, 0, load_lb=30_000).level == S

    def test_35_to_44_mph_over_40k_is_severe(self):
        assert assess(40, 0, 0, load_lb=40_001).level == S

    def test_35_to_44_mph_at_40k_stays_high(self):
        assert assess(40, 0, 0, load_lb=40_000).level == H

    def test_35_to_44_mph_between_30k_and_40k_stays_high(self):
        assert assess(44, 0, 0, load_lb=35_000).level == H

    def test_load_rules_do_not_touch_moderate_wind(self):
        assert assess(30, 0, 0, load_lb=80_000).level == M


class TestCombined:
    def test_worst_factor_wins_and_is_reported(self):
        a = assess(wind_mph=10, rain_in_hr=0.3, snow_in_hr=1.5, load_lb=0)
        assert a.level == H
        assert set(a.drivers) == {"rain", "snow"}

    def test_calm_weather_has_no_drivers(self):
        a = assess(5, 0, 0, 20_000)
        assert a.level == L and a.drivers == []

    def test_snow_can_override_load_adjusted_wind(self):
        assert assess(40, 0, 3.5, load_lb=45_000).level == NT
