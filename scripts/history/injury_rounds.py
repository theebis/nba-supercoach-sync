"""Injury news at lockout for every round of a rebuilt past season -> <data>/seasons/<season>/injuries_r{N}.json

What the live site would have known just before a round's first tip-off (US Eastern date D):
  - injury_official: the NBA's 5 PM report on D (it lists D's games AND D+1's), for players whose team plays D or D+1.
    The live scraper uses the same report for a player's next game.
  - injury_status: an ESPN-like level. ESPN isn't archived, so it's rebuilt from the official reports: Out on the
    latest report before lockout (D, else D-1 / D-2 for teams not playing D/D+1) AND 2+ team games missed in a row
    -> "Out" (no return date: the model then expects no games this round, like ESPN Out without a date live);
    Questionable / Doubtful / Out with a shorter streak -> "Day-To-Day".
  - missed_streak: his team's games he missed in a row going in (game logs before D), which splits Questionable.
G League rows are left out. Limits: no ESPN notes or return dates; a player first listed after the D-2 report and not
playing D/D+1 has no news (same gap the live site has on quiet days).

    python scripts/history/injury_rounds.py 2024-25 2025-26
"""
import os, re, sys, json, collections, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import HERE, load_logs, norm
import injury_reports as IR


def day(d, k):
    return (dt.date.fromisoformat(d) + dt.timedelta(days=k)).isoformat()


def main(seasons):
    for season in seasons:
        sdir = os.path.join(HERE, "seasons", season)
        rounds = {}
        for f in os.listdir(sdir):
            if f.startswith("round_") and f.endswith(".json"):
                j = json.load(open(os.path.join(sdir, f), encoding="utf-8"))
                rounds[j["round"]] = j
        logs = load_logs(season)
        # name -> pids (this season's logs); each round's players also give name -> id
        by_name = collections.defaultdict(set)
        for r in logs:
            by_name[norm(r["name"])].add(r["pid"])
        games_of = collections.defaultdict(list)   # pid -> [(date, team)]
        for r in logs:
            games_of[r["pid"]].append((r["date"], r["team"]))
        for v in games_of.values():
            v.sort()
        team_dates = collections.defaultdict(set)
        for r in logs:
            team_dates[r["team"]].add(r["date"])
        team_dates = {t: sorted(v) for t, v in team_dates.items()}
        tot = collections.Counter()
        for rn in sorted(rounds):
            R = rounds[rn]
            D = R["first_game"]
            ids = {norm(p["name"]): p["id"] for p in R["players"]}
            teams_d = {g["home"] for g in R["fixtures"] if g["date"] in (D, day(D, 1))} | {g["away"] for g in R["fixtures"] if g["date"] in (D, day(D, 1))}
            reports = {}
            for k in (0, -1, -2):
                path, _ = IR.fetch(day(D, k))
                reports[k] = IR.parse(path) if path else []
            if not reports[0]:
                tot["no report on D"] += 1
            out = {}
            team_of = {p["id"]: p["team"] for p in R["players"]}

            def pid_of(name):
                # the PDF sometimes drops the space before a suffix ("Dereck LivelyII")
                n = norm(re.sub(r"(?<=[a-z])(II|III|IV|Jr\.?|Sr\.?)$", "", name.strip()))
                if n in ids:
                    return ids[n]
                c = by_name.get(n)
                return next(iter(c)) if c and len(c) == 1 else None

            # latest status per player: D's report first, then D-1, D-2 (older news only fills gaps)
            latest = {}
            for k in (0, -1, -2):
                for name, status, reason in reports[k]:
                    if "G League" in reason or "G-League" in reason:
                        continue
                    pid = pid_of(name)
                    if pid is None:
                        tot["unmatched"] += 1
                        continue
                    if pid not in latest:
                        latest[pid] = (status, reason, k)
            for p in R["players"]:
                pid = p["id"]
                # games missed in a row going in: his team's games before D since his last appearance
                g = [x for x in games_of.get(pid, []) if x[0] < D]
                streak = None
                if g:
                    last_date, team = g[-1]
                    streak = sum(1 for x in team_dates.get(team, []) if last_date < x < D)
                rec = {}
                if streak is not None:
                    rec["missed_streak"] = streak
                if pid in latest:
                    status, reason, k = latest[pid]
                    if k == 0 and team_of.get(pid) in teams_d:
                        rec["injury_official"] = status
                        rec["injury_official_reason"] = reason
                    if status == "Out" and (streak or 0) >= 2:
                        rec["injury_status"] = "Out"
                    elif status in ("Out", "Doubtful", "Questionable"):
                        rec["injury_status"] = "Day-To-Day"
                    if rec.get("injury_status"):
                        rec["injury"] = f"{rec['injury_status']} ({reason})" if reason else rec["injury_status"]
                if rec.get("injury_status") or rec.get("injury_official") or (streak or 0) > 0:
                    out[str(pid)] = rec
            tot["rounds"] += 1
            tot["official"] += sum(1 for v in out.values() if "injury_official" in v)
            tot["out"] += sum(1 for v in out.values() if v.get("injury_status") == "Out")
            tot["dtd"] += sum(1 for v in out.values() if v.get("injury_status") == "Day-To-Day")
            json.dump({"season": season, "round": rn, "lockout_date": D, "players": out},
                      open(os.path.join(sdir, f"injuries_r{rn}.json"), "w", encoding="utf-8"))
        n = max(1, tot["rounds"])
        print(f"{season}: {tot['rounds']} rounds; a round averages {tot['official'] / n:.0f} official-report entries, "
              f"{tot['out'] / n:.1f} Out, {tot['dtd'] / n:.1f} Day-To-Day; unmatched names {tot['unmatched']}; "
              f"rounds with no report on the first day {tot['no report on D']}")


if __name__ == "__main__":
    main(sys.argv[1:] or ["2024-25", "2025-26"])
