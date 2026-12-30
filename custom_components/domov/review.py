"""What is written correctly in domov.yaml but does not fit this Home Assistant: missing entities, areas and users, swapped sensors."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterator
from typing import Any

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import area_registry as ar, entity_registry as er

EXPECTED_CLASSES = {"temperature": {"temperature"}, "humidity": {"humidity", "moisture"}, "opening": {"window", "door", "opening", "garage_door"}}
CLASS_NAMES = {"temperature": "teplotu", "humidity": "vlhkost", "opening": "okno ani dveře"}


def _entities(settings: dict[str, Any]) -> Iterator[tuple[str, str]]:
    """Return places and entities written there."""
    for key, room in (settings.get("rooms") or {}).items():
        place = f"rooms → {key}"
        for name, value in room.items():
            if isinstance(value, dict):
                yield from ((f"{place} → {name} → {part}", item) for part, item in value.items() if part in ("entity", "timer", "power", "connected", "automation"))
                if memory := value.get("memory"):
                    yield from ((f"{place} → {name} → memory", f"input_datetime.{memory}_{end}") for end in ("otevreno", "zavreno"))
            elif name == "lights":
                yield from ((f"{place} → lights", light["entity"]) for light in value)
            elif isinstance(value, str) and name not in ("name", "icon", "area", "page", "climate_page", "today"):
                yield f"{place} → {name}", value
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

    areas = ar.async_get(hass)
    users: dict[tuple[str, str], list[str]] = defaultdict(list)
    for key, room in (settings.get("rooms") or {}).items():
        if (area := room.get("area")) and areas.async_get_area(area) is None:
            found.append(f"rooms → {key} → area: oblast {area} v HA není")
        for name, classes in EXPECTED_CLASSES.items():
            value = room.get(name)
            entity_id = value.get("entity") if isinstance(value, dict) else value
            if not entity_id:
                continue
            users[name, entity_id].append(room.get("name", key))
            state = hass.states.get(entity_id)
            if state and (device_class := state.attributes.get("device_class")) and device_class not in classes:
                found.append(f"rooms → {key} → {name}: {entity_id} neměří {CLASS_NAMES[name]} (je to {device_class})")
    found.extend(f"rooms: {entity_id} mají jako {name} pokoje {' i '.join(rooms)}" for (name, entity_id), rooms in users.items() if len(rooms) > 1)
    return found


async def async_review_users(hass: HomeAssistant, settings: dict[str, Any]) -> list[str]:
    """Return users that do not exist (any more)."""
    users = (settings.get("access") or {}).get("users") or []
    return [f"access → users: uživatel {user} v HA není" for user in users if await hass.auth.async_get_user(user) is None]
