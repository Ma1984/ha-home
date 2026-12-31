"""Pages of the dashboard: only missing ones are added, nothing else is touched."""

from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).parents[1]))

from custom_components.domov.pages import missing_pages  # noqa: E402

ROOMS = {"bedroom": {"name": "Bedroom", "temperature": "sensor.t", "dehumidifier": {}, "icon": "mdi:bed"}, "hall": {"name": "Hall"}}


def test_empty_dashboard_gets_everything() -> None:
    pages = missing_pages("dashboard-home", [], ROOMS, set())
    assert [page["path"] for page in pages] == ["domu", "klima", "svetla", "odvlhcovace", "media", "bedroom", "klima-bedroom", "hall"]
    bedroom = pages[5]
    assert bedroom["subview"] and bedroom["back_path"] == "/dashboard-home/domu" and bedroom["icon"] == "mdi:bed"
    assert pages[6]["sections"][0]["strategy"]["page"] == "climate" and pages[6]["max_columns"] == 1
    assert "subview" not in pages[0] and pages[1]["subview"]


def test_only_a_new_room_is_added_and_a_deleted_page_stays_deleted() -> None:
    views = [{"path": path} for path in ("domu", "klima", "svetla", "bedroom", "klima-bedroom")]
    assert [page["path"] for page in missing_pages("dashboard-home", views, ROOMS, {"media", "odvlhcovace"})] == ["hall"]
    assert missing_pages("dashboard-home", [], {}, {"domu", "klima", "svetla", "media"}) == []
