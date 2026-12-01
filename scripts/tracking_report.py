"""Tracking page for the owner's private repo (owner, 2 Dec 2026): two numbers, round by round.

1. Scores: each player's round score from ESPN's box scores (SuperCoach's formula), the numbers Live shows, against
   SuperCoach's official score for him (scripts/score_accuracy.py).
2. Prices: our price model's new price for each player (from the real round scores) against SuperCoach's official new
   price, and our predicted price CHANGE against the official change.

    python scripts/tracking_report.py [out.md]      (default: print)
The data sync publishes it to the private repo as tracking.md (next to the accuracy report) when ACCURACY_TOKEN exists.
"""
import json
import os
import statistics as st
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score_accuracy  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RATE, MAGIC = 0.0415, 712000  # pricing.js


def our_price(p, prev, season_before):
    """pricing.js projectPrice with the real round score: same rules (0 games or under 3 season games = no change)."""
    g = int(p.get("games_played") or 0)
    if g <= 0 or season_before + g < 3:
        return p["price"]
    pg = int(prev.get("games_played") or 0) if prev else 0
    pts = int(prev.get("actual_points") or 0) if prev else 0
    avg = (pts + int(p.get("actual_points") or 0)) / (pg + g)
    return max(0, round((p["price"] + RATE * g * (MAGIC * avg - p["price"])) / 10000) * 10000)


def price_rounds():
    data = json.load(open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8"))
    live = int(data["round"])
    snaps = {}
    for r in range(1, live):
        path = os.path.join(ROOT, "history", f"round_{r}.json")
        if os.path.exists(path):
            snaps[r] = {str(p["id"]): p for p in json.load(open(path, encoding="utf-8"))["players"]}
    out = {}
    for r in sorted(snaps):
        rows = [p for p in snaps[r].values() if p.get("price_after") is not None]
        if not rows or sum(1 for p in rows if p["price_after"] != p["price"]) < 0.1 * len(rows):
            continue  # no official price changes this round (Round 1)
        miss, chg_miss, d_ok, d_n, exact, w10, w50 = [], [], 0, 0, 0, 0, 0
        ours_tot = real_tot = 0
        for p in rows:
            pid = str(p["id"])
            before = sum(int(snaps[k].get(pid, {}).get("games_played") or 0) for k in snaps if k < r)
            ours = our_price(p, snaps.get(r - 1, {}).get(pid), before)
            real = p["price_after"]
            e = abs(ours - real)
            miss.append(e)
            exact += e == 0
            w10 += e <= 10000
            w50 += e <= 50000
            ours_tot += ours - p["price"]
            real_tot += real - p["price"]
            if abs(real - p["price"]) >= 50000:
                d_n += 1
                d_ok += (ours - p["price"] > 0) == (real - p["price"] > 0)
        n = len(rows)
        out[r] = {"n": n, "exact": exact / n, "w10": w10 / n, "w50": w50 / n, "median": st.median(miss),
                  "mean": sum(miss) / n, "dir": d_ok / d_n if d_n else None, "ours_avg_chg": ours_tot / n, "real_avg_chg": real_tot / n}
    return out


def report():
    sc = score_accuracy.compute()
    pr = price_rounds()
    pct = lambda v: "–" if v is None else f"{100 * v:.1f}%"
    money = lambda v: f"${v / 1000:,.0f}K" if abs(v) < 1e6 else f"${v / 1e6:,.2f}M"
    signed = lambda v: ("+" if v >= 0 else "−") + money(abs(v))
    L = ["# SCHOOPS tracking: scores and prices", "",
         f"_Updated {datetime.now(timezone.utc).strftime('%a %d %b %Y, %H:%M UTC')} by the data sync. Private._", "",
         "## 1. Player scores: ours vs SuperCoach's official", "",
         "Each player's round score from ESPN's box scores, scored with SuperCoach's formula (what Live shows), against "
         "SuperCoach's official score for that player. Box scores are re-checked for NBA stat corrections for 4 days after each game.", "",
         "| Round | Players compared | Exactly the same | Within 1 pt | Within 3 pts | Average difference |",
         "|---|---|---|---|---|---|"]
    def srow(name, s):
        n = s.get("scored", 0)
        return f"| {name} | {n:,} | {pct(s.get('exact', 0) / n if n else None)} | {pct(s.get('within1', 0) / n if n else None)} | " \
               f"{pct(s.get('within3', 0) / n if n else None)} | {s.get('abs', 0) / n if n else 0:.2f} pts |"
    for r, s in sc["rounds"].items():
        L.append(srow(str(r), s))
    L.append(srow("**All**", sc["total"]))
    t = sc["total"]
    L += ["", f"Not compared: {t.get('games_differ', 0)} player-rounds where the game counts differ, {t.get('unmatched', 0)} with no ESPN box score match.", ""]
    if sc["worst"]:
        L += ["Biggest differences: " + "; ".join(f"R{w['round']} {w['name']} {w['ours']} vs {w['sc']}" for w in sc["worst"][:8]) + ".", ""]
    L += ["## 2. Prices: our price model vs SuperCoach's official new price", "",
          "Our formula's new price for every player (using the real round scores) against SuperCoach's official one. "
          "\"Average change\" compares how much prices moved on average, ours vs official.", "",
          "| Round | Players | Exactly right | Within $10K | Within $50K | Median miss | Average miss | Direction right | Average change: ours / official |",
          "|---|---|---|---|---|---|---|---|---|"]
    for r, p in pr.items():
        L.append(f"| {r} | {p['n']} | {pct(p['exact'])} | {pct(p['w10'])} | {pct(p['w50'])} | {money(p['median'])} | {money(p['mean'])} | "
                 f"{pct(p['dir'])} | {signed(p['ours_avg_chg'])} / {signed(p['real_avg_chg'])} |")
    if pr:
        n = sum(p["n"] for p in pr.values())
        L.append(f"| **All** | {n:,} | {pct(sum(p['exact'] * p['n'] for p in pr.values()) / n)} | {pct(sum(p['w10'] * p['n'] for p in pr.values()) / n)} | "
                 f"{pct(sum(p['w50'] * p['n'] for p in pr.values()) / n)} | | {money(sum(p['mean'] * p['n'] for p in pr.values()) / n)} | | |")
    L += ["", "Direction right = players whose official price moved $50K+, and our model said the same way (up or down).",
          "Rounds where almost no official prices moved are left out.",
          "Tried on Rounds 1-6 (2 Dec 2026), none clearly better than the current formula: averaging over the last 2-9 games "
          "instead of two rounds, three-round windows, other rates/magic numbers, a per-round magic number that keeps the "
          "total of all prices fixed. Most of the miss is players who played 1-2 games in a round.", ""]
    return "\n".join(L)


if __name__ == "__main__":
    text = report()
    if len(sys.argv) > 1:
        open(sys.argv[1], "w", encoding="utf-8").write(text)
    else:
        print(text)
