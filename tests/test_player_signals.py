"""player_signals.py: every reason quotes real data, and nothing else.

1. A small made-up league where we know the answers (minutes jump, new starter, a star teammate out, injuries, 4 games).
2. The real saved data: every number in every sentence must be one of the signal's own numbers, and those numbers are
   worked out again here straight from the raw box scores / injury report / price history, independently of the script.
"""
import datetime as dt
import json
import os
import re
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
sys.path.insert(0, ROOT)
import player_signals as ps  # noqa: E402
import pricing_model  # noqa: E402


def _iso(day, hour=0):
    return (dt.datetime(2026, 11, 1) + dt.timedelta(days=day, hours=hour)).strftime("%Y-%m-%dT%H:%MZ")


def _league():
    """Team AAA: Star ($15M, out), Riser (minutes 20 -> 32, starts the last 3), Steady. 10 games, one a day.
    Star played the first 7 games, missed the last 3 (Riser scored much more then)."""
    players = [
        {"id": "1", "name": "Star Player", "team": "AAA", "pos": "PG", "price": 15_000_000, "injury_status": "Out", "injury": "Out - Ankle",
         "injury_return": "2026-12-21", "games": 3, "next_round_games": 4, "trend": [[1, 150, 3, 15_000_000]], "proj_v2": 0, "photo": ""},
        {"id": "2", "name": "Riser Guy", "team": "AAA", "pos": "PG/SG", "price": 6_000_000, "injury_status": None, "games": 4,
         "next_round_games": 3, "trend": [[1, 60, 3, 6_000_000], [2, 70, 3, 6_000_000]], "proj_v2": 110, "photo": ""},
        {"id": "3", "name": "Steady Hand", "team": "AAA", "pos": "C", "price": 8_000_000, "injury_status": "Day-To-Day", "injury": "Day-To-Day - Knee",
         "games": 3, "next_round_games": 3, "trend": [[1, 90, 3, 8_000_000], [2, 90, 3, 8_000_000]], "proj_v2": 95, "photo": ""},
    ]
    sc = {"round": 3, "players": players}
    nba_rows, espn_rows = [], []
    for g in range(10):
        t = _iso(g, 1)
        late = g >= 7
        lines = {
            "Star Player": (False, 0, 0) if late else (True, 34, 40),
            "Riser Guy": (True, 32, 45) if late else (True, 20, 22),
            "Steady Hand": (True, 28, 30),
        }
        for name, (played, mins, sc_pts) in lines.items():
            nba_rows.append({"g": f"G{g}", "t": t, "team": "AAA", "pid": name, "name": name, "played": played,
                             "min": f"PT{mins}M00.00S" if played else None, "sc": sc_pts if played else 0})
            fga = 15 if (name == "Riser Guy" and late) else 8
            espn_rows.append({"e": f"E{g}", "t": t, "team": "AAA", "id": name, "name": name, "start": name != "Riser Guy" or late,
                              "dnp": not played, "min": mins, "pts": 0, "reb": 0, "ast": 0, "stl": 0, "blk": 0, "to": 0,
                              "fgm": 0, "fga": fga if played else 0, "ftm": 0, "fta": 0})
    return sc, {"rows": nba_rows}, {"rows": espn_rows}


def test_made_up_league():
    sc, nba, espn = _league()
    res = ps.build(sc, nba, espn, now_iso="2026-12-01T00:00Z")
    riser = {s["k"]: s for s in res["players"]["2"]}
    assert riser["min_up"]["t"] == "minutes up to 32 a game in his last 3 (20 in the 7 before)"
    assert riser["min_up"]["n"]["last"] == 32 and riser["min_up"]["n"]["prior"] == 20
    assert riser["fga_up"]["t"] == "shots up to 15 a game in his last 3 (8 in the 7 before)"
    assert riser["starter_in"]["t"] == "started his last 3 games (0 of the 7 before)"
    assert riser["teammate_out_boost"]["t"] == "averages 45 a game without Star Player (22 with him), and Player is out until 21 Dec"
    assert riser["four_games"]["t"] == "4 games in Round 3"
    star = {s["k"]: s for s in res["players"]["1"]}
    assert star["injury_out"]["t"] == "out until 21 Dec (ankle)"
    assert star["four_games"]["t"] == "4 games in Round 4"
    steady = {s["k"]: s for s in res["players"]["3"]}
    assert steady["injury_doubt"]["t"] == "listed day-to-day (knee)"
    assert "min_up" not in steady and "min_down" not in steady
    # Riser is cheaper than the star, so he gets the teammate reason; Steady (C) shares no position and scored the same
    assert not any(s["k"].startswith("teammate") for s in res["players"].get("3", []))


def test_past_return_date_is_not_quoted():
    sc, nba, espn = _league()
    sc["players"][0]["injury_return"] = "2026-11-20"
    res = ps.build(sc, nba, espn, now_iso="2026-12-01T00:00Z")
    star = {s["k"]: s for s in res["players"]["1"]}
    assert star["injury_out"]["t"] == "out (ankle)"


# ---------------- the real saved data ----------------

def _real():
    sc, nba, espn = ps.load(ROOT)
    if not sc or not nba.get("rows"):
        pytest.skip("no saved data")
    now = max(r["t"] for r in nba["rows"])
    return sc, nba, espn, ps.build(sc, nba, espn, now_iso=now)


def _allowed_numbers(sig):
    """Every number a sentence may quote: the signal's own numbers (and their date / $M forms) + the fixed window sizes."""
    ok = {str(ps.LAST)}
    for v in sig["n"].values():
        if isinstance(v, bool) or v is None:
            continue
        if isinstance(v, (int, float)):
            ok.add(str(int(v)))
            if abs(v) >= 1_000_000:
                ok.add(f"{v / 1e6:.1f}")
        elif isinstance(v, str) and re.match(r"\d{4}-\d{2}-\d{2}", v):
            ok.add(str(int(v[8:10])))
    return ok


def _merged_minutes(nba, espn, p, now, season_start, unique=False):
    by_day = {}
    for r in _espn_rows(espn, p, now, season_start):
        by_day[ps.game_day(r["t"])] = float(r["min"])
    nk = ps.norm(p["name"])
    for r in nba["rows"]:
        if ps.norm(r["name"]) == nk and (unique or r["team"] == p["team"]) and r["t"] <= now:
            mins = ps.iso_min(r.get("min")) or 0.0
            day = ps.game_day(r["t"])
            if r.get("played") and mins > 0:
                by_day[day] = mins
            else:
                by_day.pop(day, None)
    return [by_day[d] for d in sorted(by_day)]


def _espn_rows(espn, p, now, season_start, nba=None, unique=False):
    m = re.search(r"/full/(\d+)\.png", p.get("photo") or "")
    if not m:
        return []
    all_espn = {}
    by_day = {}
    for r in espn["rows"]:
        if str(r["id"]) == m.group(1) and season_start <= r["t"] <= now:
            day = ps.game_day(r["t"])
            all_espn[day] = r
            if not r["dnp"] and r["min"] > 0:
                by_day[day] = r
    if nba:
        nk = ps.norm(p["name"])
        for r in nba["rows"]:
            if ps.norm(r["name"]) == nk and (unique or r["team"] == p["team"]) and r["t"] <= now:
                day = ps.game_day(r["t"])
                if r.get("played") and (ps.iso_min(r.get("min")) or 0) > 0:
                    if day in all_espn and day not in by_day:
                        by_day[day] = all_espn[day]
                else:
                    by_day.pop(day, None)
    return [by_day[d] for d in sorted(by_day)]


def test_real_signals_quote_only_real_numbers():
    sc, nba, espn, res = _real()
    by_id = {p["id"]: p for p in sc["players"]}
    assert res["players"], "no signals at all from real data"
    for pid, sigs in res["players"].items():
        assert pid in by_id, f"signal for unknown player {pid}"
        for s in sigs:
            quoted = set(re.findall(r"(?<![\w])-?\d+(?:\.\d+)?", s["t"].replace("−", "-")))
            extra = quoted - _allowed_numbers(s)
            assert not extra, f"{by_id[pid]['name']}: '{s['t']}' quotes {extra} not in its data {s['n']}"
            # Any other player named must be the teammate in the signal's own data
            for nm in [q["name"] for q in sc["players"] if q["id"] != pid and q["name"] in s["t"]]:
                assert s["n"].get("teammate") == nm or nm in (s["n"].get("teammate") or ""), f"'{s['t']}' names {nm}"


def test_real_signals_match_the_raw_data():
    sc, nba, espn, res = _real()
    now = max(r["t"] for r in nba["rows"])
    season_start = min(r["t"] for r in nba["rows"])
    today = now[:10]
    by_id = {p["id"]: p for p in sc["players"]}
    name_counts = {}
    for p in sc["players"]:
        nk = ps.norm(p["name"])
        name_counts[nk] = name_counts.get(nk, 0) + 1
    checked = {}
    for pid, sigs in res["players"].items():
        p = by_id[pid]
        for s in sigs:
            k, n = s["k"], s["n"]
            if k in ("min_up", "min_down"):
                mins = _merged_minutes(nba, espn, p, now, season_start, unique=name_counts.get(ps.norm(p["name"])) == 1)
                if len(mins) >= ps.LAST + ps.PRIOR:
                    last = sum(mins[-3:]) / 3
                    prior = sum(mins[-10:-3]) / 7
                    assert round(last) == n["last"] and round(prior) == n["prior"], (p["name"], n, last, prior)
                    assert (last > prior) == (k == "min_up")
                    assert abs(last - prior) >= ps.MIN_DELTA
                    checked[k] = checked.get(k, 0) + 1
            elif k in ("fga_up", "fga_down", "starter_in", "starter_out"):
                rows = _espn_rows(espn, p, now, season_start, nba=nba, unique=name_counts.get(ps.norm(p["name"])) == 1)
                if len(rows) >= ps.LAST + ps.PRIOR:
                    last, prior = rows[-3:], rows[-10:-3]
                    if k.startswith("fga"):
                        a, b = sum(r["fga"] for r in last) / 3, sum(r["fga"] for r in prior) / 7
                        assert round(a) == n["last"] and round(b) == n["prior"], (p["name"], n, a, b)
                        assert abs(a - b) >= ps.FGA_DELTA
                    else:
                        assert sum(r["start"] for r in last) == n["last"] and sum(r["start"] for r in prior) == n["prior"], (p["name"], n)
                    checked[k] = checked.get(k, 0) + 1
            elif k in ("teammate_out", "teammate_out_boost"):
                x = by_id[n["teammate_id"]]
                assert x["name"] == n["teammate"] and x["team"] == p["team"]
                assert x["price"] >= ps.STAR_PRICE and str(x["injury_status"]).lower().startswith("out")
                assert n.get("return") == x.get("injury_return")
                if n.get("return") and n["return"][:10] >= today:
                    assert ps.day_label(n["return"]) in s["t"]
                if k == "teammate_out_boost":
                    assert n["without"] - n["with"] >= 1 and n["games_without"] >= 2 and n["games_with"] >= 2
                checked[k] = checked.get(k, 0) + 1
            elif k in ("be_easy", "be_hard"):
                hist = [(r[1], r[2]) for r in p["trend"] if r[0] < sc["round"]]
                assert n["be"] == pricing_model.breakeven(p["price"], hist, int(p["games"]))
                lock = p.get("lock") or {}
                assert n["proj"] == int(lock["proj"] if lock.get("proj") is not None else p.get("proj_v2") if p.get("proj_v2") is not None else p["proj"])
                gap = n["proj"] - n["be"]
                assert gap >= ps.BE_EASY if k == "be_easy" else gap <= ps.BE_HARD
                checked[k] = checked.get(k, 0) + 1
            elif k == "four_games":
                field = "games" if n["round"] == sc["round"] else "next_round_games"
                assert int(p[field]) == n["games"] >= 4
                checked[k] = checked.get(k, 0) + 1
            elif k in ("props_up", "props_down"):
                assert n["line"] == round(p["props"][0][1]) and n["ppg"] == round(float(p["exp_ppg"]))
                assert abs(n["line"] - n["ppg"]) >= ps.PROPS_GAP and (n["line"] > n["ppg"]) == (k == "props_up")
                checked[k] = checked.get(k, 0) + 1
            elif k in ("injury_out", "injury_doubt"):
                assert n["status"] == p["injury_status"] and n.get("return") == p.get("injury_return")
                if n["part"]:
                    assert n["part"] in str(p.get("injury") or "").lower() or n["part"] in str(p.get("injury_detail") or "").lower()
                checked[k] = checked.get(k, 0) + 1
            elif k == "blowout_dip":
                assert n["margin"] >= 20 and n["avg_min"] >= 22 and n["min"] <= n["avg_min"] - 5
                checked[k] = checked.get(k, 0) + 1
            else:
                raise AssertionError(f"unknown signal kind {k}")
    # The checks above must actually have run on a good share of the kinds the data produced
    assert sum(checked.values()) >= 50, checked


def test_props_signal():
    sc, nba, espn = _league()
    p = sc["players"][2]
    p.update({"props": [["2026-12-02T00:00Z", 41.3]], "exp_ppg": 30.2, "games_played": 0})
    res = ps.build(sc, nba, espn, now_iso="2026-12-01T00:00Z")
    sig = {s["k"]: s for s in res["players"][p["id"]]}["props_up"]
    assert sig["t"] == "bookmakers' lines add up to about 41 SC pts in his next game" and sig["d"] == 1
    p["props"] = [["2026-12-02T00:00Z", 32.0]]   # within PROPS_GAP: no reason line
    res = ps.build(sc, nba, espn, now_iso="2026-12-01T00:00Z")
    assert not any(s["k"].startswith("props") for s in res["players"].get(p["id"], []))
