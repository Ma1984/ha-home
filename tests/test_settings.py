"""Checks of domov.yaml: what is accepted, what is refused and that a bad text never replaces a good file."""

from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))

from custom_components.domov.settings import SettingsError, SettingsFile, check  # noqa: E402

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
        ("rooms:\n  bedroom:\n    icon: mdi:bed\n", "rooms → bedroom → name"),
        ("rooms:\n  bedroom:\n    name: Bedroom\n    temperature: teplota\n", "rooms → bedroom → temperature"),
        ("pokoje: {}\n", "pokoje"),
        ("tiles: [1", "line 1"),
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
