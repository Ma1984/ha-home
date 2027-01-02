"""Checks of domov.yaml: what is accepted, what is refused and that a bad text never replaces a good file."""

from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))

from custom_components.domov.settings import SettingsError, SettingsFile, check, parse  # noqa: E402

GOOD = "limits:\n  idle_power: 60\n"


def test_template_is_valid(tmp_path: Path) -> None:
    file = SettingsFile(str(tmp_path))
    assert file.load()["tiles"]["value_size"] == 26
    assert "# Nastavení" in file.text()


def test_empty_sections_are_ignored() -> None:
    assert check({"limits": None, "tiles": {"value_size": 30}}) == {"tiles": {"value_size": 30}}
    assert check(None) == {}


@pytest.mark.parametrize(
    ("text", "part"),
    [
        ("sources:\n  weather: light.a\n", "weather"),
        ("limits:\n  idle_power: hodina\n", "idle_power"),
        ("auto_off:\n  switch.a: 60\n", "auto_off"),
        ("pokoje: {}\n", "pokoje"),
        ("tiles: [1", "řádku 1"),
        ("tiles:\n\tpadding: 5\n", "řádku 2: odsazuje se mezerami"),
        ("- a\n", "tiles: nebo limits:"),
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
    file.save(GOOD.replace("60", "90"))
    assert (tmp_path / "domov.yaml.bak").read_text(encoding="utf-8") == GOOD
    assert file.load()["limits"]["idle_power"] == 90


@pytest.mark.parametrize(
    ("text", "part"),
    [
        ("tiles:\n  value_size: 500\n", "10 až 60"),
        ("tiles:\n  value_size: true\n", "ne „true“"),
        ("tiles:\n  valu_size: 26\n", "nemá to být „value_size“?"),
        ("limits:\n  cold_below: 25\n  warm_above: 22\n", "musí být méně"),
        ("access:\n  users: [nekdo]\n", "není ID uživatele"),
        (GOOD + "  idle_power: 30\n", "je v souboru dvakrát, podruhé na řádku 3"),
        (GOOD + "  pollution_level: 9\n", "1 až 5"),
        ("network:\n  rename:\n    - ['([', x]\n", "regulární výraz"),
        ("theme:\n  dark:\n    --card-background-color: red\n", "bez „--“"),
        ("air:\n  co2: [800, 1000, 1400]", "čekám čtyři čísla"),
        ("air:\n  colors: [green, red]", "pět barev"),
        ("colors:\n  orange: dlazdice", "none, strip, tile"),
        ("colors:\n  oragne: tile", "nemá to být „orange“"),
        ("graphs:\n  humidity:\n    range: [75, 55]", "menší než druhé"),
        ("graphs:\n  air:\n    color: modrá", "není barva"),
        ("air:\n  pm25: [25, 20, 10, 50]", "od nejnižšího"),
    ],
)
def test_nonsense_is_refused(text: str, part: str) -> None:
    with pytest.raises(SettingsError) as err:
        parse(text)
    assert part in str(err.value)


def test_all_mistakes_are_reported_at_once() -> None:
    with pytest.raises(SettingsError) as err:
        check({"tiles": {"value_size": 500, "paddin": 1}, "limits": {"idle_power": -1}})
    assert str(err.value).count(" · ") == 2
