"""Weekly health check (scripts/health_checks.py): seven checks for the private accuracy report."""
import json
import os
import random
import sys
import time

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
sys.path.insert(0, ROOT)
import health_checks as hc  # noqa: E402
import pricing_model as prc  # noqa: E402

TREND = [[1, 90, 3, 10000000], [2, 96, 3, 10200000], [3, 120, 4, 10500000]]


def player(i, **kw):
    p = {"id": str(i), "name": f"P{i}", "team": "BOS", "price": 10000000 + i * 10000, "games": 3, "games_played": 3,
         "actual_points": 100, "price_after": 10100000 + i * 10000, "trend": TREND, "owned": 10}
    p.update(kw)
    return p


# --- 1. scale drift ---------------------------------------------------------------------------------------------
def test_scale_drift_uses_real_round_scale():
    snap = {"players": [player(i, actual_points=60 + i) for i in range(80)]}
    out = hc.scale_drift({2: snap})
    want = prc.round_scale([(p["price"], hc.hist_of(p), p["actual_points"], 3) for p in snap["players"]])
    assert out["per_round"] == [(2, round(want, 5))] and out["latest"] == pytest.approx(want)


def test_scale_drift_skips_rounds_without_price_moves():
    snap = {"players": [player(i, price_after=10000000 + i * 10000) for i in range(80)]}  # nobody moved (Round 1)
    assert hc.scale_drift({1: snap})["status"] == "info"


@pytest.mark.parametrize("vals,status", [([1.0120, 1.0130, 1.0140], "ok"), ([1.0200, 1.0200, 1.0230], "warn"),
                                         ([1.0300, 1.0070, 1.0075, 1.0080], "warn")])
def test_scale_drift_alert(monkeypatch, vals, status):
    it = iter(vals)
    monkeypatch.setattr(hc.prc, "round_scale", lambda players: next(it))
    snaps = {r: {"players": [player(i) for i in range(60)]} for r in range(2, 2 + len(vals))}
    out = hc.scale_drift(snaps)
    assert out["status"] == status
    assert out["rolling"] == pytest.approx(sum(vals[-3:]) / 3)  # rolling = last 3 rounds only
    if status == "warn":
        assert "BASE_SCALE" in out["note"]


# --- 2. breakeven contradictions --------------------------------------------------------------------------------
def live_player(i, **kw):
    p = {"id": str(i), "name": f"L{i}", "price": 10000000, "games": 3, "proj": 100, "proj_v2": 100, "exp_games": 3,
         "exp_ppg": 33.3, "r_minus_1": 120, "r_minus_2": 96, "r_minus_1_games": 4, "avg5": 35, "trend": TREND,
         "progress": {"done": 0, "left": 3, "pts": 0, "gp": 0}, "game_odds": [["t1", 0.95], ["t2", 0.95], ["t3", 0.95]]}
    p.update(kw)
    return p


def test_expected_price_mid_matches_expected_price_before_the_round():
    hist = [(90, 3), (96, 3)]
    for ppg in (10, 30, 55):
        a = hc.expected_price_mid(10000000, hist, 0, 0, [0.8, 0.8, 0.8], ppg)
        b = hc.expected_price(10000000, hist, ppg * 2.4, 2.4, 3)
        assert a == b


def test_round_finish_on_breakeven_means_no_price_change():
    p = live_player(1, price=20000000, game_odds=[["t", 1.0]] * 3)
    be = prc.breakeven(p["price"], hc.hist_of(p), 3)
    assert be > 50
    p["exp_ppg"] = be / 3
    rf = hc.round_finish(p)
    assert rf["be"] == be and abs(rf["dist"]) <= 1 and abs(rf["price_change"]) <= 10000


def test_be_contradictions_detects_and_samples(monkeypatch):
    fake = {"A": (20, -60000), "B": (-12, 40000), "C": (30, 90000), "D": (4, -80000), "E": (15, -20000)}
    rows = [live_player(i, name=n) for i, n in enumerate(fake)] + [live_player(10 + i, name=f"ok{i}") for i in range(15)]

    def rf(p):
        d, c = fake.get(p["name"], (10, 50000))
        return {"inactive": False, "likely_dnp": False, "active_games": 3, "dist": d, "price_change": c}

    monkeypatch.setattr(hc, "round_finish", rf)
    out = hc.be_contradictions({"players": rows})
    # A (+20 vs -$60K) and B (-12 vs +$40K) disagree; C agrees, D is under 5 pts, E under $30K
    assert out["count"] == 2 and out["eligible"] == 20 and out["samples"] == ["A", "B"]
    assert out["status"] == "warn" and out["rate"] == pytest.approx(0.1)


def test_be_contradictions_excludes_floor_out_and_inactive():
    rows = [live_player(1, price=3750000),                                               # stuck at the floor
            live_player(2, game_odds=[["t", 0.0]] * 3),                                   # Out all round
            live_player(3, r_minus_1=0, r_minus_2=0, proj=0),                             # inactive
            live_player(4, r_minus_1=0, r_minus_2=0, avg5=0, r_minus_1_games=0),          # likely DNP
            live_player(5, games=0), live_player(6, proj_v2=None)]
    out = hc.be_contradictions({"players": rows})
    assert out["eligible"] == 0 and out["status"] == "info"
    good = hc.be_contradictions({"players": [live_player(i, exp_ppg=20 + i) for i in range(30)]})
    assert good["eligible"] == 30 and good["count"] == 0 and good["status"] == "ok"


# --- 3. ranges --------------------------------------------------------------------------------------------------
def range_snap(n, inside):
    ps = []
    for i in range(n):
        ppg = 30 if i < inside else 60
        ps.append(player(i, games_played=2, actual_points=ppg * 2,
                         lock={"proj": 75, "lo": 40, "hi": 100, "ppg_lo": 20, "ppg_hi": 40}))
    return {"players": ps}


def test_range_coverage_ok_and_warn():
    ok = hc.range_health({6: range_snap(100, 80)}, {"players": []})
    assert ok["status"] == "ok" and ok["ppg_cov"] == pytest.approx(0.8) and ok["total_cov"] == pytest.approx(0.8)
    narrow = hc.range_health({6: range_snap(100, 50)}, {"players": []})
    assert narrow["status"] == "warn" and "too narrow" in narrow["note"]
    few = hc.range_health({6: range_snap(30, 10)}, {"players": []})  # under 50 player-rounds: not judged
    assert few["status"] == "ok"
    assert hc.range_health({}, {"players": []})["status"] == "info"


def test_absurd_ranges_flagged():
    live = {"players": [{"name": "Wide", "games": 3, "exp_ppg": 20, "ppg_hi": 70},
                        {"name": "Cheap", "games": 3, "exp_ppg": 5, "ppg_hi": 30},      # under 10 ppg: ignored
                        {"name": "Idle", "games": 0, "exp_ppg": 20, "ppg_hi": 90},      # no games: ignored
                        {"name": "Fine", "games": 3, "exp_ppg": 20, "ppg_hi": 59}]}
    out = hc.range_health({6: range_snap(100, 80)}, live)
    assert out["absurd_count"] == 1 and out["absurd_samples"] == ["Wide"] and out["status"] == "warn"


# --- 4. injury report -------------------------------------------------------------------------------------------
@pytest.mark.parametrize("off,status", [(None, "warn"), ({}, "warn"), ({"rows": 0, "matched": 0}, "warn"),
                                        ({"rows": 100, "matched": 80}, "warn"),
                                        ({"rows": 100, "matched": 99, "error": "timeout"}, "warn"),
                                        ({"rows": 100, "matched": 95, "published": "2026-12-02T20:45"}, "ok")])
def test_injury_pdf_status(off, status):
    live = {"players": []}
    if off is not None:
        live["injuryOfficial"] = off
    assert hc.injury_pdf_health(live)["status"] == status


def test_injury_pdf_counts_differences_from_espn():
    ps = [{"injury_official": "Out", "injury_status": "Out"},
          {"injury_official": "Questionable", "injury_status": "Day-To-Day"},   # same meaning
          {"injury_official": "Questionable", "injury_status": "Out"},          # differs
          {"injury_official": "Available", "injury_status": None},
          {"injury_official": "Available", "injury_status": "Out"},             # differs
          {"injury_official": None, "injury_status": "Out"}]
    out = hc.injury_pdf_health({"injuryOfficial": {"rows": 5, "matched": 5}, "players": ps})
    assert out["players"] == 5 and out["differ"] == 2


# --- 5. H2H calibration -----------------------------------------------------------------------------------------
def h2h_snap(spread_lock, spread_real, n=120, seed=3):
    rng = random.Random(seed)
    ps = []
    for i in range(n):
        proj = rng.uniform(40, 160)
        sd = spread_lock
        ps.append({"id": str(i), "name": f"H{i}", "team": "BOS", "games": 3, "games_played": 3, "price_after": 1,
                   "owned": rng.uniform(1, 40), "actual_points": round(rng.gauss(proj, spread_real)),
                   "lock": {"proj": proj, "lo": proj - sd * 1.2816, "hi": proj + sd * 1.2816, "exp_games": 3, "exp_ppg": proj / 3}})
    return {"players": ps}


def test_calibration_bins_fold_and_brier():
    ece, brier, bins = hc._calibration([(0.95, 1), (0.05, 0), (0.75, 0), (0.25, 1), (0.55, 0.5)])
    assert [b["bin"] for b in bins] == ["50-60%", "70-80%", "90-100%"]
    assert bins[1]["n"] == 2 and bins[1]["won"] == 0 and bins[2]["won"] == 1
    assert brier == pytest.approx((0.0025 * 2 + 0.5625 * 2 + 0.0025) / 5)
    assert ece == pytest.approx((1 * 0.05 + 2 * 0.75 + 2 * 0.05) / 5 * 100)


def test_h2h_honest_spreads_are_calibrated_and_deterministic():
    snap = h2h_snap(25, 25)
    a = hc.h2h_calibration({6: snap})
    b = hc.h2h_calibration({6: snap})
    assert a["pre"] == b["pre"] and a["pre"]["n"] == 300
    assert a["pre"]["ece"] < hc.ECE_WARN and a["status"] == "ok" and a["mid"] is None


def test_h2h_overconfident_spreads_warn():
    out = hc.h2h_calibration({6: h2h_snap(2, 40)})  # ranges far too tight for how scores really land
    assert out["status"] == "warn" and out["pre"]["ece"] > hc.ECE_WARN and "too sure" not in out["note"]


def test_h2h_info_without_locks():
    assert hc.h2h_calibration({5: {"players": [player(i) for i in range(80)]}})["status"] == "info"


def test_h2h_mid_round_state_from_box_scores():
    teams = ["BOS", "NYK", "LAL", "MIA", "DEN", "PHX", "DAL", "GSW"]
    fx = [{"t": f"2026-11-2{d}T11:00:00+11:00", "home": teams[2 * k], "away": teams[2 * k + 1]} for d in range(4, 8) for k in range(4)]
    snap = {"fixtures": {"6": fx}, "players": [
        {"id": "1", "team": "BOS", "games": 4, "photo": "https://a.espncdn.com/i/headshots/nba/players/full/111.png"},
        {"id": "2", "team": "NYK", "games": 4, "photo": ""}]}
    stat = {"min": 30, "pts": 20, "reb": 5, "ast": 5, "stl": 1, "blk": 0, "to": 2, "fgm": 8, "fga": 15, "ftm": 2, "fta": 2}
    rows = [dict(stat, id="111", t=f"2026-11-2{3 + d}T00:00Z", dnp=False) for d in range(1, 5)]
    rows += [dict(stat, id=str(900 + k), t="2026-11-24T00:00Z", dnp=False) for k in range(120)]
    rows.append(dict(stat, id="111", t="2026-11-24T05:00Z", dnp=False, min=0, pts=0, reb=0, ast=0, stl=0, blk=0, to=0,
                     fgm=0, fga=0, ftm=0, fta=0))  # traded-that-day duplicate: ignored
    st = hc._mid_round(snap, 6, {"rows": rows})
    one = hc._sc_score(dict(stat))
    # cut = median tip (Nov 26 local = Nov 26 00:00Z): two of his games before it, two to come
    assert st["1"] == (2 * one, 2, 2)
    assert st["2"] == (0, 0, 2)  # no ESPN id: nothing banked, games left from the team's fixtures


# --- 6. exact pricing watch -------------------------------------------------------------------------------------
def write_watch(tmp_path, rounds):
    (tmp_path / "exact_pricing_watch.json").write_text(json.dumps({"updated": "2026-12-03T00:00Z", "rounds": rounds}), encoding="utf-8")
    return str(tmp_path)


def test_watch_before_round_10(tmp_path):
    out = hc.exact_pricing_watch(7, str(tmp_path))
    assert out["status"] == "watching" and "Waiting for Round 10+" in out["reading"]
    assert hc.exact_pricing_watch(7, None)["status"] == "watching"


def test_watch_one_positive_round(tmp_path):
    d = write_watch(tmp_path, {"10": {"goal_delta": -0.3, "balanced_delta": 0.2}, "11": {"goal_delta": 0.42, "balanced_delta": 0.85}})
    out = hc.exact_pricing_watch(12, d)
    assert out["status"] == "watching" and "R11 goal +0.42" in out["reading"]


def test_watch_two_consecutive_positive_rounds_is_action(tmp_path):
    d = write_watch(tmp_path, {"10": {"goal_delta": 0.1, "balanced_delta": 0.3}, "11": {"goal_delta": 0.42, "balanced_delta": 0.85}})
    out = hc.exact_pricing_watch(12, d)
    assert out["status"] == "action" and out["reading"].startswith("READY FOR FULL GATE")


def test_watch_needs_consecutive_rounds_and_both_deltas(tmp_path):
    gap = write_watch(tmp_path, {"10": {"goal_delta": 0.5, "balanced_delta": 0.5}, "12": {"goal_delta": 0.5, "balanced_delta": 0.5}})
    assert hc.exact_pricing_watch(13, gap)["status"] == "watching"
    half = write_watch(tmp_path, {"10": {"goal_delta": 0.5, "balanced_delta": -0.1}, "11": {"goal_delta": 0.5, "balanced_delta": 0.5}})
    assert hc.exact_pricing_watch(12, half)["status"] == "watching"


# --- renderer + real data ---------------------------------------------------------------------------------------
def test_render_all_healthy_message():
    ok = lambda n: {"name": n, "status": "ok", "reading": "fine | really", "target": "t", "note": ""}
    res = {k: ok(k) for k in hc.ORDER}
    res["exact_pricing_watch"]["status"] = "watching"
    lines = hc.render_health_markdown(res)
    assert lines[0] == "## Weekly health check"
    assert "All systems healthy — nothing needs fixing this week." in lines
    assert sum(1 for l in lines if l.startswith("| ") and "Check | Status" not in l) == 7
    assert all(l.count("|") == 5 for l in lines if l.startswith("| "))  # a | inside a reading can't break the table


def test_render_lists_actions():
    res = {k: {"name": k, "status": "ok", "reading": "r", "target": "t", "note": ""} for k in hc.ORDER}
    res["scale_drift"].update(status="warn", note="Update BASE_SCALE.")
    text = "\n".join(hc.render_health_markdown(res))
    assert "**Action needed**" in text and "Update BASE_SCALE." in text and "All systems healthy" not in text


def test_real_data_smoke():
    t0 = time.perf_counter()
    res = hc.run_all()
    lines = hc.render_health_markdown(res)
    assert time.perf_counter() - t0 < 2.0
    assert lines[0] == "## Weekly health check"
    for k in hc.ORDER:
        assert res[k]["status"] in ("ok", "warn", "action", "watching", "info")
    assert res["be_contradictions"]["eligible"] > 100
    assert res["range_health"]["absurd_count"] == 0
    text = "\n".join(lines)
    assert "@" not in text and "nan" not in text.lower().split()


def test_props_watch_compares_with_and_without_props():
    def snap(rows):
        return {"players": [{"actual_points": a, "lock": {"proj": pr, "props_adj": adj}} for a, pr, adj in rows]}
    assert hc.props_watch({7: snap([(50, 50, 0)])})["status"] == "info"   # no props in that round
    good = snap([(60, 58, 4), (40, 42, -3)])     # with props 2 off each; without 6 and 5 off
    bad = snap([(60, 64, 4), (40, 37, -3)])      # with props 4 and 3 off; without 0 off
    assert hc.props_watch({8: good})["status"] == "ok"
    assert hc.props_watch({8: good, 9: bad})["status"] == "warn"
    assert hc.props_watch({8: bad, 9: bad, 10: bad})["status"] == "action"
