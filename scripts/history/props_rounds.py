"""Props a coach could have seen at lockout, for every round of the rebuilt seasons -> seasons/<s>/props_r{N}.json
For each player: his games on the round's first day D and the next day D+1 (opening lines are posted about a day
before tip-off, so by the first tip-off those exist; later games in the round don't have lines yet), each with a
SuperCoach score built from the opening lines: pts + reb + ast + 2 stl + 2 blk - tov - missed shots (missed field
goals + free throws per point from his own games earlier this season; a stat with no line uses his season-to-date
average a game). Needs raw/props_{season}.json (fetch_props.py).
    python scripts/history/props_rounds.py 2022-23 2023-24 2024-25 2025-26"""
import json, os, sys, collections, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import HERE, RAW


def load_props(season):
    """(props by game id, totals_before(pid, date) -> his season-to-date totals before that date, or None)"""
    import bisect
    props = json.load(open(os.path.join(RAW, f"props_{season}.json"), encoding="utf-8"))["games"]
    raw = json.load(open(os.path.join(RAW, f"gamelogs_{season}.json")))
    H = raw["headers"]
    logs = sorted((dict(zip(H, r)) for r in raw["rows"]), key=lambda r: r["GAME_DATE"])
    hist = collections.defaultdict(lambda: ([], []))  # pid -> (dates, cumulative totals after that date's game)
    tot = collections.defaultdict(collections.Counter)
    for g in logs:
        if (g["MIN"] or 0) > 0:
            T = tot[g["PLAYER_ID"]]; T["gp"] += 1
            for k in ("PTS", "REB", "AST", "STL", "BLK", "TOV", "FGA", "FGM", "FTA", "FTM"):
                T[k] += g[k] or 0
            ds, cs = hist[g["PLAYER_ID"]]
            ds.append(g["GAME_DATE"][:10]); cs.append(dict(T))

    def totals_before(pid, date):
        ds, cs = hist.get(pid, ([], []))
        i = bisect.bisect_left(ds, date)
        return cs[i - 1] if i > 0 else None
    return props, totals_before


def estimate(pl, T):
    """SuperCoach score a game from one player's opening lines; None with fewer than 3 games before"""
    if T is None or T.get("gp", 0) < 3:
        return None
    avg = lambda k: T.get(k, 0) / T["gp"]
    line = lambda k: (pl.get(k) or [None])[0]
    val = lambda k, K: line(k) if line(k) is not None else avg(K)
    pts = val("pts", "PTS")
    mpp = (T.get("FGA", 0) - T.get("FGM", 0) + T.get("FTA", 0) - T.get("FTM", 0)) / max(1, T.get("PTS", 0))
    return pts + val("reb", "REB") + val("ast", "AST") + 2 * val("stl", "STL") + 2 * val("blk", "BLK") - val("tov", "TOV") - mpp * pts


def main(seasons):
    for season in seasons:
        pf = os.path.join(RAW, f"props_{season}.json")
        if not os.path.exists(pf):
            print(season, "no props yet"); continue
        props, totals_before = load_props(season)
        sdir = os.path.join(HERE, "seasons", season)
        n_r = n_p = 0
        for f in sorted(os.listdir(sdir)):
            if not (f.startswith("round_") and f.endswith(".json")):
                continue
            d = json.load(open(os.path.join(sdir, f), encoding="utf-8"))
            D = d["first_game"]; D1 = (dt.date.fromisoformat(D) + dt.timedelta(days=1)).isoformat()
            out = collections.defaultdict(list)
            for g in d["fixtures"]:
                if g["date"] not in (D, D1):
                    continue
                for pid, pl in (props.get(g["gid"]) or {}).get("players", {}).items():
                    est = estimate(pl, totals_before(int(pid), D))  # what was known at lockout
                    if est is None:
                        continue
                    out[pid].append([g["date"], round(est, 1)])
            json.dump({"season": season, "round": d["round"], "lockout_date": D, "players": out},
                      open(os.path.join(sdir, f"props_r{d['round']}.json"), "w", encoding="utf-8"))
            n_r += 1; n_p += len(out)
        print(f"{season}: {n_r} rounds, {n_p / max(1, n_r):.0f} players a round with lockout-time props")


if __name__ == "__main__":
    main(sys.argv[1:] or ["2022-23", "2023-24", "2024-25", "2025-26"])
