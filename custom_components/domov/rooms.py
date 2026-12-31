"""Rooms: what is written in domov.yaml, filled in from the areas of Home Assistant."""

from __future__ import annotations

from collections.abc import Collection
from typing import Any

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import area_registry as ar, device_registry as dr, entity_registry as er

OPENING_CLASSES = {"window", "door", "opening"}
PAGE_DOMAINS = {"light", "fan", "climate", "camera"}
PAGE_ITEMS = ("temperature", "openings", "sockets", "lights", "sections")


@callback
def _entries(hass: HomeAssistant, area_id: str) -> list[er.RegistryEntry]:
    """Visible entities of an area, those that take it from their device included."""
    registry = er.async_get(hass)
    entries = list(er.async_entries_for_area(registry, area_id))
    for device in dr.async_entries_for_area(dr.async_get(hass), area_id):
        entries.extend(entry for entry in er.async_entries_for_device(registry, device.id) if entry.area_id is None)
    return [entry for entry in entries if entry.hidden_by is None and entry.entity_category is None]


@callback
def async_openings(hass: HomeAssistant, area_id: str, hide: Collection[str] = ()) -> list[dict[str, Any]]:
    """Windows and doors of an area."""
    return [
        {"entity": entry.entity_id, **({"door": True} if (entry.device_class or entry.original_device_class) == "door" else {})}
        for entry in _entries(hass, area_id)
        if entry.domain == "binary_sensor" and (entry.device_class or entry.original_device_class) in OPENING_CLASSES and entry.entity_id not in hide
    ]


@callback
def async_rooms(hass: HomeAssistant, settings: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """All rooms. An area with a chosen thermometer or hygrometer is a room even when domov.yaml does not know it."""
    areas = ar.async_get(hass)
    rooms: dict[str, dict[str, Any]] = {}
    taken: set[str] = set()
    for key, spec in (settings.get("rooms") or {}).items():
        room = dict(spec)
        if area := areas.async_get_area(spec["area"]) if spec.get("area") else None:
            taken.add(area.id)
            room.setdefault("name", area.name)
            for name, value in (("temperature", area.temperature_entity_id), ("humidity", area.humidity_entity_id)):
                if value:
                    room.setdefault(name, value)
            if openings := async_openings(hass, area.id, spec.get("hide", ())):
                written = {item["entity"] for item in room.get("openings", ())}
                room["openings"] = [*room.get("openings", ()), *(item for item in openings if item["entity"] not in written)]
        else:
            taken |= {key, spec.get("name", key)}
        rooms[key] = room
    for area in areas.async_list_areas():
        if area.id in taken or area.name in taken or not (area.temperature_entity_id or area.humidity_entity_id):
            continue
        room = {"area": area.id, "name": area.name, "temperature": area.temperature_entity_id, "humidity": area.humidity_entity_id}
        if openings := async_openings(hass, area.id):
            room["openings"] = openings
        rooms[area.id] = {name: value for name, value in room.items() if value}
    return rooms


@callback
def async_pages(hass: HomeAssistant, settings: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Rooms that have something to show on a page of their own."""
    rooms = async_rooms(hass, settings)
    areas = ar.async_get(hass)
    known = {room.get("area") for room in rooms.values()} | {room.get("name") for room in rooms.values()} | set(rooms)
    pages = {
        key: {"icon": area.icon if (area := areas.async_get_area(room.get("area", ""))) else None, **room}
        for key, room in rooms.items()
        if any(room.get(name) for name in PAGE_ITEMS)
        or any(entry.domain in PAGE_DOMAINS and entry.entity_id not in room.get("hide", ()) and not (entry.domain == "light" and "lights" in room) for entry in _entries(hass, room.get("area", key)))
    }
    for area in areas.async_list_areas():
        if area.id not in known and area.name not in known and any(entry.domain in PAGE_DOMAINS for entry in _entries(hass, area.id)):
            pages[area.id] = {"area": area.id, "name": area.name, "icon": area.icon}
    return pages
