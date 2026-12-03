"""3 Dec 2026: official-report injury miss rates, ESPN note parsing fixes, US Eastern game days, bounded per-game range."""
import json
import math
import os
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import projection_model as pm  # noqa: E402
import update_supercoach as us  # noqa: E402


# ---------- one table, used by both the model and the scraper ----------
def test_official_report_miss_rates():
    # "available" = listed on the NBA's official report, then cleared (97.6% played)
    assert pm.INJURY_MISS == {"available": 0.02, "probable": 0.05, "questionable": 0.45, "doubtful": 0.98, "out": 1.0}
    assert 0.05 <= pm.RETURN_DAY_MISS <= 0.10 and 0.05 <= pm.OUT_UPGRADED_MISS <= 0.15


def test_next_game_miss_by_status_and_note():
    m = pm.next_game_miss
    assert m(None) == 0.0 and m("") == 0.0
    # a plain Day-To-Day (nothing about his next game) has its own lab-gated level; an explicit note uses the
    # official-report rate
    D = pm.DTD_MISS
    assert 0.45 <= D <= 1.0
    assert m("Day-To-Day") == D and m("Day-To-Day", "past") == D and m("Day-To-Day", "left_game") == D
    assert m("Day-To-Day", "questionable") == 0.45
    assert m("Day-To-Day", "probable") == 0.05 and m("Day-To-Day", "doubtful") == 0.98
    assert m("Day-To-Day", "out") == 1.0 and m("Day-To-Day", "clear") == 0.0
    assert m("Questionable") == 0.45 and m("Doubtful") == 0.98 and m("Probable") == 0.05
    assert m("Out") == 1.0 and m("Out", "past") == 1.0
    # listed Out but the newest note says he's available / probable: 14 of 16 played
    assert m("Out", "clear") == pm.OUT_UPGRADED_MISS and m("Out", "probable") == pm.OUT_UPGRADED_MISS
    assert m("Out", "questionable") == 0.45
    # a suspension isn't lifted by an old injury note
    assert m("Suspension", "clear") == 1.0 and m("Suspension") == 1.0


def test_scraper_uses_the_model_table():
    """apply_round_progress gets its odds from projection_model.game_chances (one source of truth)."""
    import inspect
    src = inspect.getsource(us.apply_round_progress)
    assert "pm.game_chances(" in src and "0.25" not in src


# ---------- Out / suspended: return dates ----------
A = 0.9


def test_suspension_is_out_until_his_return_date():
    days = ["2026-12-04", "2026-12-08", "2026-12-12", "2026-12-13"]
    c = pm.game_chances("Suspension", "clear", "2026-12-12", A, days, today="2026-12-03")
    assert c == [0.0, 0.0, A * (1 - pm.RETURN_DAY_MISS), A]
    assert pm.game_chances("Suspension", None, None, A, days, today="2026-12-03") == [0.0] * 4


def test_out_return_date_on_a_game_day_is_a_small_risk():
    c = pm.game_chances("Out", None, "2026-12-07", A, ["2026-12-05", "2026-12-07", "2026-12-09"], today="2026-12-03")
    assert c == [0.0, A * (1 - pm.RETURN_DAY_MISS), A]


def test_out_with_a_future_return_date_plays_his_next_game_if_it_is_after_the_date():
    # Curry, 3 Dec: back 7 Dec, his only game left in Round 7 is on 12 Dec (Cup break) -> it counts (was 0)
    assert pm.game_chances("Out", None, "2026-12-07", A, ["2026-12-12"], today="2026-12-03") == [A]
    # a date that has already passed while he's still listed Out still costs his next game (Cade Cunningham, 1 Dec)
    assert pm.game_chances("Out", None, "2026-11-30", A, ["2026-12-02", "2026-12-04"], today="2026-12-01") == [0.0, A]


def test_out_without_game_days_keeps_the_rough_rule():
    assert pm.game_chances("Out", None, "2026-12-20", A, [None] * 3, "2026-12-03", "2026-12-13") == [0.0] * 3
    c = pm.game_chances("Out", None, "2026-12-08", A, [None] * 3, "2026-12-03", "2026-12-13")
    assert c[0] == 0.0 and abs(sum(c) - (3 * A - 1.5)) < 1e-9


def test_project_uses_the_same_maths():
    past = [(120, 3, 3), (130, 3, 3)]
    days = ["2026-12-05", "2026-12-07", "2026-12-09"]
    P = dict(pm.PRIOR_PARAMS)
    a = min(1.0, pm.availability(P, past))
    _, eg, _ = pm.project(P, 20_000_000, 0, 3, past, "Out", "2026-12-07", "2026-12-13", days, None, "2026-12-03")
    assert abs(eg - a * (1 - pm.RETURN_DAY_MISS) - a) < 1e-9
    _, eg, _ = pm.project(P, 20_000_000, 0, 3, past, "Day-To-Day", None, "2026-12-13", days, "questionable", "2026-12-03")
    assert abs(eg - (3 * a - 0.45 * a)) < 1e-9
    _, eg, _ = pm.project(P, 20_000_000, 0, 3, past, "Day-To-Day", None, "2026-12-13", days, None, "2026-12-03")
    assert abs(eg - (3 * a - pm.DTD_MISS * a)) < 1e-9
    _, eg, _ = pm.project(P, 20_000_000, 0, 3, past, "Suspension", None, "2026-12-13", days, "clear", "2026-12-03")
    assert eg == 0


# ---------- ESPN note parsing ----------
NOW = datetime(2026, 12, 3, 3, 0, tzinfo=timezone.utc)   # Wed 2 Dec 10 PM US Eastern


def test_rehab_wording_is_not_a_clearance():
    s = us.injury_note_status
    assert s("Mobley (toe) has been cleared for full basketball activities and is expected to progress toward a return "
             "to play over the next 1-2 weeks.", "2026-11-30T18:11Z", NOW, "Out") != "clear"
    assert s("DiVincenzo (Achilles) has been cleared for team basketball activities and is targeting a return to game "
             "action in January.", "2026-11-24T17:10Z", NOW, "Out") != "clear"
    assert s("Smith will be available for practice this week.", None, NOW, "Out") != "clear"
    assert s("Smith participated in shootaround and is available to practice.", None, NOW, "Out") != "clear"
    assert s("Smith will be re-evaluated next week before he will return to action.", None, NOW, "Out") != "clear"
    # real clearances still count
    assert s("Smith has been cleared to play Friday against Boston.", None, NOW, "Day-To-Day") == "clear"
    assert s("Reese will be available for New Orleans' game against the Warriors.", None, NOW, "Day-To-Day") == "clear"
    assert s("Smith participated in shootaround and is expected to play Thursday.", None, NOW, "Day-To-Day") == "clear"


def test_next_weekday_is_never_in_the_past():
    # Curry, written Monday 30 Nov: "next Monday" = 7 Dec, not the same Monday
    note = ("Curry is expected to join the Warriors in full practices at the end of the week and could return as soon "
            "as next Monday against the Pelicans.")
    assert us._note_game_passed(note, "2026-11-30T20:31Z", NOW) is False
    assert us.injury_note_status(note, "2026-11-30T20:31Z", NOW, "Out") is None
    assert us._note_game_passed("He missed last Monday's game.", None, NOW) is True
    assert us._note_game_passed("He's questionable for this Friday.", None, NOW) is False


def test_left_the_game_is_its_own_bucket():
    note = ("Green (ankle) won't return to Tuesday's game versus Golden State. He finished with two points (1-1 FG) "
            "and one assist over three minutes.")
    assert us.injury_note_status(note, "2026-12-02T14:57Z", NOW, "Day-To-Day") == "left_game"
    assert us.injury_note_status("Smith exited Monday's loss with a sprained ankle.", None, NOW, "Day-To-Day") == "left_game"
    assert us.injury_note_status("Smith left Sunday's game early and did not return.", None, NOW, "Day-To-Day") == "left_game"
    assert pm.next_game_miss("Day-To-Day", "left_game") == pm.DTD_MISS


def test_levels_for_the_next_game():
    s = us.injury_note_status
    assert s("James (back) is doubtful for Wednesday's game against Denver.", "2026-12-02T18:05Z", NOW, "Day-To-Day") == "doubtful"
    assert s("Gobert (foot) is listed as questionable for Wednesday's game.", "2026-12-02T21:04Z", NOW, "Day-To-Day") == "questionable"
    assert s("Missi (knee) has been upgraded to probable for Wednesday's game.", "2026-12-02T18:58Z", NOW, "Day-To-Day") == "probable"
    assert s("Smith (knee) was downgraded to doubtful for Wednesday's game.", "2026-12-02T18:58Z", NOW, "Day-To-Day") == "doubtful"
    assert s("Smith (knee) was upgraded from doubtful to questionable.", None, NOW, "Day-To-Day") == "questionable"
    assert s("Smith has been ruled out for Wednesday's game.", "2026-12-02T18:58Z", NOW, "Day-To-Day") == "out"


def test_suspension_with_an_old_available_note():
    # Okpara, 3 Dec: suspended to 12 Dec, ESPN still carries a 29 Nov illness note "available for Friday's game"
    note = "Okpara (illness) is available for Friday's game against Toronto."
    assert us.injury_note_status(note, "2026-11-29T22:24Z", NOW, "Suspension") == "past"
    assert pm.next_game_miss("Suspension", "clear") == 1.0


# ---------- US Eastern game days ----------
def test_game_days_are_us_eastern_dates():
    data = {"fixtures": {"7": [{"t": "2026-12-08T00:00:00Z", "home": "GSW", "away": "NOP"},       # 7 PM ET Mon 7 Dec
                               {"t": "2026-12-08T03:30:00Z", "home": "LAL", "away": "GSW"},       # 10:30 PM ET Mon 7 Dec
                               {"t": "2026-12-09T11:00:00+11:00", "home": "GSW", "away": "BOS"}]}}  # 7 PM ET Tue 8 Dec
    assert us.round_game_days(data, 7)["GSW"] == ["2026-12-07", "2026-12-07", "2026-12-08"]
    assert us.round_game_days(data, 7, sydney=True)["GSW"] == ["2026-12-08", "2026-12-08", "2026-12-09"]
    assert us._us_day("2026-12-08T04:59:00Z") == "2026-12-07"
    assert pm.us_today(datetime(2026, 12, 3, 4, 0, tzinfo=timezone.utc)) == "2026-12-02"


def test_return_date_matches_the_us_game_day_not_sydneys():
    # back 7 Dec (US): the 7 PM ET game on 7 Dec is 8 Dec in Sydney. With Sydney days a 6 Dec ET game (7 Dec Sydney)
    # used to count as "back"; now it doesn't
    data = {"fixtures": {"7": [{"t": "2026-12-07T00:00:00Z", "home": "GSW", "away": "NOP"},
                               {"t": "2026-12-08T00:00:00Z", "home": "GSW", "away": "BOS"}]}}
    days = us.round_game_days(data, 7)["GSW"]
    assert days == ["2026-12-06", "2026-12-07"]
    assert pm.game_chances("Out", None, "2026-12-07", A, days, today="2026-12-03") == [0.0, A * (1 - pm.RETURN_DAY_MISS)]


def test_mid_round_out_with_a_future_return_date(tmp_path, monkeypatch):
    """apply_round_progress: Out, back before his next game (US dates) -> that game counts."""
    monkeypatch.setattr(pm, "us_today", lambda now=None: "2026-12-03")
    fixtures = {"7": [{"t": "2026-12-01T12:00:00+11:00", "home": "SAS", "away": "MIL"},   # 30 Nov ET, played
                      {"t": "2026-12-14T11:00:00+11:00", "home": "DEN", "away": "SAS"}]}  # 13 Dec ET
    box = tmp_path / "games.json"
    box.write_text(json.dumps({"games": {"e": {"t": "2026-12-01T01:00Z", "teams": ["SA", "MIL"]}}, "rows": []}),
                   encoding="utf-8")
    p = {"id": 1, "team": "SAS", "games": 2, "games_played": 1, "actual_points": 30, "exp_ppg": 30.0, "avail": 0.9,
         "proj_v2": 54, "proj_lo": 30, "proj_hi": 70, "exp_games": 1.8, "injury_status": "Out",
         "injury_return": "2026-12-07", "injury_note": None}
    data = {"round": 7, "fixtures": fixtures, "projectionModel": {"roundEnd": "2026-12-14", "roundEndUs": "2026-12-13"},
            "players": [p]}
    us.apply_round_progress(data, 7, str(box), str(tmp_path / "none.json"), params={"range_q": [[0, 0.62, 1.30]]})
    assert data["players"][0]["game_odds"] == [["2026-12-14T11:00:00+11:00", 0.9]]
    assert data["players"][0]["proj_v2"] == round(30 + 0.9 * 30)


# ---------- per-game range ----------
def test_own_consistency_factor_is_clamped():
    table = [[0, 0.2, 0.7], [15, 0.0, 0.37], [25, 0.04, 0.13]]
    wild = [(5, 1, 3), (150, 3, 3), (2, 1, 3), (140, 3, 3), (3, 1, 2)]
    steady = [(60, 3, 3), (61, 3, 3), (59, 3, 3), (60, 3, 3), (60, 3, 3)]
    assert pm._own_factor(20, wild, table) == pm.PPG_OWN_MAX
    assert pm._own_factor(20, steady, table) == pm.PPG_OWN_MIN


def test_range_reads_separate_top_and_bottom_multipliers():
    z = {"lo": {"1": 2.5, "2": 2.0, "3": 1.4, "4": 1.5}, "hi": {"1": 0.8, "2": 0.9, "3": 1.0, "4": 1.2}}
    assert pm.z_for(z, 1, "lo") == 2.5 and pm.z_for(z, 1, "hi") == 0.8 and pm.z_for(z, 7, "hi") == 1.2
    lo, hi = pm.ppg_range(20, [], [[0, 0.3, 0.3]], 1, z)
    sd = math.sqrt(0.6)
    assert abs(lo - 20 * math.exp(-2.5 * sd)) < 1e-9 and abs(hi - 20 * math.exp(0.8 * sd)) < 1e-9
    # older symmetric tables still read the same on both sides
    old = {"1": 2.5, "2": 1.9, "3": 1.2, "4": 1.25}
    assert pm.z_for(old, 2, "lo") == pm.z_for(old, 2, "hi") == 1.9


def test_saved_ranges_never_blow_up():
    """Curry / Boozer, 3 Dec: 26 and 23 ppg players out for the round showed 7-102 and 6-91 a game (1-game range,
    symmetric 2.5 multiplier). With the saved params no 15+ ppg player's top is over 3x his average."""
    params = pm.load_params()
    table, z = params["ppg_sd"], params["ppg_z"]
    assert "lo" in z and "hi" in z
    wild = [(5, 1, 3), (150, 3, 3), (2, 1, 3), (140, 3, 3), (3, 1, 2)]
    for ppg in (15, 20, 26.2, 35, 45):
        for games in (1, 2, 3, 4):
            for past in ([], wild):
                lo, hi = pm.ppg_range(ppg, past, table, games, z)
                assert 0 <= lo < ppg < hi <= 3 * ppg, (ppg, games, lo, hi)
