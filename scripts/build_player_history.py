"""Past seasons on the player page: each current player's SuperCoach average in the last 4 NBA seasons.

Reads NBA.com regular-season game logs (stats.nba.com `playergamelogs`, downloaded by scripts/history/fetch_logs.py into
$SCHOOPS_HISTORY_DIR/raw, default .private/lab/multi_season/raw) and scores every game with SuperCoach's formula
(pts + reb + ast + 2 stl + 2 blk - turnovers - missed FG - missed FT). Writes data/player_history.json:

    {"built": "...", "seasons": ["2025-26", ...], "players": {"<SuperCoach id>": {"2025-26": [games, avg, min, best, team], ...}}}

Past seasons don't change, so this runs by hand once a season (or when new players join the game):
    python scripts/build_player_history.py
"""
import json
import os
import re
import sys
import unicodedata
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MS = os.environ.get("SCHOOPS_HISTORY_DIR") or os.path.join(ROOT, ".private", "lab", "multi_season")
SEASONS = ["2025-26", "2024-25", "2023-24", "2022-23"]


def norm(name):
    s = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", s)
    return re.sub(r"[^a-z]", "", s)


def sc_score(r):
    return (r["PTS"] + r["REB"] + r["AST"] + 2 * r["STL"] + 2 * r["BLK"] - r["TOV"]
            - (r["FGA"] - r["FGM"]) - (r["FTA"] - r["FTM"]))


def main():
    data = json.load(open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8"))
    ids_path = os.path.join(MS, "sc_to_nba_ids.json")
    sc_to_nba = json.load(open(ids_path, encoding="utf-8")) if os.path.exists(ids_path) else {}
    out = {}
    for season in SEASONS:
        path = os.path.join(MS, "raw", f"gamelogs_{season}.json")
        if not os.path.exists(path):
            print(f"no game logs for {season} ({path})", file=sys.stderr)
            continue
        raw = json.load(open(path, encoding="utf-8"))
        h = raw["headers"]
        per_id, name_ids = {}, {}
        for row in raw["rows"]:
            r = dict(zip(h, row))
            if not r.get("MIN"):
                continue
            pid = str(r["PLAYER_ID"])
            a = per_id.setdefault(pid, {"g": 0, "sc": 0, "min": 0.0, "hi": None, "teams": []})
            s = sc_score(r)
            a["g"] += 1
            a["sc"] += s
            a["min"] += float(r["MIN"] or 0)
            a["hi"] = s if a["hi"] is None else max(a["hi"], s)
            if r["TEAM_ABBREVIATION"] not in a["teams"]:
                a["teams"].append(r["TEAM_ABBREVIATION"])
            name_ids.setdefault(norm(r["PLAYER_NAME"]), set()).add(pid)
        for p in data["players"]:
            pid = str(sc_to_nba.get(str(p["id"]), "")) or None
            if not pid or pid not in per_id:
                cand = name_ids.get(norm(p["name"])) or set()
                pid = next(iter(cand)) if len(cand) == 1 else None  # a name two players share: skip, never guess
            a = per_id.get(pid) if pid else None
            if not a or not a["g"]:
                continue
            out.setdefault(str(p["id"]), {})[season] = [a["g"], round(a["sc"] / a["g"], 1), round(a["min"] / a["g"], 1), a["hi"], "/".join(a["teams"])]
    res = {"built": datetime.now(timezone.utc).isoformat(timespec="seconds"), "seasons": SEASONS, "players": out}
    dest = os.path.join(ROOT, "data", "player_history.json")
    with open(dest, "w", encoding="utf-8") as f:
        json.dump(res, f, separators=(",", ":"))
    print(f"{len(out)} of {len(data['players'])} players have past seasons -> {dest} ({os.path.getsize(dest) // 1024} KB)")


if __name__ == "__main__":
    main()
