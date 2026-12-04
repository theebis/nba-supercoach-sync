"""Props a coach could have seen at lockout, for this season's REAL SuperCoach rounds -> <data>/props_real/props_r{N}.json
Same rule as props_rounds.py (games on the round's first US day D and D+1, opening lines, SuperCoach score from the
lines), keyed by SuperCoach player id so the advisor lab (SCHOOPS_PROPS=1 in scripts/lib/replay_round.mjs) can blend
them into the data saved before lockout. NBA.com players are matched to SuperCoach by name, team breaks ties.
Needs raw/props_2026-27.json + raw/gamelogs_2026-27.json (fetch_props.py, fetch_logs).
    python scripts/history/props_real.py [season]"""
import json, os, sys, collections, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import HERE, RAW, REPO, norm, load_logs
from props_rounds import load_props, estimate


def main(season="2026-27"):
    props, totals_before = load_props(season)
    odds = json.load(open(os.path.join(RAW, f"odds_{season}.json"), encoding="utf-8"))["games"]
    logs = load_logs(season)
    nba = {}  # pid -> (norm name, team)
    for r in logs:
        nba[str(r["pid"])] = (norm(r["name"]), r["team"])
    out_dir = os.path.join(HERE, "props_real"); os.makedirs(out_dir, exist_ok=True)
    hdir = os.path.join(REPO, "history")
    for f in sorted(os.listdir(hdir), key=lambda x: int(x.split("_")[1].split(".")[0])):
        d = json.load(open(os.path.join(hdir, f), encoding="utf-8"))
        R = int(d["round"])
        fx = (d.get("fixtures") or {}).get(str(R)) or []
        if R < 2:
            continue
        # first tip-off, as a US Eastern date (rounds lock at the first tip; UTC-5 all season). Rounds 2-4 have no saved
        # fixtures: Tuesday 11 AM AEDT lockouts, the same rule as scripts/lib/replay_round.mjs
        first = (min(dt.datetime.fromisoformat(g["t"]) for g in fx) if fx
                 else dt.datetime(2026, 11, 24, tzinfo=dt.timezone.utc) - dt.timedelta(weeks=6 - R))
        D = (first.astimezone(dt.timezone(dt.timedelta(hours=-5)))).date()
        days = {D.isoformat(), (D + dt.timedelta(days=1)).isoformat()}
        by_name = collections.defaultdict(list)
        for p in d["players"]:
            by_name[norm(p["name"])].append(p)
        out, unmatched = {}, 0
        for gid, g in props.items():
            if (odds.get(gid) or {}).get("date") not in days:
                continue
            for pid, pl in g.get("players", {}).items():
                est = estimate(pl, totals_before(int(pid), D.isoformat()))
                if est is None:
                    continue
                name, team = nba.get(pid, (None, None))
                cands = by_name.get(name) or []
                if len(cands) > 1:
                    cands = [p for p in cands if p["team"] == team] or cands
                if len(cands) != 1:
                    unmatched += 1; continue
                out.setdefault(str(cands[0]["id"]), []).append([odds[gid]["date"], round(est, 1)])
        json.dump({"season": season, "round": R, "lockout_date": D.isoformat(), "players": out},
                  open(os.path.join(out_dir, f"props_r{R}.json"), "w", encoding="utf-8"))
        print(f"Round {R}: lockout {D}, {len(out)} players with props ({unmatched} not matched)")


if __name__ == "__main__":
    main(*sys.argv[1:2])
