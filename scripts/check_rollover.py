"""Safety net: fail loudly (so GitHub emails the owner) if a round has clearly finished but the site
is still on it. A round is "clearly finished" 30 hours after its last game tipped off, by which point
the Monday rollover syncs (3-11 PM AEDT) and the 2 AM Tuesday sync have all had their chance.
Runs after the data is committed, so a failure here never blocks fresh data."""
import json
import subprocess
import os
import sys
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GRACE = timedelta(hours=30)
MIN_GRACE = timedelta(hours=6)
NEXT_ROUND_LEAD = timedelta(hours=3)


def rollover_deadline(data, rnd):
    """Deadline UTC after which still being on `rnd` is a rollover problem, or None if no fixtures."""
    fixtures = data.get("fixtures") or {}
    games = fixtures.get(str(rnd)) or []
    if not games:
        return None, None
    last_tip = max(datetime.fromisoformat(g["t"].replace("Z", "+00:00")) for g in games).astimezone(timezone.utc)
    deadline = last_tip + GRACE
    next_games = fixtures.get(str(rnd + 1)) or []
    if next_games:
        next_first = min(datetime.fromisoformat(g["t"].replace("Z", "+00:00")) for g in next_games).astimezone(timezone.utc)
        deadline = max(last_tip + MIN_GRACE, min(deadline, next_first - NEXT_ROUND_LEAD))
    return last_tip, deadline


def published_round():
    """The round the live site actually serves (main on GitHub), or None if it can't be read here."""
    try:
        subprocess.run(["git", "fetch", "--quiet", "origin", "main"], cwd=ROOT, check=True, timeout=120)
        raw = subprocess.run(["git", "show", "origin/main:supercoach_data.json"], cwd=ROOT, check=True,
                             capture_output=True, timeout=60).stdout
        return int(json.loads(raw).get("round") or 0)
    except Exception as e:  # noqa: BLE001 - a local run without a remote just skips this part
        print(f"Publish check skipped: {e}")
        return None


def main():
    with open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8") as f:
        data = json.load(f)
    rnd = int(data.get("round") or 0)
    if os.environ.get("CHECK_PUBLISHED"):
        live = published_round()
        if live is not None and live < rnd:
            print(f"PUBLISH PROBLEM: this sync built Round {rnd} but the live site is still on Round {live}. "
                  "The data couldn't be saved to GitHub; see the 'Commit and push updated JSON' step above.")
            return 1
        if live is not None:
            print(f"Publish check OK: live site is on Round {live}.")
    last_tip, deadline = rollover_deadline(data, rnd)
    if last_tip is None:
        print(f"Rollover check: no fixture list for Round {rnd}, nothing to check.")
        return 0
    now = datetime.now(timezone.utc)
    if now > deadline:
        hrs = int((deadline - last_tip).total_seconds() // 3600)
        print(f"ROLLOVER PROBLEM: Round {rnd}'s last game tipped off at {last_tip:%a %d %b %H:%M} UTC "
              f"(deadline {deadline:%a %d %b %H:%M} UTC, +{hrs}h), but the site is still on Round {rnd}. "
              "The next round's data hasn't been picked up. Check SuperCoach's settings feed and update_supercoach.py.")
        return 1
    left = deadline - now
    print(f"Rollover check OK: Round {rnd} (last tip-off {last_tip:%a %d %b %H:%M} UTC; alarm in {left.days}d {left.seconds // 3600}h if it hasn't moved on).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
