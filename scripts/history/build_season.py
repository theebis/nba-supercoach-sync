"""Rebuild a SuperCoach NBA season from NBA.com game logs -> seasons/{season}/round_N.json (private lab).

Rounds: Monday-Sunday US weeks (= Tuesday-Monday Sydney), as in the real 2026-27 game. Two-week rounds, mirroring 2026-27
(Round 7, NBA Cup; Round 17, All-Star break): every week touching the Cup knockout window (first quarter-final to the
final) is one round and ALL games in that window are left out (2026-27: SuperCoach's Round 7 fixtures skip Dec 4-11 US
exactly; 2022-23 had no Cup, so no two-week round there); the week of the All-Star Game + the week after are one round.
Prices: Round 1 seeded from earlier seasons (common.seed_price) or, with --real-r1, SuperCoach's real Round 1 prices
(2026-27 only); then SuperCoach's exact formula every round (pricing.js): window = this round + earlier rounds walked
back until 6+ games; step1 = r10k(max(3.75M, price x (1 - G/42) + 653,444/42 x P)); new = r10k(step1 x A),
A = sum(old prices) / sum(step1) over every player who moves; 0 games or < 3 season games = no change.

    python scripts/history/build_season.py 2022-23 | 2023-24 | 2024-25 | 2025-26 | 2026-27 [--real-r1] [--out DIR]
"""
import sys, os, json, collections, argparse
sys.path.insert(0, os.path.dirname(__file__))
from common import *

PREV = {"2022-23": ("2021-22", "2020-21"), "2023-24": ("2022-23", "2021-22"),
        "2024-25": ("2023-24", "2022-23"), "2025-26": ("2024-25", "2023-24"), "2026-27": ("2025-26", "2024-25")}
FLOOR, K, MINW, MINS = 3750000, 42, 6, 3


def round_plan(season):
    sched, asg, final = load_schedule(season)
    ko = [g for g in sched if g["ko"]]
    win = (min(g["date"] for g in ko), final or max(g["date"] for g in ko)) if ko else None
    excluded = {g["gid"] for g in sched if win and win[0] <= g["date"] <= win[1]}
    counts = collections.Counter(monday(g["date"]) for g in sched)
    weeks = sorted(counts)
    cup_weeks = set()
    if win:
        cup_weeks = {w for w in weeks if monday(win[0]) <= w <= monday(win[1])}
        if len(cup_weeks) == 1:  # 2023-24: the whole knockout fitted in one week -> pair it with the next (two-week round)
            cup_weeks.add(weeks[weeks.index(min(cup_weeks)) + 1])
    if asg:
        asb = monday(asg)
    else:  # 2026-27: All-Star date not in the feed yet -> the quietest February week
        asb = min((w for w in weeks if w[5:7] == "02"), key=lambda w: counts[w])
    asb_pair = {asb, weeks[weeks.index(asb) + 1]}
    groups, i = [], 0
    while i < len(weeks):
        w = weeks[i]
        if w in cup_weeks:
            grp = sorted(cup_weeks)
        elif w in asb_pair:
            grp = sorted(asb_pair)
        else:
            grp = [w]
        i += len(grp)
        groups.append(grp)
    week_round = {w: n + 1 for n, grp in enumerate(groups) for w in grp}
    games = [dict(g, round=week_round[monday(g["date"])]) for g in sched if g["gid"] not in excluded]
    return groups, games, excluded, win, asb_pair


def positions(season):
    """SC positions from the real 2026-27 game where the player is known, else NBA.com's listed position."""
    pos = {}
    try:
        cur = json.load(open(os.path.join(REPO, "supercoach_data.json")))["players"]
        idmap = json.load(open(os.path.join(HERE, "sc_to_nba_ids.json")))
        for p in cur:
            if p["id"] in idmap:
                pos[idmap[p["id"]]] = (p["pos"], "sc_2026-27")
    except Exception:
        pass
    nba = {"G": "PG/SG", "F": "SF/PF", "C": "C", "G-F": "SG/SF", "F-G": "SF/SG", "F-C": "PF/C", "C-F": "C/PF"}
    for s in (season, PREV.get(season, ("",))[0]):
        f = os.path.join(RAW, f"playerindex_{s}.json")
        if not os.path.exists(f):
            continue
        d = json.load(open(f)); H = d["headers"]
        for row in d["rows"]:
            r = dict(zip(H, row))
            if r["PERSON_ID"] not in pos and r.get("POSITION"):
                pos[r["PERSON_ID"]] = (nba.get(r["POSITION"], r["POSITION"]), "nba_listed")
    return pos


def build(season, real_r1=False, out=None, max_round=None):
    logs = load_logs(season)
    groups, games, excluded, win, asb_pair = round_plan(season)
    nrounds = len(groups)
    gid_round = {g["gid"]: g["round"] for g in games}
    team_games = collections.defaultdict(lambda: collections.defaultdict(list))  # team -> round -> [dates]
    for g in games:
        for t in (g["home"], g["away"]):
            team_games[t][g["round"]].append(g["date"])
    pr = collections.defaultdict(lambda: collections.defaultdict(list))
    names = {}; excl_rows = 0
    for r in sorted(logs, key=lambda r: r["date"]):
        names[r["pid"]] = r["name"]
        if r["gid"] not in gid_round:
            excl_rows += 1; continue
        pr[r["pid"]][gid_round[r["gid"]]].append(r)
    pids = sorted(pr)
    last_played = max(r["date"] for r in logs)
    done_rounds = sorted({g["round"] for g in games if g["date"] <= last_played})
    if max_round is None:
        # only rounds whose games are all finished (2026-27 is in progress)
        max_round = max(rd for rd in done_rounds if all(g["date"] <= last_played for g in games if g["round"] == rd)) if done_rounds else 0
    team_at = {}
    for pid in pids:
        seq = {rd: pr[pid][rd][-1]["team"] for rd in range(1, nrounds + 1) if pr[pid].get(rd)}
        first = seq[min(seq)]; last = None; ta = {}
        for rd in range(1, nrounds + 1):
            if rd in seq:
                last = seq[rd]
            ta[rd] = last or first
        team_at[pid] = ta
    p1, p2 = PREV[season]
    g1, g2 = season_ppg(load_logs(p1)), season_ppg(load_logs(p2))
    seed = {pid: seed_price(pid, g1, g2) for pid in pids}
    if real_r1:
        idmap = json.load(open(os.path.join(HERE, "sc_to_nba_ids.json")))
        h = json.load(open(os.path.join(REPO, "history", "round_1.json")))
        real = {idmap[p["id"]]: p["price"] for p in h["players"] if p["id"] in idmap}
        for pid in pids:
            if pid in real:
                seed[pid] = (real[pid], "real_sc")
    pos = positions(season)
    price = {pid: seed[pid][0] for pid in pids}
    trend = {pid: [] for pid in pids}
    season_g = {pid: 0 for pid in pids}
    odir = out or os.path.join(HERE, "seasons", season + ("_realr1" if real_r1 else ""))
    os.makedirs(odir, exist_ok=True)
    summary = {"season": season, "rounds_in_season": nrounds, "rounds_built": max_round, "cup_window_left_out": win,
               "games_left_out": len(excluded), "player_rows_left_out": excl_rows, "allstar_round_weeks": sorted(asb_pair),
               "players": len(pids), "r1_seed": dict(collections.Counter(seed[p][1] for p in pids)), "rounds_detail": []}
    for rd in range(1, max_round + 1):
        step1s = {}; before = 0; s1sum = 0
        for pid in pids:
            gl = pr[pid].get(rd, []); gp = len(gl)
            if gp > 0 and season_g[pid] + gp >= MINS:
                P, G = sum(r["sc"] for r in gl), gp
                for t in reversed(trend[pid]):
                    if G >= MINW:
                        break
                    P += t[1]; G += t[2]
                s1 = r10k(max(FLOOR, price[pid] * (1 - G / K) + (MAGIC / K) * P))
                step1s[pid] = s1; before += price[pid]; s1sum += s1
        A = before / s1sum if s1sum else 1.0
        rows = []
        for pid in pids:
            gl = pr[pid].get(rd, []); gp = len(gl); pts = sum(r["sc"] for r in gl)
            team = team_at[pid][rd]
            new = r10k(step1s[pid] * A) if pid in step1s else price[pid]
            tr = trend[pid]
            row = {"id": pid, "name": names[pid], "team": team, "pos": pos.get(pid, ("?", "none"))[0], "pos_src": pos.get(pid, ("?", "none"))[1],
                   "price": price[pid], "price_after": new, "actual_price_change": new - price[pid],
                   "games": max(len(team_games[team].get(rd, [])), gp), "games_played": gp, "actual_points": pts,
                   "r_minus_1": tr[-1][1] if tr else 0, "r_minus_2": tr[-2][1] if len(tr) > 1 else 0,
                   "r_minus_1_games": tr[-1][2] if tr else None, "r_minus_2_games": tr[-2][2] if len(tr) > 1 else None,
                   "next_round_games": len(team_games[team].get(rd + 1, [])),
                   "round_after_games": len(team_games[team].get(rd + 2, [])),
                   "season_games_before": season_g[pid], "trend": [list(t) for t in tr],
                   "game_log": [[r["date"], r["matchup"], round(r["min"], 1), r["sc"]] for r in gl]}
            if rd == 1:
                row["r1_seed"] = seed[pid][1]
            rows.append(row)
        for row in rows:
            pid = row["id"]
            trend[pid].append([rd, row["actual_points"], row["games_played"], row["price_after"]])
            season_g[pid] += row["games_played"]; price[pid] = row["price_after"]
        rg = [g for g in games if g["round"] == rd]
        doc = {"season": season, "round": rd, "weeks": groups[rd - 1], "first_game": min(g["date"] for g in rg),
               "last_game": max(g["date"] for g in rg), "scale_A": round(A, 6), "moving_players": len(step1s),
               "priceModel": "SuperCoach exact (pricing.js port); scores = NBA.com stats game logs",
               "team_schedule": {t: {str(r): len(team_games[t].get(r, [])) for r in range(rd, min(rd + 3, nrounds + 1))} for t in sorted(team_games)},
               "team_game_dates": {t: team_games[t].get(rd, []) for t in sorted(team_games)},
               "fixtures": [{"gid": g["gid"], "date": g["date"], "utc": g["utc"], "home": g["home"], "away": g["away"]} for g in rg],
               "players": rows}
        json.dump(doc, open(os.path.join(odir, f"round_{rd}.json"), "w"))
        summary["rounds_detail"].append({"round": rd, "weeks": groups[rd - 1], "games": len(rg),
                                         "players_played": sum(1 for r in rows if r["games_played"]), "scale_A": round(A, 5), "moving": len(step1s)})
    summary["player_rounds"] = len(pids) * max_round
    summary["player_rounds_played"] = sum(d["players_played"] for d in summary["rounds_detail"])
    json.dump(summary, open(os.path.join(odir, "summary.json"), "w"), indent=1)
    return summary


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("season"); ap.add_argument("--real-r1", action="store_true"); ap.add_argument("--out")
    a = ap.parse_args(); s = build(a.season, a.real_r1, a.out)
    print(json.dumps({k: v for k, v in s.items() if k != "rounds_detail"}))
    for d in s["rounds_detail"]:
        print(d)
