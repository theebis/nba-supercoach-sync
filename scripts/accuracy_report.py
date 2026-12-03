#!/usr/bin/env python3
"""
Accuracy report: how close were projections, our price model and our breakevens, round by round?
Reads history/round_N.json (completed rounds have actual_points / games_played / price_after) and
writes a Markdown report (default: ACCURACY.md, or the path given as the first argument).

The data sync publishes it to a PRIVATE GitHub repo when the ACCURACY_TOKEN secret is set,
so only the owner can see it until they choose to publish it on the site.
"""
import json
import os
import statistics as st
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HISTORY = os.path.join(ROOT, "history")

# Same model as pricing.js (keep in sync)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pricing_model as prc  # noqa: E402  SuperCoach's exact price formula (same as pricing.js)


def hist_of(p):
    """Completed rounds before this one, from the snapshot's trend: [(points, games), ...]"""
    return [(int(t[1] or 0), int(t[2] or 0)) for t in (p.get("trend") or [])]


def ordinal(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def pct(x):
    return f"{x * 100:.0f}%"


def money(v):
    return f"{'+' if v > 0 else ('-' if v < 0 else '')}${abs(v) / 1e6:.2f}M" if abs(v) >= 1e6 else f"{'+' if v > 0 else ('-' if v < 0 else '')}${abs(v) / 1e3:.0f}K"


sys.path.insert(0, ROOT)
try:
    import projection_model as pm
except Exception:  # report still works without the model
    pm = None
try:
    from scripts import health_checks as hc
except Exception:
    try:
        import health_checks as hc
    except Exception:
        hc = None


def round_stats(snap, rnd=None, hist=None, params=None):
    played = [p for p in snap["players"] if p.get("games_played", 0) > 0 and "price_after" in p]
    if len(played) < 50:
        return None
    base = [p for p in played if p["proj"] > 0]
    # SuperCoach's projection as it stood BEFORE the round. A finished round's own `proj` field was re-saved after
    # the round (usually next round's projection, made after these games), so it can't be judged as a forecast.
    sc_of = (lambda p: pm.sc_pre(p)) if pm else (lambda p: None)
    proj = [p for p in base if (sc_of(p) or 0) > 0]
    miss = [abs(p["actual_points"] - sc_of(p)) for p in proj]
    ours = None
    if pm and hist and params and rnd and rnd >= 2:
        ours = [abs(p["actual_points"] - pm.project(params, p["price"], sc_of(p), p["games"], pm.features(p["id"], rnd, hist)["past"])[0]) for p in base]
    bias = [p["actual_points"] - sc_of(p) for p in proj]
    # Fair baseline: only uses what was known before the round (last round's per-game average x scheduled games)
    naive = [abs(p["actual_points"] - (p["r_minus_1"] / max(p.get("r_minus_1_games") or 3, 1)) * p["games"]) for p in base]
    prices_moved = sum(1 for p in played if p["price_after"] != p["price"]) >= 0.1 * len(played)

    price_err, dir_ok, dir_n, be_ok, be_n = [], 0, 0, 0, 0
    # the round's real scale (known once its scores are in): the formula is then exact
    scale = prc.round_scale([(p["price"], hist_of(p), int(p["actual_points"] or 0), int(p["games_played"] or 0)) for p in snap["players"] if "price_after" in p])
    for p in played:
        pred = prc.project(p["price"], hist_of(p), int(p["actual_points"] or 0), int(p["games_played"] or 0), scale)
        price_err.append(abs(pred - p["price_after"]))
        actual = p["price_after"] - p["price"]
        if abs(actual) >= 50000:
            dir_n += 1
            dir_ok += (pred - p["price"] > 0) == (actual > 0)
        be = prc.breakeven(p["price"], hist_of(p), int(p["games_played"] or 0))
        if be is not None and abs(p["actual_points"] - be) >= 10 and abs(actual) >= 50000:
            be_n += 1
            be_ok += (p["actual_points"] > be) == (actual > 0)

    worst = sorted(proj, key=lambda p: -abs(p["actual_points"] - sc_of(p)))[:5]
    return {
        "n": len(base),
        "proj_median": st.median(miss) if miss else None,
        "ours_median": st.median(ours) if ours else None,
        "proj_within10": sum(m <= 10 for m in miss) / len(miss) if miss else None,
        "proj_bias": st.mean(bias) if bias else None,
        "naive_median": st.median(naive) if naive else None,
        # Round 1 had no price changes at all, so there's nothing to test the price model against
        "price_median": st.median(price_err) if prices_moved else None,
        "price_within50k": sum(e <= 50000 for e in price_err) / len(price_err) if prices_moved else None,
        "price_dir": dir_ok / dir_n if dir_n and prices_moved else None,
        "be_right": be_ok / be_n if be_n and prices_moved else None,
        "worst": [(p["name"], sc_of(p), p["actual_points"], p["games_played"]) for p in worst],
    }


def independent_drift(snaps, upto, start):
    """Plan B check: if SuperCoach had stopped after Round `start`, how far off would our own prices be by the end
    of Round `upto`? Prices rolled forward with SuperCoach's formula (pricing_model) from the last SuperCoach price +
    the real scores, each round's scale worked out from those prices. Returns (players, median miss, share within
    $100K, direction right) or None."""
    if start not in snaps or upto not in snaps or start > upto:
        return None
    ids = [pid for pid, p in snaps[start].items() if p.get("price_after") is not None]
    price = {pid: snaps[start][pid]["price"] for pid in ids}
    begin = dict(price)
    hist = {pid: hist_of(snaps[start][pid]) for pid in ids}
    for r in range(start, upto + 1):
        rows = []
        for pid in ids:
            p = snaps[r].get(pid)
            if not p or "games_played" not in p:
                continue
            rows.append((pid, int(p.get("actual_points") or 0), int(p.get("games_played") or 0)))
        scale = prc.round_scale([(price[pid], hist[pid], pts, g) for pid, pts, g in rows])
        for pid, pts, g in rows:
            price[pid] = prc.project(price[pid], hist[pid], pts, g, scale)
            hist[pid].append((pts, g))
    misses, dir_ok = [], []
    for pid in ids:
        real = (snaps[upto].get(pid) or {}).get("price_after")
        if real is None:
            continue
        misses.append(abs(price[pid] - real))
        if abs(real - begin[pid]) >= 100000:
            dir_ok.append((price[pid] - begin[pid] > 0) == (real - begin[pid] > 0))
    if len(misses) < 50:
        return None
    return len(misses), st.median(misses), sum(m <= 100000 for m in misses) / len(misses), (sum(dir_ok) / len(dir_ok) if dir_ok else None)

def load_advisor(rnd):
    """Trade Advisor replay results for a round (scripts/advisor_backtest.mjs), kept in the private repo."""
    d = os.environ.get("SCHOOPS_ADVISOR_DIR") or os.path.join(ROOT, ".private")
    try:
        with open(os.path.join(d, f"advisor_backtest_r{rnd}.json"), encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def scorecard(rnd, snap, price_stats, adv):
    """Plain-language round scorecard from the projections frozen at each player's tip-off (p["lock"]):
    what we got right, what we got wrong, and what to try next. Returns Markdown lines, or [] if no locks."""
    rows = []
    for p in snap["players"]:
        L = p.get("lock")
        if not isinstance(L, dict) or L.get("proj") is None or not p.get("games"):
            continue
        rows.append((p, L))
    if len(rows) < 50:
        return []
    act = lambda p: p.get("actual_points") or 0  # noqa: E731
    ours = [abs(act(p) - L["proj"]) for p, L in rows]
    sc_rows = [(p, L) for p, L in rows if L.get("sc_proj") is not None]
    sc = [abs(act(p) - L["sc_proj"]) for p, L in sc_rows]
    closer = [abs(act(p) - L["proj"]) < abs(act(p) - L["sc_proj"]) for p, L in sc_rows if abs(act(p) - L["proj"]) != abs(act(p) - L["sc_proj"])]
    in_range = [L["lo"] <= act(p) <= L["hi"] for p, L in rows if L.get("lo") is not None and L.get("hi") is not None]
    within10 = [m <= 10 for m in ours]
    bias = st.mean([act(p) - L["proj"] for p, L in rows])
    # Where the miss came from: games played vs expected (availability) or points per game
    avail_err, ppg_err = 0.0, 0.0
    for p, L in rows:
        eg, ppg = L.get("exp_games"), L.get("exp_ppg")
        if eg is None or ppg is None:
            continue
        a = abs((p.get("games_played") or 0) - eg) * ppg
        avail_err += a
        ppg_err += max(0.0, abs(act(p) - L["proj"]) - a)
    avail_share = avail_err / (avail_err + ppg_err) if avail_err + ppg_err > 0 else None
    approx = sum(1 for _, L in rows if L.get("approx"))

    def reason(p, L):
        g, eg = p.get("games_played") or 0, L.get("exp_games") or 0
        if g == 0 and eg >= 0.5:
            return f"didn't play (expected {eg:g} games)"
        if g < eg - 0.75:
            return f"played {g} of an expected {eg:g} games"
        if g > eg + 0.75:
            return f"played {g} games, we expected {eg:g}"
        if L.get("hi") is not None and act(p) > L["hi"]:
            return "scored above his likely range"
        if L.get("lo") is not None and act(p) < L["lo"]:
            return "scored below his likely range"
        return "inside his range, but far from the middle"

    regulars = sorted([(p, L) for p, L in rows if (p.get("owned") or 0) >= 5], key=lambda x: -abs(act(x[0]) - x[1]["proj"]))[:6]

    # Captain picks: our top 3 by frozen projection vs who actually scored most
    ranked = sorted(rows, key=lambda x: -x[1]["proj"])
    top3 = ranked[:3]
    best = max(rows, key=lambda x: act(x[0]))
    top10_actual = sorted([act(p) for p, _ in ranked[:10]], reverse=True)
    pick1_rank = 1 + top10_actual.index(act(top3[0][0])) if top3 else None

    L_ = []
    L_ += [f"## Round {rnd} scorecard", "",
           f"Judged on each player's projection **frozen at his first tip-off** (the honest pre-game record), {len(rows)} players with games scheduled."
           + (f" {approx} of these were rebuilt from the earliest saved data because they tipped off before the freeze existed." if approx else ""), ""]
    L_ += ["### Projections", "",
           f"- **Got right:** {pct(st.mean(within10))} within 10 points; {pct(st.mean(in_range)) + ' inside our likely range' if in_range else 'no ranges saved'}.",
           f"- **Typical miss:** {st.mean(ours):.1f} pts (median {st.median(ours):.0f}). SuperCoach's: {st.mean(sc):.1f} (median {st.median(sc):.0f})." if sc else f"- **Typical miss:** {st.mean(ours):.1f} pts.",
           f"- **Closer than SuperCoach:** {pct(st.mean(closer))} of players." if closer else "",
           f"- **Lean:** real scores were {abs(bias):.1f} pts {'above' if bias > 0 else 'below'} our projections on average.",
           f"- **Where the miss came from:** {pct(avail_share)} games played vs expected (injuries, rest, DNPs), {pct(1 - avail_share)} points per game." if avail_share is not None else "",
           ""]
    if regulars:
        L_ += ["Biggest misses among players owned by 5%+:", "", "| Player | Projected | Actual | Why |", "|---|---|---|---|"]
        L_ += [f"| {p['name']} | {L['proj']} | {act(p)} | {reason(p, L)} |" for p, L in regulars]
        L_ += [""]
    if price_stats and price_stats.get("price_dir") is not None:
        L_ += ["### Breakevens and prices", "",
               f"- **Price direction right:** {pct(price_stats['price_dir'])} (players who moved $50K+).",
               f"- **Breakeven right:** {pct(price_stats['be_right'])} — beat his breakeven by 10+ and rose, or missed it by 10+ and fell." if price_stats.get("be_right") is not None else "",
               f"- **Price miss:** median {money(price_stats['price_median']).lstrip('+')}, {pct(price_stats['price_within50k'])} within $50K.", ""]
    else:
        L_ += ["### Breakevens and prices", "", "- Real price changes aren't in yet for this round.", ""]
    if top3:
        L_ += ["### Captain picks", "",
               f"- **Our top 3:** " + ", ".join(f"{p['name']} (proj {L['proj']}, scored {act(p)})" for p, L in top3) + ".",
               f"- **Top scorer:** {best[0]['name']} with {act(best[0])} (we projected {best[1]['proj']}).",
               f"- Our #1 pick scored the {ordinal(pick1_rank)}-most points of the 10 players we projected highest." if pick1_rank else "", ""]
    if adv:
        L_ += ["### Trade Advisor", "",
               f"Replayed on the data saved just before lockout ({adv.get('dataAt', '')[:16].replace('T', ' ')} UTC) for {adv.get('squads')} realistic squads, "
               f"scored with what really happened (lineup picked from projections, best 9 + captain). {adv.get('projection', '')}."
               + (" **Provisional: round not finished when this ran.**" if not adv.get("final") else ""), "",
               "| Advice | Helped (this round) | Avg points gained | It predicted | Avg cash gained | It predicted | 'Chance it helps' said for this round |",
               "|---|---|---|---|---|---|---|"]
        for k, v in adv.get("summary", {}).items():
            L_.append(f"| {v['label']} | {pct(v['helped'])} | {v['avgGotPts']:+.1f} | {v['avgPredPts']:+.1f} | {money(v['avgGotCash'])} | {money(v['avgPredCash'])} | "
                      f"{pct(v['avgChance']) if v.get('avgChance') is not None else '—'} |")
        cal = [c for c in adv.get("calibration", []) if c.get("n")]
        if cal:
            L_ += ["", "Is 'chance it helps' honest? " + " · ".join(f"said {c['band']}: helped {pct(c['helped'])} ({c['n']})" for c in cal)]
        L_ += [""]

    # What to try next, from the numbers above (rules of thumb; each idea gets tested on past rounds before it ships)
    ideas = []
    if abs(bias) >= 3:
        ideas.append(f"Projections leaned {'low' if bias > 0 else 'high'} by {abs(bias):.1f} pts: check whether it's one group (rookies, injured, 4-game teams) before shifting everything.")
    if avail_share is not None and avail_share >= 0.5:
        ideas.append("Most of the miss was games played vs expected: better injury and rest information is the biggest lever (game-day injury report, back-to-back rest patterns).")
    if in_range:
        cov = st.mean(in_range)
        if cov < 0.7:
            ideas.append(f"Likely ranges held only {pct(cov)} (target 80%): widen them.")
        elif cov > 0.9:
            ideas.append(f"Likely ranges held {pct(cov)} (target 80%): they're wider than they need to be.")
    if closer and st.mean(closer) < 0.55:
        ideas.append("We were closer than SuperCoach for barely half the players: look at where SuperCoach did better.")
    if price_stats and price_stats.get("price_dir") is not None and price_stats["price_dir"] < 0.9:
        ideas.append("Price direction dropped below 90%: refit the price model with this round added.")
    for k, v in (adv or {}).get("summary", {}).items():
        if v.get("avgChance") is not None and v["avgChance"] - v["helped"] >= 0.15:
            ideas.append(f"Trade Advisor '{v['label']}' said {pct(v['avgChance'])} chance it helps, but helped {pct(v['helped'])}: its confidence needs to include lineup and captain swings and the 'best of many' effect.")
            break
    for k, v in (adv or {}).get("summary", {}).items():
        if v["avgPredPts"] - v["avgGotPts"] >= 10:
            ideas.append(f"Trade Advisor over-promises points ({v['label']}: predicted {v['avgPredPts']:+.0f}, got {v['avgGotPts']:+.0f}): shrink predicted gains toward what past advice delivered.")
            break
    if ideas:
        L_ += ["### What to try next", ""] + [f"- {x}" for x in ideas] + [""]
    return [x for x in L_ if x != ""] and L_


def main(out_path):
    rounds = sorted(int(f[6:-5]) for f in os.listdir(HISTORY) if f.startswith("round_") and f.endswith(".json"))
    # The live round is still being played, so only score finished rounds
    with open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8") as f:
        live_data = json.load(f)
    live_round = int(live_data.get("round") or 0)
    hist = pm.load_history() if pm else None
    params = pm.load_params() if pm else None
    rows = []
    cards = []
    finished_snaps = {}
    preview = "--preview-live" in sys.argv
    for r in [x for x in rounds if x < live_round or (preview and x == live_round)]:
        with open(os.path.join(HISTORY, f"round_{r}.json"), encoding="utf-8") as f:
            snap = json.load(f)
        if r < live_round:
            finished_snaps[r] = snap
        s = round_stats(snap, r, hist, params) if r < live_round else None
        if s:
            rows.append((r, s))
        card = scorecard(r, snap, s, load_advisor(r))
        if card:
            if r == live_round:
                card[0] += " (round still being played: preview)"
            cards.append(card)
    try:
        with open(os.path.join(ROOT, "model", "projection_params.json"), encoding="utf-8") as f:
            model_info = json.load(f)
    except Exception:
        model_info = None

    lines = [
        "# SCHOOPS accuracy report",
        "",
        f"_Updated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')} · private: only you can see this._",
        "",
        "How close our numbers were to what actually happened, for every finished round.",
        "",
        "- **Projection miss**: typical gap between SuperCoach's projection and the actual round score (smaller is better).",
        "  \"Simple guess\" is last round's points-per-game × games played, for comparison.",
        "- **Price model**: our formula's predicted new price vs the real one, using the real scores.",
        "  Rounds 3–5 were used to fit the formula, so later rounds are the honest test.",
        "- **Breakeven right**: when a player beat (or missed) his breakeven by 10+ points, how often his price moved the way it said.",
        "",
    ]
    # Weekly health dashboard first: 6 quick checks (scale drift, BE clashes, ranges, NBA injury PDF, H2H, exact-pricing watch)
    if hc is not None:
        try:
            lines += hc.render_health_markdown(hc.run_all(root=ROOT, snaps=finished_snaps, live_data=live_data))
        except Exception as e:
            print(f"Health check skipped ({type(e).__name__})")
            lines += ["## Weekly health check", "", "_Skipped this week (error)._", ""]
    # Newest round's scorecard next: what we got right, what we got wrong, what to try next
    for card in reversed(cards):
        lines += card
    # Plan B: how well the site would run on its own numbers if SuperCoach stopped
    finished = [r for r, _ in rows]
    if finished:
        snaps = {}
        for r in range(1, finished[-1] + 1):
            try:
                with open(os.path.join(HISTORY, f"round_{r}.json"), encoding="utf-8") as f:
                    snaps[r] = {p["id"]: p for p in json.load(f)["players"]}
            except Exception:
                pass
        last = finished[-1]
        drift = [(lbl, independent_drift(snaps, last, st_r)) for lbl, st_r in (("4 rounds ago", max(1, last - 3)), ("at the start of the season", 1))]
        drift = [(lbl, d) for lbl, d in drift if d]
        if drift:
            lines += ["## Plan B: if SuperCoach stopped", "",
                      "Prices rolled forward with our own formula and the real scores, from the last SuperCoach price, compared with SuperCoach's real prices now.", ""]
            for lbl, (n, med, within, dok) in drift:
                lines.append(f"- **Stopped {lbl}:** median {money(med).lstrip('+')} off after Round {last}, {pct(within)} within $100K"
                             + (f", rise/fall right {pct(dok)}" if dok is not None else "") + f" ({n} players).")
            lines += ["", "Scores and projections don't depend on SuperCoach (ESPN box scores + our model); ownership % would be lost.", ""]
    if model_info and model_info.get("honest_test"):
        lines += [
            "## SCHOOPS projections vs SuperCoach's (honest test)",
            "",
            "Each round predicted with settings fitted on the OTHER rounds, using only information from before that round.",
            "All players scheduled to play (so missed games count as misses). Mean miss in points per round, lower is better.",
            "",
            "| Round | Players | SCHOOPS | SuperCoach | Better by |",
            "|---|---|---|---|---|",
        ]
        both, missing = [], False
        for c in model_info["honest_test"]:
            # No pre-round SuperCoach projection for this round, or a params file fitted before 1 Dec 2026, whose
            # SuperCoach column used a projection re-saved after the round (not a fair forecast)
            if c.get("sc_mae") is None or "sc_n" not in c:
                lines.append(f"| R{c['round']} | {c['n']} | {c['ours_mae']:.1f} | – ¹ | |")
                missing = True
                continue
            ours_c = c.get("ours_mae_sc_rows", c["ours_mae"])
            both.append((c.get("sc_n", c["n"]), ours_c, c["sc_mae"]))
            lines.append(f"| R{c['round']} | {c.get('sc_n', c['n'])} | {ours_c:.1f} | {c['sc_mae']:.1f} | **{(1 - ours_c / c['sc_mae']) * 100:.0f}%** |")
        if both:
            n = sum(x[0] for x in both)
            o = sum(x[0] * x[1] for x in both) / n
            sc = sum(x[0] * x[2] for x in both) / n
            lines.append(f"| **All with both** | {n} | **{o:.1f}** | **{sc:.1f}** | **{(1 - o / sc) * 100:.0f}%** |")
        if missing:
            lines += ["", "¹ SuperCoach shows each round's projection only until the round starts and then overwrites it; SCHOOPS began "
                      "saving it from Round 5, so earlier rounds can't be compared (no archive of it exists)."]
        lines += ["", f"Likely ranges held the actual score {model_info.get('range_coverage', 0) * 100:.0f}% of the time.", ""]
    lines += [
        "## Round by round (players who played)",
        "",
        "| Round | Players | SuperCoach miss (median) | SCHOOPS miss (median) | SC within 10 pts | SC bias | Simple guess miss | Price model miss | Price within $50K | Price direction right | Breakeven right |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for r, s in rows:
        fit = " (fitting round)" if 3 <= r <= 5 else (" (opening round, no form yet)" if r == 1 else "")
        ours_txt = "%.0f pts" % s["ours_median"] if s["ours_median"] is not None else "—"
        lines.append(
            f"| R{r}{fit} | {s['n']} | {'%.0f pts' % s['proj_median'] if s['proj_median'] is not None else 'not saved'} | {ours_txt} | "
            f"{pct(s['proj_within10']) if s['proj_within10'] is not None else '—'} | {'%+.1f' % s['proj_bias'] if s['proj_bias'] is not None else '—'} | "
            f"{s['naive_median']:.0f} pts | {money(s['price_median']).lstrip('+') if s['price_median'] is not None else 'no price changes'} | "
            f"{pct(s['price_within50k']) if s['price_within50k'] is not None else '—'} | "
            f"{pct(s['price_dir']) if s['price_dir'] is not None else '—'} | {pct(s['be_right']) if s['be_right'] is not None else '—'} |"
        )
    if rows:
        r, s = rows[-1]
        lines += ["", f"## Biggest SuperCoach projection misses, Round {r}", "", "| Player | SuperCoach projected | Actual | Games |", "|---|---|---|---|"]
        lines += [f"| {n} | {pj} | {a} | {g} |" for n, pj, a, g in s["worst"]]
    lines += ["", "_The SCHOOPS model refits itself after every finished round. The round-by-round SCHOOPS column uses today's settings, "
              "so earlier rounds are slightly flattering; the honest test table above is the fair comparison, "
              "and every round from Round 6 on is a genuinely new test._", ""]

    with open(out_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    print(f"Wrote {out_path} ({len(rows)} rounds)")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    main(args[0] if args else os.path.join(ROOT, "ACCURACY.md"))
