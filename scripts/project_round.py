#!/usr/bin/env python3
"""Adds SCHOOPS projections (proj_v2, ranges, expected games) to an OLD data file that was saved before the
model existed, using only rounds before it for form. Used by advisor_backtest.mjs to replay the Trade Advisor
on what our model would have said at the time.  Reads JSON on stdin, writes JSON to stdout.
  python scripts/project_round.py ROUND ROUND_END_YYYY-MM-DD < data.json > data_with_model.json"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import projection_model as pm  # noqa: E402

rnd, round_end = int(sys.argv[1]), sys.argv[2]
data = json.load(sys.stdin)
hist = {r: v for r, v in pm.load_history().items() if r < rnd}
params = pm.load_params()
for p in data["players"]:
    p.update(pm.project_player(params, p, p["id"], rnd, hist, round_end))
data.setdefault("projectionModel", {"version": 2, "roundEnd": round_end, "rangeLevel": params.get("range_level", 0.8)})
json.dump(data, sys.stdout)
