"""Test 3: do bookmakers' player props predict a player's SuperCoach score better than our projection?

Per player-game with props (opening lines, posted ~a day before tip-off): a SuperCoach score built from the lines
  pts + reb + ast + 2 stl + 2 blk - tov - missed shots
(missed field goals + free throws estimated from his own games earlier this season: missed per point scored; a stat
with no line uses his season-to-date average a game) vs our projection for that game (projection_model.py's
points a game for the round, walk-forward, from the exam's saved data) vs the actual score. Only games he played
(props are only posted for players expected to play; whether he plays is a separate question).
A blend w x props + (1 - w) x ours is CHOSEN on 2024-25 and JUDGED on 2022-23, 2023-24, 2025-26.
    python scripts/history/props_research.py
"""
import json, os, sys, glob, statistics as st, collections
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from common import HERE as DATA, REPO, RAW, sc_points

CACHE = os.path.join(REPO, ".private", "lab", "history", "proj_cache")
SEASONS = ["2022-23", "2023-24", "2024-25", "2025-26"]
TRAIN = "2024-25"


def season_rows(season):
    pf = os.path.join(RAW, f"props_{season}.json")
    if not os.path.exists(pf):
        return []
    props = json.load(open(pf, encoding="utf-8"))["games"]
    raw = json.load(open(os.path.join(RAW, f"gamelogs_{season}.json")))
    H = raw["headers"]
    logs = sorted((dict(zip(H, r)) for r in raw["rows"]), key=lambda r: r["GAME_DATE"])
    # game -> round (rebuilt season)
    sdir = os.path.join(DATA, "seasons", season)
    gid_round = {}
    for f in os.listdir(sdir):
        if f.startswith("round_") and f.endswith(".json"):
            d = json.load(open(os.path.join(sdir, f), encoding="utf-8"))
            for g in d["fixtures"]:
                gid_round[g["gid"]] = d["round"]
    proj = {}
    def ours(r, pid):
        if r not in proj:
            fs = sorted(glob.glob(os.path.join(CACHE, f"{season}_r{r}_*.json")), key=os.path.getmtime)
            proj[r] = {p["id"]: p for p in json.load(open(fs[-1], encoding="utf-8"))["players"]} if fs else {}
        return proj[r].get(pid)
    tot = collections.defaultdict(lambda: collections.Counter())  # pid -> season-to-date sums before this game
    out = []
    for g in logs:
        pid, gid = g["PLAYER_ID"], g["GAME_ID"]
        T = tot[pid]
        pl = props.get(gid, {}).get("players", {}).get(str(pid))
        r = gid_round.get(gid)
        if pl and r and T["gp"] >= 3 and (g["MIN"] or 0) > 0:
            o = ours(r, pid)
            if o and (o.get("exp_ppg") or 0) > 0:
                avg = lambda k: T[k] / T["gp"]
                line = lambda k, fb: (pl.get(k) or [None])[0] if (pl.get(k) or [None])[0] is not None else fb
                pts = line("pts", avg("PTS"))
                miss_per_pt = (T["FGA"] - T["FGM"] + T["FTA"] - T["FTM"]) / max(1, T["PTS"])
                est = (pts + line("reb", avg("REB")) + line("ast", avg("AST")) + 2 * line("stl", avg("STL")) + 2 * line("blk", avg("BLK"))
                       - line("tov", avg("TOV")) - miss_per_pt * pts)
                out.append({"season": season, "r": r, "price": o["price"], "ours": o["exp_ppg"], "props": est,
                            "n_lines": sum(1 for k in ("pts", "reb", "ast", "stl", "blk", "tov") if (pl.get(k) or [None])[0] is not None),
                            "actual": sc_points(g)})
        if (g["MIN"] or 0) > 0:
            T["gp"] += 1
            for k in ("PTS", "REB", "AST", "STL", "BLK", "TOV", "FGA", "FGM", "FTA", "FTM"):
                T[k] += g[k] or 0
    return out


def mae(rows, f):
    return st.mean(abs(x["actual"] - f(x)) for x in rows)


def main():
    data = {s: season_rows(s) for s in SEASONS}
    for s in SEASONS:
        print(f"{s}: {len(data[s])} player-games with props")
    tr = data[TRAIN]
    if not tr:
        print("no training data yet"); return
    ws = [i / 20 for i in range(21)]
    w = min(ws, key=lambda w: mae(tr, lambda x: w * x["props"] + (1 - w) * x["ours"]))
    print(f"\nChosen on {TRAIN}: props weight {w:.2f}")
    res = {}
    for s in SEASONS:
        d = data[s]
        if not d:
            continue
        a, b, c = mae(d, lambda x: x["ours"]), mae(d, lambda x: x["props"]), mae(d, lambda x: w * x["props"] + (1 - w) * x["ours"])
        prem = [x for x in d if x["price"] >= 14e6]; cheap = [x for x in d if x["price"] < 6e6]
        g = lambda rows: (mae(rows, lambda x: x["ours"]) - mae(rows, lambda x: w * x["props"] + (1 - w) * x["ours"])) if rows else 0
        res[s] = {"n": len(d), "ours": a, "props": b, "blend": c, "gain_premium": g(prem), "gain_cheap": g(cheap),
                  "bias_ours": st.mean(x["actual"] - x["ours"] for x in d), "bias_props": st.mean(x["actual"] - x["props"] for x in d)}
        print(f"  {s}{' (chosen here)' if s == TRAIN else ''}: miss a game: ours {a:.2f}, props alone {b:.2f}, blend {c:.2f} ({a - c:+.2f}); "
              f"premium {res[s]['gain_premium']:+.2f}, cheap {res[s]['gain_cheap']:+.2f}; bias ours {res[s]['bias_ours']:+.2f}, props {res[s]['bias_props']:+.2f}")
    json.dump({"weight": w, "seasons": res}, open(os.path.join(DATA, "props_research.json"), "w", encoding="utf-8"), indent=1)


if __name__ == "__main__":
    main()
