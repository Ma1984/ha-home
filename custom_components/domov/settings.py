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
    "pollution_level": number(1, 5, whole=True),
    "battery_low": number(0, 100),
    "battery_empty": number(0, 100),
    "filter_low": number(0, 100),
}


def limits(value: Any) -> dict[str, Any]:
    """Limits that make sense together."""
    result = section(LIMITS)(value)
    for low, high in (("cold_below", "warm_above"), ("dry_below", "humid_above"), ("battery_empty", "battery_low")):
        if low in result and high in result and result[low] >= result[high]:
            raise vol.Invalid(f"„{low}“ ({result[low]}) musí být méně než „{high}“ ({result[high]})")
    return result


def air_limits(value: Any) -> list[Any]:
    """The highest value of the grades 1 to 4."""
    result = list_of(number(0, 100000))(value)
    if len(result) != 4 or result != sorted(result):
        raise vol.Invalid("čekám čtyři čísla od nejnižšího: nejvyšší hodnoty pro známku 1, 2, 3 a 4")
    return result


def grade_colors(value: Any) -> list[Any]:
    """Colours of the grades 1 to 5."""
    result = list_of(one_of(*COLORS))(value)
    if len(result) != 5:
        raise vol.Invalid("čekám pět barev pro známky 1 až 5")
    return result


def graph_range(value: Any) -> list[Any]:
    """The lowest and the highest value that a graph always shows."""
    result = pair(number(-1000, 100000), number(-1000, 100000), "[nejmíň, nejvíc]")(value)
    if result[0] >= result[1]:
        raise vol.Invalid("první číslo musí být menší než druhé")
    return result


def comfort_limits(value: Any) -> list[Any]:
    """Too cold below, cold below, warm above, too warm above."""
    result = list_of(number(-20, 50))(value)
    if len(result) != 4 or result != sorted(result):
        raise vol.Invalid("čekám čtyři teploty od nejnižší: [moc chladno pod, chladno pod, teplo nad, moc teplo nad]")
    return result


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
            }
        ),
        "limits": limits,
        "colors": table(one_of(*COLORS), one_of("none", "strip", "tile")),
        "air": section({**dict.fromkeys(("voc_ppb", "voc_ug", "pm25", "pm10", "co2", "aqi"), air_limits), "colors": grade_colors}),
        "graphs": section(dict.fromkeys(("temperature", "humidity", "air"), section({"color": matching(re.compile(r"^#[0-9a-fA-F]{6}$"), "není barva, správně je třeba '#ff9800' i s uvozovkami"), "range": graph_range}))),
        "comfort": section({"heating": comfort_limits, "rest": comfort_limits}, "heating"),
        "access": section({"users": list_of(matching(USER, "není ID uživatele. Je to 32 znaků z Nastavení → Osoby → Uživatelé")), "message": text}),
        "sources": section({"outdoor_air": entity("sensor"), "camera_visits": entity("sensor"), "weather": entity("weather"), "heating_season": entity("input_boolean", "binary_sensor", "switch")}),
        "network": section(
            {
                "pages": table(text, page),
                "unnamed": entity("sensor"),
                "rename": list_of(pair(expression, lambda value: value if value == "" else text(value), "[hledaný text, nový název]")),
                "icons": list_of(pair(expression, icon, "[hledaný text, ikona]")),
            }
        ),
        "programs": table(text, text),
        "offline_names": table(entity(), pair(text, text, "[místo, název]")),
        "theme": section({"common": THEME_VALUES, "light": THEME_VALUES, "dark": THEME_VALUES}),
    }
)

TEMPLATE = """\
# Nastavení doplňku Domov. Po uložení se změny samy projeví do čtvrt minuty, restart není potřeba.
# Když je v souboru chyba, platí dál poslední správná verze a HA na chybu upozorní v Nastavení → Systém → Opravy.

# Vzhled všech dlaždic najednou (velikosti v pixelech, síla podbarvení v procentech).
tiles:
  value_size: 22
  unit_size: 16
  name_size: 14
  strip_size: 12

# Kdo smí na zamčená tlačítka kromě správce (ID uživatelů).
access:
  users: []
  message: Tohle může jen správce.

# Odkud je venkovní teplota a vlhkost. Bez ní dlaždice nepozná, jestli větrání pomůže.
sources: {}
#  weather: weather.domov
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
        raise SettingsError("Soubor musí obsahovat položky jako tiles: nebo limits:")
    try:
        # An empty section ("limits:") is the same as a missing one.
        return SETTINGS(data)
    except vol.Invalid as err:
        raise SettingsError(_describe(err)) from err


def check_duplicates(content: str) -> None:
    """The same name twice in one place: YAML would silently use the last one."""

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
