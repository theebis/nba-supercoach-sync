"""Unit tests for update_supercoach.py helpers. Run: python -m pytest tests"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import update_supercoach as sc  # noqa: E402


def test_name_keys_match_across_feeds():
    assert sc.normalize_name_key("Nikola Jokić") == sc.normalize_name_key("Nikola Jokic")
    assert sc.normalize_name_key("Jaren Jackson Jr.") == "jaren jackson"
    assert sc.normalize_compact_key("P.J. Washington") == sc.normalize_compact_key("PJ Washington")
    assert sc.normalize_name_key("Shai Gilgeous-Alexander") == "shai gilgeous alexander"


def test_injury_values():
    assert sc.describe_injury_value(None) is None
    assert sc.describe_injury_value("Available") is None
    assert sc.describe_injury_value("Out") == "Out"
    assert sc.describe_injury_value({"status_text": "Hamstring"}) == "Hamstring"
    assert sc.short_injury_label({"status": "Out", "type": "Ankle"}) == "Out · Ankle"


def test_first_present_keeps_zero():
    # A breakeven of 0 is a real value and must not be skipped
    assert sc.first_present([{"be": 0}], ("be",)) == 0
    assert sc.first_present([{"be": None}, {"breakeven": 12}], sc.BE_KEYS) == 12


def test_round_price_is_price_before_this_rounds_change():
    row = {"round": 5, "price": 27880000, "price_change": 190000, "points": 163, "games": 4}
    p = {"id": 1, "first_name": "Nikola", "last_name": "Jokic", "player_stats": [row], "team": {"abbrev": "DEN"}}
    out = sc.parse_player(p, {}, {}, {}, {}, {}, {}, {}, {}, {})
    assert out["price"] == 27690000
    assert out["price_after"] == 27880000
    assert out["actual_points"] == 163 and out["games_played"] == 4


# ---------- pre-game projection locks (captain picks, accuracy record) ----------
from datetime import datetime, timezone  # noqa: E402

FIX = {"6": [{"t": "2026-11-26T14:00:00+11:00", "home": "GSW", "away": "SAC"},
             {"t": "2026-11-28T13:30:00+11:00", "home": "POR", "away": "GSW"}]}


def _live(proj):
    return {"round": 6, "fixtures": FIX, "players": [
        {"id": 1, "team": "GSW", "proj_v2": proj, "proj": 40, "proj_lo": 20, "proj_hi": 60},
        {"id": 2, "team": "DEN", "proj_v2": 90, "proj": 80}]}


def test_lock_uses_last_sync_before_tip_off():
    before = dict(_live(47), lastUpdated="2026-11-26T01:00:00+00:00")  # 12:00 Sydney, before the 14:00 tip
    after = _live(60)                                                     # projection moved after he played
    sc.attach_locks(after, before, 6, now=datetime(2026, 11, 26, 6, 0, tzinfo=timezone.utc))
    lock = after["players"][0]["lock"]
    assert lock["proj"] == 47 and lock["sc_proj"] == 40 and lock["at"] == "2026-11-26T01:00:00+00:00"
    assert "lock" not in after["players"][1]  # DEN has no game in these fixtures yet


def test_lock_is_carried_over_and_never_moves():
    first = _live(47)
    first["players"][0]["lock"] = {"proj": 47, "at": "x"}
    first["lastUpdated"] = "2026-11-26T05:00:00+00:00"
    later = _live(80)
    sc.attach_locks(later, first, 6, now=datetime(2026, 11, 27, 0, 0, tzinfo=timezone.utc))
    assert later["players"][0]["lock"] == {"proj": 47, "at": "x"}


def test_no_lock_before_tip_off_or_from_another_round():
    live = _live(47)
    sc.attach_locks(live, {"round": 5, "players": []}, 6, now=datetime(2026, 11, 26, 2, 0, tzinfo=timezone.utc))
    assert "lock" not in live["players"][0]
    sc.attach_locks(live, {"round": 5, "players": [{"id": 1, "proj_v2": 1}]}, 6, now=datetime(2026, 11, 26, 4, 0, tzinfo=timezone.utc))
    assert live["players"][0]["lock"]["proj"] == 47  # previous file was another round: lock from current values


def test_data_check_blocks_going_backwards():
    """24 Nov: a sync saved Round 5 again after Round 6 had started. The data check must refuse that."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("check_data", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts", "check_data.py"))
    cd = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cd)
    cd.errors.clear()
    cd.check_not_backwards({"round": 5, "availableRounds": [1, 2, 3, 4, 5]}, {"round": 6, "availableRounds": [1, 2, 3, 4, 5, 6]})
    assert any("went backwards" in e for e in cd.errors) and any("disappeared" in e for e in cd.errors)
    cd.errors.clear()
    cd.check_not_backwards({"round": 7, "availableRounds": [1, 2, 3, 4, 5, 6, 7]}, {"round": 6, "availableRounds": [1, 2, 3, 4, 5, 6]})
    assert cd.errors == []


def test_espn_only_refresh_keeps_supercoach_timestamp_and_scores(monkeypatch):
    """ESPN-only syncs (between the weekly SuperCoach reads) update injuries + projections but must not
    touch SuperCoach's numbers or scUpdated: Live uses scUpdated to decide when SuperCoach's totals are final."""
    import copy
    import json
    from datetime import datetime, timezone
    with open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "supercoach_data.json"), encoding="utf-8") as f:
        data = json.load(f)
    before = copy.deepcopy(data)
    # Keep test hermetic: don't read the live data/games.json box scores on disk
    monkeypatch.setattr(sc, "espn_round_scores", lambda *a, **kw: 0)
    p0 = data["players"][0]
    key = sc.normalize_name_key(p0["name"])
    inj = {key: {"status": "Out", "detail": "Ankle", "return_date": "2026-12-20"}}
    now = datetime(2026, 11, 30, 3, 0, tzinfo=timezone.utc)
    sc.refresh_from_espn(data, inj, {}, now=now)
    assert data["scUpdated"] == (before.get("scUpdated") or before["lastUpdated"])
    assert data["lastUpdated"] == now.isoformat()
    assert data["players"][0]["injury_status"] == "Out" and data["players"][0]["injury_return"] == "2026-12-20"
    # Everything SuperCoach provides is untouched
    for a, b in zip(before["players"], data["players"]):
        for k in ("price", "actual_points", "games_played", "proj", "owned", "price_after"):
            assert a.get(k) == b.get(k), (a["name"], k)
    # Players not on the report are cleared (the report is the whole truth)
    others = [p for p in data["players"][1:] if p.get("injury_status")]
    assert not others


def test_espn_round_scores_source_ranking_and_corrections(tmp_path):
    """NBA.com upgrades ESPN at the same game count and stat corrections apply, but ESPN never downgrades NBA or SC."""
    import json
    g_path = tmp_path / "games.json"
    nba_path = tmp_path / "nba_games.json"
    tip = "2026-12-02T01:00Z"
    g_path.write_text(json.dumps({
        "games": {"e1": {"t": tip, "teams": ["BOS", "NY"]}},
        "rows": [
            {"e": "e1", "t": tip, "team": "BOS", "id": None, "name": "Jayson Tatum", "dnp": False,
             "min": 35, "pts": 20, "reb": 5, "ast": 5, "stl": 0, "blk": 0, "to": 0, "fgm": 8, "fga": 8, "ftm": 4, "fta": 4},
        ],
    }), encoding="utf-8")
    # 1. Missing ESPN id must not double-count
    data = {
        "fixtures": {"7": [{"t": "2026-12-02T01:00:00Z", "home": "BOS", "away": "NYK"}]},
        "players": [{"id": 1, "name": "Jayson Tatum", "team": "BOS", "actual_points": 0, "games_played": 0}],
    }
    assert sc.espn_round_scores(data, 7, str(g_path)) == 1
    assert data["players"][0]["actual_points"] == 30 and data["players"][0]["games_played"] == 1
    assert data["players"][0]["score_src"] == "espn"

    # 2. NBA.com arrives with same game count (1) and higher accuracy -> upgrades ESPN
    nba_path.write_text(json.dumps({
        "games": {"n1": {"t": tip, "teams": ["BOS", "NYK"]}},
        "rows": [{"g": "n1", "t": tip, "team": "BOS", "name": "Jayson Tatum", "played": True, "sc": 32}],
    }), encoding="utf-8")
    assert sc.espn_round_scores(data, 7, str(g_path)) == 1
    assert data["players"][0]["actual_points"] == 32 and data["players"][0]["score_src"] == "nba"

    # 3. NBA.com disappears/lags -> ESPN must NOT downgrade NBA.com at the same game count
    nba_path.unlink()
    assert sc.espn_round_scores(data, 7, str(g_path)) == 0
    assert data["players"][0]["actual_points"] == 32 and data["players"][0]["score_src"] == "nba"

    # 4. SuperCoach official score (no score_src) must NOT be overwritten at same game count
    data_sc = {
        "fixtures": {"7": [{"t": "2026-12-02T01:00:00Z", "home": "BOS", "away": "NYK"}]},
        "players": [{"id": 1, "name": "Jayson Tatum", "team": "BOS", "actual_points": 31, "games_played": 1}],
    }
    assert sc.espn_round_scores(data_sc, 7, str(g_path)) == 0
    assert data_sc["players"][0]["actual_points"] == 31


def test_lock_records_injury_metadata():
    before = dict(_live(47), lastUpdated="2026-11-26T01:00:00+00:00")
    before["players"][0].update({"injury_status": "Day-To-Day", "injury_note": "probable",
                                 "injury_detail": "Probable for Wed", "injury_return": "2026-11-26"})
    after = _live(60)
    sc.attach_locks(after, before, 6, now=datetime(2026, 11, 26, 6, 0, tzinfo=timezone.utc))
    lock = after["players"][0]["lock"]
    assert lock["injury"] == "Day-To-Day" and lock["injury_note"] == "probable"
    assert lock["injury_detail"] == "Probable for Wed" and lock["injury_return"] == "2026-11-26"


def test_rebuilt_snapshot_keeps_schoops_fields():
    """Rebuilding a finished round from SuperCoach updates its values but keeps our locks and projections."""
    old = {"round": 6, "projectionModel": {"v": 2}, "players": [
        {"id": 1, "price_after": 100, "actual_points": 40, "lock": {"proj": 50}, "proj_v2": 51, "proj_lo": 30}]}
    new = {"round": 6, "players": [{"id": 1, "price_after": 120, "actual_points": 61}, {"id": 2, "price_after": 5}]}
    sc.keep_own_fields(new, old)
    p = new["players"][0]
    assert (p["price_after"], p["actual_points"]) == (120, 61)  # SuperCoach's final values win
    assert p["lock"] == {"proj": 50} and p["proj_v2"] == 51 and p["proj_lo"] == 30
    assert new["projectionModel"] == {"v": 2}
    assert "lock" not in new["players"][1]


def test_injury_note_about_a_game_already_played_is_past():
    import update_supercoach as us
    from datetime import datetime, timezone
    now = datetime(2026, 11, 30, 20, 0, tzinfo=timezone.utc)   # Tue 1 Dec 7 AM Sydney = Mon 30 Nov 3 PM US Eastern
    assert us.injury_note_status("Edey (ankle) has been ruled out for Sunday's game against the Lakers.", None, now) == "past"
    assert us.injury_note_status("Edey (ankle) has been ruled out for Sunday's game.", "2026-11-29T18:00Z", now) == "past"
    assert us.injury_note_status("Ball (ankle) is out for Sunday's game against the Kings.", "2026-11-30T13:23Z", now) == "past"
    assert us.injury_note_status("Ball (ankle) is out for Wednesday's game.", "2026-11-30T13:23Z", now) is None
    assert us.injury_note_status("Martin (ankle) is doubtful to play in Monday's game against the Celtics.", "2026-11-30T15:00Z", now) is None
    assert us.injury_note_status("Gafford (shoulder) has been upgraded to probable for Monday's game.", None, now) == "probable"
    assert us.injury_note_status("Reese will be available for New Orleans' game on Monday.", None, now) == "clear"
    assert us.injury_note_status("Smith is not expected to play Wednesday.", "2026-11-30T15:00Z", now) is None
