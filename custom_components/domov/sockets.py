"""Sockets that never stay on: turning one on starts a countdown, the end of it turns the socket off."""

from __future__ import annotations

from datetime import datetime, timedelta
import logging
from typing import TYPE_CHECKING, Any

from homeassistant.const import ATTR_ENTITY_ID, SERVICE_TURN_OFF, SERVICE_TURN_ON
from homeassistant.core import CALLBACK_TYPE, Context, Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_point_in_utc_time, async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN, SIGNAL_TIMERS

if TYPE_CHECKING:
    from . import DomovConfigEntry

_LOGGER = logging.getLogger(__name__)
RETRY = timedelta(minutes=1)


def decide(state: str | None, end: datetime | None, now: datetime) -> str | None:
    """What to do with a socket: start the countdown, forget it, or turn the socket off. An unavailable socket keeps its countdown."""
    if state == "off":
        return "forget" if end else None
    if state == "on":
        return "start" if end is None else "finish" if end <= now else None
    return None


class Sockets:
    """Sockets under "auto_off" in domov.yaml, and any other one that was turned on for a time."""

    def __init__(self, hass: HomeAssistant, entry: DomovConfigEntry) -> None:
        """Start with nothing to follow."""
        self.hass = hass
        self.entry = entry
        # For each socket the end and the whole length in minutes.
        self.timers: dict[str, dict[str, Any]] = {}
        self._store: Store[dict[str, dict[str, Any]]] = Store(hass, 1, f"{DOMAIN}.timers")
        self._planned: dict[str, CALLBACK_TYPE] = {}
        self._following: CALLBACK_TYPE | None = None

    @property
    def lengths(self) -> dict[str, int]:
        """Minutes after which a socket turns itself off."""
        return self.entry.runtime_data.settings.get("auto_off") or {}

    async def async_start(self) -> None:
        """Continue countdowns from before the restart."""
        self.timers = await self._store.async_load() or {}
        for entity_id in self.timers:
            self._plan(entity_id, self._end(entity_id))
        self.refresh()

    @callback
    def stop(self) -> None:
        """Stop following."""
        for cancel in (*self._planned.values(), *([self._following] if self._following else [])):
            cancel()
        self._planned, self._following = {}, None

    @callback
    def refresh(self) -> None:
        """Follow the sockets and compare them with the countdowns."""
        for entity_id in self._follow():
            self._check(entity_id)

    @callback
    def _follow(self) -> set[str]:
        """Follow the sockets from the settings and those that count now."""
        if self._following:
            self._following()
        followed = {*self.lengths, *self.timers}
        self._following = async_track_state_change_event(self.hass, followed, self._changed)
        return followed

    def _end(self, entity_id: str) -> datetime | None:
        timer = self.timers.get(entity_id)
        return dt_util.parse_datetime(timer["end"]) if timer else None

    def _state(self, entity_id: str) -> str | None:
        state = self.hass.states.get(entity_id)
        return state.state if state else None

    @callback
    def _changed(self, event: Event[EventStateChangedData]) -> None:
        old, new = event.data["old_state"], event.data["new_state"]
        if new and (old is None or old.state != new.state):
            self._check(new.entity_id)

    @callback
    def _check(self, entity_id: str) -> None:
        """Bring the countdown in line with the socket."""
        what = decide(self._state(entity_id), self._end(entity_id), dt_util.utcnow())
        if what == "start" and entity_id in self.lengths:
            self._count(entity_id, self.lengths[entity_id])
        elif what == "forget":
            del self.timers[entity_id]
            if entity_id in self._planned:
                self._planned.pop(entity_id)()
            self._publish()
        elif what == "finish":
            self._plan(entity_id, dt_util.utcnow())

    @callback
    def _count(self, entity_id: str, minutes: int) -> None:
        """Start the countdown again."""
        end = dt_util.utcnow().replace(microsecond=0) + timedelta(minutes=minutes)
        self.timers[entity_id] = {"end": end.isoformat(), "minutes": minutes}
        self._plan(entity_id, end)
        self._publish()

    @callback
    def _publish(self) -> None:
        """Remember the countdowns and tell the dashboards."""
        self._store.async_delay_save(lambda: self.timers, 1)
        async_dispatcher_send(self.hass, SIGNAL_TIMERS)

    @callback
    def _plan(self, entity_id: str, when: datetime | None) -> None:
        if entity_id in self._planned:
            self._planned.pop(entity_id)()

        async def finish(_now: datetime) -> None:
            await self._finish(entity_id)

        self._planned[entity_id] = async_track_point_in_utc_time(self.hass, finish, when or dt_util.utcnow())

    async def _finish(self, entity_id: str) -> None:
        """Turn the socket off. Until it says that it is off, try again every minute."""
        if self._state(entity_id) == "off":
            self._check(entity_id)
            return
        self._plan(entity_id, dt_util.utcnow() + RETRY)
        if self._state(entity_id) == "on":
            try:
                await self.hass.services.async_call("switch", SERVICE_TURN_OFF, {ATTR_ENTITY_ID: entity_id}, blocking=True)
            except HomeAssistantError as err:
                _LOGGER.warning("%s was not turned off, next try in a minute: %s", entity_id, err)

    async def async_turn_on_for(self, entity_id: str, minutes: int, context: Context) -> None:
        """Turn a socket on, or only change the time when it is on."""
        state = self.hass.states.get(entity_id)
        if state is None or state.state not in ("on", "off"):
            raise ServiceValidationError(f"{state.name if state else entity_id} teď neodpovídá")
        self._count(entity_id, minutes)
        self._follow()
        if state.state == "on":
            return
        try:
            await self.hass.services.async_call("switch", SERVICE_TURN_ON, {ATTR_ENTITY_ID: entity_id}, blocking=True, context=context)
        except HomeAssistantError:
            if self._state(entity_id) == "off":
                self._check(entity_id)
            raise
