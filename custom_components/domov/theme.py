"""Theme "Domov": shipped values changed by the "theme" section of domov.yaml."""

from __future__ import annotations

import logging
from typing import Any

from homeassistant.const import EVENT_THEMES_UPDATED
from homeassistant.core import HomeAssistant, callback

from .const import THEME_NAME

_LOGGER = logging.getLogger(__name__)

# Home Assistant has no public way to add a theme from an integration. When this key changes, only the theme stops working.
DATA_THEMES = "frontend_themes"

FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, 'Segoe UI', Roboto, sans-serif"
FONT_HEADING = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', Inter, 'Segoe UI', Roboto, sans-serif"

COMMON = {
    "card-mod-theme": THEME_NAME,
    "primary-font-family": FONT,
    "paper-font-common-base_-_font-family": "var(--primary-font-family)",
    "ha-font-family-body": "var(--primary-font-family)",
    "ha-font-family-heading": FONT_HEADING,
    "ha-card-border-radius": "12px",
    "ha-card-border-width": "0px",
    "ha-card-box-shadow": "0 1px 3px rgba(0, 0, 0, 0.08)",
    "tile-icon-border-radius": "50%",
    "ha-badge-border-radius": "10px",
    "ha-badge-size": "32px",
    "tile-info-primary-font-size": "15px",
    "tile-info-primary-font-weight": "600",
    "tile-info-secondary-font-size": "13px",
    "tile-info-secondary-font-weight": "400",
    "app-header-background-color": "transparent",
    "app-header-border-bottom": "none",
    "card-mod-root": "@media (min-width: 870px) {\n  :host {\n    --lovelace-background: var(--primary-background-color);\n  }\n}\n",
}
LIGHT = {
    "lovelace-background": "linear-gradient(160deg, #e3ebf7 0%, #e7e3f4 50%, #f4e9de 100%) fixed",
    "app-header-text-color": "#1c1c1e",
}
DARK = {
    "lovelace-background": "#2a2a2c",
    "primary-background-color": "#2a2a2c",
    "secondary-background-color": "#343437",
    "card-background-color": "#3b3b3f",
    "ha-card-background": "#3b3b3f",
    "secondary-text-color": "#bcbcc2",
    "app-header-text-color": "#ffffff",
}


def build(settings: dict[str, Any]) -> dict[str, Any]:
    """Return the theme in the format of the frontend."""
    custom = settings.get("theme") or {}
    text = lambda values: {str(key): str(value) for key, value in (values or {}).items()}  # noqa: E731
    return {
        **COMMON,
        **text(custom.get("common")),
        "modes": {"light": {**LIGHT, **text(custom.get("light"))}, "dark": {**DARK, **text(custom.get("dark"))}},
    }


@callback
def async_apply(hass: HomeAssistant, settings: dict[str, Any]) -> None:
    """Add or update the theme among the loaded ones."""
    themes = hass.data.get(DATA_THEMES)
    if themes is None:
        _LOGGER.warning("Themes are not loaded, the theme %s is not available", THEME_NAME)
        return
    theme = build(settings)
    if themes.get(THEME_NAME) == theme:
        return
    # A new dict: the frontend may share an empty default, and a reload replaces the whole value.
    hass.data[DATA_THEMES] = {**themes, THEME_NAME: theme}
    hass.bus.async_fire(EVENT_THEMES_UPDATED)


@callback
def async_remove(hass: HomeAssistant) -> None:
    """Take the theme away when the integration is unloaded."""
    themes = hass.data.get(DATA_THEMES)
    if themes and THEME_NAME in themes:
        hass.data[DATA_THEMES] = {name: value for name, value in themes.items() if name != THEME_NAME}
        hass.bus.async_fire(EVENT_THEMES_UPDATED)
