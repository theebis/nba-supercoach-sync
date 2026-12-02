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


def stat_vec(s):
    """Compact raw box-score stat vector: [pts, reb, ast, stl, blk, tov, fgm, fga, ftm, fta]."""
    return [
        int(s.get("points") or 0),
        int(s.get("reboundsTotal") or 0),
        int(s.get("assists") or 0),
        int(s.get("steals") or 0),
        int(s.get("blocks") or 0),
        int(s.get("turnovers") or 0),
        int(s.get("fieldGoalsMade") or 0),
        int(s.get("fieldGoalsAttempted") or 0),
        int(s.get("freeThrowsMade") or 0),
        int(s.get("freeThrowsAttempted") or 0),
    ]


def parse(box, gid, t):
    rows = []
    g = (box or {}).get("game") or {}
    for side in ("homeTeam", "awayTeam"):
        team = g.get(side) or {}
        for pl in team.get("players", []):
            s = pl.get("statistics") or {}
            mins = str(s.get("minutes") or "PT00M00.00S")
            played = pl.get("played") == "1"
            row = {"g": gid, "t": t, "team": team.get("teamTricode"), "pid": str(pl.get("personId")),
                   "name": pl.get("name") or f"{pl.get('firstName', '')} {pl.get('familyName', '')}".strip(),
                   "played": played, "min": mins, "sc": sc_of(s) if played else 0}
            if played:
                row["s"] = stat_vec(s)
            rows.append(row)
    return rows


def merge_revisions(old_rows, new_rows, old_at, now_iso):
    """Keep revision history v[] on any row whose score, played flag or raw stat vector changed on re-check.

    Returns how many scores changed (printed by main). v[0] is the first saved value (stamped old_at).
    """
    old_by_pid = {r["pid"]: r for r in (old_rows or [])}
    changed = 0
    for r in new_rows:
        prev = old_by_pid.get(r["pid"])
        if not prev:
            continue
        hist = list(prev.get("v") or [])
        # A played <-> did-not-play flip is a correction too (the score goes to/from 0); old rows saved before
        # stat vectors existed have no "s", so stats only compare when both sides have them (no false revisions).
        either = r["played"] or bool(prev.get("played"))
        sc_diff = either and int(prev.get("sc") or 0) != int(r["sc"] or 0)
        flip = bool(prev.get("played")) != bool(r["played"])
        stat_diff = (prev.get("s") is not None and r.get("s") is not None and prev.get("s") != r.get("s"))
        if sc_diff or flip or stat_diff:
            if not hist:
                first = {"at": old_at, "sc": prev.get("sc", 0)}
                if flip:
                    first["played"] = bool(prev.get("played"))
                if prev.get("s") is not None:
                    first["s"] = prev["s"]
                hist.append(first)
            cur = {"at": now_iso, "sc": r["sc"]}
            if flip:
                cur["played"] = r["played"]
            if r.get("s") is not None:
                cur["s"] = r["s"]
            hist.append(cur)
            if sc_diff:
                changed += 1
        if hist:
            r["v"] = hist
    return changed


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
            now_iso = now.isoformat(timespec="seconds")
            prev_meta = data["games"].get(gid) or {}
            old_at = None
            if again:
                # v[0] = the value first saved, so stamp it with when the game was first saved (at0)
                old_at = prev_meta.get("at0") or prev_meta.get("at") or data.get("updated") or now_iso
                changed += merge_revisions(by_game.get(gid, []), rows, old_at, now_iso)
                rechecked += 1
            else:
                new += 1
            data["games"][gid] = {
                "t": t,
                "teams": [g.get("homeTeam", {}).get("teamTricode"), g.get("awayTeam", {}).get("teamTricode")],
                "at0": prev_meta.get("at0") or (old_at if again else now_iso),
                "at": now_iso,
            }
            by_game[gid] = rows
    data["rows"] = [r for gid in sorted(by_game, key=lambda x: (data["games"].get(x, {}).get("t") or "", x)) for r in by_game[gid]]
    data["updated"] = now.isoformat()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    print(f"NBA.com box scores: {len(data['games'])} games ({new} new, {rechecked} re-checked: {changed} player scores changed)")


if __name__ == "__main__":
    main()
