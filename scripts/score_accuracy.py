"""How close are SCHOOPS's own scores (ESPN box scores + the SuperCoach formula) to SuperCoach's official round scores?

For every finished round: each player's round total from the box scores in data/games.json, scored as
pts + reb + ast + 2 stl + 2 blk - turnovers - missed FG - missed FT, against `actual_points` in history/round_N.json.
Prints exact / within 1 / within 3 hit rates, the average miss, and the biggest misses. Only players whose game count
agrees with SuperCoach's are scored for points (a different count means a round-boundary or name-matching problem,
reported separately).

    python scripts/score_accuracy.py            # all finished rounds
    python scripts/score_accuracy.py --json out.json
"""
import json
import os
import re
import sys
import unicodedata
from collections import defaultdict
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ESPN_TO_SC = {"GS": "GSW", "NO": "NOP", "NY": "NYK", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS"}
try:
    from zoneinfo import ZoneInfo
    SYD = ZoneInfo("Australia/Sydney")
except Exception:
    SYD = timezone(timedelta(hours=11))


# SuperCoach name -> ESPN box-score name, for the few players whose ESPN photo id we don't have (outside audit, 2 Dec)
ALIASES = {"alexandresarr": "alexsarr", "christophercenac": "chriscenac", "ejharkless": "elijahharkless",
           "gregoryjackson": "ggjackson", "hansenyang": "yanghansen"}


def ghost_rows(rows):
    """Box-score rows to ignore: a 0-minute, no-stats row for a player who has ANOTHER row the same day (traded that
    day: ESPN listed him on both teams, e.g. Nique Clifford, 26 Nov). Other 0-minute rows count: SuperCoach counted
    15 of 18 empty 0-minute appearances as games."""
    empty = lambda r: not r.get("min") and not any(r.get(k) for k in ("pts", "reb", "ast", "stl", "blk", "to", "fga", "fta"))
    days = {}
    for r in rows:
        if not r.get("dnp"):
            try:
                day_et = (datetime.fromisoformat(str(r["t"]).replace("Z", "+00:00")).astimezone(timezone.utc) - timedelta(hours=5)).strftime("%Y-%m-%d")
            except Exception:
                day_et = str(r["t"])[:10]
            days.setdefault((str(r.get("id")), day_et), []).append(r)
    return {id(r) for v in days.values() if len(v) > 1 for r in v if empty(r)}


def norm(name):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", s)
    s = re.sub(r"[^a-z]", "", s)
    return ALIASES.get(s, s)


def sc_score(r):
    return (r["pts"] + r["reb"] + r["ast"] + 2 * r["stl"] + 2 * r["blk"] - r["to"]
            - (r["fga"] - r["fgm"]) - (r["fta"] - r["ftm"]))


def _syd_date(t):
    dt = datetime.fromisoformat(str(t).replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(SYD).date()


def round_starts(root=ROOT):
    """{round_num: first Sydney game date} derived from saved fixtures (R5+), with 7-day fallback for R1-R4.
    Prevents Round 8+ games from being misassigned into Round 7 (which is two weeks around the NBA Cup)."""
    r7_anchor = datetime(2026, 12, 1).date()
    starts = {n: r7_anchor - timedelta(days=7 * (7 - n)) for n in range(1, 5)}
    files = [os.path.join(root, "supercoach_data.json")]
    hist_dir = os.path.join(root, "history")
    if os.path.isdir(hist_dir):
        for fname in sorted(os.listdir(hist_dir)):
            if fname.startswith("round_") and fname.endswith(".json"):
                files.append(os.path.join(hist_dir, fname))
    for path in files:
        if not os.path.exists(path):
            continue
        try:
            doc = json.load(open(path, encoding="utf-8"))
        except Exception:
            continue
        for r_key, games in (doc.get("fixtures") or {}).items():
            try:
                rn = int(r_key)
            except (TypeError, ValueError):
                continue
            dates = [_syd_date(g["t"]) for g in (games or []) if g.get("t")]
            if dates:
                first = min(dates)
                if rn not in starts or first < starts[rn]:
                    starts[rn] = first
    return starts


def round_fixtures(root=ROOT):
    """{round_num: [(tip_dt, team_a, team_b), ...]} from saved fixtures."""
    out = {}
    files = [os.path.join(root, "supercoach_data.json")]
    hist_dir = os.path.join(root, "history")
    if os.path.isdir(hist_dir):
        for fname in sorted(os.listdir(hist_dir)):
            if fname.startswith("round_") and fname.endswith(".json"):
                files.append(os.path.join(hist_dir, fname))
    for path in files:
        if not os.path.exists(path):
            continue
        try:
            doc = json.load(open(path, encoding="utf-8"))
        except Exception:
            continue
        for r_key, games in (doc.get("fixtures") or {}).items():
            try:
                rn = int(r_key)
            except (TypeError, ValueError):
                continue
            if rn in out or not games:
                continue
            parsed = []
            for g in games:
                if not g.get("t"):
                    continue
                dt = datetime.fromisoformat(str(g["t"]).replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                parsed.append((dt, g.get("home") or g.get("h"), g.get("away") or g.get("a")))
            if parsed:
                out[rn] = parsed
    return out


def _matches_fixture(t, team, fixtures):
    dt = datetime.fromisoformat(str(t).replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    for fdt, h, a in fixtures:
        if team in (h, a) and abs((dt - fdt).total_seconds()) <= 18 * 3600:
            return True
    return False


def round_of(t, starts):
    """Round number for a tip-off time using Sydney dates from round_starts()."""
    day = _syd_date(t)
    rnd = None
    for n, s in sorted(starts.items()):
        if day >= s:
            rnd = n
    return rnd


def nba_scores(starts, live, fixtures_by_round=None):
    """(round, team, normname) and (round, "name", normname) -> [points, games] from NBA.com's box scores."""
    path = os.path.join(ROOT, "data", "nba_games.json")
    if not os.path.exists(path):
        return None
    box = json.load(open(path, encoding="utf-8"))
    out = defaultdict(lambda: [0, 0])
    fixtures_by_round = fixtures_by_round or {}
    for r in box.get("rows", []):
        if not r.get("played"):
            continue
        rnd = round_of(r["t"], starts)
        if not rnd or rnd >= live:
            continue
        fx = fixtures_by_round.get(rnd)
        if fx and not _matches_fixture(r["t"], r["team"], fx):
            continue
        nk = norm(r["name"])
        pts = int(r.get("sc") or 0)
        for k in ((rnd, r["team"], nk), (rnd, "name", nk)):
            out[k][0] += pts
            out[k][1] += 1
    return out


def compute(source="espn"):
    """source "espn" (data/games.json) or "nba" (data/nba_games.json; None when that file doesn't exist yet)"""
    data = json.load(open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8"))
    live = int(data["round"])
    games = json.load(open(os.path.join(ROOT, "data", "games.json"), encoding="utf-8"))
    starts = round_starts(ROOT)
    fixtures_by_round = round_fixtures(ROOT)
    ours = defaultdict(lambda: [0, 0])  # (round, team, normname) -> [points, games]
    if source == "nba":
        ours = nba_scores(starts, live, fixtures_by_round)
        if ours is None:
            return None
    ghosts = ghost_rows(games["rows"])
    for r in ([] if source == "nba" else games["rows"]):
        if r.get("dnp") or id(r) in ghosts:  # SuperCoach counts 0-minute appearances, not sit-outs (731 of 740)
            continue
        rnd = round_of(r["t"], starts)
        if not rnd or rnd >= live:
            continue
        team = ESPN_TO_SC.get(r["team"], r["team"])
        fx = fixtures_by_round.get(rnd)
        if fx and not _matches_fixture(r["t"], team, fx):
            continue
        for key in ((rnd, team, norm(r["name"])), (rnd, "id", str(r.get("id")))):
            ours[key][0] += sc_score(r)
            ours[key][1] += 1
    out = {"rounds": {}, "worst": []}
    tot = defaultdict(int)
    for rnd in range(1, live):
        path = os.path.join(ROOT, "history", f"round_{rnd}.json")
        if not os.path.exists(path):
            continue
        snap = json.load(open(path, encoding="utf-8"))
        st = defaultdict(int)
        for p in snap["players"]:
            gp = int(p.get("games_played") or 0)
            if gp == 0:
                continue
            sc = p.get("actual_points")
            if sc is None:
                continue
            m = re.search(r"/full/(\d+)\.png", p.get("photo") or "")  # ESPN athlete id from his photo link
            nk = norm(p["name"])
            mine = (ours.get((rnd, "id", m.group(1))) if m else None) or ours.get((rnd, p["team"], nk)) or (ours.get((rnd, "name", nk)) if source == "nba" else None)
            st["players"] += 1
            if not mine:
                st["unmatched"] += 1
                continue
            if mine[1] != gp:
                st["games_differ"] += 1
                continue
            diff = mine[0] - int(sc)
            st["scored"] += 1
            st["exact"] += diff == 0
            st["within1"] += abs(diff) <= 1
            st["within3"] += abs(diff) <= 3
            st["abs"] += abs(diff)
            if diff:
                out["worst"].append({"round": rnd, "name": p["name"], "ours": mine[0], "sc": int(sc), "games": gp})
        out["rounds"][rnd] = dict(st)
        for k, v in st.items():
            tot[k] += v
    out["total"] = dict(tot)
    out["worst"].sort(key=lambda x: -abs(x["ours"] - x["sc"]))
    out["worst"] = out["worst"][:15]
    return out


def main():
    out = compute()
    pct = lambda a, b: f"{100 * a / b:.1f}%" if b else "-"
    print("Round  players  scored  exact   within 1  within 3  avg miss  (games differ / unmatched)")
    for rnd, st in list(out["rounds"].items()) + [("All", out["total"])]:
        n = st.get("scored", 0)
        print(f"{str(rnd):>5}  {st.get('players', 0):>7}  {n:>6}  {pct(st.get('exact', 0), n):>6}  {pct(st.get('within1', 0), n):>8}  "
              f"{pct(st.get('within3', 0), n):>8}  {st.get('abs', 0) / n if n else 0:>8.2f}  ({st.get('games_differ', 0)} / {st.get('unmatched', 0)})")
    if out["worst"]:
        print("\nBiggest differences (ours vs SuperCoach):")
        for w in out["worst"][:10]:
            print(f"  R{w['round']} {w['name']}: {w['ours']} vs {w['sc']} ({w['games']} games)")
    if "--json" in sys.argv:
        json.dump(out, open(sys.argv[sys.argv.index("--json") + 1], "w"), indent=1, default=str)


if __name__ == "__main__":
    main()
