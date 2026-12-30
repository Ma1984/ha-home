"""Reading, checking and saving of /config/domov.yaml."""

from __future__ import annotations

from pathlib import Path
import shutil
from typing import Any

import voluptuous as vol

from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.util.yaml import Secrets, load_yaml, parse_yaml

from .const import BACKUP_FILE, SETTINGS_FILE

OPENING = vol.Schema({vol.Required("entity"): cv.entity_id, vol.Optional("memory"): str, vol.Optional("door"): bool}, extra=vol.ALLOW_EXTRA)
DEHUMIDIFIER = vol.Schema(
    {
        vol.Required("entity"): cv.entity_id,
        vol.Required("timer"): cv.entity_id,
        vol.Optional("power"): cv.entity_id,
        vol.Optional("connected"): cv.entity_id,
        vol.Optional("automation"): cv.entity_id,
        vol.Optional("minutes"): [vol.Coerce(int)],
    },
    extra=vol.ALLOW_EXTRA,
)
CARD = vol.Schema({vol.Required("type"): str}, extra=vol.ALLOW_EXTRA)
LIGHT = vol.Schema({vol.Required("entity"): cv.entity_id}, extra=vol.ALLOW_EXTRA)
SECTION = vol.Schema({vol.Optional("title"): str, vol.Required("cards"): [CARD]}, extra=vol.ALLOW_EXTRA)
ROOM = vol.Schema(
    {
        vol.Required("name"): str,
        vol.Optional("icon"): str,
        vol.Optional("temperature"): cv.entity_id,
        vol.Optional("humidity"): cv.entity_id,
        vol.Optional("opening"): OPENING,
        vol.Optional("dehumidifier"): DEHUMIDIFIER,
        vol.Optional("water"): LIGHT,
        vol.Optional("lights"): [LIGHT],
        vol.Optional("sections"): [SECTION],
    },
    extra=vol.ALLOW_EXTRA,
)
THEME = vol.Schema({vol.Optional("common"): dict, vol.Optional("light"): dict, vol.Optional("dark"): dict})
SCHEMA = vol.Schema(
    {
        vol.Optional("tiles"): dict,
        vol.Optional("limits"): dict,
        vol.Optional("access"): vol.Schema({vol.Optional("users"): [str], vol.Optional("message"): str}),
        vol.Optional("sources"): {str: cv.entity_id},
        vol.Optional("rooms"): {cv.slug: ROOM},
        vol.Optional("network"): dict,
        vol.Optional("programs"): dict,
        vol.Optional("offline_names"): dict,
        vol.Optional("theme"): THEME,
    }
)

TEMPLATE = """\
# Nastavení doplňku Domov. Po uložení se změny samy projeví do čtvrt minuty, restart není potřeba.
# Když je v souboru chyba, platí dál poslední správná verze a HA na chybu upozorní v Nastavení → Systém → Opravy.

# Vzhled všech dlaždic najednou (velikosti v pixelech, síla podbarvení v procentech).
tiles:
  value_size: 26
  unit_size: 18
  name_size: 14
  strip_size: 12

# Kdo smí na zamčená tlačítka kromě správce (ID uživatelů).
access:
  users: []
  message: Tohle může jen správce.

# Pokoje. V kartě „Domov – Pokoj“ pak stačí vybrat pokoj a co ukázat.
rooms: {}
#  loznice:
#    name: Ložnice
#    icon: mdi:bed-king
#    temperature: sensor.loznice_teplota
#    humidity: sensor.loznice_vlhkost
"""


class SettingsError(HomeAssistantError):
    """The settings file cannot be used."""


def _describe(err: vol.Invalid) -> str:
    """Tell where in the file the problem is."""
    first = err.errors[0] if isinstance(err, vol.MultipleInvalid) else err
    place = " → ".join(str(part) for part in first.path)
    return f"{place}: {first.msg}" if place else first.msg


def check(data: Any) -> dict[str, Any]:
    """Validate parsed settings."""
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise SettingsError("Soubor musí obsahovat položky jako tiles: nebo rooms:")
    # An empty section ("rooms:") is the same as a missing one.
    data = {key: value for key, value in data.items() if value is not None}
    try:
        return SCHEMA(data)
    except vol.Invalid as err:
        raise SettingsError(_describe(err)) from err


class SettingsFile:
    """The file with everything that the tiles share. All methods are blocking."""

    def __init__(self, config_dir: str) -> None:
        """Remember where the file is."""
        self.config_dir = Path(config_dir)
        self.path = self.config_dir / SETTINGS_FILE

    def ensure(self) -> None:
        """Create the file with comments when it does not exist."""
        if not self.path.exists():
            self.path.write_text(TEMPLATE, encoding="utf-8")

    def stamp(self) -> tuple[int, int] | None:
        """Return a value that changes with the file."""
        try:
            stat = self.path.stat()
        except FileNotFoundError:
            return None
        return stat.st_mtime_ns, stat.st_size

    def text(self) -> str:
        """Return the file as it is, comments included."""
        self.ensure()
        return self.path.read_text(encoding="utf-8")

    def load(self) -> dict[str, Any]:
        """Read and validate the file."""
        self.ensure()
        try:
            return check(load_yaml(str(self.path), Secrets(self.config_dir)))
        except SettingsError:
            raise
        except HomeAssistantError as err:
            raise SettingsError(str(err)) from err

    def save(self, text: str) -> None:
        """Validate a new text, keep the previous one as a backup and write it."""
        try:
            check(parse_yaml(text))
        except SettingsError:
            raise
        except HomeAssistantError as err:
            raise SettingsError(str(err)) from err
        if self.path.exists():
            shutil.copyfile(self.path, self.config_dir / BACKUP_FILE)
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(text if text.endswith("\n") else f"{text}\n", encoding="utf-8")
        temporary.replace(self.path)
