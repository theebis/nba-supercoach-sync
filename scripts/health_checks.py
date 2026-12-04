#!/usr/bin/env python3
"""Weekly health check: six quick, honest checks on the numbers SCHOOPS shows, for the private accuracy report.

    python scripts/health_checks.py          # print the "## Weekly health check" section from the repo's own data

scripts/accuracy_report.py calls run_all() + render_health_markdown() and appends the section to the private report.
Pure Python (no numpy: the data sync doesn't install it), deterministic (fixed seeds), well under 2 seconds.

1. scale_drift          SuperCoach's real round scale A vs the BASE_SCALE we assume before a round is played
2. be_contradictions    live breakeven says "rising" while the projected price change says "falling" (or the reverse)
3. range_health         do real per-game scores land inside our likely ranges (~80%)? any absurd >3x ranges?
4. injury_pdf_health    is the official NBA injury report being read and matched?
5. h2h_calibration      when H2H "chance you win" says 70%, do those teams win ~70% of the time? (pre- and mid-round)
6. exact_pricing_watch  has the exact price formula started beating the old one in the Trade Advisor? (lab results)
"""
import json
import math
import os
import random
import re
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import pricing_model as prc  # noqa: E402  SuperCoach's exact price formula (same as pricing.js)

FLOOR_BAND = 3810000          # at or below this a price is stuck at the $3.75M floor (index.html atFloor)
SCALE_WARN = 0.005            # rolling mean of the real scale this far from BASE_SCALE -> suggest updating it
BE_WARN_RATE = 0.05
RANGE_Z = 2.563               # an 80% likely range spans 2.563 standard deviations (index.html projSigma)
H2H_PAIRS = 300
H2H_DRAWS = 200               # antithetic: 100 draws + their mirror images
H2H_ROUNDS = 3                # most recent locked finished rounds (keeps the check fast all season)
H2H_SEED = 42
ECE_WARN = 6.0
BINS = [(0.5, 0.6), (0.6, 0.7), (0.7, 0.8), (0.8, 0.9), (0.9, 1.0001)]
WATCH_FROM = 10


def hist_of(p):
    """Completed rounds before this one, from the snapshot's trend: [(points, games), ...]"""
    return [(int(t[1] or 0), int(t[2] or 0)) for t in (p.get("trend") or [])]


def _num(v, d=0.0):
    try:
        x = float(v)
        return x if math.isfinite(x) else d
    except (TypeError, ValueError):
        return d


def _players(snap):
    return (snap or {}).get("players") or []


def _check(name, status, reading, target, note="", **extra):
    return {"name": name, "status": status, "reading": reading, "target": target, "note": note, **extra}


# ---------------------------------------------------------------------------------------------------------------
# 1. Scale drift
def scale_drift(snaps):
    """Real round scale A (exact once a round's scores are in) vs prc.BASE_SCALE."""
    per = []
    for r in sorted(snaps or {}):
        players = _players(snaps[r])
        played = [p for p in players if (p.get("games_played") or 0) > 0 and "price_after" in p]
        if len(played) < 50:
            continue
        if sum(1 for p in played if p["price_after"] != p["price"]) < 0.1 * len(played):
            continue  # Round 1, or a round whose prices haven't moved yet
        a = prc.round_scale([(p["price"], hist_of(p), int(p.get("actual_points") or 0), int(p.get("games_played") or 0))
                             for p in players if "price_after" in p])
        per.append((r, a))
    name = "Price scale"
    target = f"3-round average within ±{SCALE_WARN:.3f} of {prc.BASE_SCALE}"
    if not per:
        return _check(name, "info", "No finished rounds with price changes yet", target, per_round=[], latest=None,
                      rolling=None, delta=None)
    latest = per[-1][1]
    last3 = [a for _, a in per[-3:]]
    rolling = sum(last3) / len(last3)
    delta = rolling - prc.BASE_SCALE
    status = "warn" if abs(delta) >= SCALE_WARN else "ok"
    reading = f"Round {per[-1][0]} {latest:.4f}; last {len(last3)} rounds avg {rolling:.4f} ({delta:+.4f})"
    note = ""
    if status == "warn":
        note = (f"SuperCoach's price scale has averaged {rolling:.4f} over the last {len(last3)} rounds, but we assume "
                f"{prc.BASE_SCALE} before a round is played. Projected price changes are drifting "
                f"{'low' if delta > 0 else 'high'}. Update BASE_SCALE in pricing.js and pricing_model.py to about {rolling:.4f}.")
    return _check(name, status, reading, target, note, per_round=[(r, round(a, 5)) for r, a in per], latest=latest,
                  rolling=rolling, delta=delta)


# ---------------------------------------------------------------------------------------------------------------
# 2. Breakeven vs projected price change (same rules as index.html roundFinish, "data" path)
def expected_price(price, hist, round_score, exp_games, games, scale=prc.BASE_SCALE):
    """pricing.js expectedPrice: each scheduled game played with chance exp_games / games at his per-game projection."""
    g = int(round(_num(games)))
    eg = min(g, _num(exp_games))
    if g <= 0 or eg <= 0:
        return price
    if eg >= g - 1e-9:
        return prc.project(price, hist, round_score, g, scale)
    a, ppg = eg / g, _num(round_score) / eg
    e = 0.0
    for k in range(g + 1):
        e += math.comb(g, k) * a ** k * (1 - a) ** (g - k) * prc.project(price, hist, ppg * k, k, scale)
    return prc.r10k(e)


def expected_price_mid(price, hist, pts=0, gp=0, odds=(), ppg=0, scale=prc.BASE_SCALE):
    """pricing.js expectedPriceMid: `pts` banked over `gp` games, each remaining game i played with chance odds[i]
    at `ppg` points; SuperCoach's formula applied to every whole-number outcome, weighted by its chance."""
    base_pts, base_gp, rate = _num(pts), max(0, int(round(_num(gp)))), max(0.0, _num(ppg))
    dp = [1.0]
    for c in odds or ():
        c = max(0.0, min(1.0, _num(c)))
        nxt = [0.0] * (len(dp) + 1)
        for k, v in enumerate(dp):
            nxt[k] += v * (1 - c)
            nxt[k + 1] += v * c
        dp = nxt
    e = sum(v * prc.project(price, hist, base_pts + rate * k, base_gp + k, scale) for k, v in enumerate(dp) if v > 0)
    return prc.r10k(e)


def _is_out(p):
    off = str(p.get("injury_official") or "").lower()
    if off:
        return off == "out"
    return str(p.get("injury_status") or "").lower().startswith("out")


def round_finish(p):
    """Python twin of index.html roundFinish for a saved player row (SCHOOPS projections, no live ESPN).
    Returns None for rows the site shows no breakeven for, else {be, dist, price_change, ...}."""
    if p.get("proj_v2") is None:
        return None
    price = int(_num(p.get("price")))
    hist = hist_of(p)
    sched = int(_num(p.get("games")))
    sc_proj = _num(p.get("proj"))
    r1, r2 = _num(p.get("r_minus_1")), _num(p.get("r_minus_2"))
    inactive = r1 == 0 and r2 == 0 and sc_proj == 0
    avg5 = _num(p.get("avg5"))
    prev_games = p.get("r_minus_1_games")
    likely_dnp = not inactive and r1 == 0 and r2 == 0 and avg5 <= 0 and not prev_games
    proj = _num(p.get("proj_v2"))
    exp_games = p.get("exp_games")
    if p.get("exp_ppg") is not None:
        ppg = max(0.0, _num(p.get("exp_ppg")))
    else:
        ppg = max(0.0, proj / max(1.0, _num(exp_games, sched) or sched)) if sched > 0 else 0.0
    avail = p.get("avail")
    if avail is not None:
        base_avail = max(0.0, min(1.0, _num(avail)))
    elif sched > 0 and exp_games is not None:
        base_avail = max(0.0, min(1.0, _num(exp_games) / sched))
    else:
        base_avail = 0.92

    def odds_for(count):
        saved = p.get("game_odds")
        if isinstance(saved, list):
            return [max(0.0, min(1.0, _num(x[1] if isinstance(x, (list, tuple)) else x))) for x in saved]
        eg = _num(exp_games, sched) if exp_games is not None else sched
        c = 0.0 if (_is_out(p) and eg <= 0.05) else base_avail
        return [c] * max(0, count)

    prog = p.get("progress") if isinstance(p.get("progress"), dict) else None
    if prog is not None:
        legacy = False
        pts, gp, done, left = _num(prog.get("pts")), int(_num(prog.get("gp"))), int(_num(prog.get("done"))), int(_num(prog.get("left")))
        odds = odds_for(left)
        all_done = left == 0
        if done == 0 and gp == 0:
            eg = _num(exp_games, sched) if exp_games is not None else sched
            new_price = price if inactive else (
                expected_price_mid(price, hist, 0, 0, odds, ppg) if odds else expected_price(price, hist, proj if eg else 0, eg, sched))
        else:
            new_price = price if inactive else expected_price_mid(price, hist, pts, gp, odds, ppg)
    else:
        legacy = True
        pts, gp, left, all_done = 0.0, 0, sched, False
        eg = _num(exp_games, sched) if exp_games is not None else sched
        new_price = price if inactive else expected_price(price, hist, proj if eg else 0, eg, sched)
        odds = odds_for(sched)

    likely_left = sum(1 for c in odds if c >= 0.5)
    active_left = sum(1 for c in odds if c > 0.01)
    likely_games, active_games = gp + likely_left, gp + active_left
    be = None
    if not inactive:
        if legacy:
            be = prc.breakeven(price, hist, sched)
        else:
            be_games = likely_games if likely_games > 0 else (active_games if active_games > 0 else (0 if all_done else gp + left))
            be = prc.breakeven(price, hist, be_games)
    if be is None or (not legacy and active_games == 0):
        dist = None
    elif not legacy and likely_games > 0:
        dist = round((pts + likely_left * ppg) - be)
    else:
        dist = round(proj - be)
    return {"be": be, "dist": dist, "price_change": new_price - price, "new_price": new_price, "inactive": inactive,
            "likely_dnp": likely_dnp, "likely_games": likely_games, "active_games": active_games, "ppg": ppg}


def be_contradictions(live_data):
    """Share of active players whose breakeven gap and projected price change point opposite ways."""
    name = "Breakeven vs price change"
    target = f"under {BE_WARN_RATE:.0%} disagree"
    eligible, bad = 0, []
    for p in _players(live_data):
        if _num(p.get("games")) <= 0 or p.get("proj_v2") is None or _num(p.get("price")) <= FLOOR_BAND:
            continue
        rf = round_finish(p)
        if not rf or rf["inactive"] or rf["likely_dnp"] or rf["active_games"] == 0 or rf["dist"] is None:
            continue
        eligible += 1
        d, chg = rf["dist"], rf["price_change"]
        if abs(d) >= 5 and abs(chg) >= 30000 and (d > 0) != (chg > 0):
            bad.append((p.get("name") or p.get("id"), d, chg))
    rate = len(bad) / eligible if eligible else 0.0
    bad.sort(key=lambda x: -abs(x[1]))
    samples = [n for n, _, _ in bad[:5]]
    if not eligible:
        return _check(name, "info", "No active players with projections", target, eligible=0, count=0, rate=0.0, samples=[])
    status = "warn" if rate > BE_WARN_RATE else "ok"
    reading = f"{len(bad)} of {eligible} players ({rate:.1%})" + (f", e.g. {', '.join(samples[:3])}" if samples else "")
    note = ""
    if status == "warn":
        note = (f"{len(bad)} players show a breakeven that says their price should go one way while the projected price "
                f"change says the other (e.g. {', '.join(samples)}). The breakeven and price change must use the same "
                "games: check the likely-games rule in index.html roundFinish against pricing.js.")
    return _check(name, status, reading, target, note, eligible=eligible, count=len(bad), rate=rate, samples=samples,
                  examples=[{"name": n, "dist": d, "price_change": c} for n, d, c in bad[:5]])


# ---------------------------------------------------------------------------------------------------------------
# 3. Likely ranges
def range_health(snaps, live_data):
    name = "Likely ranges"
    target = "70-90% inside (aim 80%); 0 ranges over 3x"
    ppg_in = ppg_n = tot_in = tot_n = 0
    per_round = []
    for r in sorted(snaps or {}):
        ri = rn = 0
        for p in _players(snaps[r]):
            lk = p.get("lock") or {}
            gp = int(_num(p.get("games_played")))
            if gp <= 0 or "price_after" not in p or lk.get("ppg_lo") is None or lk.get("ppg_hi") is None:
                continue
            ppg = _num(p.get("actual_points")) / gp
            rn += 1
            ri += _num(lk["ppg_lo"]) <= ppg <= _num(lk["ppg_hi"])
            if lk.get("lo") is not None and lk.get("hi") is not None:
                tot_n += 1
                tot_in += _num(lk["lo"]) <= _num(p.get("actual_points")) <= _num(lk["hi"])
        if rn:
            per_round.append((r, ri / rn, rn))
            ppg_in += ri
            ppg_n += rn
    ppg_cov = ppg_in / ppg_n if ppg_n else None
    tot_cov = tot_in / tot_n if tot_n else None
    absurd = []
    for p in _players(live_data):
        if _num(p.get("games")) <= 0:
            continue
        e = _num(p.get("exp_ppg"))
        if e >= 10 and _num(p.get("ppg_hi")) > 3 * e:
            absurd.append(p.get("name") or p.get("id"))
    bad_cov = ppg_cov is not None and ppg_n >= 50 and not (0.70 <= ppg_cov <= 0.90)
    status = "warn" if absurd or bad_cov else ("info" if ppg_cov is None else "ok")
    parts = []
    if ppg_cov is not None:
        parts.append(f"per game {ppg_cov:.0%} inside ({ppg_n} player-rounds)")
    if tot_cov is not None:
        parts.append(f"round total {tot_cov:.0%}")
    parts.append(f"{len(absurd)} absurd >3x ranges")
    reading = "; ".join(parts) if ppg_cov is not None else "No finished rounds with tip-off ranges yet; " + parts[-1]
    notes = []
    if bad_cov:
        notes.append(f"Only {ppg_cov:.0%} of real per-game scores landed inside our likely range (we aim for ~80%): "
                     f"the ranges are too {'narrow' if ppg_cov < 0.70 else 'wide'}. Refit ppg_range in projection_model.py.")
    if absurd:
        notes.append(f"{len(absurd)} live players have a top-of-range more than 3x their projection "
                     f"(e.g. {', '.join(absurd[:3])}). Check the ppg_range clamp in projection_model.py.")
    return _check(name, status, reading, target, " ".join(notes), ppg_cov=ppg_cov, ppg_n=ppg_n, total_cov=tot_cov,
                  total_n=tot_n, per_round=per_round, absurd_count=len(absurd), absurd_samples=absurd[:5])


# ---------------------------------------------------------------------------------------------------------------
# 4. Official NBA injury report
def _espn_bucket(s):
    s = str(s or "").lower()
    if not s:
        return ""
    if s.startswith("out"):
        return "out"
    if "doubt" in s:
        return "doubtful"
    if "question" in s:
        return "questionable"
    if "probable" in s:
        return "probable"
    if "day" in s:
        return "questionable"  # ESPN's Day-To-Day: treat as "maybe"
    return s


def injury_pdf_health(live_data):
    name = "NBA injury report"
    target = "read, with 90%+ of rows matched"
    off = (live_data or {}).get("injuryOfficial")
    players = _players(live_data)
    flagged = [p for p in players if p.get("injury_official")]
    differ = 0
    for p in flagged:
        o = str(p["injury_official"]).lower()
        e = _espn_bucket(p.get("injury_status"))
        if o == "available":
            differ += bool(e)
        elif o != e:
            differ += 1
    if not isinstance(off, dict) or not off:
        return _check(name, "warn", "Not read in the latest data", target,
                      "The official NBA injury report wasn't read in the latest data sync, so injuries come from ESPN only. "
                      "Check scripts/nba_injury_report.py in the sync log.", rows=0, matched=0, players=len(flagged), differ=differ)
    rows, matched = int(_num(off.get("rows"))), int(_num(off.get("matched")))
    rate = matched / rows if rows else 0.0
    pub = off.get("published") or "?"
    if off.get("error"):
        status, note = "warn", f"The official NBA injury report failed to load ({off['error']}). Injuries are ESPN-only until it's fixed."
    elif rows == 0:
        status, note = "warn", "The official NBA injury report had no rows. Check that scripts/nba_injury_report.py still reads the PDF."
    elif rate < 0.90:
        status, note = "warn", (f"Only {matched} of {rows} rows in the official NBA injury report matched a player. "
                                "Names may have changed format: check the name matching in scripts/nba_injury_report.py.")
    else:
        status, note = "ok", ""
    reading = f"{matched}/{rows} rows matched ({rate:.0%}), published {pub}; {len(flagged)} players flagged, {differ} differ from ESPN"
    return _check(name, status, reading, target, note, rows=rows, matched=matched, match_rate=rate, players=len(flagged),
                  differ=differ, published=pub)


# ---------------------------------------------------------------------------------------------------------------
# 5. H2H "chance you win" calibration
def _sigma(lk):
    lo, hi = lk.get("lo"), lk.get("hi")
    if lo is not None and hi is not None:
        return max(4.0, (_num(hi) - _num(lo)) / RANGE_Z)
    return max(6.0, _num(lk.get("proj")) * 0.22)


def _parse_t(t):
    try:
        dt = datetime.fromisoformat(str(t).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _sc_score(r):
    return (r["pts"] + r["reb"] + r["ast"] + 2 * r["stl"] + 2 * r["blk"] - r["to"]
            - (r["fga"] - r["fgm"]) - (r["fta"] - r["ftm"]))


def _ghost_rows(rows):
    """Empty 0-minute rows for a player with ANOTHER row the same day (traded that day; same rule as score_accuracy.py)."""
    empty = lambda r: not r.get("min") and not any(r.get(k) for k in ("pts", "reb", "ast", "stl", "blk", "to", "fga", "fta"))
    days = {}
    for r in rows:
        if not r.get("dnp"):
            days.setdefault((str(r.get("id")), str(r.get("t"))[:10]), []).append(r)
    return {id(r) for v in days.values() if len(v) > 1 for r in v if empty(r)}


_ESPN_ID = re.compile(r"/full/(\d+)\.png")


def _mid_round(snap, rnd, games):
    """Each player's state halfway through the round (cut at the median tip-off): {id: (has, gp, rem_games)}, or None."""
    fx = ((snap.get("fixtures") or {}).get(str(rnd))) or []
    tips = sorted(t for t in (_parse_t(g.get("t")) for g in fx) if t)
    if len(tips) < 4 or not games:
        return None
    start, end, cut = tips[0], tips[-1], tips[len(tips) // 2]
    if cut == start:
        return None
    team_before = {}
    for g in fx:
        t = _parse_t(g.get("t"))
        if t and t < cut:
            for tm in (g.get("home"), g.get("away")):
                team_before[tm] = team_before.get(tm, 0) + 1
    by_espn = {}
    n_rows = 0
    rows = [r for r in games.get("rows") or [] if (lambda t: t and start <= t <= end)(_parse_t(r.get("t")))]
    ghosts = _ghost_rows(rows)
    for r in rows:
        n_rows += 1
        if _parse_t(r.get("t")) >= cut or r.get("dnp") or id(r) in ghosts:
            continue
        acc = by_espn.setdefault(str(r.get("id")), [0, 0])
        acc[0] += _sc_score(r)
        acc[1] += 1
    if n_rows < 100:
        return None  # box scores for this round weren't saved
    out = {}
    for p in _players(snap):
        m = _ESPN_ID.search(p.get("photo") or "")
        has, gp = by_espn.get(m.group(1), (0, 0)) if m else (0, 0)
        out[p["id"]] = (has, gp, max(0, int(_num(p.get("games"))) - team_before.get(p.get("team"), 0)))
    return out


def _team_scores(cols, starters, cap):
    """Best 9 of 10 starters + captain x2, per draw. cols: {id: [value per draw]}."""
    order = [cap] + [i for i in starters if i != cap]
    lists = [cols[i] for i in order]
    if len(order) == 10:
        return [sum(t) + t[0] - min(t[1:]) for t in zip(*lists)]
    return [sum(t) + t[0] for t in zip(*lists)]


def _actual_score(starters, cap, vice, by_id):
    cap_eff = vice if int(_num(by_id[cap].get("games_played"))) == 0 and vice else cap
    vals = {i: _num(by_id[i].get("actual_points")) for i in starters}
    others = [v for i, v in vals.items() if i != cap_eff]
    drop = min(others) if len(vals) == 10 else 0
    return sum(vals.values()) - drop + vals[cap_eff]


def _calibration(probs):
    """probs: [(p, y)] with y in {0, 0.5, 1}. Folded around 50% into BINS. Returns (ece_pts, brier, bins)."""
    if not probs:
        return None, None, []
    brier = sum((p - y) ** 2 for p, y in probs) / len(probs)
    folded = [(p, y) if p >= 0.5 else (1 - p, 1 - y) for p, y in probs]
    bins, ece = [], 0.0
    for lo, hi in BINS:
        b = [(p, y) for p, y in folded if lo <= p < hi]
        if not b:
            continue
        mp, my = sum(p for p, _ in b) / len(b), sum(y for _, y in b) / len(b)
        bins.append({"bin": f"{lo * 100:.0f}-{min(hi, 1) * 100:.0f}%", "n": len(b), "said": mp, "won": my})
        ece += len(b) / len(folded) * abs(mp - my)
    return ece * 100, brier, bins


def h2h_round(snap, rnd, games=None, pairs=H2H_PAIRS, draws=H2H_DRAWS, seed=H2H_SEED):
    """Simulated H2H matchups for one finished round with tip-off locks: [(p_pre, y)], [(p_mid, y)]."""
    pool = [p for p in _players(snap) if (p.get("lock") or {}).get("proj") is not None and "actual_points" in p]
    if len(pool) < 30:
        return [], []
    by_id = {p["id"]: p for p in pool}
    rng = random.Random(seed * 1000 + int(rnd))
    weights = [max(0.2, _num(p.get("owned"))) for p in pool]

    def squad():
        chosen, w = [], list(weights)
        idx = list(range(len(pool)))
        for _ in range(15):
            k = rng.choices(range(len(idx)), weights=w)[0]
            chosen.append(pool[idx.pop(k)])
            w.pop(k)
        st = sorted(chosen, key=lambda p: -_num(p["lock"]["proj"]))[:10]
        return [p["id"] for p in st], st[0]["id"], st[1]["id"]

    teams = [(squad(), squad()) for _ in range(pairs)]
    used = sorted({i for a, b in teams for i in a[0] + b[0]})
    half = draws // 2
    z = {}
    for i in used:
        zs = [rng.gauss(0, 1) for _ in range(half)]
        z[i] = zs + [-v for v in zs]

    def columns(state):
        cols = {}
        for i in used:
            lk = by_id[i]["lock"]
            proj, sd = max(0.0, _num(lk.get("proj"))), _sigma(lk)
            has = 0.0
            if state is not None:
                has, gp, rem = state.get(i, (0, 0, 0))
                games_n = max(1, int(_num(by_id[i].get("games"))))
                avail = min(1.0, _num(lk.get("exp_games"), games_n) / games_n)
                ppg = _num(lk.get("exp_ppg")) if lk.get("exp_ppg") is not None else proj / max(1.0, _num(lk.get("exp_games"), games_n))
                rem_exp = rem * avail
                proj = max(0.0, rem_exp * ppg)
                sd = sd * min(1.0, rem_exp / max(1.0, gp + rem_exp))  # linear spread shrink (rivals.js playerOutlook)
            if proj > 0 and sd > 0:
                cols[i] = [has + max(-5.0, proj + sd * v) for v in z[i]]
            else:
                cols[i] = [has + proj] * draws
        return cols

    def chances(cols):
        out = []
        for (sa, ca, va), (sb, cb, vb) in teams:
            capa = ca if _num(by_id[ca]["lock"].get("proj")) > 0 else va
            capb = cb if _num(by_id[cb]["lock"].get("proj")) > 0 else vb
            a, b = _team_scores(cols, sa, capa), _team_scores(cols, sb, capb)
            p = sum(1.0 if x > y + 1e-9 else (0.5 if abs(x - y) <= 1e-9 else 0.0) for x, y in zip(a, b)) / draws
            ra, rb = _actual_score(sa, ca, va, by_id), _actual_score(sb, cb, vb, by_id)
            out.append((p, 1.0 if ra > rb else (0.5 if ra == rb else 0.0)))
        return out

    pre = chances(columns(None))
    state = _mid_round(snap, rnd, games) if games else None
    mid = chances(columns(state)) if state else []
    return pre, mid


def h2h_calibration(snaps, games=None, rounds=H2H_ROUNDS):
    name = "H2H chance you win"
    target = f"calibration error under {ECE_WARN:.0f} pts (200+ matchups)"
    locked = [r for r in sorted(snaps or {})
              if sum(1 for p in _players(snaps[r]) if (p.get("lock") or {}).get("proj") is not None
                     and (p.get("games_played") or 0) > 0) >= 50][-rounds:]
    if not locked:
        return _check(name, "info", "No finished rounds with tip-off locks yet", target, rounds=[], pre=None, mid=None)
    pre, mid = [], []
    for r in locked:
        a, b = h2h_round(snaps[r], r, games)
        pre += a
        mid += b
    ece_pre, brier_pre, bins_pre = _calibration(pre)
    ece_mid, brier_mid, bins_mid = _calibration(mid)
    rl = ", ".join(f"R{r}" for r in locked)
    reading = f"before the round {ece_pre:.1f} pts off (Brier {brier_pre:.3f}, {len(pre)} matchups)"
    if mid:
        reading += f"; mid-round {ece_mid:.1f} pts off ({len(mid)})"
    reading += f" [{rl}]"
    worst = [(lbl, e, n) for lbl, e, n in (("before the round", ece_pre, len(pre)), ("mid-round", ece_mid, len(mid)))
             if e is not None and n >= 200 and e > ECE_WARN]
    status = "warn" if worst else "ok"
    note = ""
    if worst:
        lbl, e, _ = worst[0]
        bins = bins_pre if lbl == "before the round" else bins_mid
        b = max(bins, key=lambda x: x["n"] * abs(x["said"] - x["won"]))
        note = (f"H2H 'chance you win' {lbl} is {e:.1f} pts off: when it said about {b['said']:.0%}, those teams won "
                f"{b['won']:.0%} ({b['n']} matchups; simulated teams on tip-off ranges). ")
        if lbl == "mid-round" and b["said"] > b["won"]:
            note += ("Mid-round it is too sure of itself: the spread may be shrinking too fast as games are played. "
                     "Test shrinking it by the square root of games left (rivals.js playerOutlook) in the H2H audit.")
        else:
            note += "Re-check the projection spreads used by rivals.js winChance."
    return _check(name, status, reading, target, note, rounds=locked,
                  pre={"ece": ece_pre, "brier": brier_pre, "n": len(pre), "bins": bins_pre},
                  mid={"ece": ece_mid, "brier": brier_mid, "n": len(mid), "bins": bins_mid} if mid else None)


# ---------------------------------------------------------------------------------------------------------------
# 6. Exact pricing watch (Trade Advisor: exact formula vs the old one, written by scripts/exact_pricing_watch.mjs)
def exact_pricing_watch(live_round, lab_dir=None):
    name = "Exact pricing watch"
    target = "2 rounds in a row better on goal and Balanced"
    data = None
    if lab_dir and os.path.isdir(lab_dir):
        try:
            with open(os.path.join(lab_dir, "exact_pricing_watch.json"), encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = None
    rounds = {}
    for k, v in ((data or {}).get("rounds") or {}).items():
        try:
            rounds[int(k)] = v if isinstance(v, dict) else {}
        except (TypeError, ValueError):
            continue
    if not rounds:
        if int(live_round or 0) < WATCH_FROM:
            reading = ("Waiting for Round 10+ (expected crossover around Rounds 12–14; early-season test R2–6 "
                       "favoured legacy by 1.37 pts).")
        else:
            reading = "No watch results recorded yet (scripts/exact_pricing_watch.mjs writes them each round)."
        return _check(name, "watching", reading, target, rounds={}, latest=None)
    keys = sorted(rounds)
    def _fmt_round(r):
        row = rounds[r]
        se = _num(row.get("se"), -1.0)
        se_txt = f" ±{se:.2f}" if se >= 0 else ""
        return f"R{r} goal {_num(row.get('goal_delta')):+.2f}{se_txt}, Balanced {_num(row.get('balanced_delta')):+.2f}"
    fmt = "; ".join(_fmt_round(r) for r in keys[-3:])
    good = lambda r: _num(rounds[r].get("goal_delta")) > 0 and _num(rounds[r].get("balanced_delta")) > 0
    ready = len(keys) >= 2 and keys[-1] == keys[-2] + 1 and good(keys[-1]) and good(keys[-2])
    if ready:
        return _check(name, "action", "READY FOR FULL GATE: exact pricing beat legacy in 2 consecutive rounds — "
                      "run full advisor_lab gate to switch", target,
                      f"The exact price formula beat the old one in Rounds {keys[-2]} and {keys[-1]} ({fmt}). Run the "
                      "full advisor lab gate (node scripts/advisor_lab.mjs --query \"advprice=exact\") before switching "
                      "the Trade Advisor over.", rounds=rounds, latest=keys[-1])
    return _check(name, "watching", fmt, target, rounds=rounds, latest=keys[-1])


# ---------------------------------------------------------------------------------------------------------------
# 7. Player props watch (props live since 4 Dec 2026, props_live.py)
def props_watch(snaps):
    """Every finished round saved with props: did the tip-off projection WITH props (lock.proj) miss the real round
    score by less than the same projection with them taken out (lock.proj - lock.props_adj)? Players with props only.
    Action if props did worse overall (3+ rounds) or 3 rounds in a row -> consider switching them off."""
    per = []
    for r in sorted(snaps):
        rows = []
        for p in _players(snaps[r]):
            lk = p.get("lock") if isinstance(p.get("lock"), dict) else None
            if not lk or lk.get("proj") is None or not lk.get("props_adj"):
                continue
            act = _num(p.get("actual_points"))
            withp = _num(lk["proj"])
            rows.append((abs(withp - act), abs(withp - _num(lk["props_adj"]) - act)))
        if rows:
            per.append((r, len(rows), sum(a for a, _ in rows) / len(rows), sum(b for _, b in rows) / len(rows)))
    name, target = "Player props", "props miss less than no props; action if worse overall (3+ rounds) or 3 rounds in a row"
    if not per:
        return _check(name, "info", "no finished round saved with props yet (first: Round 8)", target)
    gain = [b - a for _, _, a, b in per]   # + = props missed by less
    total = sum(g * n for g, (_, n, _, _) in zip(gain, per)) / sum(n for _, n, _, _ in per)
    reading = (f"{len(per)} round(s); props cut the miss by {total:+.2f} pts a player overall; "
               + ", ".join(f"R{r} {a:.1f} vs {b:.1f} ({n} players)" for r, n, a, b in per[-3:]))
    if (len(per) >= 3 and total < 0) or (len(per) >= 3 and all(g < 0 for g in gain[-3:])):
        return _check(name, "action", reading, target, "Player props are making projections worse: consider switching them off (SCHOOPS_NO_PROPS=1 in weekly-sync, or PROPS_W).", rounds=per)
    if gain[-1] < 0:
        return _check(name, "warn", reading, target, f"Round {per[-1][0]}: projections with props missed by more than without. One round can be noise; watch next round.", rounds=per)
    return _check(name, "ok", reading, target, rounds=per)


# ---------------------------------------------------------------------------------------------------------------
def _load_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def load_finished(root=ROOT, live_round=None):
    """{round: snapshot} for finished rounds (before the live round) in history/."""
    hdir = os.path.join(root, "history")
    out = {}
    if not os.path.isdir(hdir):
        return out
    for fn in os.listdir(hdir):
        m = re.fullmatch(r"round_(\d+)\.json", fn)
        if m and (live_round is None or int(m.group(1)) < live_round):
            d = _load_json(os.path.join(hdir, fn))
            if d:
                out[int(m.group(1))] = d
    return out


def run_all(root=ROOT, snaps=None, live_data=None, lab_dir=None, games=None):
    if live_data is None:
        live_data = _load_json(os.path.join(root, "supercoach_data.json")) or {}
    live_round = int(_num(live_data.get("round")))
    if snaps is None:
        snaps = load_finished(root, live_round or None)
    if lab_dir is None:
        lab_dir = os.environ.get("SCHOOPS_LAB_DIR") or os.path.join(root, ".private", "lab")
    if games is None:
        games = _load_json(os.path.join(root, "data", "games.json"))
    res = {
        "round": live_round,
        "scale_drift": scale_drift(snaps),
        "be_contradictions": be_contradictions(live_data),
        "range_health": range_health(snaps, live_data),
        "injury_pdf_health": injury_pdf_health(live_data),
        "h2h_calibration": h2h_calibration(snaps, games),
        "exact_pricing_watch": exact_pricing_watch(live_round, lab_dir),
        "props_watch": props_watch(snaps),
    }
    res["alerts"] = [c["note"] or c["reading"] for k, c in res.items() if isinstance(c, dict) and c.get("status") in ("warn", "action")]
    return res


ORDER = ("scale_drift", "be_contradictions", "range_health", "injury_pdf_health", "h2h_calibration", "exact_pricing_watch",
         "props_watch")
LABEL = {"ok": "✅ OK", "warn": "⚠️ Check", "action": "🚦 Action", "watching": "👀 Watching", "info": "ℹ️ No data yet"}


def render_health_markdown(results):
    cell = lambda s: str(s).replace("|", "/").replace("\n", " ")
    lines = ["## Weekly health check", "",
             "Seven quick checks that the numbers on the site are still honest. Worked out from the saved data each sync.", "",
             "| Check | Status | Current reading | Target / trigger |", "|---|---|---|---|"]
    checks = [results[k] for k in ORDER if isinstance(results.get(k), dict)]
    for c in checks:
        lines.append(f"| {cell(c['name'])} | {LABEL.get(c['status'], c['status'])} | {cell(c['reading'])} | {cell(c['target'])} |")
    lines.append("")
    todo = [c for c in checks if c["status"] in ("warn", "action")]
    if todo:
        lines += ["**Action needed**", ""]
        lines += [f"- **{c['name']}:** {c['note'] or c['reading']}" for c in todo]
    else:
        lines.append("All systems healthy — nothing needs fixing this week.")
    lines.append("")
    return lines


if __name__ == "__main__":
    import time
    t0 = time.perf_counter()
    out = run_all()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    print("\n".join(render_health_markdown(out)))
    print(f"_(took {time.perf_counter() - t0:.2f} s)_")
