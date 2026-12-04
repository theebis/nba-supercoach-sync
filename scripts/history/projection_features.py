"""Projection research on 4 rebuilt past seasons: do extra basketball signals beat the REAL projection model?

Baseline = projection_model.py's own walk-forward projections for every past round (the past-season exam's saved
data files in .private/lab/history/proj_cache/, injury news included). Each candidate adds one signal on top, with ONE
setting chosen on 2024-25 only, then judged on 2022-23, 2023-24 and 2025-26 (never seen while choosing).
Pass = lower mean miss on all three unseen seasons, by 0.05+ points a player-round on average, and not worse for
premium ($14M+) or cheap (< $6M) players.

Candidates (all known before lockout):
  minutes trend       his minutes a game last round vs earlier this season (from NBA.com game logs)
  teammate out        teammates expected to miss the round (injury news): their points a game x position overlap,
                      shared by his share of the team's minutes (b = how much of the missing production he picks up)
  teammate newly out  the same, only teammates who've missed <= 2 games in a row (older absences are already in form)
  back-to-backs       per second night of a back-to-back in his team's round: -b x points a game (rest), $12M+ only
  game lines          (when raw/odds_{season}.json exists) expected game total vs average and the spread (blowouts)

    python scripts/history/projection_features.py
"""
import json, os, sys, glob, statistics as st, datetime as dt
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from common import HERE as DATA, REPO, RAW

CACHE = os.path.join(REPO, ".private", "lab", "history", "proj_cache")
SEASONS = ["2022-23", "2023-24", "2024-25", "2025-26"]
TRAIN = "2024-25"


def load(season):
    sdir = os.path.join(DATA, "seasons", season)
    R = {}
    for f in os.listdir(sdir):
        if f.startswith("round_") and f.endswith(".json"):
            d = json.load(open(os.path.join(sdir, f), encoding="utf-8")); R[d["round"]] = d
    odds = {}
    of = os.path.join(RAW, f"odds_{season}.json")
    if os.path.exists(of):
        odds = json.load(open(of, encoding="utf-8"))["games"]
    rows = []
    for r in sorted(R):
        fs = sorted(glob.glob(os.path.join(CACHE, f"{season}_r{r}_*.json")), key=os.path.getmtime)
        if not fs:
            continue
        proj = {p["id"]: p for p in json.load(open(fs[-1], encoding="utf-8"))["players"]}
        real = {p["id"]: p for p in R[r]["players"]}
        # minutes a game: last round and earlier this season, from the game logs of completed rounds
        def mins(pid, rounds):
            g = [x[2] for k in rounds if k in R and pid in R[k]["byid"] for x in R[k]["byid"][pid].get("game_log", [])]
            return (sum(g) / len(g), len(g)) if g else (0.0, 0)
        for k in R:
            R[k].setdefault("byid", {p["id"]: p for p in R[k]["players"]})
        # team context: expected-out teammates and minute shares
        team = {}
        for pid, p in proj.items():
            team.setdefault(p["team"], []).append(p)
        lastm = {pid: mins(pid, [r - 1]) for pid in proj}
        earlym = {pid: mins(pid, range(1, r - 1)) for pid in proj}
        seasonm = {pid: mins(pid, range(1, r)) for pid in proj}
        dates = R[r].get("team_game_dates", {})
        fx = {(g["date"], g["home"]): g for g in R[r]["fixtures"]}
        for pid, p in proj.items():
            a = real.get(pid)
            if not a or not (p.get("proj_v2") or 0) > 0 or not (a.get("games") or 0) > 0:
                continue
            if not ((p.get("r_minus_1_games") or 0) > 0 or (p.get("r_minus_2_games") or 0) > 0):
                continue  # same filter as the model's backtest: played in one of the last two rounds
            eg = p.get("exp_games") or 0; ppg = p.get("exp_ppg") or 0
            lm, ln = lastm[pid]; em, en = earlym[pid]
            mt = max(-1.0, min(1.0, (lm - em) / em)) if ln >= 1 and en >= 4 and em > 5 else 0.0
            # teammates expected out this round (the model gave them ~0 games) and the minutes left for the rest
            outs = [q for q in team[p["team"]] if q["id"] != pid and (q.get("exp_games") or 0) < 0.3 * (q.get("games") or 1)
                    and seasonm[q["id"]][1] >= 3]
            healthy = [q for q in team[p["team"]] if q not in outs]
            tot_m = sum(seasonm[q["id"]][0] for q in healthy) or 1.0
            share = seasonm[pid][0] / tot_m
            pos = set(str(p["pos"]).split("/"))
            def missing(newly):
                s = 0.0
                for q in outs:
                    if newly and (q.get("missed_streak") or 0) > 2:
                        continue
                    ov = 1.0 if pos & set(str(q["pos"]).split("/")) else 0.5
                    s += (q.get("exp_ppg") or 0) * ov
                return s * share
            ds = sorted(dates.get(p["team"], []))
            b2b = sum(1 for i in range(1, len(ds)) if (dt.date.fromisoformat(ds[i]) - dt.date.fromisoformat(ds[i - 1])).days == 1)
            # game lines for his team's games this round: mean (total - 228) and mean |spread| (opening lines)
            tots, sprs = [], []
            for g in R[r]["fixtures"]:
                if p["team"] in (g["home"], g["away"]):
                    o = odds.get(g["gid"])
                    # opening line (posted ~a day before); older seasons only kept the closing one
                    t = o and (o.get("total_open") or o.get("total"))
                    sp = o and (o.get("spread_open") if o.get("spread_open") is not None else o.get("spread"))
                    if t:
                        tots.append(t)
                    if sp is not None and o:
                        sprs.append(abs(sp))
            rows.append({"season": season, "r": r, "pid": pid, "price": p["price"], "proj": p["proj_v2"], "eg": eg, "ppg": ppg,
                         "actual": a.get("actual_points") or 0, "mt": mt, "out": missing(False), "newout": missing(True),
                         "b2b": b2b, "tot": (st.mean(tots) - 228) / 228 if tots else None, "spr": st.mean(sprs) if sprs else None,
                         "lines": len(tots), "g": a.get("games") or 0})
    return rows


CANDS = {
    "minutes trend": (lambda x, b: x["proj"] + b * x["mt"] * x["ppg"] * x["eg"], [0.1, 0.2, 0.3, 0.5, 0.7]),
    "teammate out": (lambda x, b: x["proj"] + b * x["out"] * x["eg"], [0.2, 0.4, 0.6, 0.8, 1.0]),
    "teammate newly out": (lambda x, b: x["proj"] + b * x["newout"] * x["eg"], [0.2, 0.4, 0.6, 0.8, 1.0]),
    "back-to-backs ($12M+)": (lambda x, b: x["proj"] - (b * x["b2b"] * x["ppg"] if x["price"] >= 12e6 else 0), [0.05, 0.1, 0.2, 0.3]),
    "game total": (lambda x, b: x["proj"] * (1 + b * x["tot"]) if x["tot"] is not None else x["proj"], [0.5, 1.0, 1.5, 2.0]),
    "blowout risk ($12M+)": (lambda x, b: x["proj"] * (1 - b * max(0, x["spr"] - 6) / 100) if x["spr"] is not None and x["price"] >= 12e6 else x["proj"], [0.5, 1.0, 2.0, 3.0]),
}
GROUPS = {"all": lambda x: True, "premium $14M+": lambda x: x["price"] >= 14e6, "cheap < $6M": lambda x: x["price"] < 6e6}


def mae(rows, f):
    return st.mean(abs(x["actual"] - f(x)) for x in rows) if rows else None


def main():
    data = {s: load(s) for s in SEASONS}
    for s in SEASONS:
        print(f"{s}: {len(data[s])} player-rounds; rounds with game lines: {len({x['r'] for x in data[s] if x['lines']})}")
    test = [s for s in SEASONS if s != TRAIN]
    base = lambda x: x["proj"]
    print(f"\nBaseline mean miss (real model, walk-forward): " + ", ".join(f"{s} {mae(data[s], base):.3f}" for s in SEASONS))
    out = {}
    for name, (fn, grid) in CANDS.items():
        tr = data[TRAIN]
        b = min(grid, key=lambda b: mae(tr, lambda x: fn(x, b)))
        gain_tr = mae(tr, base) - mae(tr, lambda x: fn(x, b))
        res = {}
        for s in test:
            res[s] = {g: (mae([x for x in data[s] if k(x)], base) - mae([x for x in data[s] if k(x)], lambda x: fn(x, b))) for g, k in GROUPS.items()}
        avg = st.mean(res[s]["all"] for s in test)
        ok = all(res[s]["all"] > 0 for s in test) and avg >= 0.05 and all(res[s][g] >= -0.02 for s in test for g in GROUPS)
        out[name] = {"setting": b, "train_gain": round(gain_tr, 3), "test": {s: {g: round(v, 3) for g, v in res[s].items()} for s in test}, "avg_gain": round(avg, 3), "pass": ok}
        print(f"\n{name}: setting {b} (chosen on {TRAIN}: {gain_tr:+.3f} pts better)  -> {'PASS' if ok else 'no'}")
        for s in test:
            print(f"   {s}: " + "   ".join(f"{g} {res[s][g]:+.3f}" for g in GROUPS))
    json.dump(out, open(os.path.join(DATA, "projection_features.json"), "w", encoding="utf-8"), indent=1)
    print("\n(+ = smaller miss than the live model, points a player-round)")


if __name__ == "__main__":
    main()
