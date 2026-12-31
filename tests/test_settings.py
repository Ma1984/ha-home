"""Checks of domov.yaml: what is accepted, what is refused and that a bad text never replaces a good file."""

from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))

from custom_components.domov.settings import SettingsError, SettingsFile, check, parse  # noqa: E402

GOOD = "rooms:\n  bedroom:\n    name: Bedroom\n    temperature: sensor.bedroom_temperature\n"


def test_template_is_valid(tmp_path: Path) -> None:
    file = SettingsFile(str(tmp_path))
    assert file.load()["rooms"] == {}
    assert "# Nastavení" in file.text()


def test_empty_sections_are_ignored() -> None:
    assert check({"rooms": None, "tiles": {"value_size": 30}}) == {"tiles": {"value_size": 30}}
    assert check(None) == {}


@pytest.mark.parametrize(
    ("text", "part"),
    [
        ("rooms:\n  bedroom:\n    icon: mdi:bed\n", "rooms → bedroom: chybí „name“"),
        ("rooms:\n  bedroom:\n    name: Bedroom\n    temperature: teplota\n", "rooms → bedroom → temperature"),
        ("pokoje: {}\n", "pokoje"),
        ("tiles: [1", "řádku 1"),
        ("tiles:\n\tpadding: 5\n", "řádku 2: odsazuje se mezerami"),
        ("- a\n", "tiles: nebo rooms:"),
    ],
)
def test_bad_text_is_refused_and_file_kept(tmp_path: Path, text: str, part: str) -> None:
    file = SettingsFile(str(tmp_path))
    file.save(GOOD)
    with pytest.raises(SettingsError) as err:
        file.save(text)
    assert part in str(err.value)
    assert file.text() == GOOD


def test_save_keeps_backup(tmp_path: Path) -> None:
    file = SettingsFile(str(tmp_path))
    file.save(GOOD)
    file.save(GOOD.replace("Bedroom", "Room"))
    assert (tmp_path / "domov.yaml.bak").read_text(encoding="utf-8") == GOOD
    assert file.load()["rooms"]["bedroom"]["name"] == "Room"


@pytest.mark.parametrize(
    ("text", "part"),
    [
        ("tiles:\n  value_size: 500\n", "10 až 60"),
        ("tiles:\n  value_size: true\n", "ne „true“"),
        ("tiles:\n  valu_size: 26\n", "nemá to být „value_size“?"),
        ("limits:\n  cold_below: 25\n  warm_above: 22\n", "musí být méně"),
        ("access:\n  users: [nekdo]\n", "není ID uživatele"),
        (GOOD + "    humidity: sensor.bedroom_temperature\n", "stejný senzor"),
        (GOOD + "    icon: bed\n", "není ikona"),
        (GOOD + "    page: bedroom\n", "není stránka"),
        (GOOD + "    opening: { entity: sensor.window }\n", "binary_sensor"),
        (GOOD + "    dehumidifier: { entity: switch.a, timer: timer.a, minutes: [0] }\n", "1. položka: čekám celé číslo 1 až 1440"),
        (GOOD + "    dehumidifier: { entity: switch.a, auto_off: ano }\n", "auto_off"),
        (GOOD + "  bedroom:\n    name: Other\n", "je v souboru dvakrát, podruhé na řádku 5"),
        ("network:\n  rename:\n    - ['([', x]\n", "regulární výraz"),
        ("theme:\n  dark:\n    --card-background-color: red\n", "bez „--“"),
        ("activity_colors: [red, { contains: x, color: blue }]\n", "musí být poslední"),
    ],
)
def test_nonsense_is_refused(text: str, part: str) -> None:
    with pytest.raises(SettingsError) as err:
        parse(text)
    assert part in str(err.value)


def test_all_mistakes_are_reported_at_once() -> None:
    with pytest.raises(SettingsError) as err:
        check({"tiles": {"value_size": 500, "paddin": 1}, "rooms": {"a": {"name": "A", "icon": "x"}}})
    assert str(err.value).count(" · ") == 2


def test_room_can_come_from_an_area() -> None:
    settings = check({"rooms": {"bedroom": {"area": "bedroom", "opening": None, "limits": {"cold_below": 17}}}})
    assert settings["rooms"]["bedroom"] == {"area": "bedroom", "limits": {"cold_below": 17}}
