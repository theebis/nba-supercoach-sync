"""Fetch NBA.com's full-season schedule and player list for past seasons -> <data>/raw/schedule_{season}.json,
playerindex_{season}.json (the same shapes build_season.py reads: scheduleLeagueV2 and playerindex).
    python scripts/history/fetch_schedule.py 2022-23 2023-24"""
import json, os, sys, time
from curl_cffi import requests
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import HERE
os.makedirs(os.path.join(HERE, "raw"), exist_ok=True)
HDRS = {"Referer": "https://www.nba.com/", "Origin": "https://www.nba.com", "Accept": "application/json"}
SCHED = "https://stats.nba.com/stats/scheduleleaguev2?Season={s}&LeagueID=00"
INDEX = "https://stats.nba.com/stats/playerindex?Season={s}&LeagueID=00&Historical=1"


def get(url):
    for a in range(4):
        try:
            r = requests.get(url, headers=HDRS, impersonate="chrome", timeout=90)
            if r.status_code == 200:
                return r.json()
            print("  HTTP", r.status_code, url)
        except Exception as e:
            print("  err", e)
        time.sleep(3 * (a + 1))
    return None


for s in sys.argv[1:]:
    d = get(SCHED.format(s=s))
    if d and "leagueSchedule" in d:
        json.dump(d, open(os.path.join(HERE, "raw", f"schedule_{s}.json"), "w"))
        print(s, "schedule:", sum(len(g["games"]) for g in d["leagueSchedule"]["gameDates"]), "games")
    d = get(INDEX.format(s=s))
    if d:
        rs = d["resultSets"][0]
        json.dump({"headers": rs["headers"], "rows": rs["rowSet"]}, open(os.path.join(HERE, "raw", f"playerindex_{s}.json"), "w"))
        print(s, "players:", len(rs["rowSet"]))
    time.sleep(2)
