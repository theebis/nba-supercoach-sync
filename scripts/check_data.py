#!/usr/bin/env python3
"""
Sanity checks for the scraped data (supercoach_data.json + history/round_N.json).
Data bugs are silent, so this fails loudly. Run: npm run check:data  (or python scripts/check_data.py)

Checks:
- every file parses, has the right round number and 500+ players with the required fields
- prices are positive whole $10k amounts in a plausible range
- round chaining: a player's price during round N equals his price after round N-1,
  and round N's "last round" score/games equal what he actually did in round N-1
- the live file matches the newest snapshot
- the data never goes backwards: the new file's round can't be lower than the last committed one
  (24 Nov: a sync briefly saved Round 5 again after Round 6 had started, and nothing stopped it)
"""
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REQUIRED = ("id", "name", "team", "pos", "price", "r_minus_1", "r_minus_2", "proj", "games")
CHAINED = ("price_after", "actual_points", "games_played", "r_minus_1_games")

errors, warnings = [], []


def load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return json.load(f)


def check_file(path, data, expect_round=None):
    rnd = data.get("round")
    if expect_round is not None and rnd != expect_round:
        errors.append(f"{path}: round field is {rnd}, expected {expect_round}")
    players = data.get("players") or []
    if len(players) < 500:
        errors.append(f"{path}: only {len(players)} players")
    # Derive max plausible games from fixtures when present (handles irregular/2-week rounds like All-Star)
    max_games = 5
    fx_round = (data.get("fixtures") or {}).get(str(rnd)) or []
    if fx_round:
        team_counts = {}
        for g in fx_round:
            for tm in (g.get("home"), g.get("away")):
                if tm:
                    team_counts[tm] = team_counts.get(tm, 0) + 1
        if team_counts:
            max_games = max(5, max(team_counts.values()))
    ids = set()
    for p in players:
        missing = [k for k in REQUIRED if k not in p]
        if missing:
            errors.append(f"{path}: {p.get('name')} missing {missing}")
            continue
        if p["id"] in ids:
            errors.append(f"{path}: duplicate id {p['id']} ({p['name']})")
        ids.add(p["id"])
        price = p["price"]
        if not isinstance(price, int) or price % 10000 or not (1_000_000 <= price <= 40_000_000):
            errors.append(f"{path}: {p['name']} has odd price {price}")
        # Scores can be slightly negative (missed shots and turnovers subtract points)
        for k in ("r_minus_1", "r_minus_2", "proj"):
            if not isinstance(p[k], int) or not (-50 <= p[k] <= 500):
                errors.append(f"{path}: {p['name']} {k}={p[k]!r}")
        if not isinstance(p["games"], int) or not (0 <= p["games"] <= max_games):
            errors.append(f"{path}: {p['name']} games={p['games']!r}")
    return {p["id"]: p for p in players}


def committed_live():
    """supercoach_data.json as last committed (what's live now), or None outside git."""
    try:
        out = subprocess.run(["git", "show", "HEAD:supercoach_data.json"], cwd=ROOT, capture_output=True, timeout=60)
        return json.loads(out.stdout) if out.returncode == 0 else None
    except Exception:
        return None


def check_not_backwards(live, prev):
    """The live round and the rounds we have snapshots for may only move forward."""
    if not prev:
        return
    old, new = int(prev.get("round") or 0), int(live.get("round") or 0)
    if new < old:
        errors.append(f"data went backwards: new file is Round {new}, the live site has Round {old}")
    lost = sorted(set(prev.get("availableRounds") or []) - set(live.get("availableRounds") or []))
    if lost:
        errors.append(f"snapshots disappeared: rounds {lost}")


def committed_snapshot(r):
    try:
        out = subprocess.run(["git", "show", f"HEAD:history/round_{r}.json"], cwd=ROOT, capture_output=True, timeout=60)
        return json.loads(out.stdout) if out.returncode == 0 else None
    except Exception:
        return None


def common_fields(players):
    counts = {}
    for p in players:
        for k in p:
            counts[k] = counts.get(k, 0) + 1
    return {k for k, n in counts.items() if n >= len(players) / 2}


def check_history_kept(r, new, old):
    """A rebuilt snapshot may update values but must not drop fields most players had (30 Nov: the Round 7
    rollover rebuilt Round 6 and lost the tip-off locks + SCHOOPS projections the scorecard relies on)."""
    if not old or not old.get("players") or not new.get("players"):
        return
    lost = sorted(common_fields(old["players"]) - common_fields(new["players"]))
    lost += sorted(k for k in old if k not in new)
    if lost:
        errors.append(f"history/round_{r}.json lost fields it had before: {lost}")


def main():
    hist_dir = os.path.join(ROOT, "history")
    rounds = sorted(
        int(f[6:-5]) for f in os.listdir(hist_dir) if f.startswith("round_") and f.endswith(".json")
    )
    snaps = {}
    for r in rounds:
        path = f"history/round_{r}.json"
        doc = load(path)
        snaps[r] = (doc, check_file(path, doc, r))
        check_history_kept(r, doc, committed_snapshot(r))

    live = load("supercoach_data.json")
    check_file("supercoach_data.json", live)
    check_not_backwards(live, committed_live())
    newest = rounds[-1]
    if live.get("round") != newest:
        errors.append(f"live round {live.get('round')} != newest snapshot {newest}")
    if live.get("availableRounds") != rounds:
        errors.append(f"availableRounds {live.get('availableRounds')} != snapshot files {rounds}")

    # Round fixtures (tip-off times + teams) feed the Live tracker; the current round must have them.
    # Older data files without the field are allowed (the site falls back to ESPN's own schedule).
    fixtures = live.get("fixtures")
    if fixtures is not None:
        games = fixtures.get(str(live.get("round"))) or []
        if len(games) < 20:
            errors.append(f"fixtures: only {len(games)} games for live round {live.get('round')}")
        teams = {p.get("team") for p in live.get("players", [])}
        for g in games:
            if not g.get("t") or g.get("home") not in teams or g.get("away") not in teams:
                errors.append(f"fixtures: bad game {g}")
                break

    # Round chaining (only for snapshots built with the newer fields)
    for r in rounds[1:]:
        prev_data, prev = snaps[r - 1] if (r - 1) in snaps else (None, None)
        cur_data, cur = snaps[r]
        if not prev:
            continue
        if not all(k in next(iter(prev.values())) for k in CHAINED):
            warnings.append(f"round_{r - 1}.json predates the chained fields; skipping chain check")
            continue
        bad_price = bad_score = bad_games = 0
        examples = []
        for pid, p in cur.items():
            q = prev.get(pid)
            if not q:
                continue
            if p["price"] != q["price_after"]:
                bad_price += 1
                if len(examples) < 3:
                    examples.append(f"{p['name']}: R{r} price {p['price']} vs R{r - 1} after {q['price_after']}")
            if p["r_minus_1"] != q["actual_points"]:
                bad_score += 1
            if p.get("r_minus_1_games") is not None and p["r_minus_1_games"] != q["games_played"]:
                bad_games += 1
        for label, n in (("price", bad_price), ("last-round score", bad_score), ("last-round games", bad_games)):
            if n:
                errors.append(f"R{r - 1}->R{r}: {n} players' {label} does not chain. {'; '.join(examples)}")

    for w in warnings:
        print(f"WARN  {w}")
    if errors:
        print(f"\n{len(errors)} data problem(s):")
        for e in errors[:40]:
            print(f"  - {e}")
        sys.exit(1)
    print(f"Data check passed: live Round {newest}, snapshots {rounds}, {len(live['players'])} players.")


if __name__ == "__main__":
    main()
