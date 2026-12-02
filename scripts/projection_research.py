#!/usr/bin/env python3
"""Projection research (Batch 2 Stage 2A, 2 Dec 2026): do NBA.com minutes or back-to-backs make the projection better?

Tested the same two honest ways as the live model:
  LORO          each finished round predicted by settings fitted on the OTHER finished rounds
  walk-forward  each round predicted by settings fitted only on EARLIER rounds (Rounds 2-3: the un-tuned prior)
Every feature uses only NBA.com box scores (data/nba_games.json) from games that tipped off BEFORE the round started
(Tuesday 00:00 Sydney time), so nothing from the round being predicted leaks in.

  python scripts/projection_research.py            -> tables (baseline vs each variant, per round, cheap / 4-game)
  python scripts/projection_research.py --b2b      -> also the back-to-back miss rates
"""
import datetime as dt
import itertools
import json
import math
import os
import statistics as st
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import projection_model as pm  # noqa: E402
from update_supercoach import alias_key  # noqa: E402

AEDT = dt.timezone(dt.timedelta(hours=11))
ROUND2_START = dt.datetime(2026, 10, 27, 0, 0, tzinfo=AEDT)   # rounds run Tuesday to Tuesday (Sydney); Round 7 is 2 weeks


def round_start(r):
    if r <= 1:
        return dt.datetime(2026, 10, 1, tzinfo=AEDT)
    return ROUND2_START + dt.timedelta(days=7 * (r - 2))


def round_of(t):
    for r in range(1, 30):
        if round_start(r) <= t < round_start(r + 1):
            return r
    return None


def ts(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def parse_min(m):
    """'PT33M15.00S' -> 33.25"""
    if not m or not isinstance(m, str) or not m.startswith("PT"):
        return 0.0
    m = m[2:]
    mins = secs = 0.0
    if "M" in m:
        a, m = m.split("M", 1)
        mins = float(a or 0)
    if "S" in m:
        secs = float(m.replace("S", "") or 0)
    return mins + secs / 60


def load_nba():
    with open(os.path.join(ROOT, "data", "nba_games.json"), encoding="utf-8") as f:
        d = json.load(f)
    games = {gid: {"t": ts(g["t"]), "teams": g["teams"]} for gid, g in d["games"].items()}
    by_key = {}
    for r in d["rows"]:
        g = games.get(r["g"])
        if not g:
            continue
        by_key.setdefault(alias_key(r["name"]), []).append(
            {"t": g["t"], "team": r["team"], "played": bool(r.get("played")), "min": parse_min(r.get("min")), "sc": int(r.get("sc") or 0)})
    for v in by_key.values():
        v.sort(key=lambda x: x["t"])
    team_games = {}
    for g in games.values():
        for tm in g["teams"]:
            team_games.setdefault(tm, []).append(g["t"])
    for v in team_games.values():
        v.sort()
    return by_key, team_games


def b2b_second_legs(team_games, team, r):
    """His team's games in round r that are the second night of a back-to-back (previous game < 30 h earlier)."""
    ts_ = team_games.get(team, [])
    out = []
    for i, t in enumerate(ts_):
        if round_of(t.astimezone(AEDT)) != r:
            continue
        out.append(i > 0 and (t - ts_[i - 1]).total_seconds() < 30 * 3600)
    return out


def build_rows(hist, rounds, nba, team_games):
    rows = []
    for r in rounds:
        start = round_start(r)
        for pid, p in hist[r].items():
            if p.get("games", 0) <= 0 or "actual_points" not in p:
                continue
            f = pm.features(pid, r, hist)
            if not any(gp > 0 for _, gp, _ in f["past"][-2:]):
                continue
            box = [g for g in nba.get(alias_key(p["name"]), []) if g["t"] < start]
            played = [g for g in box if g["played"] and g["min"] > 0]
            legs = b2b_second_legs(team_games, p["team"], r)
            rows.append({"r": r, "pid": pid, "price": p["price"], "sc": pm.sc_pre(p), "g": p["games"], "past": f["past"],
                         "actual": p["actual_points"], "gp": int(p.get("games_played") or 0), "box": played,
                         "n_b2b": sum(legs) if len(legs) == p["games"] else 0})
    return rows


# ---------- extended projection ----------
def minutes_feats(box, k):
    """(season points per minute, recent minutes per game over the last k games he played, season minutes per game)"""
    if len(box) < 3:
        return None
    tot_min = sum(g["min"] for g in box)
    if tot_min <= 0:
        return None
    ppm = sum(g["sc"] for g in box) / tot_min
    rec = box[-k:]
    return ppm, sum(g["min"] for g in rec) / len(rec), tot_min / len(box)


def project_x(params, x):
    """pm.project (no injury news in replays) + optional minutes blend (w_min, min_k), minutes trend (min_beta) and
    back-to-back discount (b2b_f: chance he plays the second night relative to other nights)."""
    proj, eg, ppg = pm.project(params, x["price"], x["sc"], x["g"], x["past"])
    w_min, beta, f = params.get("w_min", 0.0), params.get("min_beta", 0.0), params.get("b2b_f", 1.0)
    if (w_min or beta) and ppg > 0:
        mf = minutes_feats(x["box"], int(params.get("min_k", 3)))
        if mf:
            ppm, m_rec, m_avg = mf
            if w_min:
                ppg = (1 - w_min) * ppg + w_min * ppm * m_rec
            if beta and m_avg > 0:
                ppg *= (max(0.2, m_rec / m_avg)) ** beta
    if f != 1.0 and x["n_b2b"] and x["g"] > 0 and x["price"] >= params.get("b2b_min_price", 0):
        eg = eg * (x["g"] - x["n_b2b"] * (1 - f)) / x["g"]
    return ppg * eg, eg, ppg


def mae(params, rows):
    return st.mean(abs(project_x(params, x)[0] - x["actual"]) for x in rows) if rows else float("nan")


EXTRA_GRIDS = {
    "baseline": {},
    "minutes_x_ppm": {"w_min": [0.0, 0.25, 0.5, 0.75, 1.0], "min_k": [2, 3, 5, 8]},
    "minutes_trend": {"min_beta": [0.0, 0.25, 0.5, 0.75, 1.0], "min_k": [2, 3, 5]},
    "b2b": {"b2b_f": [1.0, 0.95, 0.9, 0.85, 0.8, 0.7]},
    # Stars and starters sit second nights; cheap players fill in (played share 1.03x on second nights): discount $8M+ only
    "b2b_priced": {"b2b_f": [1.0, 0.95, 0.9, 0.85, 0.8, 0.7], "b2b_min_price": [8_000_000]},
}
PRIOR_EXTRA = {"w_min": 0.0, "min_beta": 0.0, "b2b_f": 1.0, "min_k": 3}


def fit_x(rows, extra_grid):
    """Base grid (as the live model) with the extras off, then the extras with that base, then the base again."""
    def grid_fit(fixed, grid):
        best, best_err = None, None
        keys = list(grid)
        for combo in itertools.product(*(grid[k] for k in keys)):
            params = dict(fixed, **dict(zip(keys, combo)))
            e = mae(params, rows)
            if best_err is None or e < best_err:
                best, best_err = params, e
        return best, best_err
    params, err = grid_fit(dict(PRIOR_EXTRA, w_sc=0.0), pm.GRID)
    if extra_grid:
        params, err = grid_fit(params, extra_grid)
        params, err = grid_fit({k: v for k, v in params.items() if k not in pm.GRID}, pm.GRID)
    return params, err


def cheap(x):
    return x["price"] < 7_000_000


def report(name, rows, rounds, extra_grid):
    loro, wf = {}, {}
    loro_pred, wf_pred = {}, {}
    for r in rounds:
        test = [x for x in rows if x["r"] == r]
        p_l, _ = fit_x([x for x in rows if x["r"] != r], extra_grid)
        loro[r] = p_l
        for x in test:
            loro_pred[(r, x["pid"])] = project_x(p_l, x)[0]
        if r >= 4:
            p_w, _ = fit_x([x for x in rows if x["r"] < r], extra_grid)
        else:
            p_w = dict(pm.PRIOR_PARAMS, **PRIOR_EXTRA)
        wf[r] = p_w
        for x in test:
            wf_pred[(r, x["pid"])] = project_x(p_w, x)[0]

    def err(pred, sel):
        v = [abs(pred[(x["r"], x["pid"])] - x["actual"]) for x in rows if sel(x)]
        return (st.mean(v) if v else float("nan")), len(v)
    out = {"name": name, "loro": {}, "wf": {}}
    for label, pred in (("loro", loro_pred), ("wf", wf_pred)):
        out[label]["all"] = err(pred, lambda x: True)
        out[label]["cheap"] = err(pred, cheap)
        out[label]["4g"] = err(pred, lambda x: x["g"] >= 4)
        out[label]["b2b"] = err(pred, lambda x: x["n_b2b"] > 0)
        for r in rounds:
            out[label][r] = err(pred, lambda x, r=r: x["r"] == r)
    out["params_loro"] = {r: {k: v for k, v in p.items() if k in ("w_min", "min_k", "min_beta", "b2b_f", "decay", "k")} for r, p in loro.items()}
    out["params_wf"] = {r: {k: v for k, v in p.items() if k in ("w_min", "min_k", "min_beta", "b2b_f", "decay", "k")} for r, p in wf.items()}
    return out


def b2b_research(hist, rounds, nba, team_games):
    """How often regulars sit the second night of a back-to-back vs other nights, from NBA.com rows + team games."""
    tally = {}
    for r in rounds:
        for pid, p in hist[r].items():
            if p.get("games", 0) <= 0:
                continue
            f = pm.features(pid, r, hist)
            if not any(gp > 0 for _, gp, _ in f["past"][-2:]):
                continue
            mine = {g["t"]: g for g in nba.get(alias_key(p["name"]), [])}
            tg = team_games.get(p["team"], [])
            band = "$12M+" if p["price"] >= 12e6 else "$8-12M" if p["price"] >= 8e6 else "<$8M"
            for i, t in enumerate(tg):
                if round_of(t.astimezone(AEDT)) != r:
                    continue
                second = i > 0 and (t - tg[i - 1]).total_seconds() < 30 * 3600
                g = mine.get(t)
                played = bool(g and g["played"] and g["min"] > 0)
                for key in (("all", second), (band, second)):
                    a = tally.setdefault(key, [0, 0])
                    a[0] += played
                    a[1] += 1
    return tally


def main():
    hist = pm.load_history()
    nba, team_games = load_nba()
    rounds = [2, 3, 4, 5, 6]
    rows = build_rows(hist, rounds, nba, team_games)
    # Sanity: NBA.com box totals inside each round agree with SuperCoach's round scores
    agree = n = 0
    for x in rows:
        p = hist[x["r"]][x["pid"]]
        box = [g for g in nba.get(alias_key(p["name"]), []) if round_start(x["r"]) <= g["t"] < round_start(x["r"] + 1) and g["played"]]
        n += 1
        agree += abs(sum(g["sc"] for g in box) - x["actual"]) <= 3
    print(f"rows {len(rows)}; NBA.com round totals within 3 of SuperCoach's: {agree}/{n}; "
          f"with 3+ earlier NBA.com games: {sum(len(x['box']) >= 3 for x in rows)}; with a back-to-back: {sum(x['n_b2b'] > 0 for x in rows)}")
    if "--b2b" in sys.argv:
        t = b2b_research(hist, rounds, nba, team_games)
        print("\nPlayed share, second night of a back-to-back vs other nights (regulars, Rounds 2-6):")
        for band in ("all", "$12M+", "$8-12M", "<$8M"):
            a, b = t.get((band, True), [0, 0]), t.get((band, False), [0, 0])
            print(f"  {band:7s} b2b {a[0]}/{a[1]} = {a[0] / max(1, a[1]):.3f}   other {b[0]}/{b[1]} = {b[0] / max(1, b[1]):.3f}"
                  f"   ratio {(a[0] / max(1, a[1])) / max(1e-9, b[0] / max(1, b[1])):.3f}")
    only = [a for a in sys.argv[1:] if not a.startswith("--")]
    results = []
    for name, grid in EXTRA_GRIDS.items():
        if only and name not in only and name != "baseline":
            continue
        res = report(name, rows, rounds, grid)
        results.append(res)
        print(f"\n== {name} ==")
        for label in ("loro", "wf"):
            o = res[label]
            print(f"  {label:4s} all {o['all'][0]:.3f}  cheap(<$7M) {o['cheap'][0]:.3f} (n={o['cheap'][1]})  4-game {o['4g'][0]:.3f} (n={o['4g'][1]})"
                  f"  b2b rows {o['b2b'][0]:.3f} (n={o['b2b'][1]})  | " + "  ".join(f"R{r} {o[r][0]:.3f}" for r in rounds))
        print("  LORO params:", res["params_loro"])
        print("  WF params:  ", res["params_wf"])
    base = results[0]
    for res in results[1:]:
        for label in ("loro", "wf"):
            d = base[label]["all"][0] - res[label]["all"][0]
            wins = sum(res[label][r][0] < base[label][r][0] - 1e-9 for r in rounds)
            print(f"{res['name']:15s} {label:4s}: improves MAE by {d:+.3f}; better in {wins}/{len(rounds)} rounds")
    out = os.environ.get("SCHOOPS_RESEARCH_OUT")
    if out:
        with open(out, "w", encoding="utf-8") as f:
            json.dump([{k: (v if k not in ("loro", "wf") else {str(kk): vv for kk, vv in v.items()}) for k, v in r.items() if k not in ("params_loro", "params_wf")} for r in results], f, indent=1)


if __name__ == "__main__":
    main()
