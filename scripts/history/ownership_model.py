"""How many coaches own each player: learned from the REAL 2026-27 ownership (history/round_N.json `owned`), then
predicted for every round of the rebuilt past seasons, so the past-season exam's "realistic" squads look like real
SuperCoach teams instead of a guess.

Features use only what was known before the round and exists in both real and rebuilt data: price, form (points a
game, recent rounds weighted more), last round's points a game, price change last round and over two rounds, value
(points a game per $M), games this round and next, games played this season, played last round, position.
Model: gradient-boosted trees on log(owned %). Honest test: leave one real round out (fit on the others, predict it),
against the old proxy (round_data.mjs: top projections + points per dollar).
Score = squad overlap: scale both ownership lists to 15 picks and add up min(predicted, real) per player, divided by
15 = the share of a drawn squad that "looks real" (1.0 = identical pick odds). Also rank correlation.

    python scripts/history/ownership_model.py            -> prints the test, writes seasons/<season>/owned_r{N}.json
"""
import json, os, sys, math
import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from common import HERE as DATA, REPO

POS = ["PG", "SG", "SF", "PF", "C"]


def features(p):
    t = [x for x in (p.get("trend") or []) if x]
    num = den = 0.0; w = 1.0
    for x in reversed(t):
        if (x[2] or 0) > 0:
            num += w * x[1]; den += w * x[2]
        w *= 0.7
    form = num / den if den else 0.0
    last = t[-1][1] / t[-1][2] if t and (t[-1][2] or 0) > 0 else 0.0
    prices = [x[3] for x in t if len(x) > 3 and x[3]]
    d1 = (prices[-1] - prices[-2]) / 1e6 if len(prices) > 1 else 0.0
    d2 = (prices[-1] - prices[-3]) / 1e6 if len(prices) > 2 else d1
    price = p["price"] / 1e6
    sg = sum((x[2] or 0) for x in t)
    pos = str(p.get("pos") or "")
    return [math.log(price), price, form, last, d1, d2, form / price, p.get("games") or 0, p.get("next_round_games") or 0,
            math.log1p(sg), 1.0 if t and (t[-1][2] or 0) > 0 else 0.0] + [1.0 if q in pos.split("/") else 0.0 for q in POS]


def proxy(players, proj):
    """the old guess (round_data.mjs): popularity from projection rank + points per dollar rank"""
    act = [p for p in players if proj(p) > 0]
    rp = {p["id"]: i for i, p in enumerate(sorted(act, key=lambda p: -proj(p)))}
    rv = {p["id"]: i for i, p in enumerate(sorted([p for p in act if proj(p) > 15], key=lambda p: -proj(p) / p["price"]))}
    return [0.1 + 25 * math.exp(-rp.get(p["id"], 999) / 30) + 15 * math.exp(-rv.get(p["id"], 999) / 25) for p in players]


def overlap(pred, real):
    a = np.array(pred, float); b = np.array(real, float)
    a = 15 * a / a.sum(); b = 15 * b / b.sum()
    return float(np.minimum(a, b).sum() / 15)


def spearman(a, b):
    ra = np.argsort(np.argsort(a)); rb = np.argsort(np.argsort(b))
    return float(np.corrcoef(ra, rb)[0, 1])


def load_real():
    out = {}
    for r in range(2, 40):
        f = os.path.join(REPO, "history", f"round_{r}.json")
        if not os.path.exists(f):
            break
        d = json.load(open(f, encoding="utf-8"))
        ps = [p for p in d["players"] if p.get("price") and p.get("owned") is not None]
        out[r] = ps
    return out


def fit(rows):
    X = np.array([features(p) for p in rows]); y = np.log(np.array([p["owned"] for p in rows]) + 0.2)
    m = HistGradientBoostingRegressor(max_iter=300, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=20, random_state=1)
    return m.fit(X, y)


def predict(m, players):
    return [max(0.05, math.exp(v) - 0.2) for v in m.predict(np.array([features(p) for p in players]))]


def main():
    real = load_real()
    print(f"Real 2026-27 ownership: Rounds {min(real)}-{max(real)}. Leave one round out:")
    print(f"  {'round':<6} {'new: overlap':>13} {'rank corr':>10}   {'old proxy (form x games)':>26} {'old proxy (real projection)':>28}")
    res = []
    for r in sorted(real):
        m = fit([p for k, ps in real.items() if k != r for p in ps])
        ps = real[r]; own = [p["owned"] for p in ps]
        pr = predict(m, ps)
        fg = lambda p: features(p)[2] * (p.get("games") or 0)
        px = proxy(ps, fg)
        pv = proxy(ps, lambda p: p.get("proj_v2") or 0) if any(p.get("proj_v2") for p in ps) else None
        row = (r, overlap(pr, own), spearman(pr, own), overlap(px, own), spearman(px, own), overlap(pv, own) if pv else None)
        res.append(row)
        print(f"  R{r:<5} {row[1]:>13.3f} {row[2]:>10.3f}   {row[3]:>13.3f} / {row[4]:.3f}      " + (f"{row[5]:>13.3f}" if pv else "           -"))
    n = len(res)
    print(f"  mean   {sum(x[1] for x in res) / n:>13.3f} {sum(x[2] for x in res) / n:>10.3f}   {sum(x[3] for x in res) / n:>13.3f} / {sum(x[4] for x in res) / n:.3f}")
    # final model on every real round -> predictions for the rebuilt seasons
    m = fit([p for ps in real.values() for p in ps])
    for season in sorted(os.listdir(os.path.join(DATA, "seasons"))):
        if season.startswith("2026-27"):
            continue
        sdir = os.path.join(DATA, "seasons", season)
        for f in os.listdir(sdir):
            if not (f.startswith("round_") and f.endswith(".json")):
                continue
            d = json.load(open(os.path.join(sdir, f), encoding="utf-8"))
            ps = [p for p in d["players"] if p.get("price")]
            pr = predict(m, ps)
            json.dump({"season": season, "round": d["round"], "model": "ownership_model.py (fit on real 2026-27)",
                       "owned": {str(p["id"]): round(v, 2) for p, v in zip(ps, pr)}},
                      open(os.path.join(sdir, f"owned_r{d['round']}.json"), "w", encoding="utf-8"))
    print("Wrote owned_r{N}.json for every rebuilt round.")
    json.dump({"loro": [dict(zip(["round", "overlap", "rank_corr", "proxy_overlap", "proxy_rank_corr", "proxy_real_proj_overlap"], x)) for x in res]},
              open(os.path.join(DATA, "ownership_model.json"), "w", encoding="utf-8"), indent=1)


if __name__ == "__main__":
    main()
