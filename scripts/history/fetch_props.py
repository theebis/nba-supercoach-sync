"""Player props for past NBA games from ESPN's free public API -> <data>/raw/props_{season}.json
Needs raw/odds_{season}.json first (fetch_odds.py: it has ESPN's game ids). Per game and player (NBA.com id): the
main line of the first bookmaker that has props, opening ("o") and latest ("c"), for points, rebounds, assists, steals,
blocks, 3s, turnovers. Some bookmakers also list a ladder of alternate lines (4.5, 7.5 ... 39.5 points at long odds);
the main line is the one priced closest to even money (both sides ~50%), not the middle of the ladder. Opening lines are posted about a day before tip-off.
Players matched by name through the game's ESPN box score. Resumable.
    python scripts/history/fetch_props.py 2024-25 2025-26"""
import json, os, sys, time, statistics as st
from concurrent.futures import ThreadPoolExecutor
from curl_cffi import requests
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import RAW, load_logs, norm

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0"}
B = "https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/{e}/competitions/{e}"
SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={e}"
STATS = {"Total Points": "pts", "Total Rebounds": "reb", "Total Assists": "ast", "Total Steals": "stl", "Total Blocks": "blk",
         "Total 3-Point Field Goals": "3pm", "Total Turnovers": "tov"}


def get(url):
    for a in range(3):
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


def prob(a):
    """implied chance from American odds (+150 -> 0.40, -150 -> 0.60); None when missing"""
    a = num(str(a).replace("+", "")) if a is not None else None
    if a is None or a == 0:
        return None
    return -a / (-a + 100) if a < 0 else 100 / (a + 100)


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


for season in sys.argv[1:]:
    of = os.path.join(RAW, f"odds_{season}.json")
    if not os.path.exists(of):
        print(season, "no odds file yet"); continue
    games = json.load(open(of, encoding="utf-8"))["games"]
    out = os.path.join(RAW, f"props_{season}.json")
    saved = json.load(open(out, encoding="utf-8")) if os.path.exists(out) else {"season": season, "games": {}, "done": []}
    logs = load_logs(season)
    by_game = {}
    for r in logs:
        by_game.setdefault(r["gid"], {})[norm(r["name"])] = r["pid"]
    todo = [g for g in games if g not in saved["done"]]
    print(season, len(games), "games with lines,", len(todo), "to fetch", flush=True)

    def one(gid):
        try:
            return one_game(gid)
        except Exception as ex:  # one odd game must not stop the season; it is left out of "done" and retried next run
            print("  skipped", gid, type(ex).__name__, ex, flush=True)
            return gid, None

    def one_game(gid):
        e = games[gid]["espn"]
        o = get(B.format(e=e) + "/odds")
        provs = [i["provider"]["id"] for i in (o or {}).get("items", []) if "live" not in i["provider"].get("name", "").lower()]
        items, prov = [], None
        for p in provs:
            d = get(B.format(e=e) + f"/odds/{p}/propBets?limit=1000")
            if d and d.get("items"):
                items, prov = d["items"], p
                for page in range(2, (d.get("pageCount") or 1) + 1):
                    dd = get(B.format(e=e) + f"/odds/{p}/propBets?limit=1000&page={page}")
                    items += (dd or {}).get("items", [])
                break
        if not items:
            return gid, {}
        sm = get(SUMMARY.format(e=e)) or {}
        names = {}
        for t in (sm.get("boxscore") or {}).get("players", []):
            for s in t.get("statistics", []):
                for a in s.get("athletes", []):
                    ath = a.get("athlete") or {}
                    if ath.get("id"):
                        names[str(ath["id"])] = ath.get("displayName", "")
        nba = by_game.get(gid, {})
        lines = {}
        for it in items:
            stat = STATS.get((it.get("type") or {}).get("name"))
            ref = ((it.get("athlete") or {}).get("$ref") or "")
            if not stat or "/athletes/" not in ref:
                continue
            aid = ref.split("/athletes/")[1].split("?")[0]
            pid = nba.get(norm(names.get(aid, "")))
            if not pid:
                continue
            od = it.get("odds") or {}
            tot, am = od.get("total") or {}, od.get("american") or {}
            rec = lines.setdefault(str(pid), {}).setdefault(stat, {"o": [], "c": []})
            for key, src in (("o", "open"), ("c", "value")):
                ln, pr = num(tot.get(src)), prob(am.get(src))
                if ln is not None:
                    rec[key].append((abs((pr if pr is not None else 0.0) - 0.5), ln))
        # main line: the one priced closest to 50/50 (ties: the most listed)
        def m(a):
            if not a:
                return None
            best = min(d for d, _ in a)
            near = [ln for d, ln in a if d <= best + 0.03]
            return max(set(near), key=near.count)
        return gid, {"prov": prov, "players": {pid: {s: [m(v["o"]), m(v["c"])] for s, v in ss.items()} for pid, ss in lines.items()}}

    with ThreadPoolExecutor(max_workers=4) as ex:
        for n, (gid, rec) in enumerate(ex.map(one, todo)):
            if rec is None:
                continue
            if rec:
                saved["games"][gid] = rec
            saved["done"].append(gid)
            if n % 50 == 0 or n == len(todo) - 1:
                json.dump(saved, open(out, "w", encoding="utf-8"))
                print(f"  {season}: {n + 1}/{len(todo)} done, {len(saved['games'])} games with props", flush=True)
    json.dump(saved, open(out, "w", encoding="utf-8"))
    print(season, "done:", len(saved["games"]), "of", len(games), "games have props", flush=True)
