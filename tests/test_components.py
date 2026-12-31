"""Components from the user interface and rooms put together from them."""

from pathlib import Path
import sys
from types import MappingProxyType

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))

from custom_components.domov.components import KINDS, from_rooms, merge, problem, schema, title  # noqa: E402
from homeassistant.config_entries import ConfigSubentry  # noqa: E402

FILE = {
    "tiles": {"value_size": 30},
    "rooms": {
        "kids": {
            "area": "detsky_pokoj",
            "name": "Kids",
            "temperature": "sensor.t",
            "humidity": "sensor.h",
            "pollution": "sensor.pm25",
            "limits": {"humid_above": 60},
            "opening": {"entity": "binary_sensor.w", "door": True},
            "dehumidifier": {"entity": "switch.d", "auto_off": 90, "minutes": [30, 90]},
            "lights": [{"entity": "switch.tree", "name": "Tree", "visibility": [{"condition": "state", "entity": "input_boolean.xmas", "state": "on"}]}],
            "sections": [{"title": "Dryer", "cards": [{"type": "custom:domov-device", "entity": "sensor.dryer", "phase": "sensor.phase"}, {"type": "markdown", "content": "x"}]}],
        }
    },
}


def subentries(found: list) -> list[ConfigSubentry]:
    return [ConfigSubentry(data=MappingProxyType(data), subentry_type=kind, title="x", unique_id=key) for kind, data, key in found]


def test_rooms_from_the_file_are_the_same_as_components() -> None:
    found = from_rooms(FILE["rooms"])
    assert [kind for kind, _, _ in found] == ["room", "climate", "opening", "socket", "light", "appliance", "card"]
    for kind, data, _ in found:
        schema(kind)
        assert problem(kind, data, []) is None
        assert set(data) <= {"area", *KINDS[kind].fields}
    room = merge({"tiles": {}}, subentries(found))["rooms"]["kids"]
    assert room["temperature"] == "sensor.t" and room["pollution"] == "sensor.pm25" and room["limits"] == {"humid_above": 60}
    assert room["openings"] == [{"entity": "binary_sensor.w", "door": True}]
    assert room["sockets"] == [{"entity": "switch.d", "auto_off": 90, "minutes": [30, 90], "empty_water": True}]
    assert room["lights"] == FILE["rooms"]["kids"]["lights"]
    assert [card["type"] for section in room["sections"] for card in section["cards"]] == ["custom:domov-device", "markdown"]
    # With the file still there nothing is doubled, except for the free cards that cannot be compared.
    both = merge({"rooms": {"kids": {**FILE["rooms"]["kids"], "sections": []}}}, subentries(found))["rooms"]["kids"]
    assert len(both["openings"]) == len(both["sockets"]) == len(both["lights"]) == 1


def test_more_of_the_same_and_a_new_area() -> None:
    windows = [("opening", {"area": "attic", "entity": f"binary_sensor.w{number}"}, None) for number in (1, 2)]
    assert [item["entity"] for item in merge({}, subentries(windows))["rooms"]["attic"]["openings"]] == ["binary_sensor.w1", "binary_sensor.w2"]


@pytest.mark.parametrize(
    ("kind", "data", "others", "found"),
    [
        ("climate", {"area": "a", "temperature": "sensor.t", "humidity": "sensor.t"}, [], ("humidity", "same_sensor")),
        ("climate", {"area": "a", "temperature": "sensor.t"}, [{"area": "a"}], ("area", "already_used")),
        ("light", {"area": "a", "entity": "light.a"}, [{"area": "b", "entity": "light.a"}], ("entity", "already_used")),
        ("socket", {"area": "a", "entity": "switch.a", "minutes": ["hodina"]}, [], ("minutes", "not_minutes")),
        ("card", {"area": "a", "card": "text"}, [], ("card", "not_a_card")),
        ("light", {"area": "a", "entity": "light.a"}, [{"area": "a", "entity": "light.b"}], None),
    ],
)
def test_problems(kind: str, data: dict, others: list, found: tuple | None) -> None:
    assert problem(kind, data, others) == found


def test_title() -> None:
    assert title("room", {"name": "Terezka"}, "Dětský pokoj", None) == "Terezka"
    assert title("socket", {}, "Ložnice", "Zásuvka 1") == "Ložnice – Odvlhčovač nebo sušák"
    assert title("light", {}, "Ložnice", "Lampička") == "Ložnice – Lampička"
