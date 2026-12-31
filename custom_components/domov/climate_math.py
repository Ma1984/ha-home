"""Formulas for the climate of a room. No Home Assistant here, so everything can be tested with plain numbers."""

from __future__ import annotations

from collections import deque
from collections.abc import Iterable, Sequence
from datetime import datetime, timedelta
from math import exp

DAMP_FINE = "V pořádku"
DAMP_RAISED = "Zvýšená"
DAMP_AIR = "Vysoká – vyvětrej"
DAMP_DRYER = "Vysoká – zapni odvlhčovač"
DAMP_STATES = [DAMP_FINE, DAMP_RAISED, DAMP_AIR, DAMP_DRYER]

TREND_NONE = "Beze změny"
TREND_WINDOW = 600  # seconds
TREND_HOLD = 3600  # seconds, the longest time for which the last direction holds
# From % per minute, what to call it. The same words with the opposite sign are for falling humidity.
TREND_STEPS = ((0.2, "Prudce"), (0.05, ""), (0.01, "Mírně"))

CORNER_SHARE = 0.7  # The corner of an outer wall has the outdoor temperature + 70 % of the difference, a usual estimate.
HYSTERESIS = 3  # The warning about the air in the room ends this many % lower, so that it does not blink.
AIRING_HELPS = 1  # g/m³ less water outside than inside
STEPS_PER_HOUR = 12  # five-minute statistics


def corner_humidity(temperature: float, humidity: float, outdoor: float) -> float:
    """Relative humidity at the coldest place of the wall, where mould starts."""
    corner = outdoor + (temperature - outdoor) * CORNER_SHARE
    return humidity * exp(17.62 * temperature / (243.12 + temperature) - 17.62 * corner / (243.12 + corner))


def water(temperature: float, humidity: float) -> float:
    """Grams of water in a cubic metre of air."""
    return 6.112 * exp(17.67 * temperature / (temperature + 243.5)) * humidity * 2.1674 / (273.15 + temperature)


def dampness(
    temperature: float | None,
    humidity: float,
    outdoor: tuple[float, float] | None,
    *,
    room_limit: float,
    corner_limit: float,
    before: str | None = None,
) -> tuple[str, float | None]:
    """What to do about the humidity, and the humidity in the corner. Without outdoor values only the air in the room counts."""
    corner = corner_humidity(temperature, humidity, outdoor[0]) if outdoor and temperature is not None else None
    was_high = (before or "").startswith("Vysoká")
    if (corner is not None and corner >= corner_limit) or humidity >= room_limit or (was_high and humidity >= room_limit - HYSTERESIS):
        airing = not outdoor or temperature is None or water(temperature, humidity) - water(*outdoor) > AIRING_HELPS
        return (DAMP_AIR if airing else DAMP_DRYER), corner
    if corner is not None and corner >= corner_limit - 10:
        return DAMP_RAISED, corner
    return DAMP_FINE, corner


def comfort(temperature: float, limits: Sequence[float]) -> int:
    """0 fine, ±1 slightly, ±2 too cold or too warm."""
    too_cold, cold, warm, too_warm = limits
    if temperature < too_cold:
        return -2
    if temperature < cold:
        return -1
    if temperature > too_warm:
        return 2
    return 1 if temperature > warm else 0


class Trend:
    """How fast a value changes. Sensors report irregularly, so the values between two reports are interpolated."""

    def __init__(self) -> None:
        """Start without values."""
        self._samples: deque[tuple[float, float]] = deque()

    def add(self, when: float, value: float) -> None:
        """Remember a value."""
        if self._samples and when <= self._samples[-1][0]:
            return
        self._samples.append((when, value))
        # One sample before the window stays, to know the value at its beginning.
        while len(self._samples) > 2 and self._samples[1][0] <= when - TREND_WINDOW:
            self._samples.popleft()

    def per_minute(self, now: float) -> float:
        """Change per minute over the last ten minutes with values.

        Battery sensors are silent for tens of minutes when little changes. The last direction therefore holds
        for as long as the previous silence took, after that nothing is happening.
        """
        if len(self._samples) < 2:
            return 0
        (before, _), (end, last) = self._samples[-2], self._samples[-1]
        if now - end > min(max(end - before, TREND_WINDOW), TREND_HOLD):
            return 0
        start = max(end - TREND_WINDOW, self._samples[0][0])
        after = next(index for index, (when, _) in enumerate(self._samples) if when > start)
        (when_a, a), (when_b, b) = self._samples[after - 1], self._samples[after]
        begin = a + (b - a) * (start - when_a) / (when_b - when_a)
        # Always the whole window: two values shortly after a restart would otherwise look like a rapid change.
        return (last - begin) / (TREND_WINDOW / 60)


def trend_text(per_minute: float) -> str:
    """The change in words, for example „Mírně klesá · -2 %/h“."""
    word = "stoupá" if per_minute > 0 else "klesá"
    for limit, how in TREND_STEPS:
        if abs(per_minute) >= limit:
            airing = " – větrá se" if how == "Prudce" and per_minute < 0 else ""
            per_hour = round(per_minute * 60)
            return f"{f'{how} {word}' if how else word.capitalize()}{airing} · {'+' if per_hour > 0 else ''}{per_hour} %/h"
    return TREND_NONE


def day_range(lows: Iterable[float], highs: Iterable[float], now: float | None, decimals: int) -> str:
    """„18,2 – 21,0“. Statistics are a few minutes late, so the current value is added."""
    lows, highs = list(lows), list(highs)
    if not lows or not highs:
        return ""
    current = [] if now is None else [now]
    return f"{min(lows + current):.{decimals}f} – {max(highs + current):.{decimals}f}".replace(".", ",")


def hour_change(means: Sequence[float]) -> float:
    """Change over the last hour from five-minute averages."""
    return round(means[-1] - means[-1 - STEPS_PER_HOUR], 1) if len(means) > STEPS_PER_HOUR else 0


def moved(times: dict[str, datetime | None], opened: bool, when: datetime) -> dict[str, datetime | None]:
    """Times of a window after it moved. Closed for less than a minute means that the sensor only twitched and the window is still open."""
    closed = times["zavreno"]
    if opened and times["otevreno"] and closed and timedelta(0) <= when - closed < timedelta(minutes=1):
        return {**times, "zavreno": None}
    return {**times, "otevreno" if opened else "zavreno": when}
