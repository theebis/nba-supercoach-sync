#!/usr/bin/env python3
"""Adds SCHOOPS projections (proj_v2, ranges, expected games) to an OLD data file that was saved before the
model existed, using only rounds before it for form. Used by advisor_backtest.mjs / advisor_lab.mjs to replay the
Trade Advisor on what our model would have said at the time.  Reads JSON on stdin, writes JSON to stdout.
  python scripts/project_round.py ROUND ROUND_END_YYYY-MM-DD [--sc-pre-only] [--walk-forward] [--model-root DIR]
       < data.json > data_with_model.json

--walk-forward: the model's settings are ALSO only from before the round (without it, today's saved settings are
  used, which were fitted on every finished round, this one included: a small leak into the replay). Round N >= 4
  refits on Rounds 2..N-1; Rounds 2-3 have too little to fit, so they use the un-tuned prior settings (ranges from
  Round 2's results for Round 3, defaults for Round 2).
--model-root DIR: use the projection_model.py in DIR, e.g. an older version of the code checked out for an A/B lab
  run, so the baseline is replayed the same honest way. Code from DIR, data from NOW: the round history is always
  this checkout's history/ (DIR's copy is as old as the code, and would miss rounds or older rebuilds).
--history-dir DIR: read the rounds from DIR instead of history/ (a rebuilt past season, scripts/advisor_history.mjs)."""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
args = sys.argv[1:]
model_root = ROOT
if "--model-root" in args:
    model_root = os.path.abspath(args[args.index("--model-root") + 1])
sys.path.insert(0, model_root)
import projection_model as pm  # noqa: E402

# Data from this checkout whichever model code is used (projection_model.HISTORY is read by load_history)
pm.HISTORY = os.path.join(ROOT, "history")
if "--history-dir" in args:
    pm.HISTORY = os.path.abspath(args[args.index("--history-dir") + 1])

rnd, round_end = int(args[0]), args[1]
# --sc-pre-only: the file was RECONSTRUCTED from a round snapshot, whose `proj` is a later SuperCoach projection
# (made after the round). Use SuperCoach only where its real pre-round number is known (sc_pre); otherwise
# project without it, and put our own projection in `proj` so no after-the-round number is left in the file.
sc_pre_only = "--sc-pre-only" in args
walk_forward = "--walk-forward" in args
PRIOR = {"decay": 0.7, "k": 4.0, "w_sc": 0.0, "avail_prior": 0.85, "avail_strength": 3.0}


def ranges_from(params, rows):
    """Range fields from `rows` only. Works with older versions of projection_model too."""
    if hasattr(pm, "fit_ranges"):
        return pm.fit_ranges(params, rows)
    return {"range_q": pm.range_quantiles(params, rows), "ppg_sd": pm.ppg_log_sd(params, rows)}


def walk_forward_params(hist):
    earlier = sorted(r for r in hist if 2 <= r < rnd)
    if rnd >= 4:
        rows = pm.backtest_rows(hist, earlier)
        params, _ = pm.fit(rows)
        params.update(ranges_from(params, rows))
        how = f"refit on Rounds {earlier[0]}-{earlier[-1]} ({len(rows)} rows)"
    else:
        params = dict(PRIOR)
        rows = pm.backtest_rows(hist, earlier) if earlier else []
        if len(rows) >= 100:
            params.update(ranges_from(params, rows))
            how = f"prior settings, ranges from Round {earlier[0]} ({len(rows)} rows)"
        else:
            params["range_q"] = pm.DEFAULT_PARAMS.get("range_q", [[0, 0.62, 1.30]])
            how = "prior settings, default ranges"
    print(f"project_round.py R{rnd} walk-forward ({os.path.relpath(model_root, ROOT) or '.'}): {how}: "
          + json.dumps({k: v for k, v in params.items() if k not in ("range_q", "ppg_sd")}), file=sys.stderr)
    return params


# UTF-8 both ways whatever the console's code page (Windows read accented names as cp1252: "Jokić" came out garbled)
data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
hist = {r: v for r, v in pm.load_history().items() if r < rnd}
params = walk_forward_params(hist) if walk_forward else pm.load_params()
for p in data["players"]:
    if sc_pre_only:
        sc = p.get("sc_pre")
        p["proj"] = sc if sc is not None else 0
    # Optional per-player game dates and a "today" (past-season replays): the same inputs the scraper gives the model
    game_days, today = p.pop("_game_days", None), data.get("_today")
    try:
        p.update(pm.project_player(params, p, p["id"], rnd, hist, round_end, game_days, today))
    except TypeError:   # an older projection_model.py (--model-root) without game_days / today
        p.update(pm.project_player(params, p, p["id"], rnd, hist, round_end))
    if sc_pre_only and p.get("sc_pre") is None:
        p["proj"] = p["proj_v2"]
data.setdefault("projectionModel", {"version": 2, "roundEnd": round_end, "rangeLevel": params.get("range_level", 0.8),
                                    "walkForward": walk_forward})
sys.stdout.buffer.write(json.dumps(data).encode("utf-8"))
