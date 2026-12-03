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


def test_supercoach_projection_is_not_an_input_any_more():
    # w_sc = 0 since 2 Dec 2026: params without a weight ignore SuperCoach's number entirely
    params = {k: v for k, v in pm.PRIOR_PARAMS.items() if k != "w_sc"}
    past = [(60, 3, 3)]
    assert pm.project(params, 10_000_000, 90, 3, past) == pm.project(params, 10_000_000, 0, 3, past)
    assert "w_sc" not in pm.GRID and "sc_alpha" not in pm.GRID
    import json
    with open(pm.PARAMS_FILE, encoding="utf-8") as f:
        assert json.load(f)["params"].get("w_sc", 0.0) == 0.0


def test_per_game_range_narrows_with_more_games():
    table = [[0, 0.2, 0.7], [15, 0.0, 0.37], [25, 0.04, 0.13]]
    one = pm.ppg_range(20, [], table, 1, 1.28)
    four = pm.ppg_range(20, [], table, 4, 1.28)
    assert one[0] < four[0] < 20 < four[1] < one[1]
    # the fitted multiplier table is read by games played (4 = 4 or more)
    z = {"1": 2.5, "2": 1.9, "3": 1.2, "4": 1.25}
    assert pm.z_for(z, 1) == 2.5 and pm.z_for(z, 6) == 1.25 and pm.z_for(None, 3) == pm.PPG_Z and pm.z_for(1.1, 2) == 1.1


def test_old_per_game_spread_tables_still_work():
    # params files saved before 2 Dec 2026: [[from_ppg, sd], ...] or one number, no game-count term
    lo, hi = pm.ppg_range(20, [], [[0, 0.7], [15, 0.36], [25, 0.28]])
    assert abs(hi / 20 - __import__("math").exp(pm.PPG_Z * 0.36)) < 1e-9 and lo < 20
    assert pm.ppg_range(20, [], 0.45)[1] > 20


def test_saved_per_game_range_is_honest_for_every_game_count():
    # Out-of-sample (leave-one-round-out) per-game range, by games played. Since 3 Dec 2026 the top is calibrated on
    # its own: about 1 in 10 real per-game averages land above it. The bottom can't hold 1-2 game rounds to 10% below
    # (~29% of 1-game rounds score 0 or less, which no range above 0 holds), so those cover less than 80%.
    import json
    with open(pm.PARAMS_FILE, encoding="utf-8") as f:
        info = json.load(f)
    by = info["ppg_range_coverage_cv_by_games"]
    for g in ("3", "4"):
        assert 0.74 <= by[g]["coverage"] <= 0.86, (g, by[g])
    assert by["2"]["coverage"] >= 0.68 and by["1"]["coverage"] >= 0.5
    assert 0.72 <= info["ppg_range_coverage_cv"] <= 0.84
    assert 0.07 <= info["ppg_range_above_cv"] <= 0.13
    assert 0.07 <= info["ppg_range_above_cv_expected_games"] <= 0.13


def test_walk_forward_replay_fits_only_on_earlier_rounds():
    import json
    import subprocess
    script = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts", "project_round.py")
    run = lambda rnd: subprocess.run([sys.executable, script, str(rnd), "2026-11-20", "--walk-forward"], input='{"players": []}',
                                     capture_output=True, text=True, check=True)
    r4 = run(4)
    assert "refit on Rounds 2-3" in r4.stderr and json.loads(r4.stdout)["projectionModel"]["walkForward"] is True
    r2 = run(2)
    assert "prior settings" in r2.stderr and '"k": 4.0' in r2.stderr and '"w_sc": 0.0' in r2.stderr


def test_model_root_replays_old_code_on_todays_history(tmp_path):
    """--model-root = code from another checkout, data from NOW: the round history comes from this checkout's history/,
    not the (older, possibly empty) history/ next to the other checkout's projection_model.py."""
    import json
    import shutil
    import subprocess
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    old = tmp_path / "old_checkout"
    (old / "history").mkdir(parents=True)  # the old checkout's history: empty
    src = open(os.path.join(root, "projection_model.py"), encoding="utf-8").read()
    (old / "projection_model.py").write_text(src + "\nMODEL_ROOT_MARKER = True\n", encoding="utf-8")
    shutil.copytree(os.path.join(root, "model"), old / "model")
    script = os.path.join(root, "scripts", "project_round.py")
    run = subprocess.run([sys.executable, script, "4", "2026-11-20", "--walk-forward", "--model-root", str(old)],
                         input='{"players": []}', capture_output=True, text=True, check=True)
    # Rounds 2-3 found although the old checkout's history/ is empty, and the old checkout's code was the one run
    assert "refit on Rounds 2-3" in run.stderr, run.stderr
    assert "old_checkout" in run.stderr
    assert json.loads(run.stdout)["projectionModel"]["walkForward"] is True


# ---------- 3 Dec 2026: avail + range_ratios exposed for the mid-round step; pre-round numbers unchanged ----------
def test_project_player_adds_avail_and_keeps_every_pre_round_number():
    params = dict(pm.DEFAULT_PARAMS, range_q=[[0, 0.6, 1.3], [40, 0.7, 1.2]])
    hist = {5: {1: {"actual_points": 120, "games_played": 3, "games": 4}},
            6: {1: {"actual_points": 80, "games_played": 2, "games": 3}}}
    live = {"price": 20_000_000, "proj": 0, "games": 3, "injury_status": None}
    days = ["2026-12-01", "2026-12-03", "2026-12-05"]
    out = pm.project_player(params, live, 1, 7, hist, "2026-12-14", days)
    past = pm.features(1, 7, hist)["past"]
    proj, eg, ppg = pm.project(params, 20_000_000, 0, 3, past, None, None, "2026-12-14", days, None)
    lo_r, hi_r = pm.range_ratios(params, proj)
    assert (lo_r, hi_r) == ((0.7, 1.2) if proj >= 40 else (0.6, 1.3))
    assert out["proj_v2"] == round(proj) and out["proj_lo"] == round(proj * lo_r) and out["proj_hi"] == round(proj * hi_r)
    assert out["exp_games"] == round(eg, 1) and out["exp_ppg"] == round(ppg, 1)
    # avail = the smoothed share of scheduled games played, recent rounds weighted by AVAIL_DECAY (3 Dec 2026)
    a0, s0, d = params["avail_prior"], params["avail_strength"], pm.AVAIL_DECAY
    assert out["avail"] == round(min(1.0, (2 + 3 * d + a0 * s0) / (3 + 4 * d + s0)), 4)
    assert pm.availability(dict(params, avail_decay=1.0), past) == (5 + a0 * s0) / (7 + s0)   # 1 = the old formula
    assert abs(eg - 3 * out["avail"]) < 1e-3
    # injuries change expected games, never avail (= chance he plays a game, before injuries)
    hurt = pm.project_player(params, dict(live, injury_status="Out"), 1, 7, hist, "2026-12-14", None)
    assert hurt["exp_games"] == 0 and hurt["avail"] == out["avail"]


def test_project_round_output_unchanged_apart_from_avail(tmp_path):
    """Replays (advisor lab/backtest) project a file saved before lockout: for healthy players every projection number
    must match the code before the 3 Dec changes (the per-game range ppg_lo / ppg_hi was rebuilt on purpose, and
    injured players get the new injury maths). Needs git history (skipped in a shallow clone)."""
    import json
    import shutil
    import subprocess
    import pytest
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    old_src = subprocess.run(["git", "show", "6dba90d:projection_model.py"], cwd=root, capture_output=True)
    if old_src.returncode != 0:
        pytest.skip("pre-change code not in this clone's git history")
    old = tmp_path / "old"
    old.mkdir()
    (old / "projection_model.py").write_bytes(old_src.stdout)
    shutil.copytree(os.path.join(root, "model"), old / "model")
    with open(os.path.join(root, "history", "round_6.json"), encoding="utf-8") as f:
        snap = json.load(f)
    keep = ("id", "name", "team", "price", "proj", "games", "injury_status", "injury_return")
    data = json.dumps({"players": [{k: p.get(k) for k in keep} for p in snap["players"]]})
    script = os.path.join(root, "scripts", "project_round.py")

    def run(extra):
        r = subprocess.run([sys.executable, script, "6", "2026-11-30", "--walk-forward"] + extra, input=data,
                           capture_output=True, text=True, check=True)
        return json.loads(r.stdout)["players"]
    new, before = run([]), run(["--model-root", str(old)])
    assert len(new) == len(before) > 500
    same_avail = pm.AVAIL_DECAY == 1.0   # a recency-weighted availability moves expected games on purpose
    for a, b in zip(new, before):
        assert "avail" in a and "avail" not in b
        assert a["exp_ppg"] == b["exp_ppg"], a["name"]
        assert a["ppg_hi"] <= 3 * max(1.0, a["exp_ppg"]) + 1, a["name"]
        if a.get("injury_status") or not same_avail:
            continue
        a = {k: v for k, v in a.items() if k not in ("avail", "ppg_lo", "ppg_hi")}
        b = {k: v for k, v in b.items() if k not in ("ppg_lo", "ppg_hi")}
        assert a == b, a["name"]
