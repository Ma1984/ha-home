"""Domov: tiles, theme and settings of a home dashboard in one place."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import timedelta
import hashlib
import logging
from pathlib import Path
from typing import Any

import voluptuous as vol

from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.components import websocket_api
from homeassistant.components.frontend import add_extra_js_url, remove_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_ENTITY_ID, EVENT_THEMES_UPDATED
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ServiceValidationError, Unauthorized
from homeassistant.helpers import config_validation as cv, entity_registry as er, issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.service import async_register_admin_service
from homeassistant.helpers.start import async_at_started
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType

from . import blueprints, theme
from .const import DOMAIN, ISSUE_INVALID, ISSUE_SUSPICIOUS, SETTINGS_FILE, SIGNAL_TIMERS, SIGNAL_UPDATED, STATIC_URL, TILE_FILE, WATCH_SECONDS
from .review import async_review, async_review_users
from .settings import SettingsError, SettingsFile
from .sockets import Sockets

_LOGGER = logging.getLogger(__name__)
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
FRONTEND_DIR = Path(__file__).parent / "frontend"


@dataclass
class DomovData:
    """Runtime data of the integration."""

    file: SettingsFile
    sockets: Sockets
    settings: dict[str, Any] = field(default_factory=dict)
    stamp: tuple[int, int] | None = None
    suspicious: bool = False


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

    async def turn_on_for(call: ServiceCall) -> None:
        sockets = _loaded_entry(hass).runtime_data.sockets
        user = await hass.auth.async_get_user(call.context.user_id) if call.context.user_id else None
        for entity_id in call.data[ATTR_ENTITY_ID]:
            if user and not user.permissions.check_entity(entity_id, POLICY_CONTROL):
                raise Unauthorized(context=call.context, entity_id=entity_id, permission=POLICY_CONTROL)
            await sockets.async_turn_on_for(entity_id, call.data["minutes"], call.context)

    minutes = vol.All(vol.Coerce(int), vol.Range(min=1, max=1440))
    hass.services.async_register(DOMAIN, "turn_on_for", turn_on_for, vol.Schema({vol.Required(ATTR_ENTITY_ID): cv.entities_domain("switch"), vol.Required("minutes"): minutes}))
    async_register_admin_service(hass, DOMAIN, "reload", reload)
    async_register_admin_service(hass, DOMAIN, "save_settings", save, vol.Schema({vol.Required("text"): cv.string}))
    return True


def _loaded_entry(hass: HomeAssistant) -> DomovConfigEntry:
    """Return the entry or explain that the integration is not set up."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        raise ServiceValidationError("Doplněk Domov není zapnutý")
    return entries[0]


async def async_migrate_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Versions 0.6 to 0.11 had sensors and components of rooms. Cards take everything from their own settings now."""
    if entry.version == 1 and entry.minor_version < 3:
        for subentry_id in list(entry.subentries):
            hass.config_entries.async_remove_subentry(entry, subentry_id)
        registry = er.async_get(hass)
        for entity in er.async_entries_for_config_entry(registry, entry.entry_id):
            registry.async_remove(entity.entity_id)
        hass.config_entries.async_update_entry(entry, minor_version=3)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: DomovConfigEntry) -> bool:
    """Load the settings, the theme and the tile."""
    sockets = Sockets(hass, entry)
    entry.runtime_data = DomovData(SettingsFile(hass.config.config_dir), sockets)
    try:
        await async_load_settings(hass, entry, force=True)
    except SettingsError as err:
        # The dashboard still has to work, the issue in Repairs says what to fix.
        _LOGGER.error("%s is not valid, the last valid version is used: %s", SETTINGS_FILE, err)
        entry.runtime_data.settings = await _last_valid(hass).async_load() or {}
        theme.async_apply(hass, entry.runtime_data.settings)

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
        if entry.runtime_data.suspicious:
            # The missing entity may have been only slow to start, or it was fixed in Home Assistant.
            await async_review_settings(hass, entry)

    entry.async_on_unload(async_track_time_interval(hass, watch, timedelta(seconds=WATCH_SECONDS)))

    @callback
    def themes_reloaded(_event: Any) -> None:
        theme.async_apply(hass, entry.runtime_data.settings)

    entry.async_on_unload(hass.bus.async_listen(EVENT_THEMES_UPDATED, themes_reloaded))

    async def started(_hass: HomeAssistant) -> None:
        await async_review_settings(hass, entry)
        await sockets.async_start()
        entry.async_on_unload(sockets.stop)
        entry.async_on_unload(async_dispatcher_connect(hass, SIGNAL_UPDATED, sockets.refresh))

    entry.async_on_unload(async_at_started(hass, started))
    return True


def _last_valid(hass: HomeAssistant) -> Store[dict[str, Any]]:
    """The last valid settings, for a start with a mistake in the file."""
    return Store(hass, 1, f"{DOMAIN}.settings")


async def async_review_settings(hass: HomeAssistant, entry: DomovConfigEntry) -> None:
    """Report what is written correctly but does not exist or fit."""
    settings = entry.runtime_data.settings
    found = async_review(hass, settings) + await async_review_users(hass, settings)
    entry.runtime_data.suspicious = bool(found)
    if not found:
        ir.async_delete_issue(hass, DOMAIN, ISSUE_SUSPICIOUS)
        return
    ir.async_create_issue(
        hass,
        DOMAIN,
        ISSUE_SUSPICIOUS,
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key=ISSUE_SUSPICIOUS,
        translation_placeholders={"file": SETTINGS_FILE, "found": "\n".join(f"- {item}" for item in found[:20])},
    )


async def async_unload_entry(hass: HomeAssistant, entry: DomovConfigEntry) -> bool:
    """Unload the integration."""
    theme.async_remove(hass)
    ir.async_delete_issue(hass, DOMAIN, ISSUE_INVALID)
    ir.async_delete_issue(hass, DOMAIN, ISSUE_SUSPICIOUS)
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
    store = _last_valid(hass)
    if await store.async_load() != settings:
        await store.async_save(settings)
    if hass.is_running:
        await async_review_settings(hass, entry)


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
        data = entries[0].runtime_data if entries else None
        settings = {key: value for key, value in data.settings.items() if key != "theme"} if data else {}
        connection.send_event(msg["id"], {**settings, "timers": data.sockets.timers if data else {}})

    stop = [async_dispatcher_connect(hass, signal, send) for signal in (SIGNAL_UPDATED, SIGNAL_TIMERS)]

    @callback
    def unsubscribe() -> None:
        for each in stop:
            each()

    connection.subscriptions[msg["id"]] = unsubscribe
    connection.send_result(msg["id"])
    send()
