#!/usr/bin/env python3
"""
Game-by-game data for projection v3: every finished NBA game's box score from ESPN's public API.
Saves data/games.json: one compact row per player per game, plus the schedule (for back-to-backs).
Games from the last REFRESH_DAYS days are downloaded again on every run, so the NBA's stat corrections (usually
made within a day or two of the game) replace the first version. Older games are never re-downloaded. Polite: one
request at a time with a short pause. Each run prints how many players' scores a correction changed.

Run: python scripts/fetch_games.py [YYYYMMDD start] [--refresh-all]
     (default start: a few days before the newest saved game; --refresh-all re-downloads every game once)
"""
import json
import os
import sys
import time
from datetime import date, datetime, timedelta, timezone

from curl_cffi import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "games.json")
SEASON_START = date(2026, 10, 15)
SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={d}&limit=50"
SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={e}"
HDRS = {"Accept": "application/json", "Referer": "https://www.espn.com/", "Origin": "https://www.espn.com"}


def get(url):
    for attempt in range(3):
        try:
            r = requests.get(url, headers=HDRS, impersonate="chrome", timeout=20)
            if r.status_code == 200:
                return r.json()
        except Exception:
            pass
        time.sleep(1.5 * (attempt + 1))
    return None


def made_att(s):
    try:
        m, a = s.split("-")
        return int(m), int(a)
    except Exception:
        return 0, 0


def parse_box(summary, event_id, tip_utc):
    rows = []
    box = (summary or {}).get("boxscore", {})
    for team in box.get("players", []):
        abbrev = (team.get("team") or {}).get("abbreviation")
        for grp in team.get("statistics", []):
            labels = [l.upper() for l in grp.get("labels") or grp.get("names") or []]
            for a in grp.get("athletes", []):
                ath = a.get("athlete") or {}
                stats = a.get("stats") or []
                rec = dict(zip(labels, stats))
                dnp = bool(a.get("didNotPlay")) or not stats
                fgm, fga = made_att(rec.get("FG", "0-0"))
                ftm, fta = made_att(rec.get("FT", "0-0"))
                tpm, _ = made_att(rec.get("3PT", "0-0"))
                num = lambda k: int(float(rec.get(k) or 0)) if str(rec.get(k, "")).replace(".", "", 1).lstrip("-").isdigit() else 0
                rows.append({
                    "e": event_id, "t": tip_utc, "team": abbrev, "id": ath.get("id"), "name": ath.get("displayName"),
                    "start": bool(a.get("starter")), "dnp": dnp, "reason": a.get("reason") or "",
                    "min": num("MIN"), "pts": num("PTS"), "reb": num("REB"), "ast": num("AST"), "stl": num("STL"),
                    "blk": num("BLK"), "to": num("TO"), "fgm": fgm, "fga": fga, "ftm": ftm, "fta": fta, "tpm": tpm,
                })
    return rows


REFRESH_DAYS = 4


def sc(r):
    return r["pts"] + r["reb"] + r["ast"] + 2 * r["stl"] + 2 * r["blk"] - r["to"] - (r["fga"] - r["fgm"]) - (r["fta"] - r["ftm"])


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    refresh_all = "--refresh-all" in sys.argv
    data = {"games": {}, "rows": []}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            data = json.load(f)
    today = datetime.now(timezone.utc).date()
    newest = max((datetime.strptime(g["t"][:10], "%Y-%m-%d").date() for g in data["games"].values() if g.get("t")), default=None)
    if args:
        start = datetime.strptime(args[0], "%Y%m%d").date()
    elif refresh_all or not newest:
        start = SEASON_START
    else:
        start = min(newest, today) - timedelta(days=REFRESH_DAYS + 1)
    recheck_from = SEASON_START if refresh_all else today - timedelta(days=REFRESH_DAYS)
    have = set(data["games"])
    by_event = {}
    for r in data["rows"]:
        by_event.setdefault(r["e"], []).append(r)
    d = start
    new = refreshed = changed_rows = changed_games = 0
    while d <= today:
        sb = get(SCOREBOARD.format(d=d.strftime("%Y%m%d")))
        for ev in (sb or {}).get("events", []):
            # Skip preseason (season.type == 1) and postseason/playoffs; regular season (incl. NBA Cup group games) is 2.
            season_type = (ev.get("season") or {}).get("type")
            if season_type is not None and int(season_type) != 2:
                continue
            eid = ev.get("id")
            done = ((ev.get("status") or {}).get("type") or {}).get("completed")
            comp = (ev.get("competitions") or [{}])[0]
            teams = [c.get("team", {}).get("abbreviation") for c in comp.get("competitors", [])]
            if not eid or not done:
                continue
            again = eid in have
            if again and d < recheck_from:
                continue
            summ = get(SUMMARY.format(e=eid))
            rows = parse_box(summ, eid, ev.get("date"))
            if rows:
                data["games"][eid] = {"t": ev.get("date"), "teams": teams}
                if again:
                    prev_rows = {r["id"]: r for r in by_event.get(eid, [])}
                    old = {i: sc(r) for i, r in prev_rows.items()}
                    diff = sum(1 for r in rows if old.get(r["id"]) != sc(r) and not (r["dnp"] and r["id"] not in old))
                    # Keep the FIRST version of a corrected score ("sc0"): does SuperCoach go with the score at the
                    # final buzzer or the NBA's later correction? (scripts/score_accuracy.py can test both)
                    for r in rows:
                        o = prev_rows.get(r["id"])
                        if o is not None and ("sc0" in o or sc(o) != sc(r)):
                            r["sc0"] = o.get("sc0", sc(o))
                    changed_rows += diff
                    changed_games += 1 if diff else 0
                    refreshed += 1
                by_event[eid] = rows
                have.add(eid)
                new += 0 if again else 1
            time.sleep(0.25)
        d += timedelta(days=1)
        time.sleep(0.2)
    data["rows"] = [r for e in sorted(by_event, key=lambda e: (data["games"].get(e, {}).get("t") or "", e)) for r in by_event[e]]
    data.pop("corrections", None)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    print(f"Saved {len(data['games'])} games ({new} new, {refreshed} re-checked for stat corrections: "
          f"{changed_rows} player scores changed in {changed_games} games), {len(data['rows'])} player-game rows -> {OUT}")


if __name__ == "__main__":
    main()
