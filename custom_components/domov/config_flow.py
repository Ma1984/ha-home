"""Setup and editing of domov.yaml from the user interface."""

from __future__ import annotations

from typing import Any, override

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, ConfigSubentryFlow, OptionsFlow, SubentryFlowResult
from homeassistant.core import callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers.selector import TextSelector, TextSelectorConfig

from .components import AREA, DEFAULTS, KINDS, problem, schema, title
from .const import DOMAIN
from .settings import SettingsError, SettingsFile


class DomovConfigFlow(ConfigFlow, domain=DOMAIN):
    """One click setup."""

    VERSION = 1
    MINOR_VERSION = 2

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

    @classmethod
    @callback
    @override
    def async_get_supported_subentry_types(cls, config_entry: ConfigEntry) -> dict[str, type[ConfigSubentryFlow]]:
        """Return the components that can be added."""
        return dict.fromkeys(KINDS, ComponentFlow)


class ComponentFlow(ConfigSubentryFlow):
    """Add or change a component of any kind, they differ only in the form."""

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """Add a component."""
        return self._form("user", user_input, DEFAULTS.get(self.handler[1], {}))

    async def async_step_reconfigure(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """Change a component."""
        return self._form("reconfigure", user_input, self._get_reconfigure_subentry().data)

    def _form(self, step: str, user_input: dict[str, Any] | None, suggested: Any) -> SubentryFlowResult:
        kind, entry = self.handler[1], self._get_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            changed = self._get_reconfigure_subentry() if step == "reconfigure" else None
            others = [each.data for each in entry.subentries.values() if each.subentry_type == kind and each is not changed]
            if found := problem(kind, user_input, others):
                errors[found[0]] = found[1]
            else:
                area = ar.async_get(self.hass).async_get_area(user_input[AREA])
                state = self.hass.states.get(user_input.get("entity", ""))
                name = title(kind, user_input, area.name if area else user_input[AREA], state.name if state else None)
                if changed:
                    return self.async_update_and_abort(entry, changed, title=name, data=user_input)
                return self.async_create_entry(title=name, data=user_input, unique_id=user_input[AREA] if kind == "room" else None)
        form = self.add_suggested_values_to_schema(schema(kind), user_input or suggested)
        return self.async_show_form(step_id=step, data_schema=form, errors=errors)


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
