#!/usr/bin/env python3
"""Adds SCHOOPS projections (proj_v2, ranges, expected games) to an OLD data file that was saved before the
model existed, using only rounds before it for form. Used by advisor_backtest.mjs to replay the Trade Advisor
on what our model would have said at the time.  Reads JSON on stdin, writes JSON to stdout.
  python scripts/project_round.py ROUND ROUND_END_YYYY-MM-DD [--sc-pre-only] < data.json > data_with_model.json"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import projection_model as pm  # noqa: E402

rnd, round_end = int(sys.argv[1]), sys.argv[2]
# --sc-pre-only: the file was RECONSTRUCTED from a round snapshot, whose `proj` is a later SuperCoach projection
# (made after the round). Use SuperCoach only where its real pre-round number is known (sc_pre); otherwise
# project without it, and put our own projection in `proj` so no after-the-round number is left in the file.
sc_pre_only = "--sc-pre-only" in sys.argv[3:]
data = json.load(sys.stdin)
hist = {r: v for r, v in pm.load_history().items() if r < rnd}
params = pm.load_params()
for p in data["players"]:
    if sc_pre_only:
        sc = p.get("sc_pre")
        p["proj"] = sc if sc is not None else 0
    p.update(pm.project_player(params, p, p["id"], rnd, hist, round_end))
    if sc_pre_only and p.get("sc_pre") is None:
        p["proj"] = p["proj_v2"]
data.setdefault("projectionModel", {"version": 2, "roundEnd": round_end, "rangeLevel": params.get("range_level", 0.8)})
json.dump(data, sys.stdout)
