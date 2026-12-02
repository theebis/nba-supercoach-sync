#!/usr/bin/env python3
"""
SCHOOPS projection model (v2): projected round score = expected points-per-game x expected games.

expected ppg  = a blend of
  - recent form: exponentially weighted points-per-game over finished rounds (recent rounds count more)
  - price-implied ppg: price / magic number (the market's long-run rating, includes last season)
  with recent form trusted more the more games it's based on (shrinkage: n / (n + k)).
  (SuperCoach's own projection is no longer an input: w_sc = 0 since 2 Dec 2026. Its real pre-round number only
  exists from Round 5, and the fitted weight leaned on rounds where it still leaked post-round numbers. Old params
  files with a w_sc still work in project().)
expected games = scheduled games x availability, where availability is the player's smoothed share of
  scheduled games actually played so far; for the live round the ESPN injury report overrides it
  (Out for the round -> 0, Day-To-Day -> one game fewer).
range (likely, middle 80%: 1 in 10 above, 1 in 10 below) = projection x empirical quantiles of actual/projected from the backtest.
per-game range "if he plays" = expected ppg x exp(+-z x sd), where the spread of a g-game average follows
  sd^2 = tau^2 + s^2 / g (model error that doesn't average out + game-to-game noise that does), per scoring band,
  scaled by the player's own consistency; z is calibrated so the range holds ~80% of real per-game averages.

Run directly to fit + backtest:  python projection_model.py   (writes model/projection_params.json + prints report)
The scraper imports project_player() to add proj_v2 / proj_lo / proj_hi / exp_games to the live data.
Every backtest prediction only uses information from BEFORE that round.
"""
import math
import itertools
import json
import os
import statistics as st

ROOT = os.path.dirname(os.path.abspath(__file__))
HISTORY = os.path.join(ROOT, "history")
PARAMS_FILE = os.path.join(ROOT, "model", "projection_params.json")
MAGIC = 712000
SC_GAMES = 3          # SuperCoach's projection behaves like a ~3-game number whatever the schedule (see project())

# Un-tuned prior: used before there are enough finished rounds to fit (walk-forward replays of Rounds 2-3) and when
# the params file can't be read
PRIOR_PARAMS = {"decay": 0.7, "k": 4.0, "w_sc": 0.0, "avail_prior": 0.85, "avail_strength": 3.0}
DEFAULT_PARAMS = dict(PRIOR_PARAMS, range_q=[[0, 0.62, 1.30]])


def load_history():
    """{round: {player_id: player_dict}} for every snapshot on disk."""
    out = {}
    for f in os.listdir(HISTORY):
        if f.startswith("round_") and f.endswith(".json"):
            with open(os.path.join(HISTORY, f), encoding="utf-8") as fh:
                out[int(f[6:-5])] = {p["id"]: p for p in json.load(fh)["players"]}
    return out


def features(pid, rnd, hist):
    """Pre-round information for player pid going into round rnd (only rounds < rnd are used)."""
    past = [hist[r][pid] for r in sorted(hist) if r < rnd and pid in hist[r] and "games_played" in hist[r][pid]]
    return {
        "past": [(p["actual_points"], p["games_played"], p["games"]) for p in past],
    }


def availability(params, past):
    """Smoothed share of scheduled games actually played (before this round). Can exceed 1 only in theory; callers
    clamp it. `past` = [(points, games_played, games_scheduled), ...]."""
    played = sum(gp for _, gp, _ in past)
    sched = sum(gs for _, _, gs in past)
    a0, s0 = params["avail_prior"], params["avail_strength"]
    return (played + a0 * s0) / (sched + s0)


def range_ratios(params, proj):
    """(low, high) multipliers of the likely range for a projection of `proj` points (fitted quantile bands)."""
    lo_r, hi_r = 0.62, 1.30
    for b_lo, q25, q75 in params.get("range_q", DEFAULT_PARAMS["range_q"]):
        if proj >= b_lo:
            lo_r, hi_r = q25, q75
    return lo_r, hi_r


def project(params, price, sc_proj, games_sched, past, injury_status=None, injury_return=None, round_end=None, game_days=None,
            injury_note=None):
    """Returns (projection, expected_games, expected_ppg). `past` = [(points, games_played, games_scheduled), ...] oldest first."""
    if games_sched <= 0:
        return 0.0, 0.0, 0.0
    # recent form (EWMA of per-game averages, weighted by games in each round)
    num = den = 0.0
    n_games = 0
    w = 1.0
    for pts, gp, _ in reversed(past):
        if gp > 0:
            num += w * pts
            den += w * gp
            n_games += gp
        w *= params["decay"]
    form_ppg = num / den if den else None
    price_ppg = price / MAGIC
    # SuperCoach's round projection barely scales with the number of games (measured on real pre-round numbers:
    # actual / SC projection is ~0.8 for 2-game rounds and ~1.2 for 4-game rounds), so it isn't "per game x games".
    # sc_alpha (fitted) says how much it scales: 1 = fully per game, 0 = always a SC_GAMES-game number.
    alpha = params.get("sc_alpha", 1.0)
    sc_ppg = (sc_proj / (games_sched ** alpha * SC_GAMES ** (1 - alpha))) if sc_proj and sc_proj > 0 else None

    trust = n_games / (n_games + params["k"]) if form_ppg is not None else 0.0
    base = trust * form_ppg + (1 - trust) * price_ppg if form_ppg is not None else price_ppg
    w_sc = params.get("w_sc", 0.0)   # 0 since 2 Dec 2026; older params files may still carry a weight
    ppg = (1 - w_sc) * base + w_sc * sc_ppg if (sc_ppg is not None and w_sc) else base

    avail = availability(params, past)
    exp_games = games_sched * min(1.0, avail)

    status = str(injury_status or "").lower()
    if status.startswith("out"):
        if injury_return and game_days:
            # His team's games on or after his expected return (ESPN's date; a game on that date counts). "Out" means
            # out for his next game, so the round's first game never counts, even when the return date has passed
            # (Cade Cunningham, 1 Dec: still Out with a 30 Nov date)
            left = sum(1 for d in game_days[1:] if d >= injury_return)
            exp_games = min(exp_games, left * min(1.0, avail))
        else:
            exp_games = 0.0 if (not injury_return or not round_end or injury_return > round_end) else max(0.0, exp_games - 1.5)
    elif "day" in status:
        # Day-To-Day: one game fewer, unless the note says he's playing ("clear") or is about a game already played
        # ("past", e.g. "ruled out for Sunday's game" read on Tuesday): then a small leftover risk
        # (probable for his next game: ~1 in 10 sit). Questionable / doubtful / unclear wording keep the full game until
        # the tip-off locks show how often they really sit (Round 6: 14 Day-To-Day players missed 1.5 games each)
        miss = {"clear": 0.0, "past": 0.25, "probable": 0.1}.get(injury_note, 1.0)
        exp_games = max(0.0, exp_games - miss)
    return ppg * exp_games, exp_games, ppg


def backtest_rows(hist, rounds):
    rows = []
    for r in rounds:
        for pid, p in hist[r].items():
            if p.get("games", 0) <= 0 or "actual_points" not in p:
                continue
            f = features(pid, r, hist)
            # Who counts as a regular: only what was known BEFORE the round (played in one of the last two rounds),
            # the same rule every round. Before 1 Dec 2026 this used the snapshot's `proj` > 0, which is re-saved after
            # the round (Gemini audit: a leak in which rows were tested).
            if not any(gp > 0 for _, gp, _ in f["past"][-2:]):
                continue
            rows.append({"r": r, "price": p["price"], "sc": sc_pre(p), "g": p["games"], "past": f["past"], "actual": p["actual_points"],
                         "gp": int(p.get("games_played") or 0)})
    return rows


def sc_pre(p):
    """SuperCoach's projection for THIS round as it stood before the round (None when we don't have it).
    A finished round's snapshot is rebuilt from SuperCoach after the round, and by then its `proj` field holds a
    later projection (usually next round's, made after these games): using it would leak the result into the fit.
    Real pre-round numbers: `sc_pre` (backfilled from data saved during the round) or the tip-off lock's sc_proj."""
    if p.get("sc_pre") is not None:
        return p["sc_pre"]
    lock = p.get("lock")
    if isinstance(lock, dict) and lock.get("sc_proj") is not None:
        return lock["sc_proj"]
    return None


def mae(params, rows):
    return st.mean(abs(project(params, x["price"], x["sc"], x["g"], x["past"])[0] - x["actual"]) for x in rows)


GRID = {
    "decay": [0.5, 0.7, 0.85, 1.0],
    "k": [2.0, 4.0, 6.0, 12.0, 24.0],
    "avail_prior": [0.8, 0.9],
    "avail_strength": [2.0, 4.0, 8.0],
}


def fit(rows):
    best, best_err = None, None
    keys = list(GRID)
    for combo in itertools.product(*(GRID[k] for k in keys)):
        params = dict(zip(keys, combo), w_sc=0.0)
        err = mae(params, rows)
        if best_err is None or err < best_err:
            best, best_err = params, err
    return best, best_err


RANGE_LO_Q, RANGE_HI_Q = 0.10, 0.90   # likely range = middle 80% of outcomes


def range_quantiles(params, rows):
    """Middle-80% ratios of actual/projected, by projection size bucket."""
    buckets = [(0, 40), (40, 80), (80, 10_000)]
    out = []
    for lo, hi in buckets:
        ratios = sorted(x["actual"] / p for x in rows for p in [project(params, x["price"], x["sc"], x["g"], x["past"])[0]] if lo <= p < hi and p > 5)
        if len(ratios) >= 30:
            q = lambda f: ratios[int(f * (len(ratios) - 1))]
            out.append([lo, round(q(RANGE_LO_Q), 3), round(q(RANGE_HI_Q), 3)])
    return out or DEFAULT_PARAMS["range_q"]


# Per-game range "if he plays": middle 80% of his per-game average this round. The spread of a g-game average is
# sd^2 = tau^2 + s^2 / g per scoring band (tau = how far the expected ppg itself is off, which more games don't fix;
# s = one game's swing, which averages out over g games), scaled by the player's own consistency (blended with the
# league's, more weight on his own as his history grows), times a multiplier z calibrated on finished rounds so the
# range holds ~80%. Before 2 Dec 2026 one pooled spread (biased population sd) served every game count, so 1-2 game
# averages fell outside far more often than 4-game ones.
PPG_Z = 1.2816          # middle 80% of a normal; the fitted ppg_z replaces it
PPG_OWN_K = 3.0         # rounds of league-wide spread blended in
PPG_TARGET = 0.80
PPG_BUCKETS = [0, 15, 25]   # per-game scoring bands: low scorers swing far more (relatively) than stars


def _ppg_devs(params, rows):
    """(band, games played, log(actual ppg / projected ppg)) for every row where he played and scored > 0."""
    out = []
    for x in rows:
        if x.get("gp", 0) > 0 and x["actual"] > 0:
            ppg = project(params, x["price"], x["sc"], x["g"], x["past"])[2]
            if ppg > 0:
                out.append((max(v for v in PPG_BUCKETS if ppg >= v), x["gp"], math.log((x["actual"] / x["gp"]) / ppg)))
    return out


def ppg_log_sd(params, rows):
    """League spread table per scoring band: [[from_ppg, tau2, s2], ...], var(log ratio | g games) = tau2 + s2 / g.
    Least squares of the squared deviation on 1/g (both parts kept >= 0); a thin band borrows the pooled fit."""
    devs = _ppg_devs(params, rows)

    def fit_var(items):
        if len(items) < 20:
            return None
        xs = [1.0 / g for _, g, _ in items]
        ys = [d * d for _, _, d in items]
        n = len(items)
        mx, my = sum(xs) / n, sum(ys) / n
        sxx = sum((x - mx) ** 2 for x in xs)
        b = max(0.0, sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx) if sxx > 1e-12 else 0.0
        a = my - b * mx
        if a < 0:  # all of it is game-to-game noise
            a, b = 0.0, my / mx
        return round(a, 4), round(b, 4)

    pooled = fit_var(devs) or (0.1, 0.2)
    return [[band] + list(fit_var([d for d in devs if d[0] == band]) or pooled) for band in PPG_BUCKETS]


def band_var(table, ppg, games=3):
    """League variance (log scale) of a `games`-game per-game average. Also reads the old tables ([[from, sd]] or one
    number), which had no game-count term."""
    if isinstance(table, (int, float)):
        return float(table) ** 2
    row = table[0]
    for r in table:
        if ppg >= r[0]:
            row = r
    if len(row) == 2:
        return row[1] ** 2
    return row[1] + row[2] / max(1.0, float(games))


def band_sd(table, ppg, games=3):
    return math.sqrt(band_var(table, ppg, games))


def _own_factor(ppg, past, table):
    """How much more (or less) his per-game average swings than the league's: the unbiased variance of his own log
    deviations, each scaled by the league variance for that round's game count, blended with 1 (= league) using
    PPG_OWN_K rounds of prior."""
    own = [(math.log((pts / gp) / ppg), gp) for pts, gp, _ in past if gp > 0 and pts > 0]
    n = len(own)
    if n < 2:
        return 1.0
    mean = sum(d for d, _ in own) / n
    ratio = sum((d - mean) ** 2 / max(1e-6, band_var(table, ppg, gp)) for d, gp in own) / (n - 1)
    return (n * ratio + PPG_OWN_K) / (n + PPG_OWN_K)


def z_for(z, games):
    """The multiplier for a `games`-game average: the fitted table ({"1": z1, ... "4": z4}), one number, or the default."""
    if isinstance(z, dict):
        return float(z.get(str(min(4, max(1, int(round(games))))), PPG_Z))
    return PPG_Z if z is None else float(z)


def ppg_range(ppg, past, league_table, games=3, z=None):
    """(low, high) per-game average he usually lands in over `games` games when he plays."""
    if ppg <= 0:
        return 0.0, 0.0
    z = z_for(z, games)
    sd = math.sqrt(_own_factor(ppg, past, league_table) * band_var(league_table, ppg, games))
    return ppg * math.exp(-z * sd), ppg * math.exp(z * sd)


def _ppg_cases(params, rows, table):
    """(multiplier needed to cover the real per-game average, games played) for every row where he played.
    0 or negative points can't sit inside a range above 0: infinite."""
    out = []
    for x in rows:
        gp = x.get("gp", 0)
        if gp <= 0:
            continue
        ppg = project(params, x["price"], x["sc"], x["g"], x["past"])[2]
        if ppg <= 0:
            continue
        if x["actual"] <= 0:
            out.append((math.inf, gp))
            continue
        sd = math.sqrt(_own_factor(ppg, x["past"], table) * band_var(table, ppg, gp))
        out.append((abs(math.log((x["actual"] / gp) / ppg)) / sd if sd > 0 else math.inf, gp))
    return out


PPG_Z_MAX = 2.5   # ~99% of a normal. 1-game rounds: ~29% score 0 or less (garbage-time cameos), which no range above
                  # 0 can hold, so their 80% isn't reachable; the cap stops the range swallowing everything chasing it


def calibrate_ppg_z(params, rows, table, target=PPG_TARGET):
    """Multiplier per games played ({"1": z1, ..., "4": z4}, 4 = 4+): the smallest that holds `target` of these rows'
    real per-game averages over that many games (a game count with < 30 rows uses the pooled one)."""
    cases = _ppg_cases(params, rows, table)

    def q(needs):
        s = sorted(needs)
        z = s[min(len(s) - 1, int(math.ceil(target * len(s))) - 1)]
        return round(min(z, PPG_Z_MAX), 4)

    if len(cases) < 30:
        return PPG_Z
    pooled = q([z for z, _ in cases])
    out = {}
    for g in (1, 2, 3, 4):
        sub = [z for z, gp in cases if min(gp, 4) == g]
        out[str(g)] = q(sub) if len(sub) >= 30 else pooled
    return out


def fit_ranges(params, rows):
    """Range fields fitted on `rows` only (walk-forward replays and the honesty checks build them from the past)."""
    table = ppg_log_sd(params, rows)
    return {"range_q": range_quantiles(params, rows), "ppg_sd": table, "ppg_z": calibrate_ppg_z(params, rows, table)}


def load_params():
    try:
        with open(PARAMS_FILE, encoding="utf-8") as f:
            return json.load(f)["params"]
    except Exception:
        return DEFAULT_PARAMS


def project_player(params, live_player, pid, live_round, hist, round_end=None, game_days=None):
    """Projection for the live round, as dict fields to add to the player. game_days = his team's game dates this
    round (Sydney, YYYY-MM-DD), used to count the games left after an injury return date."""
    f = features(pid, live_round, hist)
    proj, eg, ppg = project(params, live_player["price"], live_player.get("proj", 0), live_player.get("games", 0), f["past"],
                            live_player.get("injury_status"), live_player.get("injury_return"), round_end, game_days,
                            live_player.get("injury_note"))
    lo_r, hi_r = range_ratios(params, proj)
    # Over the games he's expected to play (at least one: the range is "if he plays")
    g_lo, g_hi = ppg_range(ppg, f["past"], params.get("ppg_sd", 0.45), max(1, round(eg)), params.get("ppg_z"))
    return {"proj_v2": round(proj), "proj_lo": round(proj * lo_r), "proj_hi": round(proj * hi_r),
            "exp_games": round(eg, 1), "exp_ppg": round(ppg, 1), "ppg_lo": round(g_lo), "ppg_hi": round(g_hi),
            # chance he plays any one game, before injuries (the site uses it for future rounds; the scraper's
            # apply_round_progress uses it for this round's games still to come)
            "avail": round(max(0.0, min(1.0, availability(params, f["past"]))), 4)}


def train(hist, live_round, verbose=True):
    """Fit on every finished round (R2+), with a leave-one-round-out honesty check. Saves the params file."""
    done = sorted(r for r in hist if 2 <= r < live_round)   # R1 has no form yet
    all_rows = backtest_rows(hist, done)
    if len(done) < 2 or len(all_rows) < 200:
        return None

    # Honest test: for each round, fit on the OTHER rounds and score this one
    cv = []
    for r in done:
        train_rows = [x for x in all_rows if x["r"] != r]
        test = [x for x in all_rows if x["r"] == r]
        params, _ = fit(train_rows)
        sc_rows = [x for x in test if x["sc"] is not None]
        cv.append({"round": r, "n": len(test), "ours_mae": round(mae(params, test), 2),
                   # SuperCoach compared only where we have its real pre-round projection
                   "sc_n": len(sc_rows),
                   "ours_mae_sc_rows": round(mae(params, sc_rows), 2) if sc_rows else None,
                   "sc_mae": round(st.mean(abs(x["sc"] - x["actual"]) for x in sc_rows), 2) if sc_rows else None})
    if verbose:
        print("Round-by-round (fitted without the round being tested):")
        for c in cv:
            vs = (f"  (on the {c['sc_n']} with SuperCoach's pre-round projection: ours {c['ours_mae_sc_rows']:.1f}, SuperCoach {c['sc_mae']:.1f})"
                  if c["sc_mae"] is not None else "  (no pre-round SuperCoach projection saved)")
            print(f"  R{c['round']}: n={c['n']}  ours {c['ours_mae']:.1f}{vs}")
    return _finish(all_rows, done, cv, verbose)


def maybe_refit(hist, live_round):
    """Refit only when a newly finished round isn't in the saved model yet (the model learns each round)."""
    done = sorted(r for r in hist if 2 <= r < live_round)
    try:
        with open(PARAMS_FILE, encoding="utf-8") as f:
            saved = json.load(f)
        if saved.get("fit_rounds") == done:
            return saved["params"]
    except Exception:
        pass
    print(f"Projection model: refitting on rounds {done}...")
    train(hist, live_round, verbose=True)
    return load_params()


def main():
    hist = load_history()
    with open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8") as f:
        live_round = int(json.load(f)["round"])
    train(hist, live_round)


def _finish(all_rows, done, cv, verbose):

    # Final model: fit on everything, then measure range coverage
    params, err = fit(all_rows)
    params["range_q"] = range_quantiles(params, all_rows)

    def inside_range(rq, x):
        p = project(params, x["price"], x["sc"], x["g"], x["past"])[0]
        lo_r, hi_r = rq[0][1], rq[0][2]
        for b_lo, q_lo, q_hi in rq:
            if p >= b_lo:
                lo_r, hi_r = q_lo, q_hi
        return p * lo_r <= x["actual"] <= p * hi_r

    inside = sum(inside_range(params["range_q"], x) for x in all_rows)
    # Honest check: each round's range built only from the OTHER rounds
    held = [inside_range(range_quantiles(params, [y for y in all_rows if y["r"] != r]), x)
            for r in done for x in all_rows if x["r"] == r]
    range_cv = round(sum(held) / len(held), 3) if held else None

    # Per-game range, tested the same honest way (spread and multiplier from the other rounds only), overall and by
    # games played (the old pooled spread held 1-game averages far less often than 4-game ones)
    params["ppg_sd"] = ppg_log_sd(params, all_rows)
    params["ppg_z"] = calibrate_ppg_z(params, all_rows, params["ppg_sd"])
    g_held, by_gp, live_held = [], {}, []
    for r in done:
        train_r = [y for y in all_rows if y["r"] != r]
        tab_r = ppg_log_sd(params, train_r)
        z_r = calibrate_ppg_z(params, train_r, tab_r)
        for need, gp in _ppg_cases(params, [x for x in all_rows if x["r"] == r], tab_r):
            ok = need <= z_for(z_r, gp)
            g_held.append(ok)
            by_gp.setdefault(min(gp, 4), []).append(ok)
        # As the site shows it: built for the games he was EXPECTED to play (what's known before the round)
        for x in all_rows:
            if x["r"] != r or x.get("gp", 0) <= 0:
                continue
            _, eg, ppg = project(params, x["price"], x["sc"], x["g"], x["past"])
            if ppg > 0:
                lo, hi = ppg_range(ppg, x["past"], tab_r, max(1, round(eg)), z_r)
                live_held.append(lo <= x["actual"] / x["gp"] <= hi)
    ppg_cv = round(sum(g_held) / len(g_held), 3) if g_held else None
    ppg_cv_live = round(sum(live_held) / len(live_held), 3) if live_held else None
    ppg_cv_gp = {str(g): {"n": len(v), "coverage": round(sum(v) / len(v), 3)} for g, v in sorted(by_gp.items())}
    os.makedirs(os.path.dirname(PARAMS_FILE), exist_ok=True)
    with open(PARAMS_FILE, "w", encoding="utf-8") as f:
        json.dump({"params": params, "fit_rounds": done, "rows": len(all_rows), "honest_test": cv,
                   "in_sample_mae": round(err, 2), "range_coverage": round(inside / len(all_rows), 3),
                   "range_coverage_cv": range_cv, "range_level": round(RANGE_HI_Q - RANGE_LO_Q, 2),
                   "ppg_range_coverage_cv": ppg_cv, "ppg_range_coverage_cv_by_games": ppg_cv_gp,
                   "ppg_range_coverage_cv_expected_games": ppg_cv_live,
                   "ppg_range_level": PPG_TARGET}, f, indent=2)
    if verbose:
        print(f"Final params: {params}")
        print(f"Likely range holds the actual score {inside / len(all_rows):.0%} of the time ({range_cv:.0%} on rounds it wasn't built from).")
        print(f"Per-game range (if he plays) held {ppg_cv:.1%} on rounds it wasn't built from; by games played: "
              + ", ".join(f"{g} {v['coverage']:.1%} (n={v['n']})" for g, v in ppg_cv_gp.items())
              + f"; built for the games he was expected to play (as the site shows it): {ppg_cv_live:.1%}")
    return params


if __name__ == "__main__":
    main()
