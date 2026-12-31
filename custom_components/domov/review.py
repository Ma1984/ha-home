"""What is written correctly in domov.yaml but does not fit this Home Assistant: missing entities and users."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er


def _entities(settings: dict[str, Any]) -> Iterator[tuple[str, str]]:
    """Return places and entities written there."""
    yield from (("auto_off", entity_id) for entity_id in settings.get("auto_off") or {})
    yield from ((f"sources → {name}", value) for name, value in (settings.get("sources") or {}).items())
    if unnamed := (settings.get("network") or {}).get("unnamed"):
        yield "network → unnamed", unnamed
    yield from (("offline_names", entity_id) for entity_id in settings.get("offline_names") or {})


@callback
def async_review(hass: HomeAssistant, settings: dict[str, Any]) -> list[str]:
    """Return what looks like a mistake."""
    registry = er.async_get(hass)
    found = []
    for place, entity_id in _entities(settings):
        if hass.states.get(entity_id) is None:
            entry = registry.async_get(entity_id)
            if entry is None:
                found.append(f"{place}: {entity_id} neexistuje")
            elif entry.disabled:
                found.append(f"{place}: {entity_id} je v HA vypnutá")
    return found


async def async_review_users(hass: HomeAssistant, settings: dict[str, Any]) -> list[str]:
    """Return users that do not exist (any more)."""
    users = (settings.get("access") or {}).get("users") or []
    return [f"access → users: uživatel {user} v HA není" for user in users if await hass.auth.async_get_user(user) is None]
