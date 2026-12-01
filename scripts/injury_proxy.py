#!/usr/bin/env python3
"""
Injury news rebuilt for rounds from before SCHOOPS saved ESPN's injury report (Rounds 2-6), from what was public
at lockout: the box scores (data/games.json, scripts/fetch_games.py). A player who had been playing for his team but
was missing from its most recent game(s) before lockout (not in the box score, or "did not play" for an injury
reason; a coach's decision doesn't count) is flagged:
  missed 3+ games in a row -> "Out"          missed 1-2 -> "Day-To-Day"
Nothing after lockout is used. Used by the Trade Advisor replay / lab reconstruction (scripts/lib/replay_round.mjs)
and to test whether it predicts missed games:
  python scripts/injury_proxy.py ROUND LOCKOUT_ISO       -> JSON {sc_id: {status, detail, missed}} on stdout
  python scripts/injury_proxy.py --eval                  -> how flagged players really played, Rounds 2-6
"""
import json
import os
import re
import sys
import unicodedata
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ESPN_TO_SC = {"GS": "GSW", "NO": "NOP", "NY": "NYK", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS"}


def norm(name):
    s = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", s)
    return re.sub(r"[^a-z]", "", s)


def load_games():
    with open(os.path.join(ROOT, "data", "games.json"), encoding="utf-8") as f:
        return json.load(f)


def parse_t(s):
    return datetime.fromisoformat(str(s).replace("Z", "+00:00"))


def default_lockout(rnd):
    # Tuesday 11 AM AEDT lockouts (Round 6: 24 Nov 00:00 UTC), as the replay assumes when fixtures are missing
    return datetime(2026, 11, 24, tzinfo=timezone.utc) - timedelta(days=7 * (6 - rnd))


def flags(games, lockout, sc_players):
    """{sc_id: {status, detail, missed}} for players missing from their team's latest games before `lockout`."""
    before = {eid: g for eid, g in games["games"].items() if parse_t(g["t"]) < lockout}
    team_games = {}
    for eid, g in before.items():
        for t in g["teams"]:
            team_games.setdefault(t, []).append((parse_t(g["t"]), eid))
    for t in team_games:
        team_games[t].sort(reverse=True)  # latest first
    rows_by_game = {}
    played = {}  # espn id -> latest (time, team) with minutes
    for r in games["rows"]:
        if r["e"] not in before:
            continue
        rows_by_game.setdefault(r["e"], {})[r["id"]] = r
        if not r["dnp"] and r["min"] > 0:
            t = parse_t(r["t"])
            if r["id"] not in played or t > played[r["id"]][0]:
                played[r["id"]] = (t, r["team"], r["name"])
    out = {}
    by_key = {}
    for p in sc_players:
        by_key[(norm(p["name"]), p.get("team"))] = p
    for eid_player, (last_t, team, name) in played.items():
        missed, detail = 0, ""
        for t, eid in team_games.get(team, []):
            if t <= last_t:
                break
            r = rows_by_game.get(eid, {}).get(eid_player)
            if r and r["dnp"] and "COACH" in (r["reason"] or "").upper():
                missed = -1  # healthy scratch: not injury news
                break
            missed += 1
            if r and r["reason"] and not detail:
                detail = r["reason"].title()
        if missed <= 0:
            continue
        sc = by_key.get((norm(name), ESPN_TO_SC.get(team, team)))
        if not sc:
            continue
        out[str(sc["id"])] = {"status": "Out" if missed >= 3 else "Day-To-Day", "missed": missed,
                              "detail": f"Missed his team's last {missed} game{'s' if missed > 1 else ''} before lockout" + (f" ({detail})" if detail else "")}
    return out


def history(rnd):
    path = os.path.join(ROOT, "history", f"round_{rnd}.json")
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def evaluate():
    games = load_games()
    print("Round | flagged | Out: played / scheduled | Day-To-Day: played / scheduled | everyone else (played before)")
    for rnd in range(2, 7):
        h = history(rnd)
        if not h:
            continue
        fl = flags(games, default_lockout(rnd), h["players"])
        prev = {str(p["id"]): p for p in (history(rnd - 1) or {"players": []})["players"]}
        agg = {"Out": [0, 0], "Day-To-Day": [0, 0], "none": [0, 0]}
        for p in h["players"]:
            sid, g = str(p["id"]), int(p.get("games") or 0)
            if g <= 0 or int((prev.get(sid) or {}).get("games_played") or 0) <= 0:
                continue  # only players who played last round: the ones a projection would count on
            k = fl[sid]["status"] if sid in fl else "none"
            agg[k][0] += int(p.get("games_played") or 0)
            agg[k][1] += g
        n = {k: sum(1 for v in fl.values() if v["status"] == k) for k in ("Out", "Day-To-Day")}
        cell = lambda k: f"{agg[k][0]}/{agg[k][1]} = {agg[k][0] / agg[k][1]:.0%}" if agg[k][1] else "-"
        print(f"R{rnd} | {len(fl)} (Out {n['Out']}, DTD {n['Day-To-Day']}) | {cell('Out')} | {cell('Day-To-Day')} | {cell('none')}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--eval"]:
        evaluate()
    else:
        rnd = int(sys.argv[1])
        lock = parse_t(sys.argv[2]) if len(sys.argv) > 2 else default_lockout(rnd)
        h = history(rnd)
        json.dump(flags(load_games(), lock, h["players"] if h else []), sys.stdout)
