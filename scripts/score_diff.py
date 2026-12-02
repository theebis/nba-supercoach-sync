#!/usr/bin/env python3
"""Stat-by-stat audit of every NBA.com vs SuperCoach score difference across completed rounds.

Compares history/round_N.json (SuperCoach official actual_points + sc_stats when captured) against
data/nba_games.json (initial vs latest v[] revisions + raw stat vector s) and data/games.json (ESPN sc0 vs latest).

Classifies each mismatch into:
  - mode_a: SC == ESPN != NBA (ESPN + SC agree; cdn.nba.com liveData differs)
  - mode_b: NBA == ESPN != SC (NBA.com + ESPN agree; SC differs — e.g. SC froze earlier)
  - mode_c: neither NBA.com nor ESPN matches SC

    python scripts/score_diff.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score_accuracy as sa  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAT_NAMES = ("pts", "reb", "ast", "stl", "blk", "to", "miss")


def nba_stat_dict(vec):
    """Convert fetch_nba_box stat_vec [pts, reb, ast, stl, blk, tov, fgm, fga, ftm, fta] -> SC stat keys."""
    if not vec or len(vec) < 10:
        return None
    pts, reb, ast, stl, blk, tov, fgm, fga, ftm, fta = vec[:10]
    return {
        "pts": pts,
        "reb": reb,
        "ast": ast,
        "stl": stl,
        "blk": blk,
        "to": tov,
        "miss": (fga - fgm) + (fta - ftm),
    }


def classify_mismatch(sc_pts, nba_pts, espn_pts):
    if espn_pts is not None and sc_pts == espn_pts and nba_pts != sc_pts:
        return "mode_a"
    if espn_pts is not None and nba_pts == espn_pts and nba_pts != sc_pts:
        return "mode_b"
    return "mode_c"


def stat_deltas(sc_stats, nba_stats):
    """Return {stat: nba - sc} for every differing stat when both breakdowns are present."""
    if not sc_stats or not nba_stats:
        return {}
    out = {}
    for k in STAT_NAMES:
        if k in sc_stats and k in nba_stats:
            d = int(nba_stats[k]) - int(sc_stats[k])
            if d != 0:
                out[k] = d
    return out


def analyze(root=ROOT):
    live_data = json.load(open(os.path.join(root, "supercoach_data.json"), encoding="utf-8"))
    live = int(live_data["round"])
    starts = sa.round_starts(root)

    nba_path = os.path.join(root, "data", "nba_games.json")
    espn_path = os.path.join(root, "data", "games.json")
    nba_raw = json.load(open(nba_path, encoding="utf-8")) if os.path.exists(nba_path) else {"rows": []}
    espn_raw = json.load(open(espn_path, encoding="utf-8")) if os.path.exists(espn_path) else {"rows": []}

    nba = {}
    for r in nba_raw.get("rows", []):
        if not r.get("played"):
            continue
        rnd = sa.round_of(r["t"], starts)
        if not rnd or rnd >= live:
            continue
        k = (rnd, r["team"], sa.norm(r["name"]))
        entry = nba.setdefault(k, {"sc": 0, "sc0": 0, "gp": 0, "stats": None, "revs": 0})
        entry["sc"] += int(r.get("sc") or 0)
        v = r.get("v") or []
        entry["sc0"] += int(v[0]["sc"]) if v else int(r.get("sc") or 0)
        if v:
            entry["revs"] += len(v) - 1
        entry["gp"] += 1
        sd = nba_stat_dict(r.get("s"))
        if sd:
            if entry["stats"] is None:
                entry["stats"] = {name: 0 for name in STAT_NAMES}
            for name in STAT_NAMES:
                entry["stats"][name] += sd[name]

    espn = {}
    for r in espn_raw.get("rows", []):
        if r.get("dnp") or r.get("min", 0) == 0:
            continue
        rnd = sa.round_of(r["t"], starts)
        if not rnd or rnd >= live:
            continue
        team = sa.ESPN_TO_SC.get(r["team"], r["team"])
        k = (rnd, team, sa.norm(r["name"]))
        val = int(sa.sc_score(r))
        val0 = int(r.get("sc0", val))
        entry = espn.setdefault(k, {"sc": 0, "sc0": 0, "gp": 0})
        entry["sc"] += val
        entry["sc0"] += val0
        entry["gp"] += 1

    total = exact = within1 = 0
    counts = {"mode_a": 0, "mode_b": 0, "mode_c": 0}
    diffs = []
    for rnd in range(1, live):
        hpath = os.path.join(root, "history", f"round_{rnd}.json")
        if not os.path.exists(hpath):
            continue
        hist = json.load(open(hpath, encoding="utf-8"))
        for p in hist.get("players", []):
            gp = int(p.get("games_played") or 0)
            if not gp or p.get("actual_points") is None:
                continue
            k = (rnd, p["team"], sa.norm(p["name"]))
            nm = nba.get(k)
            if not nm or nm["gp"] != gp:
                continue
            sc_pts = int(p["actual_points"])
            d = nm["sc"] - sc_pts
            total += 1
            if d == 0:
                exact += 1
                continue
            if abs(d) <= 1:
                within1 += 1
            em = espn.get(k)
            espn_pts = em["sc"] if em and em["gp"] == gp else None
            espn_pts0 = em["sc0"] if em and em["gp"] == gp else None
            mode = classify_mismatch(sc_pts, nm["sc"], espn_pts)
            counts[mode] += 1
            diffs.append({
                "round": rnd,
                "team": p["team"],
                "name": p["name"],
                "gp": gp,
                "sc": sc_pts,
                "nba": nm["sc"],
                "nba0": nm["sc0"],
                "espn": espn_pts,
                "espn0": espn_pts0,
                "delta": d,
                "mode": mode,
                "revs": nm["revs"],
                "stat_deltas": stat_deltas(p.get("sc_stats"), nm["stats"]),
            })
    return {"total": total, "exact": exact, "within1": exact + within1, "counts": counts, "diffs": diffs}


def main():
    res = analyze()
    tot = res["total"]
    pct = lambda a: f"{100 * a / tot:.2f}%" if tot else "-"
    print(f"NBA.com vs SuperCoach: {res['exact']}/{tot} ({pct(res['exact'])}) exact, {res['within1']}/{tot} ({pct(res['within1'])}) within 1")
    c = res["counts"]
    print(f"Mismatches ({len(res['diffs'])}): mode_a (SC==ESPN!=NBA)={c['mode_a']}, mode_b (NBA==ESPN!=SC)={c['mode_b']}, mode_c={c['mode_c']}")
    for d in res["diffs"]:
        sd = f" stats={d['stat_deltas']}" if d["stat_deltas"] else ""
        rev = f" nba0={d['nba0']}" if d["nba0"] != d["nba"] else ""
        e0 = f" espn0={d['espn0']}" if d["espn0"] != d["espn"] else ""
        print(f"  R{d['round']} {d['team']:3s} {d['name']:24s} SC={d['sc']:3d} NBA={d['nba']:3d} ({d['delta']:+d}) ESPN={d['espn']}{e0}{rev} [{d['mode']}]{sd}")


if __name__ == "__main__":
    main()
