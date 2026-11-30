"""SCHOOPS projection model: behaviour and no peeking at the round being predicted."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import projection_model as pm  # noqa: E402

P = {"decay": 0.7, "k": 6.0, "w_sc": 0.35, "avail_prior": 0.85, "avail_strength": 3.0}


def test_no_games_scheduled_means_zero():
    assert pm.project(P, 20_000_000, 100, 0, [(120, 3, 3)])[0] == 0


def test_out_for_the_round_means_zero_and_day_to_day_means_fewer_games():
    past = [(120, 3, 3), (130, 3, 3)]
    full = pm.project(P, 20_000_000, 100, 3, past)
    out = pm.project(P, 20_000_000, 100, 3, past, "Out", "2026-12-20", "2026-11-30")
    dtd = pm.project(P, 20_000_000, 100, 3, past, "Day-To-Day")
    assert out[0] == 0
    assert dtd[1] < full[1] and dtd[0] < full[0]


def test_players_who_keep_missing_games_are_projected_fewer_games():
    reliable = pm.project(P, 10_000_000, 60, 3, [(60, 3, 3), (60, 3, 3)])
    patchy = pm.project(P, 10_000_000, 60, 3, [(20, 1, 3), (20, 1, 3)])
    assert patchy[1] < reliable[1]


def test_features_only_use_earlier_rounds():
    hist = {
        1: {"a": {"actual_points": 50, "games_played": 2, "games": 2}},
        2: {"a": {"actual_points": 90, "games_played": 3, "games": 3}},
        3: {"a": {"actual_points": 999, "games_played": 3, "games": 3}},
    }
    past = pm.features("a", 3, hist)["past"]
    assert past == [(50, 2, 2), (90, 3, 3)]  # round 3 itself is never used to predict round 3


def test_saved_model_beats_supercoach_in_honest_test():
    import json
    with open(pm.PARAMS_FILE, encoding="utf-8") as f:
        info = json.load(f)
    # Only rounds where SuperCoach's real pre-round projection was saved can be compared (Round 5 on)
    compared = [c for c in info["honest_test"] if c.get("sc_mae") is not None]
    assert compared
    for c in compared:
        assert c.get("ours_mae_sc_rows", c["ours_mae"]) < c["sc_mae"], c


def test_supercoach_projection_only_used_when_saved_before_the_round():
    # A finished round's `proj` is re-saved after the round (next round's projection): never a training input
    assert pm.sc_pre({"proj": 136}) is None
    assert pm.sc_pre({"proj": 136, "lock": {"sc_proj": 58}}) == 58
    assert pm.sc_pre({"proj": 136, "sc_pre": 60, "lock": {"sc_proj": 58}}) == 60
    hist = {
        3: {"a": {"price": 13_000_000, "proj": 70, "games": 4, "games_played": 4, "actual_points": 78}},
        4: {"a": {"price": 13_000_000, "proj": 136, "games": 2, "games_played": 2, "actual_points": 50}},
        5: {"a": {"price": 13_000_000, "proj": 141, "games": 4, "games_played": 4, "actual_points": 103,
                  "lock": {"sc_proj": 58}}},
    }
    rows = {x["r"]: x for x in pm.backtest_rows(hist, [4, 5])}
    assert pm.backtest_rows({1: {"b": {"price": 5_000_000, "proj": 40, "games": 3, "games_played": 3, "actual_points": 30}},
                             2: {"b": {"price": 5_000_000, "proj": 40, "games": 3, "games_played": 0, "actual_points": 0}},
                             3: {"b": {"price": 5_000_000, "proj": 0, "games": 3, "games_played": 3, "actual_points": 60}}}, [3])  # played R1: still a regular in R3
    assert rows[4]["sc"] is None and rows[5]["sc"] == 58


def test_supercoach_game_scaling_defaults_to_per_game():
    # sc_alpha missing (params fitted before 1 Dec 2026) = the old per-game behaviour, so live numbers don't move
    past = [(60, 3, 3)]
    old = pm.project(P, 10_000_000, 90, 2, past)
    same = pm.project(dict(P, sc_alpha=1.0), 10_000_000, 90, 2, past)
    flat = pm.project(dict(P, sc_alpha=0.0), 10_000_000, 90, 2, past)
    assert old == same
    assert flat[2] < old[2]  # a 90-point SuperCoach projection is 30 a game, not 45, when it's a ~3-game number


def test_out_player_gets_the_games_after_his_return_date():
    # Round 7 runs Dec 1-14 (NBA Cup break Dec 5-12): back on Dec 7 = plays the Dec 13 and 14 games
    days = ["2026-12-02", "2026-12-04", "2026-12-13", "2026-12-14"]
    past = [(120, 3, 3), (130, 3, 3)]
    back = pm.project(P, 20_000_000, 100, 4, past, "Out", "2026-12-07", "2026-12-14", days)
    gone = pm.project(P, 20_000_000, 100, 4, past, "Out", "2026-12-20", "2026-12-14", days)
    assert gone[0] == 0
    assert 1.5 < back[1] <= 2.0


def test_out_player_misses_his_next_game_even_if_the_return_date_passed():
    days = ["2026-12-02", "2026-12-04", "2026-12-13"]
    stale = pm.project(P, 20_000_000, 100, 3, [(120, 3, 3)], "Out", "2026-11-30", "2026-12-14", days)
    assert stale[1] <= 2.0
