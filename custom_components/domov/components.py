"""Components added in the user interface: each one belongs to an area, a room is put together from them."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigSubentry
from homeassistant.helpers.selector import (
    AreaSelector,
    BooleanSelector,
    EntitySelector,
    EntitySelectorConfig,
    IconSelector,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    ObjectSelector,
    SelectSelector,
    SelectSelectorConfig,
    TextSelector,
)

AREA = "area"
DEVICE_CARD = "custom:domov-device"
APPLIANCE_PARTS = ("phase", "end", "program", "last")


def _entity(*domains: str, classes: Iterable[str] = (), multiple: bool = False) -> EntitySelector:
    """Choose an entity that can do the job."""
    config: dict[str, Any] = {"multiple": multiple}
    if domains:
        config["filter"] = [{"domain": domain, **({"device_class": list(classes)} if classes else {})} for domain in domains]
    return EntitySelector(EntitySelectorConfig(**config))


def _number(low: float, high: float, unit: str) -> NumberSelector:
    return NumberSelector(NumberSelectorConfig(min=low, max=high, step=1, unit_of_measurement=unit, mode=NumberSelectorMode.BOX))


POLLUTION_CLASSES = ["volatile_organic_compounds_parts", "volatile_organic_compounds", "pm25", "pm1", "pm10", "carbon_dioxide"]
TEXT, ICON, YES_NO = TextSelector(), IconSelector(), BooleanSelector()
SHOWN_WHEN = _entity("input_boolean", "binary_sensor", "switch", "schedule")


@dataclass(frozen=True)
class Kind:
    """What a component asks for. The first field after the area is what the component stands on."""

    label: str
    fields: dict[str, Any]
    required: tuple[str, ...] = ()
    # Only one in a room, otherwise only one for an entity.
    single: bool = False


KINDS: dict[str, Kind] = {
    "room": Kind("Místnost", {"name": TEXT, "icon": ICON, "hide": _entity(multiple=True)}, single=True),
    "climate": Kind(
        "Teplota, vlhkost a vzduch",
        {
            "temperature": _entity("sensor", classes=["temperature"]),
            "humidity": _entity("sensor", classes=["humidity"]),
            "pollution": _entity("sensor", classes=POLLUTION_CLASSES),
            "steam": YES_NO,
            "humid_above": _number(30, 100, "%"),
            "corner_humid_above": _number(50, 100, "%"),
        },
        ("temperature",),
        single=True,
    ),
    "opening": Kind("Okno nebo dveře", {"entity": _entity("binary_sensor", classes=["window", "door", "opening", "garage_door"]), "door": YES_NO, "name": TEXT, "warning": TEXT}, ("entity",)),
    "socket": Kind(
        "Odvlhčovač nebo sušák",
        {
            "entity": _entity("switch"),
            "name": TEXT,
            "auto_off": _number(1, 1440, "min"),
            "minutes": SelectSelector(SelectSelectorConfig(options=["30", "60", "120", "180"], multiple=True, custom_value=True)),
            "empty_water": YES_NO,
            "power": _entity("sensor", classes=["power"]),
            "connected": _entity("binary_sensor"),
        },
        ("entity",),
    ),
    "light": Kind("Světlo", {"entity": _entity("light", "switch"), "name": TEXT, "icon": ICON, "place": TEXT, "shown_when": SHOWN_WHEN}, ("entity",)),
    "appliance": Kind(
        "Spotřebič",
        {
            "entity": _entity("sensor", "binary_sensor", "switch"),
            "name": TEXT,
            "phase": _entity("sensor", "select"),
            "end": _entity("sensor", classes=["timestamp"]),
            "program": _entity("sensor", "select"),
            "last": _entity("input_datetime", "sensor"),
            "shown_when": SHOWN_WHEN,
        },
        ("entity",),
    ),
    "tile": Kind("Jiná dlaždice", {"entity": _entity(), "name": TEXT, "icon": ICON, "shown_when": SHOWN_WHEN}, ("entity",)),
    "card": Kind("Vlastní karta", {"title": TEXT, "card": ObjectSelector()}, ("card",)),
}
DEFAULTS: dict[str, dict[str, Any]] = {"socket": {"auto_off": 60, "minutes": ["60", "120"], "empty_water": True}}


def schema(kind: str) -> vol.Schema:
    """The form. Values are only suggested, so that a field can be emptied."""
    spec = KINDS[kind]
    return vol.Schema({vol.Required(AREA): AreaSelector(), **{(vol.Required if name in spec.required else vol.Optional)(name): selector for name, selector in spec.fields.items()}})


def problem(kind: str, data: Mapping[str, Any], others: Iterable[Mapping[str, Any]]) -> tuple[str, str] | None:
    """Return the field and what is wrong with it."""
    spec = KINDS[kind]
    if kind == "climate" and data["temperature"] == data.get("humidity"):
        return "humidity", "same_sensor"
    if kind == "card" and not (isinstance(data["card"], dict) and isinstance(data["card"].get("type"), str)):
        return "card", "not_a_card"
    if kind == "socket":
        try:
            if not all(1 <= int(value) <= 1440 for value in data.get("minutes", [])):
                raise ValueError
        except ValueError:
            return "minutes", "not_minutes"
    shared = AREA if spec.single else "entity" if "entity" in spec.fields else None
    if shared and any(other.get(shared) == data[shared] for other in others):
        return shared, "already_used"
    return None


def title(kind: str, data: Mapping[str, Any], room: str, entity_name: str | None) -> str:
    """The name in the list of components."""
    if kind == "room":
        return data.get("name") or room
    what = data.get("name") or data.get("title") or (entity_name if kind in ("light", "appliance", "tile") else None) or KINDS[kind].label
    return f"{room} – {what}"


def _shown(data: Mapping[str, Any]) -> dict[str, Any]:
    return {"visibility": [{"condition": "state", "entity": data["shown_when"], "state": "on"}]} if data.get("shown_when") else {}


def _some(data: Mapping[str, Any], *names: str) -> dict[str, Any]:
    return {name: data[name] for name in names if data.get(name) not in (None, "")}


def _apply(kind: str, data: Mapping[str, Any], room: dict[str, Any]) -> None:
    """Add a component to its room."""

    def add(name: str, item: dict[str, Any]) -> None:
        room[name] = [each for each in room.get(name, []) if "entity" not in item or each.get("entity") != item["entity"]] + [item]

    if kind == "room":
        room.update(_some(data, "name", "icon", "hide"))
    elif kind == "climate":
        room.update(_some(data, "temperature", "humidity", "pollution", "steam"))
        if limits := {name: data[name] for name in ("humid_above", "corner_humid_above") if data.get(name) is not None}:
            room["limits"] = {**room.get("limits", {}), **limits}
    elif kind == "opening":
        add("openings", _some(data, "entity", "door", "name", "warning"))
    elif kind == "socket":
        minutes = sorted(int(value) for value in data.get("minutes", []))
        auto_off = {"auto_off": int(data["auto_off"])} if data.get("auto_off") else {}
        add("sockets", {**_some(data, "entity", "name", "power", "connected"), **auto_off, **({"minutes": minutes} if minutes else {}), "empty_water": data.get("empty_water", False)})
    elif kind == "light":
        add("lights", {**_some(data, "entity", "name", "icon", "place"), **_shown(data)})
    else:
        if kind == "card":
            card = data["card"]
        else:
            card = {"type": DEVICE_CARD, **_some(data, "entity", "name", "icon", *APPLIANCE_PARTS), **_shown(data)}
        room["sections"] = [*room.get("sections", []), {**_some(data, "title"), "cards": [card]}]


def merge(settings: Mapping[str, Any], components: Iterable[ConfigSubentry]) -> dict[str, Any]:
    """Settings with rooms put together from the components. What is still written in domov.yaml stays under them."""
    rooms: dict[str, dict[str, Any]] = {}
    keys: dict[str, str] = {}
    for key, spec in (settings.get("rooms") or {}).items():
        room = {name: value for name, value in spec.items() if name not in ("opening", "dehumidifier")}
        for old, new in (("opening", "openings"), ("dehumidifier", "sockets")):
            if old in spec:
                room[new] = [spec[old]]
        rooms[key] = room
        if AREA in spec:
            keys[spec[AREA]] = key
    # Rooms first: they give the order and the key, under which the room has its page and sensors.
    ordered = sorted(components, key=lambda component: component.subentry_type != "room")
    for component in ordered:
        if component.subentry_type not in KINDS:
            continue
        area = component.data[AREA]
        if component.subentry_type == "room" and component.unique_id and area not in keys:
            keys[area] = component.unique_id
        key = keys.setdefault(area, area)
        _apply(component.subentry_type, component.data, rooms.setdefault(key, {AREA: area}))
    return {**settings, "rooms": rooms}


def from_rooms(rooms: Mapping[str, Mapping[str, Any]]) -> list[tuple[str, dict[str, Any], str | None]]:
    """Components for rooms written in domov.yaml: kind, data and the key of the room."""
    result: list[tuple[str, dict[str, Any], str | None]] = []
    for key, room in rooms.items():
        area = room.get(AREA)
        if not area:
            # Without an area there is nothing to attach the components to, such a room stays in the file.
            continue
        result.append(("room", {AREA: area, **_some(room, "name", "icon", "hide")}, key))
        if room.get("temperature"):
            limits = {name: value for name, value in (room.get("limits") or {}).items() if name in ("humid_above", "corner_humid_above")}
            result.append(("climate", {AREA: area, **_some(room, "temperature", "humidity", "pollution", "steam"), **limits}, None))
        if opening := room.get("opening"):
            result.append(("opening", {AREA: area, **_some(opening, "entity", "door", "name", "warning")}, None))
        if (socket := room.get("dehumidifier")) and "timer" not in socket:
            data = {**DEFAULTS["socket"], **_some(socket, "entity", "name", "power", "connected", "auto_off"), "empty_water": socket.get("empty_water", True)}
            result.append(("socket", {AREA: area, **data, **({"minutes": [str(value) for value in socket["minutes"]]} if "minutes" in socket else {})}, None))
        for light in room.get("lights", []):
            when = light.get("visibility") or [{}]
            shown = {"shown_when": when[0]["entity"]} if when[0].get("state") == "on" and when[0].get("entity") else {}
            result.append(("light", {AREA: area, **_some(light, "entity", "name", "icon", "place"), **shown}, None))
        for section in room.get("sections", []):
            for card in section["cards"]:
                known = set(card) <= {"type", "entity", "name", "icon", "grid_options", *APPLIANCE_PARTS} and "entity" in card and card["type"] in (DEVICE_CARD, "tile")
                if known:
                    kind = "appliance" if any(part in card for part in APPLIANCE_PARTS) else "tile"
                    result.append((kind, {AREA: area, **{name: value for name, value in card.items() if name in KINDS[kind].fields}}, None))
                else:
                    result.append(("card", {AREA: area, **_some(section, "title"), "card": dict(card)}, None))
    return result
