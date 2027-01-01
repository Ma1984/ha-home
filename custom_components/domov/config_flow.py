"""Setup and editing of domov.yaml from the user interface."""

from __future__ import annotations

from typing import Any, override

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback
from homeassistant.helpers.selector import TextSelector, TextSelectorConfig

from .const import DOMAIN
from .settings import SettingsError, SettingsFile


class DomovConfigFlow(ConfigFlow, domain=DOMAIN):
    """One click setup."""

    VERSION = 1
    MINOR_VERSION = 4

    @override
    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Confirm the setup."""
        if user_input is not None:
            return self.async_create_entry(title="Domov", data={})
        return self.async_show_form(step_id="user")

    @staticmethod
    @callback
    @override
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Return the editor of the settings file."""
        return DomovOptionsFlow()


class DomovOptionsFlow(OptionsFlow):
    """Edit domov.yaml as text; nothing is written until it is valid."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Show the file and save it."""
        from . import async_save_settings  # noqa: PLC0415

        errors: dict[str, str] = {}
        placeholders = {"error": ""}
        if user_input is not None:
            text = user_input["text"]
            try:
                await async_save_settings(self.hass, self.config_entry, text)
            except SettingsError as err:
                errors["text"] = "invalid_settings"
                placeholders["error"] = str(err)
            else:
                return self.async_create_entry(data={})
        else:
            text = await self.hass.async_add_executor_job(SettingsFile(self.hass.config.config_dir).text)
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({vol.Required("text", default=text): TextSelector(TextSelectorConfig(multiline=True))}),
            errors=errors,
            description_placeholders=placeholders,
        )
