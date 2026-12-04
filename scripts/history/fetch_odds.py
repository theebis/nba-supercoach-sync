"""Betting lines for past NBA games from ESPN's free public API -> <data>/raw/odds_{season}.json
Per game: the median over pre-game bookmakers ("Live Odds" feeds left out) of the opening and closing total (expected
points in the game) and the home team's spread (negative = home favoured). Opening lines are posted about a day before
tip-off, so they are what a coach could have seen; closing lines include the late news.
Matched to NBA.com games by US date + teams. Resumable (dates already saved are skipped).
    python scripts/history/fetch_odds.py 2022-23 2023-24 2024-25 2025-26"""
import json, os, sys, time, statistics as st
from concurrent.futures import ThreadPoolExecutor
from curl_cffi import requests
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import HERE, RAW, load_schedule

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0"}
ESPN2NBA = {"GS": "GSW", "NO": "NOP", "NY": "NYK", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS"}
SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={d}"
ODDS = "https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/{e}/competitions/{e}/odds"


def get(url):
    for a in range(4):
        try:
            r = requests.get(url, headers=UA, impersonate="chrome", timeout=30)
            if r.status_code == 200:
                return r.json()
            if r.status_code == 404:
                return None
        except Exception:
            pass
        time.sleep(2 * (a + 1))
    return None


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def lines(items):
    """median (open total, close total, open home spread, close home spread) over pre-game books"""
    ot, ct, os_, cs = [], [], [], []
    for it in items:
        name = (it.get("provider") or {}).get("name", "")
        if "live" in name.lower():
            continue
        h = it.get("homeTeamOdds") or {}
        sp = num(it.get("spread"))
        fav_home = h.get("favorite")
        if sp is not None and fav_home is not None:
            cs.append(-abs(sp) if fav_home else abs(sp))
        if num(it.get("overUnder")) is not None:
            ct.append(num(it.get("overUnder")))
        # the line itself is in alternateDisplayValue ("228.5", "-8.5"); "value" is sometimes the price (1.87)
        line = lambda x: num(str((x or {}).get("alternateDisplayValue", "")).replace("+", "")) if x else None
        o = (it.get("open") or {}).get("total")
        if line(o) is not None and line(o) > 150:
            ot.append(line(o))
        ho = (h.get("open") or {}).get("pointSpread")
        if line(ho) is not None and abs(line(ho)) < 40:
            os_.append(line(ho))
    m = lambda a: round(st.median(a), 1) if a else None
    return {"total_open": m(ot), "total": m(ct), "spread_open": m(os_), "spread": m(cs), "books": len(ct)}


for season in sys.argv[1:]:
    out = os.path.join(RAW, f"odds_{season}.json")
    saved = json.load(open(out, encoding="utf-8")) if os.path.exists(out) else {"season": season, "games": {}, "dates_done": []}
    games, _, _ = load_schedule(season)
    by_date = {}
    for g in games:
        by_date.setdefault(g["date"], []).append(g)
    todo = [d for d in sorted(by_date) if d not in saved["dates_done"]]
    print(season, len(by_date), "dates,", len(todo), "to fetch", flush=True)
    def one_date(d):
        sb = get(SB.format(d=d.replace("-", "")))
        if sb is None:
            return d, None
        want = {(g["home"], g["away"]): g["gid"] for g in by_date[d]}
        found = {}
        for ev in sb.get("events", []):
            c = ev["competitions"][0]
            tm = {t["homeAway"]: ESPN2NBA.get(t["team"]["abbreviation"], t["team"]["abbreviation"]) for t in c["competitors"]}
            gid = want.get((tm.get("home"), tm.get("away")))
            if not gid:
                continue
            o = get(ODDS.format(e=ev["id"]))
            if o and o.get("items"):
                found[gid] = {"date": d, "home": tm["home"], "away": tm["away"], "espn": ev["id"], **lines(o["items"])}
        return d, found

    # a few dates at a time (ESPN's public API; still gentle: ~4 requests in flight)
    with ThreadPoolExecutor(max_workers=4) as ex:
        for n, (d, found) in enumerate(ex.map(one_date, todo)):
            if found is None:
                continue
            saved["games"].update(found); saved["dates_done"].append(d)
            if n % 20 == 0 or n == len(todo) - 1:
                json.dump(saved, open(out, "w", encoding="utf-8"))
                print(f"  {season} {d}: {len(saved['games'])} games with lines", flush=True)
    json.dump(saved, open(out, "w", encoding="utf-8"))
    print(season, "done:", len(saved["games"]), "of", len(games), "games have lines", flush=True)
