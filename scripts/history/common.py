"""Shared loaders for the past-season lab (scripts/history/).

The code lives here; the data (NBA.com game logs, rebuilt seasons, results) stays private and local:
$SCHOOPS_HISTORY_DIR, default .private/lab/multi_season (git-ignored). Copy it to the private repo to keep it.
"""
import json, os, re, unicodedata, datetime as dt, collections
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HERE = os.environ.get("SCHOOPS_HISTORY_DIR") or os.path.join(REPO, ".private", "lab", "multi_season")
RAW = os.path.join(HERE, "raw")

def sc_points(r):
    return (r["PTS"] + r["REB"] + r["AST"] + 2 * r["STL"] + 2 * r["BLK"] - r["TOV"]
            - (r["FGA"] - r["FGM"]) - (r["FTA"] - r["FTM"]))

def norm(name):
    s = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[.'`]", "", s); s = re.sub(r"[^a-z0-9 ]", " ", s)
    s = re.sub(r"\b(jr|sr|ii|iii|iv|v)\b", "", s)
    return " ".join(s.split())

def load_logs(season):
    d = json.load(open(os.path.join(RAW, f"gamelogs_{season}.json")))
    H = d["headers"]; out = []
    for row in d["rows"]:
        r = dict(zip(H, row))
        out.append({"pid": r["PLAYER_ID"], "name": r["PLAYER_NAME"], "team": r["TEAM_ABBREVIATION"],
                    "gid": r["GAME_ID"], "date": r["GAME_DATE"][:10], "matchup": r["MATCHUP"],
                    "min": r["MIN"] or 0.0, "sc": sc_points(r)})
    return out

def load_schedule(season):
    ls = json.load(open(os.path.join(RAW, f"schedule_{season}.json")))["leagueSchedule"]
    games = []; asg = None; final = None
    for gd in ls["gameDates"]:
        for g in gd["games"]:
            gid = g["gameId"]
            if "All-Star Championship" in (g.get("gameLabel") or ""): asg = g["gameDateEst"][:10]
            if gid[:3] == "006" and "Championship" in (g.get("gameSubLabel") or ""): final = g["gameDateEst"][:10]
            if gid[2] != "2": continue
            if g.get("postponedStatus") not in (None, "N", ""): pass
            games.append({"gid": gid, "date": g["gameDateEst"][:10], "utc": g.get("gameDateTimeUTC"),
                          "home": g["homeTeam"]["teamTricode"], "away": g["awayTeam"]["teamTricode"],
                          "ko": g.get("gameSubtype") == "in-season-knockout", "label": g.get("gameSubLabel") or ""})
    return games, asg, final

def monday(x):
    D = dt.date.fromisoformat(x); return (D - dt.timedelta(days=D.weekday())).isoformat()

def build_name_index(*logsets):
    """norm name -> {pid}; team -> {pid: norm name}"""
    full = collections.defaultdict(set); team = collections.defaultdict(dict)
    for logs in logsets:
        for r in logs:
            n = norm(r["name"]); full[n].add(r["pid"]); team[r["team"]][r["pid"]] = n
    return full, team

def match_pid(name, team, idx):
    """Exact normalised name; else same team with same last name + first initial (Alex/Alexandre Sarr, GG/Gregory Jackson)
    or the same words in another order (Yang Hansen / Hansen Yang). Never guesses between two candidates."""
    full, teams = idx; n = norm(name); parts = n.split()
    c = full.get(n)
    if c and len(c) == 1: return next(iter(c))
    if not parts: return None
    hits = {pid for pid, m in teams.get(team, {}).items()
            if (m.split()[-1] == parts[-1] and m[:1] == n[:1]) or sorted(m.split()) == sorted(parts)}
    return next(iter(hits)) if len(hits) == 1 else None


MAGIC = 653444
def r10k(v): return int(round(v / 10000.0)) * 10000

def season_ppg(logs):
    t = collections.defaultdict(lambda: [0, 0])
    for r in logs:
        a = t[r["pid"]]; a[0] += r["sc"]; a[1] += 1
    return {k: (v[0] / v[1], v[1]) for k, v in t.items()}

def seed_price(pid, ppg1, ppg2):
    """Round 1 price, learned on the real 2026-27 Round 1 (scripts/r1_price_study.py):
    last season's SC PPG x 653,444 (<15 games: x1 if he played 30+ the season before, else x0.75; x0.8 if he missed last season and the season before is used);
    below $4.25M: $4.25M if that PPG >= 3, else $3.9M; no NBA games in either season = $3.75M."""
    if pid in ppg1:
        ppg, g = ppg1[pid]
        if g >= 15: f, how = 1.0, "ppg"
        elif ppg2.get(pid, (0, 0))[1] >= 30: f, how = 1.0, "ppg_few_games_established"
        else: f, how = 0.75, "ppg_few_games"
    elif pid in ppg2:
        ppg, g = ppg2[pid]; f = 0.8; how = "ppg_two_seasons_ago"
    else:
        return 3750000, "rookie"
    eff = ppg * f; v = r10k(eff * MAGIC)
    if v >= 4250000: return v, how
    return (4250000, "tier") if eff >= 3.0 else (3900000, "tier")
