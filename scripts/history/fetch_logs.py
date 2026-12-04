"""Fetch NBA regular-season player game logs (stats.nba.com) for several seasons -> <data>/raw/gamelogs_{season}.json
    python scripts/history/fetch_logs.py 2023-24 2024-25"""
import json, os, sys, time
from curl_cffi import requests
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import HERE
os.makedirs(os.path.join(HERE, "raw"), exist_ok=True)
URL = "https://stats.nba.com/stats/playergamelogs?Season={s}&SeasonType=Regular+Season&LeagueID=00"
HDRS = {"Referer": "https://www.nba.com/", "Origin": "https://www.nba.com", "Accept": "application/json"}
for s in sys.argv[1:] or ["2023-24", "2024-25", "2025-26", "2026-27"]:
    out = os.path.join(HERE, "raw", f"gamelogs_{s}.json")
    for a in range(4):
        try:
            r = requests.get(URL.format(s=s), headers=HDRS, impersonate="chrome", timeout=90)
            if r.status_code == 200:
                d = r.json(); rs = d["resultSets"][0]
                json.dump({"headers": rs["headers"], "rows": rs["rowSet"]}, open(out, "w"))
                print(s, len(rs["rowSet"]), "rows"); break
            print(s, "HTTP", r.status_code)
        except Exception as e:
            print(s, "err", e)
        time.sleep(3 * (a + 1))
    time.sleep(2)
