"""Projection research harness (scripts/projection_research.py): minutes parsing, round boundaries, and no peeking at
the round being predicted (every NBA.com game used tipped off before the round started)."""
import datetime as dt
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
sys.path.insert(0, ROOT)

import projection_research as pr  # noqa: E402
import projection_model as pm  # noqa: E402


def test_parse_minutes():
    assert pr.parse_min("PT33M15.00S") == pytest.approx(33.25)
    assert pr.parse_min("PT00M00.00S") == 0
    assert pr.parse_min(None) == 0
    assert pr.parse_min("") == 0


def test_rounds_run_tuesday_to_tuesday_sydney():
    assert pr.round_start(5) == dt.datetime(2026, 11, 17, tzinfo=pr.AEDT)
    assert pr.round_start(7) == dt.datetime(2026, 12, 1, tzinfo=pr.AEDT)
    # Round 5's first game (Tue 17 Nov 11:00 AEDT) is in Round 5, the Monday before is Round 4
    assert pr.round_of(dt.datetime(2026, 11, 17, 11, tzinfo=pr.AEDT)) == 5
    assert pr.round_of(dt.datetime(2026, 11, 16, 14, tzinfo=pr.AEDT)) == 4


@pytest.mark.skipif(not os.path.exists(os.path.join(ROOT, "data", "nba_games.json")), reason="no NBA.com box scores")
def test_minutes_features_only_use_games_before_the_round():
    hist = pm.load_history()
    nba, team_games = pr.load_nba()
    rows = pr.build_rows(hist, [4, 5], nba, team_games)
    assert rows
    for x in rows:
        assert all(g["t"] < pr.round_start(x["r"]) for g in x["box"])
    # and the round totals they're judged on agree with SuperCoach's (the join is right)
    ok = 0
    for x in rows:
        p = hist[x["r"]][x["pid"]]
        box = [g for g in nba.get(pr.alias_key(p["name"]), [])
               if pr.round_start(x["r"]) <= g["t"] < pr.round_start(x["r"] + 1) and g["played"]]
        ok += abs(sum(g["sc"] for g in box) - x["actual"]) <= 3
    assert ok / len(rows) > 0.99


def test_extras_off_is_the_live_model():
    x = {"price": 9_000_000, "sc": None, "g": 3, "past": [(80, 3, 3), (90, 3, 3)], "box": [], "n_b2b": 1}
    params = dict(pm.PRIOR_PARAMS)
    assert pr.project_x(params, x) == pm.project(params, x["price"], x["sc"], x["g"], x["past"])
