"""Hot-streak research: do SCHOOPS projections under-rate rising players (form surges, rookies, 4-game rounds), and
does a fix help without hurting everyone else?

Honest test: settings are CHOSEN on 2024-25 (rebuilt season) only, then JUDGED on 2025-26 (rebuilt) and the real
2026-27 Rounds 2..N (history/). Projections use the live params (model/projection_params.json) and the model's own
formula (projection_model.project, no injuries / no SuperCoach input, like the live site since 2 Dec).

    python scripts/history/hot_streak_research.py            -> prints tables, writes <data>/hot_streak.json
"""
import json, os, sys, statistics as st
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from common import HERE as DATA, REPO
sys.path.insert(0, REPO)
import projection_model as pm


def load_rebuilt(season):
    d = os.path.join(DATA, "seasons", season)
    out = {}
    for f in os.listdir(d):
        if f.startswith("round_") and f.endswith(".json"):
            j = json.load(open(os.path.join(d, f), encoding="utf-8"))
            out[j["round"]] = {p["id"]: p for p in j["players"]}
    return out


def rows_for(hist, rounds, label):
    """One row per player-round with a projection: price, games, past [(pts, gp, games)], actual, gp."""
    out = []
    for r in rounds:
        if r not in hist:
            continue
        for pid, p in hist[r].items():
            if not (p.get("games", 0) > 0) or "actual_points" not in p:
                continue
            past = [(hist[k][pid]["actual_points"], hist[k][pid]["games_played"], hist[k][pid]["games"])
                    for k in sorted(hist) if k < r and pid in hist[k] and "games_played" in hist[k][pid]]
            if not any(x[1] > 0 for x in past[-2:]):
                continue  # same filter as the model's backtest: played in one of the last two rounds
            out.append({"set": label, "r": r, "price": p["price"], "g": p["games"], "past": past,
                        "actual": p["actual_points"], "gp": int(p.get("games_played") or 0),
                        "season_games": sum(x[1] for x in past)})
    return out


def project(params, x, magic=pm.MAGIC, mom=0.0, mom_min_gp=2, k_rookie=None):
    """projection_model.project's core (no injuries, no SC input) + candidate tweaks:
       magic: price -> points-a-game divisor for the shrink target (live 712,000; SuperCoach's formula implies 653,444)
       mom:   momentum, add mom x (last round's points a game - form) when he played mom_min_gp+ games last round
       k_rookie: a smaller shrink k while he has < 12 games this season (form is real sooner)"""
    past = x["past"]
    num = den = 0.0; n = 0; w = 1.0
    for pts, gp, _ in reversed(past):
        if gp > 0:
            num += w * pts; den += w * gp; n += gp
        w *= params["decay"]
    form = num / den if den else None
    price_ppg = x["price"] / magic
    k = params["k"] if (k_rookie is None or n >= 12) else k_rookie
    trust = n / (n + k) if form is not None else 0.0
    ppg = trust * form + (1 - trust) * price_ppg if form is not None else price_ppg
    if mom and form is not None and past and past[-1][1] >= mom_min_gp:
        last = past[-1][0] / past[-1][1]
        ppg = max(0.0, ppg + mom * (last - form))
    eg = x["g"] * min(1.0, pm.availability(params, past))
    return ppg * eg, ppg


def last_vs_form(x):
    past = x["past"]
    if not past or past[-1][1] < 2:
        return None
    num = sum(p for p, g, _ in past[:-1]); den = sum(g for p, g, _ in past[:-1])
    if den < 4:
        return None
    return (past[-1][0] / past[-1][1]) / max(1.0, num / den)


GROUPS = {
    "all": lambda x: True,
    "rising (last round 25%+ above his earlier average)": lambda x: (last_vs_form(x) or 0) >= 1.25,
    "falling (last round 25%+ below)": lambda x: (last_vs_form(x) or 9) <= 0.75,
    "early in his season (< 12 games)": lambda x: x["season_games"] < 12,
    "4-game rounds": lambda x: x["g"] >= 4,
    "cheap (< $6M)": lambda x: x["price"] < 6e6,
    "premium ($14M+)": lambda x: x["price"] >= 14e6,
}


def score(rows, fn):
    out = {}
    for name, keep in GROUPS.items():
        sub = [x for x in rows if keep(x)]
        if len(sub) < 30:
            continue
        err = [x["actual"] - fn(x) for x in sub]
        out[name] = {"n": len(sub), "mae": round(st.mean(abs(e) for e in err), 3), "bias": round(st.mean(err), 2)}
    return out


def main():
    params = pm.load_params()
    s24, s25 = load_rebuilt("2024-25"), load_rebuilt("2025-26")
    real = pm.load_history()
    live = max(real)
    real_final = [r for r in range(2, live) if r in real and any("actual_points" in p for p in real[r].values())]
    train = rows_for(s24, range(2, 24), "2024-25")
    test = rows_for(s25, range(2, 24), "2025-26") + rows_for(real, real_final, "2026-27 real")
    print(f"Choose on 2024-25: {len(train)} player-rounds. Judge on 2025-26 + real 2026-27 R{real_final[0]}-{real_final[-1]}: {len(test)}.")

    cands = [("live model", {})]
    cands += [(f"price target /653,444", {"magic": 653444})]
    cands += [(f"momentum {m}", {"mom": m}) for m in (0.1, 0.2, 0.3, 0.4)]
    cands += [(f"rookie k {k}", {"k_rookie": k}) for k in (0.5, 1.0)]
    cands += [(f"/653,444 + momentum {m}", {"magic": 653444, "mom": m}) for m in (0.1, 0.2, 0.3)]
    res = []
    for name, kw in cands:
        f = lambda x, kw=kw: project(params, x, **kw)[0]
        res.append({"name": name, "kw": kw, "train": score(train, f)})
    base_tr = res[0]["train"]["all"]["mae"]
    best = min(res, key=lambda c: c["train"]["all"]["mae"])
    print("\nChosen on 2024-25 (mean miss, all player-rounds; lower is better):")
    for c in sorted(res, key=lambda c: c["train"]["all"]["mae"]):
        t = c["train"]; ri = t.get("rising (last round 25%+ above his earlier average)", {})
        print(f"  {c['name']:<28} {t['all']['mae']:.3f} ({t['all']['mae'] - base_tr:+.3f})   rising: miss {ri.get('mae')} bias {ri.get('bias'):+}")
    # Judge the live model and the 2024-25 winner (plus every candidate, for the record) on unseen data
    print(f"\nJudged on unseen data: live model vs the 2024-25 winner ({best['name']}):")
    out = {"train_rows": len(train), "test_rows": len(test), "candidates": []}
    for c in res:
        f = lambda x, kw=c["kw"]: project(params, x, **kw)[0]
        c["test"] = {s: score([x for x in test if x["set"] == s], f) for s in ("2025-26", "2026-27 real")}
        out["candidates"].append(c)
    for s in ("2025-26", "2026-27 real"):
        print(f"  {s}:")
        b, w = res[0]["test"][s], best["test"][s]
        for g in b:
            if g in w:
                print(f"    {g:<52} n {b[g]['n']:>5}  miss {b[g]['mae']:.2f} -> {w[g]['mae']:.2f} ({w[g]['mae'] - b[g]['mae']:+.2f})   bias {b[g]['bias']:+.1f} -> {w[g]['bias']:+.1f}")
    out["winner"] = best["name"]
    json.dump(out, open(os.path.join(DATA, "hot_streak.json"), "w", encoding="utf-8"), indent=1)


if __name__ == "__main__":
    main()
