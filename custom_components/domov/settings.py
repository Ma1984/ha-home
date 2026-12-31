"""Reading, checking and saving of /config/domov.yaml."""

from __future__ import annotations

from collections.abc import Callable
from difflib import get_close_matches
from pathlib import Path
import re
import shutil
from typing import Any

import voluptuous as vol
import yaml

from homeassistant.exceptions import HomeAssistantError
from homeassistant.util.yaml import Secrets, load_yaml, parse_yaml

from .const import BACKUP_FILE, SETTINGS_FILE

ENTITY = re.compile(r"^[a-z][a-z0-9_]*\.[a-z0-9_]+$")
ICON = re.compile(r"^[a-z][a-z0-9_-]*:[a-z0-9_-]+$")
SLUG = re.compile(r"^[a-z0-9_]+$")
USER = re.compile(r"^[0-9a-f]{32}$")
COLORS = (
    "red orange amber yellow green blue grey pink purple deep-purple indigo light-blue cyan teal light-green lime deep-orange brown light-grey dark-grey blue-grey black white "
    "primary accent disabled primary-text secondary-text error warning success info"
).split()
MAX_ERRORS = 5

type Validator = Callable[[Any], Any]


# ---- values


def shown(value: Any) -> str:
    """A value as it is written in YAML."""
    return str(value).lower() if isinstance(value, bool) else str(value)


def number(low: float, high: float, whole: bool = False) -> Validator:
    """A number in a range; true/false and numbers in quotes are mistakes."""

    def validate(value: Any) -> Any:
        if isinstance(value, bool) or not isinstance(value, int if whole else int | float) or not low <= value <= high:
            raise vol.Invalid(f"čekám {'celé ' if whole else ''}číslo {low} až {high}, ne „{shown(value)}“")
        return value

    return validate


def text(value: Any) -> str:
    """A text that is not empty. YAML turns a bare yes/no/on/off into true or false."""
    if isinstance(value, bool):
        raise vol.Invalid("yes, no, on a off patří do uvozovek")
    if isinstance(value, int | float):
        return str(value)
    if not isinstance(value, str) or not value.strip():
        raise vol.Invalid("čekám text")
    return value


def yes_no(value: Any) -> bool:
    """Only true or false."""
    if not isinstance(value, bool):
        raise vol.Invalid(f"čekám true nebo false, ne „{value}“")
    return value


def matching(pattern: re.Pattern[str], message: str) -> Validator:
    """A text of a given shape."""

    def validate(value: Any) -> str:
        if not isinstance(value, str) or not pattern.match(value):
            raise vol.Invalid(f"„{value}“ {message}")
        return value

    return validate


def entity(*domains: str) -> Validator:
    """An entity, from given domains if there are any."""

    def validate(value: Any) -> str:
        if not isinstance(value, str) or not ENTITY.match(value):
            raise vol.Invalid(f"„{value}“ není entita, správně je třeba {domains[0] if domains else 'sensor'}.nazev")
        if domains and value.split(".")[0] not in domains:
            raise vol.Invalid(f"čekám {' nebo '.join(f'{domain}.…' for domain in domains)}, ne {value}")
        return value

    return validate


def one_of(*options: Any) -> Validator:
    """One word from a list."""

    def validate(value: Any) -> Any:
        if value not in options:
            raise vol.Invalid(unknown(value, options))
        return value

    return validate


def expression(value: Any) -> str:
    """A regular expression."""
    try:
        re.compile(text(value))
    except re.error as err:
        raise vol.Invalid(f"„{value}“ není platný regulární výraz") from err
    return value


def list_of(item: Validator, *, low: int = 0) -> Validator:
    """A list, with the number of the wrong item in the message."""

    def validate(value: Any) -> list[Any]:
        if not isinstance(value, list) or len(value) < low:
            raise vol.Invalid("čekám seznam (každá položka začíná pomlčkou)")
        return [_in(f"{index}. položka", item, each) for index, each in enumerate(value, 1)]

    return validate


def pair(first: Validator, second: Validator, example: str) -> Validator:
    """Exactly two values."""

    def validate(value: Any) -> list[Any]:
        if not isinstance(value, list) or len(value) != 2:
            raise vol.Invalid(f"čekám dvojici {example}")
        return [first(value[0]), second(value[1])]

    return validate


def _in(place: str, validator: Validator, value: Any) -> Any:
    """Run a validator and add the place to its errors."""
    try:
        return validator(value)
    except vol.Invalid as err:
        err.prepend([place])
        raise


def unknown(word: Any, options: Any) -> str:
    """Suggest what was probably meant."""
    names = [str(option) for option in options]
    near = get_close_matches(str(word), names, 1, 0.7)
    offer = names[:9] if options == tuple(COLORS) else names
    return f"neznám „{word}“, nemá to být „{near[0]}“?" if near else f"neznám „{word}“. Možnosti: {', '.join(offer)}"


def section(fields: dict[str, Validator], *required: str) -> Validator:
    """Named settings. Everything unknown is a typo. All mistakes are reported at once."""

    def validate(value: Any) -> dict[str, Any]:
        if not isinstance(value, dict):
            raise vol.Invalid(f"čekám položky {', '.join(fields)}")
        errors: list[vol.Invalid] = []
        result = {}
        for key, item in value.items():
            if key not in fields:
                errors.append(vol.Invalid(unknown(key, fields)))
            elif item is not None:
                try:
                    result[key] = _in(key, fields[key], item)
                except vol.Invalid as err:
                    errors.append(err)
        errors.extend(vol.Invalid(f"chybí „{key}“") for key in required if key not in result and not any(error.path[:1] == [key] for error in errors))
        if errors:
            raise vol.MultipleInvalid([single for error in errors for single in (error.errors if isinstance(error, vol.MultipleInvalid) else [error])])
        return result

    return validate


def table(key_validator: Validator, item: Validator) -> Validator:
    """Any names with values of one kind."""

    def validate(value: Any) -> dict[str, Any]:
        if not isinstance(value, dict):
            raise vol.Invalid("čekám položky název: hodnota")
        errors: list[vol.Invalid] = []
        result = {}
        for key, each in value.items():
            try:
                result[_in(str(key), key_validator, key)] = _in(str(key), item, each)
            except vol.Invalid as err:
                errors.append(err)
        if errors:
            raise vol.MultipleInvalid([single for error in errors for single in (error.errors if isinstance(error, vol.MultipleInvalid) else [error])])
        return result

    return validate


# ---- the file

icon = matching(ICON, "není ikona, správně je třeba mdi:lamp")
page = matching(re.compile(r"^/\S+$"), "není stránka, správně je třeba /dashboard-home/loznice")
LIMITS = {
    "temperature_drop": number(0.1, 20),
    "cold_below": number(5, 35),
    "warm_above": number(10, 45),
    "dry_below": number(0, 100),
    "humid_above": number(0, 100),
    "corner_humid_above": number(0, 100),
    "idle_power": number(0, 5000),
    "idle_seconds": number(0, 3600),
    "voc_level": number(1, 5, whole=True),
}
WARNING_TEXT = {"name": text, "warning": text}
ROOM = section(
    {
        "name": text,
        "icon": icon,
        "area": matching(SLUG, "není ID oblasti, správně je třeba loznice"),
        "page": page,
        "climate_page": page,
        "temperature": entity("sensor", "input_number", "number"),
        "humidity": entity("sensor", "input_number", "number"),
        "temperature_status": entity("sensor"),
        "humidity_trend": entity("sensor"),
        "mold_risk": entity("sensor"),
        "air_quality": entity("sensor"),
        "voc": entity("sensor"),
        "dust": entity("sensor"),
        "air_purifier": entity("fan", "switch"),
        "activity": entity("sensor", "input_text"),
        "today": text,
        "steam": yes_no,
        "hide": list_of(entity()),
        "opening": section({"entity": entity("binary_sensor", "input_boolean"), "memory": matching(SLUG, "není začátek názvu pomocníků, správně je třeba loznice_okno"), "door": yes_no, **WARNING_TEXT}, "entity"),
        "dehumidifier": section(
            {
                "name": text,
                "entity": entity("switch"),
                "timer": entity("timer"),
                "power": entity("sensor"),
                "connected": entity("binary_sensor"),
                "automation": entity("automation"),
                "minutes": list_of(number(1, 1440, whole=True), low=1),
                "auto_off": number(1, 1440, whole=True),
                "empty_water": yes_no,
            },
            "entity",
        ),
        "limits": section(LIMITS),
        "water": vol.Schema({vol.Required("entity"): entity("binary_sensor")}, extra=vol.ALLOW_EXTRA),
        "lights": list_of(vol.Schema({vol.Required("entity"): entity("light", "switch")}, extra=vol.ALLOW_EXTRA)),
        "sections": list_of(vol.Schema({vol.Optional("title"): text, vol.Required("cards"): [vol.Schema({vol.Required("type"): text}, extra=vol.ALLOW_EXTRA)]}, extra=vol.ALLOW_EXTRA)),
    }
)


def room(value: Any) -> dict[str, Any]:
    """A room and what does not fit together in it."""
    result = ROOM(value)
    if "name" not in result and "area" not in result:
        raise vol.Invalid("chybí „name“ (nebo „area“, odkud se název vezme)")
    if "temperature" in result and result["temperature"] == result.get("humidity"):
        raise vol.Invalid(f"teplota a vlhkost mají stejný senzor {result['temperature']}")
    return result


def limits(value: Any) -> dict[str, Any]:
    """Limits that make sense together."""
    result = section(LIMITS)(value)
    for low, high in (("cold_below", "warm_above"), ("dry_below", "humid_above")):
        if low in result and high in result and result[low] >= result[high]:
            raise vol.Invalid(f"„{low}“ ({result[low]}) musí být méně než „{high}“ ({result[high]})")
    return result


def comfort_limits(value: Any) -> list[Any]:
    """Too cold below, cold below, warm above, too warm above."""
    result = list_of(number(-20, 50))(value)
    if len(result) != 4 or result != sorted(result):
        raise vol.Invalid("čekám čtyři teploty od nejnižší: [moc chladno pod, chladno pod, teplo nad, moc teplo nad]")
    return result


def activity_colors(value: Any) -> list[Any]:
    """Colour rules for the text about what is going on in a room; a plain colour at the end is the default."""
    rule = section({"state": _words, "not": _words, "starts": _words, "contains": _words, "color": one_of(*COLORS)}, "color")
    items = list_of(lambda item: rule(item) if isinstance(item, dict) else one_of(*COLORS)(item), low=1)(value)
    for index, item in enumerate(items[:-1], 1):
        if not isinstance(item, dict) or len(item) < 2:
            raise vol.Invalid(f"{index}. položka je bez podmínky, platí vždy, a proto musí být poslední")
    return items


def _words(value: Any) -> Any:
    return list_of(text, low=1)(value) if isinstance(value, list) else text(value)


THEME_VALUES = table(matching(re.compile(r"^(?!--)[\w-]+$"), "není název proměnné motivu, píše se bez „--“ na začátku"), text)
SETTINGS = section(
    {
        "tiles": section(
            {
                "value_size": number(10, 60),
                "unit_size": number(8, 40),
                "name_size": number(8, 30),
                "strip_size": number(8, 24),
                "icon_size": number(12, 60),
                "padding": number(0, 40),
                "strip_height": number(16, 60),
                "neutral_strip": number(0, 100),
                "warning_strip": number(0, 100),
                "warning_background": number(0, 100),
                "warning_colors": list_of(one_of(*COLORS)),
            }
        ),
        "limits": limits,
        "comfort": section({"heating": comfort_limits, "rest": comfort_limits}, "heating"),
        "dashboard": matching(re.compile(r"^[a-z0-9_-]+-[a-z0-9_-]+$"), "není adresa dashboardu, správně je třeba dashboard-domov"),
        "access": section({"users": list_of(matching(USER, "není ID uživatele. Je to 32 znaků z Nastavení → Osoby → Uživatelé")), "message": text}),
        "sources": section({"temperatures_today": entity("sensor"), "outdoor_air": entity("sensor"), "camera_visits": entity("sensor"), "weather": entity("weather"), "heating_season": entity("input_boolean", "binary_sensor", "switch")}),
        "rooms": table(matching(SLUG, "nemůže být klíč pokoje, smí mít jen malá písmena bez diakritiky, číslice a podtržítka"), room),
        "network": section(
            {
                "pages": table(text, page),
                "unnamed": entity("sensor"),
                "rename": list_of(pair(expression, lambda value: value if value == "" else text(value), "[hledaný text, nový název]")),
                "icons": list_of(pair(expression, icon, "[hledaný text, ikona]")),
            }
        ),
        "programs": table(text, text),
        "activity_colors": activity_colors,
        "offline_names": table(entity(), pair(text, text, "[místo, název]")),
        "theme": section({"common": THEME_VALUES, "light": THEME_VALUES, "dark": THEME_VALUES}),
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

# Pokoje. Oblasti z HA fungují i bez zápisu tady, stačí v kartě „Domov – Pokoj“ vybrat oblast. Sem patří jen to, co oblast neumí.
rooms: {}
#  loznice:
#    area: loznice                      # název, ikona, čidla, okno a světla z oblasti v HA
#    page: /dashboard-domov/loznice     # kam vede klepnutí
#    dehumidifier:
#      entity: switch.loznice_odvlhcovac
#      auto_off: 60                      # za kolik minut po zapnutí se sám vypne
"""


class SettingsError(HomeAssistantError):
    """The settings file cannot be used."""


def _describe(err: vol.Invalid) -> str:
    """Tell where in the file the problems are."""
    errors = err.errors if isinstance(err, vol.MultipleInvalid) else [err]
    lines = []
    for each in errors[:MAX_ERRORS]:
        place = " → ".join(str(part) for part in each.path)
        lines.append(f"{place}: {each.msg}" if place else each.msg)
    if len(errors) > MAX_ERRORS:
        lines.append(f"a ještě {len(errors) - MAX_ERRORS}")
    return " · ".join(lines)


def check(data: Any) -> dict[str, Any]:
    """Validate parsed settings."""
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise SettingsError("Soubor musí obsahovat položky jako tiles: nebo rooms:")
    try:
        # An empty section ("rooms:") is the same as a missing one.
        return SETTINGS(data)
    except vol.Invalid as err:
        raise SettingsError(_describe(err)) from err


def check_duplicates(content: str) -> None:
    """The same name twice in one place: YAML would silently use the last one, for example one of two rooms."""

    def walk(node: yaml.Node | None, place: str) -> None:
        if isinstance(node, yaml.MappingNode):
            seen: set[str] = set()
            for key, value in node.value:
                name = str(key.value)
                if name in seen:
                    raise SettingsError(f"{place}„{name}“ je v souboru dvakrát, podruhé na řádku {key.start_mark.line + 1}")
                seen.add(name)
                walk(value, f"{place}{name} → ")
        elif isinstance(node, yaml.SequenceNode):
            for item in node.value:
                walk(item, place)

    try:
        walk(yaml.compose(content, Loader=yaml.SafeLoader), "")
    except yaml.YAMLError as err:
        mark = getattr(err, "problem_mark", None)
        place = f" na řádku {mark.line + 1}" if mark else ""
        reason = "odsazuje se mezerami, ne tabulátorem" if "'\\t'" in str(err) else getattr(err, "problem", None) or str(err)
        raise SettingsError(f"Chyba v zápisu YAML{place}: {reason}") from err


def parse(content: str) -> dict[str, Any]:
    """Read and validate a text."""
    check_duplicates(content)
    try:
        return check(parse_yaml(content))
    except SettingsError:
        raise
    except HomeAssistantError as err:
        raise SettingsError(str(err)) from err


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
            check_duplicates(self.path.read_text(encoding="utf-8"))
            return check(load_yaml(str(self.path), Secrets(self.config_dir)))
        except SettingsError:
            raise
        except HomeAssistantError as err:
            raise SettingsError(str(err)) from err

    def save(self, text: str) -> None:
        """Validate a new text, keep the previous one as a backup and write it."""
        parse(text)
        if self.path.exists():
            shutil.copyfile(self.path, self.config_dir / BACKUP_FILE)
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(text if text.endswith("\n") else f"{text}\n", encoding="utf-8")
        temporary.replace(self.path)
