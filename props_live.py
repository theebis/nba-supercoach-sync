"""Bookmakers' player props -> this round's SCHOOPS projection (4 Dec 2026).

Per game with lines (ESPN's free public odds API, the first bookmaker that lists props; opening lines, as tested):
props SC score = pts + reb + ast + 2 stl + 2 blk - tov - missed shots (his missed field goals + free throws per point
this season x pts; a stat without a line = his season average a game, from data/games.json). Blend per game:
    PROPS_W x props + (1 - PROPS_W) x exp_ppg, at his chance of playing (exp_games / games)
added to proj_v2 / proj_lo / proj_hi as p["props_adj"] (the attach_locks record keeps it, so every round can be
judged with and without props). Only before a player's first game of the round (mid-round, apply_round_progress
takes over). Tested before it went live: 4 past seasons (advisor +1.31 goal pts a question, t 3.7) and real Rounds
2-6 (+1.83, t 7.2; Rounds 5-6 level). Lines usually exist about a day before tip-off, so only the next two US days
are read. Unofficial feed: any failure leaves the projections exactly as the model made them.
SCHOOPS_NO_PROPS=1 turns it off (tests; or a quick off switch)."""
import json, os, time
from datetime import datetime, timedelta, timezone

PROPS_W = 0.45   # same as scripts/lib/props_blend.mjs (chosen on 2024-25 in scripts/history/props_research.py)
SEASON_START = "2026-10-20"   # regular season (data/games.json also has preseason games)
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0"}
SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={d}"
CORE = "https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/{e}/competitions/{e}"
STATS = {"Total Points": "pts", "Total Rebounds": "reb", "Total Assists": "ast", "Total Steals": "stl", "Total Blocks": "blk",
         "Total Turnovers": "tov"}
ROOT = os.path.dirname(os.path.abspath(__file__))


def _get(url, tries=3):
    from curl_cffi import requests
    for a in range(tries):
        try:
            r = requests.get(url, headers=UA, impersonate="chrome", timeout=20)
            if r.status_code == 200:
                return r.json()
            if r.status_code == 404:
                return None
        except Exception:
            pass
        time.sleep(1.5 * (a + 1))
    return None


def _num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def _prob(a):
    """implied chance from American odds (+150 -> 0.40, -150 -> 0.60)"""
    a = _num(str(a).replace("+", "")) if a is not None else None
    if not a:
        return None
    return -a / (-a + 100) if a < 0 else 100 / (a + 100)


def main_lines(items, field="open"):
    """{espn athlete id: {stat: main line}} for `field` ('open' or 'current'); main line = the one priced closest
    to 50/50 (a bookmaker's alternate-line ladder at long odds is ignored), ties -> the most listed"""
    raw = {}
    for it in items:
        stat = STATS.get((it.get("type") or {}).get("name"))
        ref = ((it.get("athlete") or {}).get("$ref") or "")
        if not stat or "/athletes/" not in ref:
            continue
        aid = ref.split("/athletes/")[1].split("?")[0].split("/")[0]
        od = it.get("odds") or {}
        ln, pr = _num((od.get("total") or {}).get(field)), _prob((od.get("american") or {}).get(field))
        if ln is None:
            continue
        raw.setdefault(aid, {}).setdefault(stat, []).append((abs((pr if pr is not None else 0.0) - 0.5), ln))
    out = {}
    for aid, ss in raw.items():
        for stat, a in ss.items():
            best = min(d for d, _ in a)
            near = [ln for d, ln in a if d <= best + 0.03]
            out.setdefault(aid, {})[stat] = max(set(near), key=near.count)
    return out


def fetch_lines(us_dates, get=_get):
    """{espn event id: {"t": tip-off ISO, "lines": {athlete id: {stat: line}}}} for games not yet started"""
    games = {}
    for d in us_dates:
        sb = get(SCOREBOARD.format(d=d.replace("-", ""))) or {}
        for ev in sb.get("events", []):
            if ((ev.get("status") or {}).get("type") or {}).get("state") != "pre":
                continue
            e = str(ev.get("id"))
            o = get(CORE.format(e=e) + "/odds") or {}
            provs = [i["provider"]["id"] for i in o.get("items", []) if "live" not in (i.get("provider") or {}).get("name", "").lower()]
            for pv in provs:
                pb = get(CORE.format(e=e) + f"/odds/{pv}/propBets?limit=1000") or {}
                items = pb.get("items") or []
                for page in range(2, (pb.get("pageCount") or 1) + 1):
                    items += (get(CORE.format(e=e) + f"/odds/{pv}/propBets?limit=1000&page={page}") or {}).get("items", [])
                if items:
                    games[e] = {"t": ev.get("date"), "lines": main_lines(items, "open"), "cur": main_lines(items, "current")}
                    break
    return games


def season_totals(games_path=None):
    """{espn athlete id: totals over his regular-season games with minutes} from data/games.json"""
    path = games_path or os.path.join(ROOT, "data", "games.json")
    try:
        with open(path, encoding="utf-8") as f:
            rows = json.load(f).get("rows", [])
    except Exception:
        return {}
    tot = {}
    for r in rows:
        if (r.get("min") or 0) <= 0 or str(r.get("t", ""))[:10] < SEASON_START:
            continue
        T = tot.setdefault(str(r.get("id")), {"gp": 0})
        T["gp"] += 1
        for k in ("pts", "reb", "ast", "stl", "blk", "to", "fga", "fgm", "fta", "ftm"):
            T[k] = T.get(k, 0) + (r.get(k) or 0)
    return tot


def estimate(lines, T):
    """SuperCoach score a game from one player's lines; None with fewer than 3 games this season"""
    if not T or T.get("gp", 0) < 3:
        return None
    avg = lambda k: T.get(k, 0) / T["gp"]
    val = lambda s, k: lines[s] if lines.get(s) is not None else avg(k)
    pts = val("pts", "pts")
    mpp = (T.get("fga", 0) - T.get("fgm", 0) + T.get("fta", 0) - T.get("ftm", 0)) / max(1, T.get("pts", 0))
    return pts + val("reb", "reb") + val("ast", "ast") + 2 * val("stl", "stl") + 2 * val("blk", "blk") - val("tov", "to") - mpp * pts


def espn_id(p):
    ph = str(p.get("photo") or "")
    if "/players/full/" not in ph:
        return None
    return ph.rsplit("/", 1)[-1].split(".")[0] or None


def blend(players, games, totals, round_tips, w=PROPS_W):
    """Adds props to every player with lines for one of his round games (round_tips: {team: [tip ISO, ...]} of this
    round's games) who hasn't played yet this round. Sets p["props"] = [[tip, est], ...] and p["props_adj"].
    Also silently logs current-line estimates (p["props_cur"], p["props_move"]) for Line Moves research (6 Dec 2026)
    without changing projections (projections stay on opening lines, as tested on both exams)."""
    by_aid = {}
    cur_by_aid = {}
    for e, g in games.items():
        for aid, ln in g["lines"].items():
            by_aid.setdefault(aid, []).append((g["t"], ln))
        for aid, ln in (g.get("cur") or {}).items():
            cur_by_aid.setdefault(aid, {})[g["t"]] = ln
    n = 0
    for p in players:
        aid = espn_id(p)
        if not aid or aid not in by_aid:
            continue
        games_n, ppg = int(p.get("games") or 0), float(p.get("exp_ppg") or 0)
        if games_n <= 0 or ppg <= 0 or int(p.get("games_played") or 0) > 0:
            continue
        tips = [_ts(t) for t in round_tips.get(p.get("team"), [])]
        ests = []
        c_ests = []
        for t, ln in by_aid[aid]:
            tt = _ts(t)
            if tt is None or not any(x is not None and abs(x - tt) < 3 * 3600 for x in tips):
                continue   # not one of his games this round
            est = estimate(ln, totals.get(aid))
            if est is not None:
                ests.append([t, round(est, 1)])
                cur_ln = (cur_by_aid.get(aid) or {}).get(t)
                if cur_ln:
                    c_est = estimate(cur_ln, totals.get(aid))
                    if c_est is not None:
                        c_ests.append([t, round(c_est, 1)])
        if not ests:
            continue
        chance = min(1.0, float(p.get("exp_games") or 0) / games_n)
        delta = sum((w * est + (1 - w) * ppg - ppg) * chance for _, est in ests)
        for k in ("proj_v2", "proj_lo", "proj_hi"):
            if isinstance(p.get(k), (int, float)):
                p[k] = max(0, int(round(p[k] + delta)))
        p["props"] = ests
        p["props_adj"] = round(delta, 1)
        if c_ests:
            p["props_cur"] = c_ests
            p["props_move"] = round(c_ests[0][1] - ests[0][1], 1)
        n += 1
    return n


def _ts(t):
    try:
        return datetime.fromisoformat(str(t).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def attach(live_data, round_num, now=None, get=_get, games_path=None):
    """The whole step, never raising: returns how many players' projections moved."""
    for p in live_data.get("players", []):   # last sync's props never linger (the model's numbers are fresh each sync)
        p.pop("props", None); p.pop("props_adj", None); p.pop("props_cur", None); p.pop("props_move", None)
    now = now or datetime.now(timezone.utc)
    # always written (a snapshot that had a top-level field must keep it: check_data.py)
    live_data["propsInfo"] = {"at": now.isoformat(), "games": 0, "players": 0, "w": PROPS_W}
    if os.environ.get("SCHOOPS_NO_PROPS") == "1":
        live_data["propsInfo"]["off"] = True
        return 0
    try:
        fx = (live_data.get("fixtures") or {}).get(str(round_num)) or []
        tips, dates = {}, set()
        us_now = (now - timedelta(hours=5)).date()
        window = {us_now.isoformat(), (us_now + timedelta(days=1)).isoformat()}
        for g in fx:
            t = _ts(g.get("t"))
            if t is None:
                continue
            for team in (g.get("home"), g.get("away")):
                tips.setdefault(team, []).append(g["t"])
            d = (datetime.fromtimestamp(t, timezone.utc) - timedelta(hours=5)).date().isoformat()
            if d in window and t > now.timestamp():
                dates.add(d)
        if not dates:
            print("Player props: no round games in the next two days.")
            return 0
        games = fetch_lines(sorted(dates), get=get)
        n = blend(live_data.get("players", []), games, season_totals(games_path), tips)
        live_data["propsInfo"] = {"at": now.isoformat(), "games": len(games), "players": n, "w": PROPS_W}
        print(f"Player props: {len(games)} upcoming games with lines, {n} players' projections blended ({int(PROPS_W * 100)}% props).")
        return n
    except Exception as err:   # an unofficial feed: never let it block projections
        print(f"Player props skipped: {err}")
        return 0
