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
    # about a game still to come: since 3 Dec the level is read ("out" / "doubtful"), not left as None
    assert us.injury_note_status("Ball (ankle) is out for Wednesday's game.", "2026-11-30T13:23Z", now) == "out"
    assert us.injury_note_status("Martin (ankle) is doubtful to play in Monday's game against the Celtics.", "2026-11-30T15:00Z", now) == "doubtful"
    assert us.injury_note_status("Gafford (shoulder) has been upgraded to probable for Monday's game.", None, now) == "probable"
    assert us.injury_note_status("Reese will be available for New Orleans' game on Monday.", None, now) == "clear"
    assert us.injury_note_status("Smith is not expected to play Wednesday.", "2026-11-30T15:00Z", now) == "out"


# ---------- 3 Dec 2026: mid-round projections (apply_round_progress) ----------
import copy  # noqa: E402
import json  # noqa: E402

RANGE = {"range_q": [[0, 0.62, 1.30]]}
SAS_FIX = {"7": [{"t": "2026-12-01T12:00:00+11:00", "home": "SAS", "away": "MIL"},
                 {"t": "2026-12-03T12:00:00+11:00", "home": "SAS", "away": "LAL"},
                 {"t": "2026-12-14T11:00:00+11:00", "home": "DEN", "away": "SAS"},
                 {"t": "2026-12-02T11:00:00+11:00", "home": "BOS", "away": "NYK"}]}
GAME1 = ("2026-12-01T01:00Z", ["SA", "MIL"])   # ESPN codes: SA = SAS


def _box(tmp_path, games):
    """data/games.json with completed games [(tip, [ESPN team codes])]; no NBA.com file."""
    path = tmp_path / "games.json"
    path.write_text(json.dumps({"games": {f"e{i}": {"t": t, "teams": tm} for i, (t, tm) in enumerate(games)},
                                "rows": []}), encoding="utf-8")
    return str(path), str(tmp_path / "missing_nba.json")


def _player(**kw):
    p = {"id": 1, "name": "Victor Wembanyama", "team": "SAS", "games": 3, "games_played": 0, "actual_points": 0,
         "proj_v2": 126, "proj_lo": 78, "proj_hi": 164, "exp_games": 2.8, "exp_ppg": 44.8, "avail": 0.94,
         "injury_status": None, "injury_return": None, "injury_note": None,
         "lock": {"proj": 92, "lo": 44, "hi": 114, "exp_games": 1.9, "exp_ppg": 48.9}}
    p.update(kw)
    return p


def _progress(tmp_path, players, games=(GAME1,), round_end="2026-12-14"):
    data = {"round": 7, "fixtures": SAS_FIX, "projectionModel": {"roundEnd": round_end}, "players": players}
    g, n = _box(tmp_path, list(games))
    sc.apply_round_progress(data, 7, g, n, params=RANGE)
    return data


def test_missed_game_one_then_healthy_projects_only_the_games_left(tmp_path):
    """Wembanyama, 2 Dec: sat Game 1, off the injury report for the other two -> was 126 (2.8 games). Max 2 games now."""
    p = _progress(tmp_path, [_player()])["players"][0]
    assert p["progress"] == {"done": 1, "left": 2, "pts": 0, "gp": 0, "src": ""}
    assert p["game_odds"] == [["2026-12-03T12:00:00+11:00", 0.94], ["2026-12-14T11:00:00+11:00", 0.94]]
    assert p["exp_games"] <= 2.0 and p["exp_games"] == 1.9
    assert p["proj_v2"] == round(44.8 * 1.88) == 84
    assert p["proj_lo"] == round(44.8 * 1.88 * 0.62) and p["proj_hi"] == round(44.8 * 1.88 * 1.30)
    assert p["avail"] == 0.94                                                  # unchanged
    assert p["lock"] == _player()["lock"]                                      # tip-off record untouched


def test_scored_then_out_with_no_date_projects_the_points_banked(tmp_path):
    """Castle-style: 35 in Game 1, then Out with no return date -> was 22. Now exactly 35."""
    p = _progress(tmp_path, [_player(name="Stephon Castle", games_played=1, actual_points=35, exp_ppg=22.5,
                                     avail=0.98, injury_status="Out")])["players"][0]
    assert p["exp_games"] == 1.0
    assert p["proj_v2"] == p["proj_lo"] == p["proj_hi"] == 35
    assert [c for _, c in p["game_odds"]] == [0.0, 0.0]


def test_played_once_healthy_is_points_so_far_plus_the_rest(tmp_path):
    p = _progress(tmp_path, [_player(games_played=1, actual_points=70, exp_ppg=45.0, avail=0.9)])["players"][0]
    rem_exp = sum(c for _, c in p["game_odds"])
    assert abs(rem_exp - 1.8) < 1e-9 and p["exp_games"] == 2.8
    assert p["proj_v2"] == round(70 + rem_exp * 45.0) == 151
    assert p["proj_lo"] == round(70 + 81 * 0.62) and p["proj_hi"] == round(70 + 81 * 1.30)


def test_team_finished_all_its_games_projects_the_final_score(tmp_path):
    games = [GAME1, ("2026-12-03T01:00Z", ["SA", "LAL"]), ("2026-12-14T00:00Z", ["DEN", "SA"])]
    p = _progress(tmp_path, [_player(games_played=2, actual_points=50)], games)["players"][0]
    assert p["progress"]["done"] == 3 and p["progress"]["left"] == 0 and p["game_odds"] == []
    assert p["exp_games"] == 2 and p["proj_v2"] == p["proj_lo"] == p["proj_hi"] == 50


def test_no_box_score_yet_means_still_to_come_never_missed(tmp_path):
    """Game 1 tipped off 5 h ago but its box score isn't saved: it's still to come, and nothing pre-round moves."""
    pre = _player(proj_v2=126, exp_games=2.8)
    p = _progress(tmp_path, [copy.deepcopy(pre)], games=[])["players"][0]
    assert p["progress"]["done"] == 0 and p["progress"]["left"] == 3 and len(p["game_odds"]) == 3
    for k in ("proj_v2", "proj_lo", "proj_hi", "exp_games", "exp_ppg", "lock"):
        assert p[k] == pre[k], k


def test_pre_round_numbers_are_bit_for_bit_untouched(tmp_path):
    """A team that hasn't played (BOS here, while SAS has) keeps every pre-round field exactly."""
    pre = _player(id=2, name="Jayson Tatum", team="BOS", games=1, proj_v2=40, proj_lo=25, proj_hi=52, exp_games=1.0,
                  exp_ppg=41.3, avail=0.97)
    p = _progress(tmp_path, [copy.deepcopy(pre)])["players"][0]
    assert {k: v for k, v in p.items() if k not in ("game_odds", "progress")} == pre
    assert p["progress"]["done"] == 0 and p["game_odds"] == [["2026-12-02T11:00:00+11:00", 0.97]]


def test_supercoach_ahead_of_the_box_files(tmp_path):
    """SuperCoach says he played 1 but no box score is saved yet: done = max(team done, played), earliest game out."""
    p = _progress(tmp_path, [_player(games_played=1, actual_points=40, avail=1.0)], games=[])["players"][0]
    assert p["progress"]["done"] == 1 and p["progress"]["left"] == 2
    assert [t for t, _ in p["game_odds"]] == ["2026-12-03T12:00:00+11:00", "2026-12-14T11:00:00+11:00"]
    assert p["exp_games"] == 3.0 and p["proj_v2"] == round(40 + 2 * 44.8)


def test_out_with_a_return_date_skips_his_next_game_then_counts_games_after_it(tmp_path):
    base = dict(games_played=1, actual_points=35, exp_ppg=22.5, avail=0.98, injury_status="Out")
    p = _progress(tmp_path, [_player(**base, injury_return="2026-12-04")])["players"][0]
    assert [c for _, c in p["game_odds"]] == [0.0, 0.98]
    assert p["exp_games"] == 2.0 and p["proj_v2"] == round(35 + 22.5 * 0.98)
    # return date already passed: "Out" still means out for his NEXT game (Cade Cunningham, 1 Dec)
    p = _progress(tmp_path, [_player(**base, injury_return="2026-11-30")])["players"][0]
    assert [c for _, c in p["game_odds"]] == [0.0, 0.98]
    # back after the round: no more games
    p = _progress(tmp_path, [_player(**base, injury_return="2026-12-20")])["players"][0]
    assert p["proj_v2"] == p["proj_lo"] == p["proj_hi"] == 35


def test_day_to_day_only_touches_his_next_game(tmp_path):
    base = dict(games_played=1, actual_points=30, exp_ppg=30.0, avail=0.9, injury_status="Day-To-Day")
    # official-report miss rates (projection_model.INJURY_MISS): probable 5%, questionable 45%, doubtful 98%, ruled
    # out 100%; a plain Day-To-Day = DTD_MISS
    p = _progress(tmp_path, [_player(**base, injury_note="probable")])["players"][0]
    assert [c for _, c in p["game_odds"]] == [0.855, 0.9]
    p = _progress(tmp_path, [_player(**base, injury_note="questionable")])["players"][0]
    assert [c for _, c in p["game_odds"]] == [0.495, 0.9]
    p = _progress(tmp_path, [_player(**base, injury_note=None)])["players"][0]
    assert [c for _, c in p["game_odds"]] == [round(0.9 * (1 - __import__("projection_model").DTD_MISS), 3), 0.9]
    p = _progress(tmp_path, [_player(**base, injury_note="doubtful")])["players"][0]
    assert [c for _, c in p["game_odds"]] == [0.018, 0.9]
    p = _progress(tmp_path, [_player(**base, injury_note="out")])["players"][0]
    assert [c for _, c in p["game_odds"]] == [0.0, 0.9]


def test_nba_box_scores_count_as_finished_too(tmp_path):
    g, _ = _box(tmp_path, [])
    nba = tmp_path / "nba_games.json"
    nba.write_text(json.dumps({"games": {"n1": {"t": "2026-12-01T01:00Z", "teams": ["SAS", "MIL"]}}, "rows": []}),
                   encoding="utf-8")
    data = {"round": 7, "fixtures": SAS_FIX, "players": [_player()]}
    assert sc.finished_fixtures(data, 7, g, str(nba)) == {0}
    # 4 h away from the fixture's tip-off = a different game: no match
    nba.write_text(json.dumps({"games": {"n1": {"t": "2026-12-01T05:00Z", "teams": ["SAS", "MIL"]}}}), encoding="utf-8")
    assert sc.finished_fixtures(data, 7, g, str(nba)) == set()


def test_espn_refresh_reads_scores_before_projections_locks_and_progress(monkeypatch):
    calls = []
    for name in ("espn_round_scores", "attach_projections", "attach_locks", "apply_round_progress"):
        monkeypatch.setattr(sc, name, (lambda n: lambda *a, **kw: calls.append(n) or 0)(name))
    sc.refresh_from_espn({"round": 7, "players": []}, {}, {}, now=datetime(2026, 12, 3, tzinfo=timezone.utc))
    assert calls == ["espn_round_scores", "attach_projections", "attach_locks", "apply_round_progress"]
    # the full SuperCoach sync runs projections -> locks -> progress in the same order
    import inspect
    src = inspect.getsource(sc.main)
    order = [src.index(f"{n}(live_data") for n in ("attach_trends", "attach_projections", "attach_locks", "apply_round_progress")]
    assert order == sorted(order)


def _check_data_module():
    import importlib.util
    spec = importlib.util.spec_from_file_location("check_data", os.path.join(os.path.dirname(os.path.dirname(
        os.path.abspath(__file__))), "scripts", "check_data.py"))
    cd = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cd)
    return cd


def test_data_check_catches_impossible_mid_round_projections(tmp_path):
    """The 2 Dec numbers (Wembanyama 126 over 2.8 games with 2 left; Castle 22 after scoring 35) must fail the data
    check; the same players after apply_round_progress must pass."""
    cd = _check_data_module()
    broken = [_player(),
              _player(id=3, name="Stephon Castle", games_played=1, actual_points=35, proj_v2=22, proj_lo=0, proj_hi=50,
                      exp_games=1.0, exp_ppg=22.5, injury_status="Out")]
    cd.errors.clear()
    found = cd.check_live_projections("t", {"round": 7, "players": copy.deepcopy(broken)}, box_done={"SAS": 1, "MIL": 1})
    assert any("Victor Wembanyama" in x for x in found.get(1, []))
    assert any("Stephon Castle" in x for x in found.get(3, []))
    assert cd.errors
    fixed = _progress(tmp_path, copy.deepcopy(broken))
    cd.errors.clear()
    assert cd.check_live_projections("t", fixed) == {} and cd.errors == []
    # Out with no date but still expected to play
    bad5 = copy.deepcopy(fixed)
    bad5["players"][1].update(exp_games=2.0, proj_v2=57, proj_hi=60)
    assert any("Stephon Castle" in x for x in cd.check_live_projections("t", bad5).get(5, []))
    # a lock built from mid-round numbers (35 so far + a game) isn't a pre-round projection
    fixed["players"][1]["lock"] = {"proj": 57, "exp_games": 2.0, "exp_ppg": 22.5}
    assert any("Stephon Castle" in x for x in cd.check_live_projections("t", fixed).get(6, []))
