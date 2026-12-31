"""Pages of the dashboard named in domov.yaml. They are ordinary pages with automatic sections, so everything can be edited by hand.

What exists is never changed. A page that the user deleted does not come back.
"""

from __future__ import annotations

import logging
from typing import Any

from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE, ConfigNotFound
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN, THEME_NAME
from .rooms import async_pages

_LOGGER = logging.getLogger(__name__)
HOME = "domu"
# Path, title, icon and the automatic sections of a page.
HOUSE_PAGES = (
    (HOME, "Domů", "mdi:home", ("summary", "rooms")),
    ("klima", "Klima", "mdi:thermometer", ("climate",)),
    ("svetla", "Světla", "mdi:lightbulb-outline", ("lights",)),
    ("odvlhcovace", "Odvlhčovače", "mdi:water-percent", ("dehumidifiers",)),
    ("media", "Televize a hudba", "mdi:multimedia", ("media",)),
)


def _section(card: str, **options: Any) -> dict[str, Any]:
    return {"strategy": {"type": f"custom:{card}", **options}}


def _page(path: str, title: str, icon: str | None, sections: list[dict[str, Any]], **extra: Any) -> dict[str, Any]:
    return {"title": title, "path": path, **({"icon": icon} if icon else {}), "theme": THEME_NAME, "type": "sections", "max_columns": 3, "sections": sections} | extra


def missing_pages(url_path: str, views: list[dict[str, Any]], rooms: dict[str, dict[str, Any]], known: set[str]) -> list[dict[str, Any]]:
    """Pages that are not there yet."""
    present = {view.get("path") for view in views} | known
    back = {"subview": True, "back_path": f"/{url_path}/{HOME}"}
    pages = [
        _page(path, title, icon, [_section("domov-house", show=show) for show in shows], **({} if path == HOME else back))
        for path, title, icon, shows in HOUSE_PAGES
        if path not in present and (path != "odvlhcovace" or any("dehumidifier" in room for room in rooms.values()))
    ]
    for key, room in rooms.items():
        name, icon = room.get("name", key), room.get("icon")
        if key not in present:
            pages.append(_page(key, name, icon, [_section("domov-room", room=key)], **back))
        if "temperature" in room and f"klima-{key}" not in present:
            section = _section("domov-room", room=key, page="climate")
            pages.append(_page(f"klima-{key}", f"{name} – klima", icon, [section], subview=True, back_path=f"/{url_path}/klima", max_columns=1))
    return pages


async def async_add_pages(hass: HomeAssistant, settings: dict[str, Any]) -> None:
    """Add pages of new rooms to the dashboard."""
    if not (url_path := settings.get("dashboard")):
        return
    dashboard = hass.data[LOVELACE_DATA].dashboards.get(url_path) if LOVELACE_DATA in hass.data else None
    if dashboard is None or dashboard.mode != MODE_STORAGE:
        _LOGGER.warning("Dashboard %s does not exist or is written in YAML, no pages were added", url_path)
        return
    try:
        config = await dashboard.async_load(False)
    except ConfigNotFound:
        config = {"views": []}
    if "strategy" in config:
        _LOGGER.warning("Dashboard %s is generated, take control of it first", url_path)
        return
    store: Store[dict[str, list[str]]] = Store(hass, 1, f"{DOMAIN}.pages")
    remembered = await store.async_load() or {}
    views = config.get("views") or []
    pages = missing_pages(url_path, views, async_pages(hass, settings), set(remembered.get(url_path, [])))
    present = sorted({*remembered.get(url_path, []), *(view["path"] for view in [*views, *pages] if view.get("path"))})
    if pages:
        await dashboard.async_save({**config, "views": [*views, *pages]})
        _LOGGER.info("Added pages to %s: %s", url_path, ", ".join(page["path"] for page in pages))
    if present != remembered.get(url_path):
        await store.async_save({**remembered, url_path: present})
