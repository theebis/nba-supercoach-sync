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
sys.path.insert(0, ROOT)
import pricing_model as prc  # noqa: E402  SuperCoach's exact price formula (same as pricing.js)


def load_snaps():
    data = json.load(open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8"))
    live = int(data["round"])
    snaps = {}
    for r in range(1, live):
        path = os.path.join(ROOT, "history", f"round_{r}.json")
        if os.path.exists(path):
            snaps[r] = {str(p["id"]): p for p in json.load(open(path, encoding="utf-8"))["players"]}
    return snaps


def hist_of(snaps, pid, r, scores=None):
    """Completed rounds before r for one player: [(points, games)], from SuperCoach's numbers or `scores`"""
    out = []
    for k in range(1, r):
        if scores is not None:
            out.append(scores.get((k, pid), (0, 0)))
        else:
            q = snaps.get(k, {}).get(pid)
            out.append((int(q.get("actual_points") or 0), int(q.get("games_played") or 0)) if q else (0, 0))
    return out


def stats(pairs, base):
    """pairs: [(ours, real)], base: {id: price before} for direction"""
    miss = [abs(o - r) for o, r, _ in pairs]
    n = len(miss)
    moved = [(o, r, b) for o, r, b in pairs if abs(r - b) >= 50000]
    return {"n": n, "exact": sum(m == 0 for m in miss) / n, "w10": sum(m <= 10000 for m in miss) / n, "w50": sum(m <= 50000 for m in miss) / n,
            "median": st.median(miss), "mean": sum(miss) / n, "max": max(miss),
            "dir": sum((o - b > 0) == (r - b > 0) for o, r, b in moved) / len(moved) if moved else None}


def price_rounds():
    """Per finished round: (1) exact formula with the round's real scale (what the site shows once scores are in),
    (2) before the round: the estimated scale the site uses for projections (given the real scores)."""
    snaps = load_snaps()
    exact, before = {}, {}
    for r in sorted(snaps):
        rows = [(pid, p) for pid, p in snaps[r].items() if p.get("price_after") is not None]
        if not rows or sum(1 for _, p in rows if p["price_after"] != p["price"]) < 0.1 * len(rows):
            continue
        inp = [(pid, p["price"], hist_of(snaps, pid, r), int(p.get("actual_points") or 0), int(p.get("games_played") or 0), p["price_after"]) for pid, p in rows]
        A = prc.round_scale([(pr, h, pts, g) for _, pr, h, pts, g, _ in inp])
        exact[r] = stats([(prc.project(pr, h, pts, g, A), real, pr) for _, pr, h, pts, g, real in inp], None)
        exact[r]["scale"] = A
        before[r] = stats([(prc.project(pr, h, pts, g), real, pr) for _, pr, h, pts, g, real in inp], None)
    return exact, before


def espn_chain():
    """Owner, 2 Dec: could we stop reading SuperCoach? Start from Round 1's prices only, then work out every later
    price ourselves from ESPN box-score scores (no SuperCoach scores or prices), and compare with the real prices."""
    import re
    snaps = load_snaps()
    if not snaps:
        return {}, 0
    games = json.load(open(os.path.join(ROOT, "data", "games.json"), encoding="utf-8"))
    from datetime import date, timedelta
    r7 = date(2026, 12, 1)  # Round 7 started Tuesday 1 Dec 2026; earlier rounds one week each
    starts = {n: r7 - timedelta(days=7 * (7 - n)) for n in range(1, 8)}
    espn = {}
    for row in games.get("rows", []):
        if row.get("dnp"):
            continue
        rnd = score_accuracy.round_of(row["t"], starts)
        if not rnd or rnd not in snaps:
            continue
        k = (rnd, str(row.get("id")))
        a = espn.setdefault(k, [0, 0])
        a[0] += score_accuracy.sc_score(row)
        a[1] += 1
    scores, fallback = {}, 0
    for r, players in snaps.items():
        for pid, p in players.items():
            m = re.search(r"/full/(\d+)\.png", p.get("photo") or "")
            e = espn.get((r, m.group(1))) if m else None
            if e:
                scores[(r, pid)] = (e[0], e[1])
            else:
                scores[(r, pid)] = (int(p.get("actual_points") or 0), int(p.get("games_played") or 0))
                fallback += 1 if int(p.get("games_played") or 0) else 0
    first = min(snaps)
    price = {pid: p["price"] for pid, p in snaps[first].items()}
    out = {}
    for r in sorted(snaps):
        for pid, p in snaps[r].items():
            price.setdefault(pid, p["price"])  # a player added mid-season: his starting price (still from SuperCoach)
        inp = [(pid, price[pid], hist_of(snaps, pid, r, scores), scores[(r, pid)][0], scores[(r, pid)][1]) for pid in snaps[r]]
        A = prc.round_scale([(pr, h, pts, g) for _, pr, h, pts, g in inp])
        for pid, pr, h, pts, g in inp:
            price[pid] = prc.project(pr, h, pts, g, A)
        pairs = [(price[pid], p["price_after"], p["price"]) for pid, p in snaps[r].items() if p.get("price_after") is not None]
        if pairs:
            out[r] = stats(pairs, None)
    return out, fallback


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
    nb = score_accuracy.compute("nba")
    if nb:
        L += ["", "**NBA.com box scores** (the league's own numbers; used for finished games since 2 Dec 2026):", "",
              "| Round | Players compared | Exactly the same | Within 1 pt | Within 3 pts | Average difference |", "|---|---|---|---|---|---|"]
        for r, s2 in nb["rounds"].items():
            L.append(srow(str(r), s2))
        L.append(srow("**All**", nb["total"]))
    t = sc["total"]
    L += ["", f"Not compared: {t.get('games_differ', 0)} player-rounds where the game counts differ, {t.get('unmatched', 0)} with no ESPN box score match.", ""]
    if sc["worst"]:
        L += ["Biggest differences: " + "; ".join(f"R{w['round']} {w['name']} {w['ours']} vs {w['sc']}" for w in sc["worst"][:8]) + ".", ""]
    exact, before = price_rounds()
    chain, fallback = espn_chain()
    hdr = ["| Round | Players | Exactly right | Within $10K | Within $50K | Median miss | Average miss | Biggest miss | Direction right |",
           "|---|---|---|---|---|---|---|---|---|"]
    def prow(r, p):
        return (f"| {r} | {p['n']} | {pct(p['exact'])} | {pct(p['w10'])} | {pct(p['w50'])} | {money(p['median'])} | {money(p['mean'])} | "
                f"{money(p['max'])} | {pct(p['dir'])} |")
    def allrow(d):
        n = sum(p["n"] for p in d.values())
        if not n:
            return []
        w = lambda k: sum(p[k] * p["n"] for p in d.values()) / n
        return [f"| **All** | {n:,} | {pct(w('exact'))} | {pct(w('w10'))} | {pct(w('w50'))} | | {money(w('mean'))} | {money(max(p['max'] for p in d.values()))} | |"]
    L += ["## 2. Prices: our formula vs SuperCoach's official new price", "",
          "SuperCoach's own price formula (pricing.js since 2 Dec 2026): each player's points over his last 6+ games (whole rounds) "
          "against his price, then all moving prices scaled so their total stays the same.", "",
          "### 2a. Once the round's scores are in (what the site shows after the round)", ""] + hdr
    L += [prow(r, p) for r, p in exact.items()] + allrow(exact)
    L += ["", "Each round's scale: " + ", ".join(f"R{r} {p['scale']:.4f}" for r, p in exact.items()) + ".", "",
          "### 2b. Before the round (the estimated scale our projections use, given the real scores)", ""] + hdr
    L += [prow(r, p) for r, p in before.items()] + allrow(before)
    L += ["", "### 2c. Without SuperCoach: prices worked out ourselves from Round 1, using only ESPN box-score scores", "",
          "No SuperCoach scores or prices after Round 1's starting prices. Each row is how far our own running prices are from the "
          f"real ones after that round. ({fallback} player-rounds with games used SuperCoach's score because no ESPN box score matched.)", ""] + hdr
    L += [prow(r, p) for r, p in chain.items()]
    L += ["", "Direction right = players whose official price moved $50K+, and ours moved the same way (up or down).",
          "Rounds where almost no official prices moved are left out of 2a and 2b.", ""]
    return "\n".join(L)


if __name__ == "__main__":
    text = report()
    if len(sys.argv) > 1:
        open(sys.argv[1], "w", encoding="utf-8").write(text)
    else:
        print(text)
