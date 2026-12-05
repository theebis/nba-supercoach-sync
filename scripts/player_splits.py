"""With / without a teammate, for the player page: a player's SuperCoach average this season in games his key
teammates played vs games they sat out.

Reads data/games.json (ESPN box scores, fetch_games.py: a row per player per game, sit-outs as `dnp`) and
supercoach_data.json, writes data/player_splits.json:

    {"built": "...", "players": {"<SC id>": [[teammate SC id, with avg, with games, without avg, without games], ...]}}

Key teammates = the 4 best scorers on his team (season average 20+, 5+ games) who have missed at least one of his games.
Small samples are kept (the page greys them out); nothing is hidden or rounded away. Run by fetch-games.yml after
the box scores:  python scripts/player_splits.py
"""
import json
import os
import re
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ESPN_TO_SC = {"GS": "GSW", "NO": "NOP", "NY": "NYK", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS"}
KEY_MATES = 4
MATE_MIN = 20  # teammates averaging 20+ SC: a bench player sitting by coach's choice says nothing


def norm(name):
    import unicodedata
    s = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]", "", re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", s))


def sc_score(r):
    return (r["pts"] + r["reb"] + r["ast"] + 2 * r["stl"] + 2 * r["blk"] - r["to"]
            - (r["fga"] - r["fgm"]) - (r["fta"] - r["ftm"]))


def build(data, games):
    # ESPN athlete id -> SuperCoach player (photo link first, then name + team)
    by_espn, by_name = {}, {}
    for p in data["players"]:
        m = re.search(r"/full/(\d+)\.png", p.get("photo") or "")
        if m:
            by_espn[m.group(1)] = p
        by_name.setdefault((p["team"], norm(p["name"])), p)
    # per team, per game: who played (SC id -> score) and who sat out
    played, sat, gtime, first = {}, {}, {}, {}
    for r in games["rows"]:
        team = ESPN_TO_SC.get(r.get("team"), r.get("team"))
        p = by_espn.get(str(r.get("id"))) or by_name.get((team, norm(r.get("name"))))
        if not p or p["team"] != team:
            continue  # only his current team's games (a traded player's old team is someone else's story)
        key = (team, r["e"])
        gtime[key] = r["t"]
        first[p["id"]] = min(first.get(p["id"], r["t"]), r["t"])
        if r.get("dnp") or not r.get("min"):
            sat.setdefault(key, set()).add(p["id"])
        else:
            played.setdefault(key, {})[p["id"]] = sc_score(r)
    # season average per player (games played)
    tot = {}
    for g in played.values():
        for pid, s in g.items():
            a = tot.setdefault(pid, [0, 0])
            a[0] += s
            a[1] += 1
    avg = {pid: a[0] / a[1] for pid, a in tot.items() if a[1] >= 5}
    team_of = {p["id"]: p["team"] for p in data["players"]}
    out = {}
    for pid in tot:
        team = team_of.get(pid)
        mine = [k for k, g in played.items() if k[0] == team and pid in g]
        if len(mine) < 3:
            continue
        mates = sorted((m for m in avg if m != pid and team_of.get(m) == team and avg[m] >= MATE_MIN), key=lambda m: -avg[m])
        rows = []
        for m in mates:
            w = [played[k][pid] for k in mine if m in played[k]]
            # sat out = a DNP row, or no row at all (ESPN leaves injured players out of the box score) once he'd
            # joined the team (his first game for them)
            wo = [played[k][pid] for k in mine if m not in played[k] and (m in sat.get(k, set()) or gtime[k] >= first.get(m, "9"))]
            if not wo or not w:
                continue
            rows.append([m, round(sum(w) / len(w), 1), len(w), round(sum(wo) / len(wo), 1), len(wo)])
            if len(rows) >= KEY_MATES:
                break
        if rows:
            out[str(pid)] = rows
    return out


def main():
    data = json.load(open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8"))
    games = json.load(open(os.path.join(ROOT, "data", "games.json"), encoding="utf-8"))
    out = build(data, games)
    dest = os.path.join(ROOT, "data", "player_splits.json")
    with open(dest, "w", encoding="utf-8") as f:
        json.dump({"built": datetime.now(timezone.utc).isoformat(timespec="seconds"), "players": out}, f, separators=(",", ":"))
    print(f"with/without splits for {len(out)} players -> {dest} ({os.path.getsize(dest) // 1024} KB)")


if __name__ == "__main__":
    main()
