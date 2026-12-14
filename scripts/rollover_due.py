"""Exit 0 when the weekly rollover is due, 1 when it isn't (used by .github/workflows/weekly-sync.yml).

Due = every game of the saved live round has tipped off at least 3 hours ago, so the round is over and SuperCoach's
next-round prices are about to appear (or already have). Until then the Monday hourly checks don't contact SuperCoach.
After the scraper has switched to the new round, its games are in the future again, so this says "not due".
Round 7 (NBA Cup) runs two weeks: its first Monday is mid-round, so nothing is read then. Unknown fixtures = due (safe).
"""
import json
import os
import sys
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _times(data):
    games = (data.get("fixtures") or {}).get(str(data.get("round"))) or []
    times = []
    for g in games:
        try:
            t = datetime.fromisoformat(g["t"].replace("Z", "+00:00"))
            times.append(t if t.tzinfo else t.replace(tzinfo=timezone.utc))
        except Exception:
            pass
    return times


def due(data, now):
    times = _times(data)
    if not times:
        return True
    return now >= max(times) + timedelta(hours=3)


def in_progress(data, now):
    times = _times(data)
    if not times:
        return False
    return min(times) <= now < max(times) + timedelta(hours=3.5)


if __name__ == "__main__":
    with open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8") as f:
        d = json.load(f)
    now = datetime.now(timezone.utc)
    if "--not-in-progress" in sys.argv:
        ok = not in_progress(d, now)
        print(f"Round not in progress: {ok} (saved live round {d.get('round')})")
        sys.exit(0 if ok else 1)
    is_due = due(d, now)
    print(f"Rollover due: {is_due} (saved live round {d.get('round')})")
    sys.exit(0 if is_due else 1)
