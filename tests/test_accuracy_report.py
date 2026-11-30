"""Round scorecard (private accuracy report): built from projections frozen at tip-off (p["lock"])."""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import accuracy_report as ar  # noqa: E402


def snap(n=80):
    players = []
    for i in range(n):
        proj = 20 + i
        players.append({"id": str(i), "name": f"P{i}", "games": 3, "games_played": 3 if i % 10 else 1, "owned": 10,
                        "actual_points": proj + (5 if i % 2 else -5) if i % 10 else 10,
                        "lock": {"proj": proj, "lo": proj - 8, "hi": proj + 8, "sc_proj": proj + 15, "exp_games": 3.0, "exp_ppg": proj / 3}})
    return {"players": players}


def test_scorecard_counts_and_wording():
    lines = ar.scorecard(6, snap(), None, None)
    text = "\n".join(lines)
    assert "## Round 6 scorecard" in text
    # 72 of 80 missed by 5 (inside range); of the 8 who played 1 of 3 games only P0 (miss exactly 10) is within 10
    assert "91% within 10 points" in text and "90% inside our likely range" in text
    assert "Closer than SuperCoach:** 100%" in text
    assert "didn't play" not in text and "played 1 of an expected 3 games" in text
    assert "Real price changes aren't in yet" in text


def test_scorecard_flags_overconfident_advisor():
    adv = {"squads": 30, "final": True, "dataAt": "2026-11-23T15:53:39", "projection": "x",
           "summary": {"default": {"label": "Default", "n": 30, "helped": 0.5, "avgGotPts": 2.0, "avgPredPts": 30.0,
                                   "avgGotCash": 0, "avgPredCash": 100000, "avgChance": 0.95}}, "calibration": []}
    text = "\n".join(ar.scorecard(6, snap(), None, adv))
    assert "said 95% chance it helps, but helped 50%" in text
    assert "over-promises points" in text


def test_no_scorecard_without_locks():
    assert ar.scorecard(5, {"players": [{"id": "1", "games": 3}] * 60}, None, None) == []


def test_independent_drift_runs_on_real_history():
    import json
    snaps = {}
    for r in range(1, 6):
        with open(os.path.join(ROOT, "history", f"round_{r}.json"), encoding="utf-8") as f:
            snaps[r] = {p["id"]: p for p in json.load(f)["players"]}
    n, med, within, dok = ar.independent_drift(snaps, 5, 2)
    assert n > 400 and med < 300000 and dok > 0.8
