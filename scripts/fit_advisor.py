#!/usr/bin/env python3
"""
Learns two honesty corrections for the Trade Advisor from its replays (.private/advisor_backtest_rN.json,
or $SCHOOPS_ADVISOR_DIR), so what it promises matches what its advice really delivered:

  shrink       predicted this-round points x shrink = what past advice actually gained on average
  cashShrink   the same for predicted this-round cash (price rises)
               (the "best of many" effect: the top-ranked trade's projection usually ran a bit high)
  temperature  "chance it helps" = Phi(z / temperature): widens overconfident chances until "70%" helps ~70%
               (judged on each question's goal: points, price rise, or both at $50K = 1 pt; older replays on points)

Only rounds that are final count. Writes model/advisor_params.json (two numbers + how they were measured; the
detailed results stay private). The site reads it; with no file it shows the raw numbers.
  python scripts/fit_advisor.py
"""
import glob
import json
import math
import os
import re
import statistics as st
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.environ.get("SCHOOPS_ADVISOR_DIR") or os.path.join(ROOT, ".private")
OUT = os.path.join(ROOT, "model", "advisor_params.json")


def phi(z):
    return 0.5 * (1 + math.erf(z / math.sqrt(2)))


def phi_inv(p):
    p = min(max(p, 1e-6), 1 - 1e-6)
    lo, hi = -8.0, 8.0
    for _ in range(80):
        mid = (lo + hi) / 2
        if phi(mid) < p:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


CASH_PER_POINT = 50000  # Balanced goal: $50K of price rise = 1 point (tradelab.js CASH_PER_POINT)


def goal_value(r):
    """What the trade really did on the question's own goal, in points (tradelab.js rawGoal)."""
    pts, cash = r.get("gotPts") or 0, r.get("gotCash") or 0
    goal = r.get("goal")
    if goal == "cash":
        return cash / CASH_PER_POINT
    if goal == "balanced":
        return pts + cash / CASH_PER_POINT
    return pts


def helped(r):
    """Outcome that "chance it helps" (p1) is judged on. Replays with chanceOn == "goal" (2 Dec 2026 on) state the
    chance on the question's goal, so judge it there; an exact tie counts as half, as simChance counts it. Older
    replays (no chanceOn) stated the chance of more points: judged on points, as they always were."""
    if r.get("chanceOn") == "goal":
        v = goal_value(r)
        return 1.0 if v > 1e-9 else 0.5 if v > -1e-9 else 0.0
    return 1 if r["gotPts"] > 0 else 0


def fit(rows):
    pts = [(r["predPts"], r["gotPts"]) for r in rows if r.get("predPts") is not None and r["predPts"] > 0]
    shrink = sum(p * g for p, g in pts) / sum(p * p for p, _ in pts) if pts else 1.0
    cash = [(r["predCash"], r.get("gotCash") or 0) for r in rows if (r.get("predCash") or 0) > 0]
    cash_shrink = sum(p * g for p, g in cash) / sum(p * p for p, _ in cash) if cash else 1.0
    probs = [(phi_inv(r["p1"]), helped(r)) for r in rows if isinstance(r.get("p1"), (int, float))]

    def loss(t):
        s = 0.0
        for z, y in probs:
            q = min(max(phi(z / t), 1e-6), 1 - 1e-6)
            s -= y * math.log(q) + (1 - y) * math.log(1 - q)
        return s / max(1, len(probs))

    temp = min((x / 20 for x in range(10, 121)), key=loss) if probs else 1.0
    return max(0.2, min(1.0, shrink)), max(0.2, min(1.0, cash_shrink)), temp, len(pts), len(probs), loss(1.0) if probs else None, loss(temp) if probs else None


def main(include_provisional=False):
    rows, rounds = [], []
    for f in sorted(glob.glob(os.path.join(SRC, "advisor_backtest_r*.json"))):
        if not re.fullmatch(r"advisor_backtest_r\d+\.json", os.path.basename(f)):
            continue
        with open(f, encoding="utf-8") as fh:
            d = json.load(fh)
        if not d.get("final") and not include_provisional:
            continue
        rounds.append(d["round"])
        rows += [r for r in d.get("rows", []) if r.get("rank") == 0]
    if not rows:
        print("No finished replays yet; nothing to learn.")
        return
    shrink, cash_shrink, temp, n_pts, n_p, before, after = fit(rows)
    out = {"shrink": round(shrink, 3), "cashShrink": round(cash_shrink, 3), "temperature": round(temp, 2), "rounds": rounds, "suggestions": len(rows),
           "fitted": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
           "note": "Learned from replays of the advisor's top suggestion on data saved before each lockout. "
                   "shrink scales predicted points; cashShrink scales predicted cash; temperature widens 'chance it helps' (1 = unchanged)."}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=2)
    print(f"Rounds {rounds}: shrink {shrink:.2f} (from {n_pts} suggestions), cash shrink {cash_shrink:.2f}, temperature {temp:.2f} "
          f"(log loss {before:.3f} -> {after:.3f}, {n_p} suggestions). Wrote {OUT}")


if __name__ == "__main__":
    import sys
    main("--provisional" in sys.argv)
