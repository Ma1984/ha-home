"""A socket that never stays on: turning it on starts a countdown, the end of it turns the socket off."""

from __future__ import annotations

from datetime import datetime, timedelta
import logging
from typing import Any

from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.const import ATTR_ENTITY_ID, SERVICE_TURN_OFF, SERVICE_TURN_ON
from homeassistant.core import CALLBACK_TYPE, Event, EventStateChangedData, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.event import async_track_point_in_utc_time, async_track_state_change_event
from homeassistant.helpers.restore_state import RestoreEntity
from homeassistant.util import dt as dt_util

from .sensor_base import RoomSensor, last_moves

_LOGGER = logging.getLogger(__name__)
RETRY = timedelta(minutes=1)


def decide(state: str | None, end: datetime | None, now: datetime) -> str | None:
    """What to do with a socket: start the countdown, forget it, or turn the socket off. An unavailable socket keeps its countdown."""
    if state == "off":
        return "forget" if end else None
    if state == "on":
        return "start" if end is None else "finish" if end <= now else None
    return None


class SocketTimer(RoomSensor, RestoreEntity):
    """When the dehumidifier of a room turns off."""

    suffix = "odvlhcovac_do"
    title = "odvlhčovač běží do"
    _attr_icon = "mdi:timer-outline"
    _attr_device_class = SensorDeviceClass.TIMESTAMP

    socket: str | None = None
    end: datetime | None = None
    minutes: int | None = None
    last: datetime | None = None
    _planned: CALLBACK_TYPE | None = None
    _following: CALLBACK_TYPE | None = None

    async def async_added_to_hass(self) -> None:
        """Continue the countdown from before the restart."""
        if before := await self.async_get_last_state():
            self.end = dt_util.parse_datetime(before.state)
            self.minutes = before.attributes.get("minut")
            self.last = dt_util.parse_datetime(str(before.attributes.get("naposledy")))
        if not self.last and self.room and self.room.socket:
            self.last = (await last_moves(self.hass, self.room.socket))["zavreno"]
        self.async_on_remove(self._leave)
        await super().async_added_to_hass()

    @callback
    def _leave(self) -> None:
        """Stop following the socket."""
        self._cancel()
        if self._following:
            self._following()
            self._following = None
        self.climate.entry.runtime_data.sockets.pop(self.socket or "", None)

    @callback
    def _cancel(self) -> None:
        if self._planned:
            self._planned()
            self._planned = None

    @callback
    def calculate(self) -> None:
        """Show the end of the countdown and follow the socket from the settings."""
        room = self.room
        self._attr_available = room is not None
        if room and room.socket and room.socket != self.socket:
            if self.socket:
                self._leave()
                self.end = self.minutes = None
            self.socket = room.socket
            self.climate.entry.runtime_data.sockets[room.socket] = self
            self._following = async_track_state_change_event(self.hass, room.socket, self._changed)
            if self.end:
                self._plan(self.end)
            self._check()
        self._attr_native_value = self.end
        self._attr_extra_state_attributes = {"minut": self.minutes, "naposledy": self.last.isoformat() if self.last else None}

    @callback
    def _changed(self, event: Event[EventStateChangedData]) -> None:
        old, new = event.data["old_state"], event.data["new_state"]
        if new and (old is None or old.state != new.state):
            self._check()
            self._show()

    @callback
    def _check(self) -> None:
        """Bring the countdown in line with the socket."""
        state = self.hass.states.get(self.socket) if self.socket else None
        now = dt_util.utcnow()
        what = decide(state.state if state else None, self.end, now)
        if what == "start":
            self._count(self.room.auto_off if self.room else 60)
        elif what == "forget":
            self.last = min(self.end or now, now)
            self.end = self.minutes = None
            self._cancel()
        elif what == "finish":
            self._plan(now)

    @callback
    def _count(self, minutes: int) -> None:
        """Start the countdown again."""
        self.minutes = minutes
        self.end = dt_util.utcnow().replace(microsecond=0) + timedelta(minutes=minutes)
        self._plan(self.end)

    @callback
    def _plan(self, when: datetime) -> None:
        self._cancel()
        self._planned = async_track_point_in_utc_time(self.hass, self._finish, when)

    async def _finish(self, _now: datetime) -> None:
        """Turn the socket off. Until it says that it is off, try again every minute."""
        self._plan(dt_util.utcnow() + RETRY)
        self._check_off()
        if self.end is None:
            self._show()
            return
        state = self.hass.states.get(self.socket or "")
        if state and state.state == "on":
            try:
                await self.hass.services.async_call("switch", SERVICE_TURN_OFF, {ATTR_ENTITY_ID: self.socket}, blocking=True)
            except HomeAssistantError as err:
                _LOGGER.warning("%s was not turned off, next try in a minute: %s", self.socket, err)

    @callback
    def _check_off(self) -> None:
        state = self.hass.states.get(self.socket or "")
        if state and state.state == "off":
            self._check()

    async def turn_on_for(self, minutes: int, context: Any) -> None:
        """Turn the socket on, or only change the time when it is on."""
        state = self.hass.states.get(self.socket or "")
        if state is None or state.state not in ("on", "off"):
            raise ServiceValidationError(f"{state.name if state else self.socket} teď neodpovídá")
        self._count(minutes)
        self._show()
        if state.state == "on":
            return
        try:
            await self.hass.services.async_call("switch", SERVICE_TURN_ON, {ATTR_ENTITY_ID: self.socket}, blocking=True, context=context)
        except HomeAssistantError:
            self._check_off()
            self._show()
            raise
