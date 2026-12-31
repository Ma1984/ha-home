"""What all sensors of the integration have in common."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.history import state_changes_during_period
from homeassistant.components.sensor import SensorEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from homeassistant.util import dt as dt_util

from .const import DOMAIN, SIGNAL_CLIMATE, SIGNAL_SENSORS

if TYPE_CHECKING:
    from .sensor import Climate, Room


async def last_moves(hass: HomeAssistant, entity_id: str) -> dict[str, datetime | None]:
    """When something was turned on (opened) and off (closed) for the last time, from the history."""
    times: dict[str, datetime | None] = {"otevreno": None, "zavreno": None}
    start = dt_util.utcnow() - timedelta(days=10)
    try:
        found = await get_instance(hass).async_add_executor_job(state_changes_during_period, hass, start, None, entity_id, True)
    except Exception:  # noqa: BLE001 - only a nicety, the next move is remembered anyway
        return times
    previous = None
    for state in found.get(entity_id, []):
        if state.state in ("on", "off") and previous not in (None, state.state):
            times["otevreno" if state.state == "on" else "zavreno"] = state.last_changed
        if state.state in ("on", "off"):
            previous = state.state
    return times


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
        self._name(key)

    def _name(self, key: str) -> None:
        self.key = key
        self.entity_id = f"sensor.domov_{key}_{self.suffix}"
        self._attr_name = f"{self.climate.rooms[key].name} – {self.title}"

    @property
    def room(self) -> Room | None:
        """The room, or nothing when it was just removed from the file."""
        return self.climate.rooms.get(self.key)


class ItemSensor(RoomSensor):
    """A sensor of one window or socket. There can be more of them in a room, so it is known by the entity it follows."""

    def __init__(self, climate: Climate, key: str, kind: str, source: str) -> None:
        """Remember the entity."""
        DomovSensor.__init__(self, climate, f"{kind}_{source}")
        self.source = source
        self._name(key)
