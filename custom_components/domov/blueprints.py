"""Copies the shipped blueprints to config/blueprints/automation/domov and keeps the edited ones."""

from __future__ import annotations

import hashlib
from pathlib import Path

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN

SOURCE = Path(__file__).parent / "blueprints"


def _copy(target: Path, known: dict[str, str]) -> dict[str, str]:
    """Copy new and updated files; return hashes of what was written."""
    target.mkdir(parents=True, exist_ok=True)
    result = dict(known)
    for source in SOURCE.glob("*.yaml"):
        content = source.read_bytes()
        file = target / source.name
        if file.exists():
            current = hashlib.sha256(file.read_bytes()).hexdigest()
            if current != known.get(source.name):
                # Edited by the user, or placed there by hand.
                continue
        elif source.name in known:
            # Deleted by the user.
            continue
        file.write_bytes(content)
        result[source.name] = hashlib.sha256(content).hexdigest()
    return result


async def async_install(hass: HomeAssistant) -> None:
    """Install or update the blueprints."""
    store: Store[dict[str, str]] = Store(hass, 1, f"{DOMAIN}.blueprints")
    known = await store.async_load() or {}
    target = Path(hass.config.path("blueprints", "automation", DOMAIN))
    result = await hass.async_add_executor_job(_copy, target, known)
    if result != known:
        await store.async_save(result)
