"""The climate of rooms: the same results as the template sensors it replaced."""

from datetime import datetime, timedelta
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))

from custom_components.domov.climate_math import (  # noqa: E402
    DAMP_AIR,
    DAMP_DRYER,
    DAMP_FINE,
    DAMP_RAISED,
    Trend,
    comfort,
    corner_humidity,
    dampness,
    day_range,
    hour_change,
    moved,
    trend_text,
)
from custom_components.domov.settings import SettingsError, check  # noqa: E402

LIMITS = {"room_limit": 70, "corner_limit": 90}
COLD = (0, 80)


@pytest.mark.parametrize(
    ("temperature", "humidity", "outdoor", "before", "expected"),
    [
        (21, 45, COLD, None, DAMP_FINE),
        (21, 58, COLD, None, DAMP_RAISED),
        (21, 64, COLD, None, DAMP_AIR),  # the corner is over the limit, the room is not
        (21, 70, (15, 60), None, DAMP_AIR),  # the room alone
        (21, 68, (15, 60), DAMP_AIR, DAMP_AIR),  # the warning stays until 67 %
        (21, 68, (15, 60), None, DAMP_FINE),
        (21, 66.9, (15, 60), DAMP_AIR, DAMP_FINE),
        (21, 72, (22, 75), None, DAMP_DRYER),  # more water outside, airing would not help
        (21, 72, None, None, DAMP_AIR),  # no weather
        (None, 72, COLD, None, DAMP_AIR),  # no thermometer
        (None, 60, COLD, None, DAMP_FINE),
    ],
)
def test_dampness(temperature: float | None, humidity: float, outdoor: tuple[float, float] | None, before: str | None, expected: str) -> None:
    assert dampness(temperature, humidity, outdoor, before=before, **LIMITS)[0] == expected


def test_corner_is_colder_and_damper() -> None:
    assert corner_humidity(21, 60, 21) == pytest.approx(60)
    assert corner_humidity(21, 60, 0) > 80


def test_comfort() -> None:
    assert [comfort(t, [18, 19.5, 23, 24.5]) for t in (17, 19, 21, 24, 25)] == [-2, -1, 0, 1, 2]


def test_trend() -> None:
    trend = Trend()
    assert trend.per_minute(0) == 0
    trend.add(0, 50)
    trend.add(600, 53)
    assert trend.per_minute(600) == pytest.approx(0.3)
    assert trend.per_minute(1100) == pytest.approx(0.3)  # a quiet sensor
    assert trend.per_minute(1300) == 0
    trend.add(2400, 53.9)
    assert trend.per_minute(4100) == pytest.approx(0.03)  # it was silent for half an hour before
    assert trend.per_minute(4300) == 0
    assert trend_text(0.3) == "Prudce stoupá · +18 %/h"
    assert trend_text(-0.3) == "Prudce klesá – větrá se · -18 %/h"
    assert trend_text(-0.1) == "Klesá · -6 %/h"
    assert trend_text(0.02) == "Mírně stoupá · +1 %/h"
    assert trend_text(0) == "Beze změny"


def test_trend_after_restart_is_not_exaggerated() -> None:
    trend = Trend()
    trend.add(0, 70)
    trend.add(30, 70.2)
    assert trend.per_minute(30) == pytest.approx(0.02)


def test_day() -> None:
    assert day_range([18.24, 19], [20, 21], 21.46, 1) == "18,2 – 21,5"
    assert day_range([], [], 20, 1) == ""
    assert hour_change([21.0] * 12 + [20.0]) == -1
    assert hour_change([21.0]) == 0


def test_window_times() -> None:
    start = datetime(2026, 12, 31, 8)
    opened = moved({"otevreno": None, "zavreno": None}, True, start)
    closed = moved(opened, False, start + timedelta(minutes=5))
    assert closed == {"otevreno": start, "zavreno": start + timedelta(minutes=5)}
    assert moved(closed, True, start + timedelta(minutes=5, seconds=20))["otevreno"] == start  # only a twitch
    assert moved(closed, True, start + timedelta(minutes=9))["otevreno"] == start + timedelta(minutes=9)


def test_settings() -> None:
    good = {"comfort": {"heating": [18, 19.5, 23, 24.5]}, "limits": {"humid_above": 70, "corner_humid_above": 90}, "sources": {"weather": "weather.home"}}
    assert check(good) == good
    for bad in ({"comfort": {"heating": [18, 24, 23, 25]}}, {"comfort": {"rest": [1, 2, 3, 4]}}, {"sources": {"weather": "sensor.home"}}):
        with pytest.raises(SettingsError):
            check(bad)
