"""Decisions of the countdown of a socket."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))

from custom_components.domov.socket_timer import decide  # noqa: E402

NOW = datetime(2026, 12, 31, 12, tzinfo=UTC)
LATER, BEFORE = NOW + timedelta(minutes=5), NOW - timedelta(minutes=5)


@pytest.mark.parametrize(
    ("state", "end", "what"),
    [
        ("on", None, "start"),
        ("on", LATER, None),
        ("on", BEFORE, "finish"),
        ("off", LATER, "forget"),
        ("off", None, None),
        ("unavailable", BEFORE, None),
        ("unavailable", LATER, None),
        (None, None, None),
    ],
)
def test_decide(state: str | None, end: datetime | None, what: str | None) -> None:
    assert decide(state, end, NOW) == what
