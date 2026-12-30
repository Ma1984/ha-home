"""Domov: tiles, theme and settings of a home dashboard in one place."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import timedelta
import hashlib
import logging
from pathlib import Path
from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.components.frontend import add_extra_js_url, remove_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_THEMES_UPDATED
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv, issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.service import async_register_admin_service
from homeassistant.helpers.typing import ConfigType

from . import blueprints, theme
from .const import DOMAIN, ISSUE_INVALID, SETTINGS_FILE, SIGNAL_UPDATED, STATIC_URL, TILE_FILE, WATCH_SECONDS
from .settings import SettingsError, SettingsFile

_LOGGER = logging.getLogger(__name__)
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
FRONTEND_DIR = Path(__file__).parent / "frontend"


@dataclass
class DomovData:
    """Runtime data of the integration."""

    file: SettingsFile
    settings: dict[str, Any] = field(default_factory=dict)
    stamp: tuple[int, int] | None = None


type DomovConfigEntry = ConfigEntry[DomovData]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register what exists once per Home Assistant start."""
    await hass.http.async_register_static_paths([StaticPathConfig(STATIC_URL, str(FRONTEND_DIR), cache_headers=True)])
    websocket_api.async_register_command(hass, websocket_settings)

    async def reload(call: ServiceCall) -> None:
        entry = _loaded_entry(hass)
        try:
            await async_load_settings(hass, entry, force=True)
        except SettingsError as err:
            raise ServiceValidationError(f"{SETTINGS_FILE}: {err}") from err

    async def save(call: ServiceCall) -> None:
        entry = _loaded_entry(hass)
        try:
            await async_save_settings(hass, entry, call.data["text"])
        except SettingsError as err:
            raise ServiceValidationError(f"{SETTINGS_FILE}: {err}") from err

    async_register_admin_service(hass, DOMAIN, "reload", reload)
    async_register_admin_service(hass, DOMAIN, "save_settings", save, vol.Schema({vol.Required("text"): cv.string}))
    return True


def _loaded_entry(hass: HomeAssistant) -> DomovConfigEntry:
    """Return the entry or explain that the integration is not set up."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        raise ServiceValidationError("Doplněk Domov není zapnutý")
    return entries[0]


async def async_setup_entry(hass: HomeAssistant, entry: DomovConfigEntry) -> bool:
    """Load the settings, the theme and the tile."""
    entry.runtime_data = DomovData(SettingsFile(hass.config.config_dir))
    try:
        await async_load_settings(hass, entry, force=True)
    except SettingsError:
        # The dashboard still has to work, the issue in Repairs says what to fix.
        _LOGGER.error("The settings are not valid, the tiles use default values")
        theme.async_apply(hass, {})

    try:
        await blueprints.async_install(hass)
    except OSError as err:
        _LOGGER.warning("Blueprints were not installed: %s", err)

    content = await hass.async_add_executor_job((FRONTEND_DIR / TILE_FILE).read_bytes)
    url = f"{STATIC_URL}/{TILE_FILE}?v={hashlib.sha256(content).hexdigest()[:12]}"
    add_extra_js_url(hass, url)
    entry.async_on_unload(lambda: remove_extra_js_url(hass, url))

    async def watch(_now: Any) -> None:
        try:
            await async_load_settings(hass, entry)
        except SettingsError as err:
            _LOGGER.warning("%s is not valid, the previous version stays in use: %s", SETTINGS_FILE, err)

    entry.async_on_unload(async_track_time_interval(hass, watch, timedelta(seconds=WATCH_SECONDS)))

    @callback
    def themes_reloaded(_event: Any) -> None:
        theme.async_apply(hass, entry.runtime_data.settings)

    entry.async_on_unload(hass.bus.async_listen(EVENT_THEMES_UPDATED, themes_reloaded))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: DomovConfigEntry) -> bool:
    """Unload the integration."""
    theme.async_remove(hass)
    ir.async_delete_issue(hass, DOMAIN, ISSUE_INVALID)
    return True


async def async_load_settings(hass: HomeAssistant, entry: DomovConfigEntry, force: bool = False) -> None:
    """Read the file when it changed and pass it to the open dashboards."""
    data = entry.runtime_data
    stamp = await hass.async_add_executor_job(data.file.stamp)
    if not force and stamp == data.stamp:
        return
    try:
        settings = await hass.async_add_executor_job(data.file.load)
    except SettingsError as err:
        ir.async_create_issue(
            hass,
            DOMAIN,
            ISSUE_INVALID,
            is_fixable=False,
            severity=ir.IssueSeverity.ERROR,
            translation_key=ISSUE_INVALID,
            translation_placeholders={"file": SETTINGS_FILE, "error": str(err)},
        )
        data.stamp = stamp
        raise
    data.stamp = await hass.async_add_executor_job(data.file.stamp)
    data.settings = settings
    ir.async_delete_issue(hass, DOMAIN, ISSUE_INVALID)
    theme.async_apply(hass, settings)
    async_dispatcher_send(hass, SIGNAL_UPDATED)


async def async_save_settings(hass: HomeAssistant, entry: DomovConfigEntry, text: str) -> None:
    """Write a new version of the file and use it."""
    await hass.async_add_executor_job(entry.runtime_data.file.save, text)
    await async_load_settings(hass, entry, force=True)


@websocket_api.websocket_command({vol.Required("type"): "domov/settings"})
@callback
def websocket_settings(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Send the settings now and after every change."""

    @callback
    def send() -> None:
        entries: list[DomovConfigEntry] = hass.config_entries.async_loaded_entries(DOMAIN)
        settings = entries[0].runtime_data.settings if entries else {}
        connection.send_event(msg["id"], {key: value for key, value in settings.items() if key != "theme"})

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_UPDATED, send)
    connection.send_result(msg["id"])
    send()
