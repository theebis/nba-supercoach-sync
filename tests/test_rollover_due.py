"""The weekly-sync reads SuperCoach on Monday only while the rollover is due (owner, 2 Dec 2026: once a week)."""
import importlib.util
import os
from datetime import datetime, timezone

spec = importlib.util.spec_from_file_location("rd", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts", "rollover_due.py"))
rd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rd)

DATA = {"round": 7, "fixtures": {"7": [{"t": "2026-12-01T11:00:00+11:00"}, {"t": "2026-12-14T13:00:00+11:00"}, {"t": "2026-12-08T12:00Z"}]}}


def at(s):
    return datetime.fromisoformat(s).astimezone(timezone.utc)


def test_mid_round_monday_is_not_due():
    assert not rd.due(DATA, at("2026-12-07T16:00:00+11:00"))  # NBA Cup round: first Monday is mid-round


def test_due_three_hours_after_last_tip():
    assert not rd.due(DATA, at("2026-12-14T15:30:00+11:00"))
    assert rd.due(DATA, at("2026-12-14T16:30:00+11:00"))


def test_unknown_fixtures_are_due():
    assert rd.due({"round": 8, "fixtures": {}}, at("2026-12-14T16:30:00+11:00"))
