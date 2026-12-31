"""What the room tiles need to know about the climate, calculated once and in one place from domov.yaml."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
import logging
from typing import Any

from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.history import state_changes_during_period
from homeassistant.components.recorder.statistics import statistics_during_period
from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.const import MATCH_ALL
from homeassistant.core import CALLBACK_TYPE, Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.event import async_track_state_change_event, async_track_time_interval
from homeassistant.helpers.restore_state import RestoreEntity
from homeassistant.util import dt as dt_util

from . import DomovConfigEntry
from .climate_math import DAMP_STATES, Trend, comfort, dampness, day_range, hour_change, trend_text
from .const import DOMAIN, SIGNAL_CLIMATE, SIGNAL_SENSORS, SIGNAL_UPDATED
from .rooms import async_rooms

_LOGGER = logging.getLogger(__name__)
ROOM_LIMIT = 65
CORNER_LIMIT = 90
TODAY = "today"


@dataclass
class Room:
    """Sensors and limits of a room, the area included."""

    key: str
    name: str
    temperature: str | None
    humidity: str | None
    opening: str | None
    limits: dict[str, float]
    steam: bool
    own: set[str]
    trend: Trend = field(default_factory=Trend)


def read_rooms(hass: HomeAssistant, settings: dict[str, Any]) -> dict[str, Room]:
    """Rooms from domov.yaml. What the user calculates in another sensor is not calculated again."""
    rooms = {}
    for key, spec in async_rooms(hass, settings).items():
        temperature, humidity, opening = spec.get("temperature"), spec.get("humidity"), spec.get("opening") or {}
        own = set()
        if humidity:
            own |= {"mold_risk", "humidity_trend"}
        if temperature and settings.get("comfort"):
            own.add("temperature_status")
        if opening and "memory" not in opening:
            own.add("opening_times")
        rooms[key] = Room(
            key,
            spec.get("name", key),
            temperature,
            humidity,
            opening.get("entity"),
            {"humid_above": ROOM_LIMIT, "corner_humid_above": CORNER_LIMIT, **(settings.get("limits") or {}), **(spec.get("limits") or {})},
            spec.get("steam", False),
            {name for name in own if name not in spec},
        )
    return rooms


class Climate:
    """Values of all rooms. Entities only show what is here."""

    def __init__(self, hass: HomeAssistant, entry: DomovConfigEntry) -> None:
        """Remember where the settings are."""
        self.hass = hass
        self.entry = entry
        self.rooms: dict[str, Room] = {}
        self.today: dict[str, Any] = {}
        self.statistics: dict[str, list[Any]] = {}
        self._stop: CALLBACK_TYPE | None = None

    @property
    def settings(self) -> dict[str, Any]:
        """The current domov.yaml."""
        return self.entry.runtime_data.settings

    @callback
    def load(self) -> None:
        """Read the rooms and follow their sensors."""
        trends = {room.humidity: room.trend for room in self.rooms.values()}
        self.rooms = read_rooms(self.hass, self.settings)
        for room in self.rooms.values():
            room.trend = trends.get(room.humidity, room.trend)
        self.stop()
        sources = self.settings.get("sources") or {}
        followed = [sources.get("weather"), sources.get("heating_season"), *(e for room in self.rooms.values() for e in (room.temperature, room.humidity))]
        self._stop = async_track_state_change_event(self.hass, [entity_id for entity_id in followed if entity_id], self._changed)
        self.update()

    @callback
    def stop(self) -> None:
        """Stop following."""
        if self._stop:
            self._stop()
            self._stop = None

    @callback
    def _changed(self, _event: Event[EventStateChangedData]) -> None:
        self.update()

    def number(self, entity_id: str | None) -> float | None:
        """State of a sensor."""
        state = self.hass.states.get(entity_id) if entity_id else None
        try:
            return float(state.state) if state else None
        except ValueError:
            return None

    @property
    def outdoor(self) -> tuple[float, float] | None:
        """Temperature and humidity from the weather."""
        weather = (self.settings.get("sources") or {}).get("weather")
        state = self.hass.states.get(weather) if weather else None
        values = (state.attributes.get("temperature"), state.attributes.get("humidity")) if state else (None, None)
        return values if all(isinstance(value, int | float) for value in values) else None

    def comfort_limits(self) -> list[float] | None:
        """Four temperatures for the current season."""
        limits = self.settings.get("comfort")
        if not limits:
            return None
        season = (self.settings.get("sources") or {}).get("heating_season")
        heating = not season or self.hass.states.is_state(season, "on")
        return limits["heating"] if heating else limits.get("rest", limits["heating"])

    def damp_humidity(self, room: Room) -> float | None:
        """Humidity that counts. Where people cook or have a shower, it is the lowest one of the last hour."""
        now = self.number(room.humidity)
        if now is None or not room.steam:
            return now
        since = dt_util.utcnow().timestamp() - 3900
        return min([now, *(row["min"] for row in self.statistics.get(room.humidity or "", []) if row["start"] >= since and row.get("min") is not None)])

    @callback
    def update(self, _now: datetime | None = None) -> None:
        """Calculate again and tell the entities."""
        when = dt_util.utcnow().timestamp()
        for room in self.rooms.values():
            state = self.hass.states.get(room.humidity) if room.humidity else None
            if state and (value := self.number(room.humidity)) is not None:
                room.trend.add(state.last_updated_timestamp, value)
        self._today(when)
        async_dispatcher_send(self.hass, SIGNAL_CLIMATE)

    def _today(self, when: float) -> None:
        """Lowest and highest values of the day and the change over an hour."""
        midnight = dt_util.start_of_local_day().timestamp()
        today = {}
        for room in self.rooms.values():
            for entity_id, suffix, decimals in ((room.temperature, "", 1), (room.humidity, "_vlhkost", 0)):
                if not entity_id:
                    continue
                rows = [row for row in self.statistics.get(entity_id, []) if row["start"] >= midnight and row.get("min") is not None]
                today[f"{room.key}{suffix}"] = day_range([row["min"] for row in rows], [row["max"] for row in rows], self.number(entity_id), decimals)
            if not room.temperature:
                continue
            means = [row["mean"] for row in self.statistics.get(room.temperature, []) if row.get("mean") is not None]
            today[f"{room.key}_zmena"] = hour_change(means)
        self.today = today

    async def load_statistics(self, _now: datetime | None = None) -> None:
        """Read the five-minute statistics of today. They survive a restart, unlike values remembered here."""
        ids = {entity_id for room in self.rooms.values() for entity_id in (room.temperature, room.humidity) if entity_id}
        if not ids:
            return
        # A little more than an hour before midnight, so that the hourly change works right after it.
        start = min(dt_util.as_utc(dt_util.start_of_local_day()), dt_util.utcnow() - timedelta(minutes=75))
        try:
            self.statistics = await get_instance(self.hass).async_add_executor_job(
                statistics_during_period, self.hass, start, None, ids, "5minute", None, {"min", "max", "mean"}
            )
        except Exception:  # noqa: BLE001 - a busy or missing database must not stop the warnings
            _LOGGER.warning("Statistics of today are not available", exc_info=True)
        self.update()


async def async_setup_entry(hass: HomeAssistant, entry: DomovConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    """Create sensors of the rooms and keep them in line with domov.yaml."""
    climate = Climate(hass, entry)
    kinds: dict[str, type[RoomSensor]] = {"mold_risk": DampSensor, "humidity_trend": TrendSensor, "temperature_status": ComfortSensor, "opening_times": OpeningSensor}
    present: dict[str, DomovSensor] = {}

    @callback
    def refresh() -> None:
        climate.load()
        wanted: dict[str, Callable[[], DomovSensor]] = {
            f"{room.key}_{name}": lambda room=room, name=name: kinds[name](climate, room.key, name) for room in climate.rooms.values() for name in room.own
        }
        if climate.rooms and "temperatures_today" not in (climate.settings.get("sources") or {}):
            wanted[TODAY] = lambda: TodaySensor(climate, TODAY)
        registry = er.async_get(hass)
        for old in er.async_entries_for_config_entry(registry, entry.entry_id):
            if old.unique_id not in wanted:
                registry.async_remove(old.entity_id)
                present.pop(old.unique_id, None)
        new = {unique_id: create() for unique_id, create in wanted.items() if unique_id not in present}
        present.update(new)
        async_add_entities(new.values())
        async_dispatcher_send(hass, SIGNAL_SENSORS)

    async def settings_changed() -> None:
        refresh()
        await climate.load_statistics()

    refresh()
    entry.async_on_unload(climate.stop)
    entry.async_on_unload(async_dispatcher_connect(hass, SIGNAL_UPDATED, settings_changed))
    entry.async_on_unload(async_track_time_interval(hass, climate.update, timedelta(minutes=1)))
    entry.async_on_unload(async_track_time_interval(hass, climate.load_statistics, timedelta(minutes=5)))
    entry.async_create_background_task(hass, climate.load_statistics(), "domov statistics")


class DomovSensor(SensorEntity):
    """A sensor that is written only when its value changes."""

    _attr_should_poll = False

    def __init__(self, climate: Climate, unique_id: str) -> None:
        """Set what is common."""
        self.climate = climate
        self._attr_unique_id = unique_id
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, DOMAIN)}, name="Domov", entry_type=DeviceEntryType.SERVICE)
        self._shown: Any = None

    async def async_added_to_hass(self) -> None:
        """Follow the calculation. Cards need to know that the entity exists now."""
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_CLIMATE, self._show))
        self.calculate()
        self._shown = self._values()
        async_dispatcher_send(self.hass, SIGNAL_SENSORS)

    def _values(self) -> tuple[Any, ...]:
        return self._attr_native_value, self._attr_available, dict(getattr(self, "_attr_extra_state_attributes", {}))

    @callback
    def _show(self) -> None:
        self.calculate()
        if (values := self._values()) != self._shown:
            self._shown = values
            self.async_write_ha_state()

    @callback
    def calculate(self) -> None:
        """Set the value."""
        raise NotImplementedError


class RoomSensor(DomovSensor):
    """A sensor of one room."""

    suffix: str
    title: str

    def __init__(self, climate: Climate, key: str, kind: str) -> None:
        """Name it after the room."""
        super().__init__(climate, f"{key}_{kind}")
        self.key = key
        self.entity_id = f"sensor.domov_{key}_{self.suffix}"
        self._attr_name = f"{climate.rooms[key].name} – {self.title}"

    @property
    def room(self) -> Room | None:
        """The room, or nothing when it was just removed from the file."""
        return self.climate.rooms.get(self.key)


class DampSensor(RoomSensor, RestoreEntity):
    """Whether to air or dry the room."""

    suffix = "vlhko"
    title = "vlhko"
    _attr_icon = "mdi:water-alert-outline"
    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = DAMP_STATES
    _unrecorded_attributes = frozenset({MATCH_ALL})

    async def async_added_to_hass(self) -> None:
        """Remember the last value, the end of a warning depends on it."""
        if last := await self.async_get_last_state():
            self._attr_native_value = last.state if last.state in DAMP_STATES else None
        await super().async_added_to_hass()

    @callback
    def calculate(self) -> None:
        """Compare the room and its coldest corner with the limits."""
        room = self.room
        humidity = self.climate.damp_humidity(room) if room else None
        self._attr_available = humidity is not None
        if room is None or humidity is None:
            return
        self._attr_native_value, corner = dampness(
            self.climate.number(room.temperature),
            humidity,
            self.climate.outdoor,
            room_limit=room.limits["humid_above"],
            corner_limit=room.limits["corner_humid_above"],
            before=self._attr_native_value,
        )
        self._attr_extra_state_attributes = {
            "vlhkost": round(humidity),
            "vlhkost_v_rohu": None if corner is None else round(corner),
            "hranice": room.limits["humid_above"],
            "hranice_v_rohu": room.limits["corner_humid_above"],
        }


class TrendSensor(RoomSensor):
    """How the humidity changes."""

    suffix = "trend_vlhkosti"
    title = "trend vlhkosti"
    _attr_icon = "mdi:trending-up"

    @callback
    def calculate(self) -> None:
        """Say the change in words."""
        room = self.room
        self._attr_available = room is not None and self.climate.number(room.humidity) is not None
        if room and self._attr_available:
            self._attr_native_value = trend_text(room.trend.per_minute(dt_util.utcnow().timestamp()))


class ComfortSensor(RoomSensor):
    """Whether it is too cold or too warm."""

    suffix = "teplota_stav"
    title = "chladno nebo teplo"
    _attr_icon = "mdi:thermometer-check"

    @callback
    def calculate(self) -> None:
        """Compare the temperature with the limits of the season."""
        room, limits = self.room, self.climate.comfort_limits()
        temperature = self.climate.number(room.temperature) if room else None
        self._attr_available = temperature is not None and limits is not None
        if temperature is not None and limits is not None:
            self._attr_native_value = comfort(temperature, limits)


class OpeningSensor(RoomSensor, RestoreEntity):
    """When the window or door was opened and closed for the last time."""

    suffix = "otevreno"
    title = "naposledy otevřeno"
    _attr_icon = "mdi:window-open-variant"
    _attr_device_class = SensorDeviceClass.TIMESTAMP

    async def async_added_to_hass(self) -> None:
        """Remember the times, on the first start find them in the history."""
        self.times: dict[str, datetime | None] = {"otevreno": None, "zavreno": None}
        if last := await self.async_get_last_state():
            self.times = {end: dt_util.parse_datetime(str(last.attributes.get(end))) for end in self.times}
        if not self.times["otevreno"] and self.room and self.room.opening:
            await self._find(self.room.opening)
        if self.room and self.room.opening:
            self.async_on_remove(async_track_state_change_event(self.hass, self.room.opening, self._moved))
        await super().async_added_to_hass()

    async def _find(self, entity_id: str) -> None:
        start = dt_util.utcnow() - timedelta(days=10)
        try:
            found = await get_instance(self.hass).async_add_executor_job(state_changes_during_period, self.hass, start, None, entity_id, True)
        except Exception:  # noqa: BLE001 - only a nicety, the next opening is remembered anyway
            return
        previous = None
        for state in found.get(entity_id, []):
            if state.state in ("on", "off") and previous not in (None, state.state):
                self.times["otevreno" if state.state == "on" else "zavreno"] = state.last_changed
            if state.state in ("on", "off"):
                previous = state.state

    @callback
    def _moved(self, event: Event[EventStateChangedData]) -> None:
        old, new = event.data["old_state"], event.data["new_state"]
        # Only a real move counts, not a sensor that came back after an outage.
        if old and new and {old.state, new.state} == {"on", "off"}:
            self.times["otevreno" if new.state == "on" else "zavreno"] = new.last_changed
            self._show()

    @callback
    def calculate(self) -> None:
        """The state is the last opening."""
        self._attr_available = self.room is not None
        self._attr_native_value = self.times["otevreno"]
        self._attr_extra_state_attributes = {end: when.isoformat() if when else None for end, when in self.times.items()}


class TodaySensor(DomovSensor):
    """Ranges of the day of all rooms in attributes, so that it is one entity instead of tens."""

    _attr_name = "Domov – dnes v pokojích"
    _attr_icon = "mdi:thermometer-lines"
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, climate: Climate, unique_id: str) -> None:
        """Set the entity id."""
        super().__init__(climate, unique_id)
        self.entity_id = "sensor.domov_dnes"

    @callback
    def calculate(self) -> None:
        """The state is only the day, the rest is in attributes."""
        self._attr_native_value = dt_util.now().date().isoformat()
        self._attr_extra_state_attributes = self.climate.today
