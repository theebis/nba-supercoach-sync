"""Do NBA.com's official box scores match SuperCoach's scores better than ESPN's? (owner, 2 Dec 2026: get the 4% down)

For every finished round in history/: each player's round score from NBA.com's box scores (cdn.nba.com liveData, the
league's own feed) with SuperCoach's formula, against SuperCoach's official score and our ESPN-based one. Prints both
hit rates side by side. Run by .github/workflows/nba-compare.yml (manual); cloud sessions can't reach cdn.nba.com.

    python scripts/nba_compare.py
"""
import json
import os
import re
import sys
import time
import unicodedata
from datetime import date, datetime, timedelta, timezone

from curl_cffi import requests

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score_accuracy as sa  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCHEDULE = "https://cdn.nba.com/static/json/staticData/scheduleLeagueV2.json"
BOX = "https://cdn.nba.com/static/json/liveData/boxscore/boxscore_{gid}.json"
HDRS = {"Accept": "application/json", "Referer": "https://www.nba.com/", "Origin": "https://www.nba.com"}
NBA_TO_SC = {"GSW": "GSW", "NOP": "NOP", "NYK": "NYK", "SAS": "SAS", "UTA": "UTA", "WAS": "WAS"}


def get(url):
    for attempt in range(3):
        try:
            r = requests.get(url, headers=HDRS, impersonate="chrome", timeout=25)
            if r.status_code == 200:
                return r.json()
            print(f"  {r.status_code} for {url.split('/')[-1]}")
        except Exception as e:
            print(f"  error {type(e).__name__} for {url.split('/')[-1]}")
        time.sleep(1.5 * (attempt + 1))
    return None


def main():
    data = json.load(open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8"))
    live = int(data["round"])
    r7 = date(2026, 12, 1)
    starts = {n: r7 - timedelta(days=7 * (7 - n)) for n in range(1, 8)}
    sched = get(SCHEDULE)
    if not sched:
        print("NBA.com schedule unavailable from here.")
        return
    games = []
    for d in sched.get("leagueSchedule", {}).get("gameDates", []):
        for g in d.get("games", []):
            if g.get("gameStatus") != 3 or not str(g.get("gameId", "")).startswith("002"):
                continue  # finished regular-season games only (NBA Cup group games are regular season too)
            t = g.get("gameDateTimeUTC") or g.get("gameDateUTC")
            rnd = sa.round_of(t[:16] + "Z", starts) if t else None
            if rnd and rnd < live:
                games.append((g["gameId"], rnd))
    print(f"NBA.com: {len(games)} finished games in Rounds 1-{live - 1}")
    nba = {}
    for gid, rnd in games:
        box = get(BOX.format(gid=gid))
        time.sleep(0.3)
        if not box:
            continue
        for side in ("homeTeam", "awayTeam"):
            team = (box.get("game") or {}).get(side) or {}
            code = team.get("teamTricode")
            for pl in team.get("players", []):
                s = pl.get("statistics") or {}
                if pl.get("played") != "1" and not s.get("minutes", "PT00M00.00S").strip("PT0M.S"):
                    continue
                sc = (s.get("points", 0) + s.get("reboundsTotal", 0) + s.get("assists", 0) + 2 * s.get("steals", 0) + 2 * s.get("blocks", 0)
                      - s.get("turnovers", 0) - (s.get("fieldGoalsAttempted", 0) - s.get("fieldGoalsMade", 0))
                      - (s.get("freeThrowsAttempted", 0) - s.get("freeThrowsMade", 0)))
                k = (rnd, NBA_TO_SC.get(code, code), sa.norm(pl.get("name") or f"{pl.get('firstName', '')} {pl.get('familyName', '')}"))
                a = nba.setdefault(k, [0, 0])
                a[0] += sc
                a[1] += 1
    espn = sa.compute()
    res = {"n": 0, "exact": 0, "w1": 0, "games_differ": 0, "unmatched": 0}
    for rnd in range(1, live):
        path = os.path.join(ROOT, "history", f"round_{rnd}.json")
        if not os.path.exists(path):
            continue
        for p in json.load(open(path, encoding="utf-8"))["players"]:
            gp = int(p.get("games_played") or 0)
            if not gp or p.get("actual_points") is None:
                continue
            m = nba.get((rnd, p["team"], sa.norm(p["name"])))
            if not m:
                res["unmatched"] += 1
                continue
            if m[1] != gp:
                res["games_differ"] += 1
                continue
            d = m[0] - int(p["actual_points"])
            res["n"] += 1
            res["exact"] += d == 0
            res["w1"] += abs(d) <= 1
    t = espn["total"]
    pct = lambda a, b: f"{100 * a / b:.1f}%" if b else "-"
    print(f"ESPN   vs SuperCoach: {pct(t.get('exact', 0), t.get('scored', 0))} exact, {pct(t.get('within1', 0), t.get('scored', 0))} within 1 ({t.get('scored', 0)} player-rounds)")
    print(f"NBA.com vs SuperCoach: {pct(res['exact'], res['n'])} exact, {pct(res['w1'], res['n'])} within 1 ({res['n']} player-rounds; "
          f"{res['games_differ']} game counts differ, {res['unmatched']} unmatched)")


if __name__ == "__main__":
    main()
