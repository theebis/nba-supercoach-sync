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
- live-round projections agree with the games already played (check_live_projections: 6 checks, 3 Dec 2026)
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


def _box_done_by_team(data):
    """{team: finished round games with a box score} from data/games.json + nba_games.json, the scraper's own rule.
    Only used when a file has no `progress` block (made before 3 Dec 2026), so the checks below still bite."""
    try:
        sys.path.insert(0, ROOT)
        import update_supercoach as sc
    except Exception as e:
        warnings.append(f"can't read box scores to count finished games ({e})")
        return None
    rnd = data.get("round")
    fixtures = (data.get("fixtures") or {}).get(str(rnd)) or []
    done = sc.finished_fixtures(data, rnd)
    out = {}
    for i in done:
        for tm in (fixtures[i].get("home"), fixtures[i].get("away")):
            out[tm] = out.get(tm, 0) + 1
    return out


def check_live_projections(path, data, box_done=None):
    """Live-round projections must agree with the games already played (3 Dec 2026: Wembanyama sat Game 1 and was
    projected for 2.8 games with 2 left; Castle scored 35 then went Out and was projected 22; nothing checked it).
    1. games played <= games done <= games, and played <= expected games <= played + games left
    2. team finished all its games: expected games = played, projection = low = high = points so far
    3. projection = points so far + expected ppg x expected games still to come (before his team plays:
       expected ppg x expected games)
    4. low <= projection <= high, 0 <= avail <= 1
    5. Out with no return date: expected games = played
    6. the tip-off lock is a pre-round number: lock proj = lock ppg x lock games, lock games <= games
    Rounding: exp_games has 1 decimal (0.05 x 60 ppg = 3 pts), so the tolerance grows with ppg."""
    found = {}

    def bad(check, p, msg):
        found.setdefault(check, []).append(f"{p.get('name')} ({msg})")

    players = data.get("players") or []
    missing_progress = sum(1 for p in players if not isinstance(p.get("progress"), dict))
    if missing_progress:
        bad("missing mid-round fields", {"name": f"{missing_progress} players"}, "no progress block: rerun the sync")
        if box_done is None:
            box_done = _box_done_by_team(data)
    for p in players:
        games = int(p.get("games") or 0)
        gp = int(p.get("games_played") or 0)
        actual = int(p.get("actual_points") or 0)
        prog = p.get("progress") if isinstance(p.get("progress"), dict) else None
        if prog:
            done, left = int(prog.get("done") or 0), int(prog.get("left") or 0)
        elif box_done is not None:
            done = min(games, max(box_done.get(p.get("team"), 0), gp))
            left = max(0, games - done)
        else:
            done, left = gp, max(0, games - gp)
        eg, pv, lo, hi = p.get("exp_games"), p.get("proj_v2"), p.get("proj_lo"), p.get("proj_hi")
        ppg = float(p.get("exp_ppg") or 0.0)
        tol = max(1.5, 0.055 * abs(ppg) + 1.0)
        if games <= 0 or eg is None or pv is None:
            continue
        mid = done > 0 or gp > 0
        # 1
        if prog and not (gp <= done <= games and done + left == games):
            bad(1, p, f"played {gp}, done {done}, left {left}, games {games}")
        if not (gp - 0.05 - 1e-9 <= eg <= gp + left + 0.05 + 1e-9):
            bad(1, p, f"expected games {eg} but played {gp} with {left} left")
        # 2
        if mid and left == 0 and not (abs(eg - gp) < 1e-9 and pv == lo == hi == actual):
            bad(2, p, f"all games done: {actual} scored, projected {pv} ({lo}-{hi}), expected games {eg}")
        # 3
        if mid:
            odds = p.get("game_odds")
            if isinstance(odds, list) and prog:
                rest = sum(float(c) for _, c in odds)
                if abs(pv - (actual + ppg * rest)) > 1.5:
                    bad(3, p, f"projected {pv} but {actual} so far + {ppg} x {rest:.2f} games to come")
            if abs(pv - (actual + ppg * (eg - gp))) > tol:
                bad(3, p, f"projected {pv} but {actual} so far + {ppg} x {eg - gp:.1f} games to come")
        elif abs(pv - float(p.get("props_adj") or 0) - ppg * eg) > tol:   # props_adj: bookmakers' lines (props_live.py)
            bad(3, p, f"projected {pv} but {ppg} x {eg} games" + (f" + props {p.get('props_adj')}" if p.get("props_adj") else ""))
        # 4
        if lo is not None and hi is not None and not (lo <= pv <= hi):
            bad(4, p, f"range {lo}-{hi} doesn't hold projection {pv}")
        av = p.get("avail")
        if av is not None and not (0 <= float(av) <= 1):
            bad(4, p, f"avail {av}")
        # 5
        # (suspended players too; an Out player whose newest note says he's available / probable / questionable for
        # his next game is projected that way on purpose: projection_model.next_game_miss)
        st = str(p.get("injury_status") or "").lower()
        upgraded = st.startswith("out") and p.get("injury_note") in ("clear", "probable", "questionable")
        if ((st.startswith("out") or st.startswith("susp")) and not upgraded and not p.get("injury_return")
                and abs(eg - gp) > 0.05 + 1e-9):
            bad(5, p, f"{p.get('injury_status')} with no return date but expected games {eg} (played {gp})")
        # 6
        lock = p.get("lock") if isinstance(p.get("lock"), dict) else None
        if lock and lock.get("proj") is not None and lock.get("exp_games") is not None and lock.get("exp_ppg") is not None:
            lppg, leg = float(lock["exp_ppg"]), float(lock["exp_games"])
            if abs(lock["proj"] - float(lock.get("props_adj") or 0) - lppg * leg) > max(1.5, 0.055 * abs(lppg) + 1.0):
                bad(6, p, f"lock {lock['proj']} isn't {lppg} x {leg} games: not a pre-round number")
            if leg > games + 0.05:
                bad(6, p, f"lock expects {leg} games of {games}")
    names = {1: "expected games outside games played..played+left", 2: "finished team's projection isn't the final score",
             3: "projection isn't points so far + games to come", 4: "range/avail out of bounds",
             5: "Out / suspended (no date) still expected to play", 6: "tip-off lock isn't a pre-round projection"}
    for k, items in found.items():
        errors.append(f"{path}: {len(items)} players: {names.get(k, k)}: {'; '.join(items[:5])}")
    return found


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
    check_live_projections("supercoach_data.json", live)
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
