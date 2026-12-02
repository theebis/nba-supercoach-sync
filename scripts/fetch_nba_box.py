#!/usr/bin/env python3
"""NBA.com's own box scores (cdn.nba.com liveData) for every finished regular-season game -> data/nba_games.json.

Owner, 2 Dec 2026: NBA.com's numbers match SuperCoach's official player scores far better than ESPN's (Rounds 1-6:
98.6% exact vs 96.1%), so finished games are scored from these. One compact row per player per game, scored with
SuperCoach's formula. Games from the last 4 days are downloaded again (stat corrections); older ones are kept.
Polite: one request at a time with a pause. Run by .github/workflows/fetch-games.yml after the ESPN box scores.

    python scripts/fetch_nba_box.py [--refresh-all]
"""
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone

from curl_cffi import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "nba_games.json")
SCHEDULE = "https://cdn.nba.com/static/json/staticData/scheduleLeagueV2.json"
BOX = "https://cdn.nba.com/static/json/liveData/boxscore/boxscore_{gid}.json"
HDRS = {"Accept": "application/json", "Referer": "https://www.nba.com/", "Origin": "https://www.nba.com"}
REFRESH_DAYS = 4


def get(url):
    for attempt in range(3):
        try:
            r = requests.get(url, headers=HDRS, impersonate="chrome", timeout=25)
            if r.status_code == 200:
                return r.json()
        except Exception:
            pass
        time.sleep(1.5 * (attempt + 1))
    return None


def sc_of(s):
    return (s.get("points", 0) + s.get("reboundsTotal", 0) + s.get("assists", 0) + 2 * s.get("steals", 0) + 2 * s.get("blocks", 0)
            - s.get("turnovers", 0) - (s.get("fieldGoalsAttempted", 0) - s.get("fieldGoalsMade", 0))
            - (s.get("freeThrowsAttempted", 0) - s.get("freeThrowsMade", 0)))


def parse(box, gid, t):
    rows = []
    g = (box or {}).get("game") or {}
    for side in ("homeTeam", "awayTeam"):
        team = g.get(side) or {}
        for pl in team.get("players", []):
            s = pl.get("statistics") or {}
            mins = str(s.get("minutes") or "PT00M00.00S")
            played = pl.get("played") == "1"
            rows.append({"g": gid, "t": t, "team": team.get("teamTricode"), "pid": str(pl.get("personId")),
                         "name": pl.get("name") or f"{pl.get('firstName', '')} {pl.get('familyName', '')}".strip(),
                         "played": played, "min": mins, "sc": sc_of(s) if played else 0})
    return rows


def main():
    refresh_all = "--refresh-all" in sys.argv
    data = {"games": {}, "rows": []}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            data = json.load(f)
    sched = get(SCHEDULE)
    if not sched:
        print("NBA.com schedule unavailable; nothing changed.")
        return
    now = datetime.now(timezone.utc)
    recheck_from = now - timedelta(days=REFRESH_DAYS)
    by_game = {}
    for r in data["rows"]:
        by_game.setdefault(r["g"], []).append(r)
    new = rechecked = changed = 0
    for d in sched.get("leagueSchedule", {}).get("gameDates", []):
        for g in d.get("games", []):
            gid = str(g.get("gameId", ""))
            if g.get("gameStatus") != 3 or not gid.startswith("002"):
                continue  # finished regular-season games only
            t = (g.get("gameDateTimeUTC") or "")[:16] + "Z"
            try:
                tip = datetime.strptime(t, "%Y-%m-%dT%H:%MZ").replace(tzinfo=timezone.utc)
            except ValueError:
                continue
            again = gid in data["games"]
            if again and not refresh_all and tip < recheck_from:
                continue
            box = get(BOX.format(gid=gid))
            time.sleep(0.3)
            rows = parse(box, gid, t)
            if not rows:
                continue
            if again:
                old = {r["pid"]: r["sc"] for r in by_game.get(gid, [])}
                changed += sum(1 for r in rows if r["played"] and old.get(r["pid"]) != r["sc"])
                rechecked += 1
            else:
                new += 1
            data["games"][gid] = {"t": t, "teams": [g.get("homeTeam", {}).get("teamTricode"), g.get("awayTeam", {}).get("teamTricode")]}
            by_game[gid] = rows
    data["rows"] = [r for gid in sorted(by_game, key=lambda x: (data["games"].get(x, {}).get("t") or "", x)) for r in by_game[gid]]
    data["updated"] = now.isoformat()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    print(f"NBA.com box scores: {len(data['games'])} games ({new} new, {rechecked} re-checked: {changed} player scores changed)")


if __name__ == "__main__":
    main()
