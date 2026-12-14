"""Player signals: short, concrete basketball reasons behind a trade, built only from saved data (no guessing).

Reads data/nba_games.json (NBA.com box scores: minutes, SuperCoach points) first, data/games.json (ESPN box scores:
starts, shot attempts, DNPs) as the fallback and for the fields NBA.com doesn't save, and supercoach_data.json (prices,
injuries, games per round, projections, bookmakers' player props). Writes data/player_signals.json, keyed by SuperCoach player id:

  {"generated": iso, "round": 7, "players": {"123": [{"k": "min_up", "t": "minutes up to 31 a game in his last 3 (24 in the 7 before)",
                                                       "n": {...the numbers quoted...}, "w": 3, "d": 1}, ...]}}

k = kind, t = plain-English text (every number in it comes from n), n = the numbers, w = weight (higher = stronger
reason), d = direction (+1 a reason to bring him in / keep him, -1 a reason to sell). The Trade Advisor (tradelab.js)
picks the strongest one for each side of a trade. tests/test_player_signals.py recomputes every number from the
source files, so a sentence can never quote something the data doesn't say.

Run: python scripts/player_signals.py [--root DIR] [--out FILE] [--now ISO]
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import pricing_model  # noqa: E402

LAST, PRIOR = 3, 7            # games compared: last 3 vs the 7 before
MIN_DELTA = 3.5               # minutes a game
FGA_DELTA = 2.5               # shot attempts a game
STAR_PRICE = 9_000_000        # a teammate this expensive being out frees real minutes
BOOST_MIN = 4.0               # points a game better without that teammate
BE_EASY, BE_HARD = 15, -20    # projection minus breakeven
PROPS_GAP = 4                 # bookmakers' SuperCoach score for his next game vs our points a game
ESPN_TEAM = {"GS": "GSW", "NO": "NOP", "NY": "NYK", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS"}
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def norm(name):
    s = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", s)
    return re.sub(r"[^a-z]", "", s)


def iso_min(v):
    """NBA.com 'PT33M15.00S' or ESPN 33 -> minutes as a float."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    m = re.match(r"PT(?:(\d+)M)?(?:([\d.]+)S)?", str(v))
    if not m:
        return None
    return int(m.group(1) or 0) + float(m.group(2) or 0) / 60.0


def game_day(t):
    """A game's US date (UTC minus 6 h), so the same game lines up across the two sources."""
    d = dt.datetime.fromisoformat(str(t).replace("Z", "+00:00"))
    return (d - dt.timedelta(hours=6)).date().isoformat()


def day_label(iso_date):
    d = dt.date.fromisoformat(str(iso_date)[:10])
    return f"{d.day} {MONTHS[d.month - 1]}"


def surname(name):
    words = [w for w in str(name).split() if not re.fullmatch(r"(jr|sr|ii|iii|iv)\.?", w, re.I)]
    return words[-1] if words else str(name)


def until(ret, today):
    """' until 21 Dec' for a return date still ahead, '' otherwise (a past date says nothing useful)."""
    return f" until {day_label(ret)}" if ret and str(ret)[:10] >= today else ""


def signed(v):
    """-19 -> '−19' (a real minus sign, like the rest of the site)."""
    return f"−{abs(int(v))}" if v < 0 else str(int(v))


def money_m(v):
    return f"${v / 1e6:.1f}M"


def body_part(p):
    inj = str(p.get("injury") or "")
    parts = re.split(r"\s+[^\w\s(]+\s+", inj)
    part = parts[-1].strip() if len(parts) > 1 else ""
    if not part:
        m = re.search(r"\(([a-z ]+)\)", str(p.get("injury_detail") or ""), re.I)
        part = m.group(1) if m else ""
    return part.lower()


def load(root):
    def rd(rel):
        path = os.path.join(root, rel)
        if not os.path.exists(path):
            return None
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    return rd("supercoach_data.json"), rd("data/nba_games.json") or {"rows": [], "games": {}}, rd("data/games.json") or {"rows": [], "games": {}}


def game_logs(sc, nba, espn, now):
    """Per SuperCoach player: his team's games in date order, [{day, played, min, sc, start, fga}] (None = unknown)."""
    players = sc.get("players") or []
    by_espn = {}
    by_name = {}
    name_hits = {}
    for p in players:
        m = re.search(r"/full/(\d+)\.png", p.get("photo") or "")
        if m:
            by_espn[m.group(1)] = p["id"]
        nk = norm(p["name"])
        by_name[(nk, p["team"])] = p["id"]
        name_hits.setdefault(nk, []).append(p["id"])
    by_unique_name = {nk: ids[0] for nk, ids in name_hits.items() if len(ids) == 1}
    nba_rows = [r for r in (nba.get("rows") or []) if r.get("t") and r["t"] <= now]
    season_start = min((r["t"] for r in nba_rows), default=None)
    espn_rows = [r for r in (espn.get("rows") or []) if r.get("t") and r["t"] <= now and (season_start is None or r["t"] >= season_start)]

    logs = {}   # sc id -> {day: rec}
    team_days = {}  # team -> set of days

    def slot(pid, day):
        return logs.setdefault(pid, {}).setdefault(day, {"day": day, "played": None, "min": None, "sc": None, "start": None, "fga": None, "margin": None})

    # Final score margin per ESPN game (for "Bad Luck or Real?" blowout dip detection)
    team_pts = {}
    for r in espn_rows:
        e = r.get("e")
        if e and not r.get("dnp"):
            k = (e, r.get("team"))
            team_pts[k] = team_pts.get(k, 0) + int(r.get("pts") or 0)
    by_e = {}
    for (e, _), pts in team_pts.items():
        by_e.setdefault(e, []).append(pts)
    game_margin = {e: abs(ps[0] - ps[1]) for e, ps in by_e.items() if len(ps) == 2}

    # ESPN first (fallback values + the fields only ESPN has), then NBA.com overrides minutes / points / played
    for r in espn_rows:
        team = ESPN_TEAM.get(r.get("team"), r.get("team"))
        pid = by_espn.get(str(r.get("id"))) or by_name.get((norm(r.get("name")), team))
        day = game_day(r["t"])
        team_days.setdefault(team, set()).add(day)
        if not pid:
            continue
        s = slot(pid, day)
        played = (not r.get("dnp")) and (r.get("min") or 0) > 0
        if s["played"] and not played:
            continue
        s["played"], s["min"], s["start"] = played, float(r.get("min") or 0), bool(r.get("start"))
        s["fga"] = int(r.get("fga") or 0) if played else 0
        if r.get("e") in game_margin:
            s["margin"] = game_margin[r["e"]]
        sc_pts = (r.get("pts", 0) + r.get("reb", 0) + r.get("ast", 0) + 2 * r.get("stl", 0) + 2 * r.get("blk", 0) - r.get("to", 0)
                  - (r.get("fga", 0) - r.get("fgm", 0)) - (r.get("fta", 0) - r.get("ftm", 0)))
        s["sc"] = sc_pts if played else 0
    for r in nba_rows:
        team = r.get("team")
        nk = norm(r.get("name"))
        pid = by_name.get((nk, team)) or by_unique_name.get(nk)
        day = game_day(r["t"])
        team_days.setdefault(team, set()).add(day)
        if not pid:
            continue
        s = slot(pid, day)
        mins = iso_min(r.get("min")) or 0.0
        played = bool(r.get("played")) and mins > 0
        s["played"], s["min"], s["sc"] = played, mins, (r.get("sc") or 0) if played else 0
        if not played:
            s["fga"] = 0
    return logs, {t: sorted(d) for t, d in team_days.items()}


def avg(xs):
    return sum(xs) / len(xs) if xs else None


def r1(v):
    return int(round(v))


def player_projection(p):
    lock = p.get("lock") or {}
    if lock.get("proj") is not None:
        return lock["proj"]
    if p.get("proj_v2") is not None:
        return p["proj_v2"]
    return p.get("proj")


def breakeven_now(p, live_round):
    hist = [(row[1], row[2]) for row in (p.get("trend") or []) if row and row[0] < live_round]
    games = int(p.get("games") or 0)
    return pricing_model.breakeven(p.get("price") or 0, hist, games)


def build(sc, nba, espn, now_iso=None):
    now = now_iso or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    today = now[:10]
    live_round = int(sc.get("round") or 0)
    players = sc.get("players") or []
    by_id = {p["id"]: p for p in players}
    logs, team_days = game_logs(sc, nba, espn, now)
    out = {}

    def add(pid, k, text, n, w, d):
        out.setdefault(pid, []).append({"k": k, "t": text, "n": n, "w": w, "d": d})

    stars_out = {}
    for p in players:
        if (p.get("price") or 0) >= STAR_PRICE and str(p.get("injury_status") or "").lower().startswith("out"):
            stars_out.setdefault(p["team"], []).append(p)

    for p in players:
        pid = p["id"]
        days = team_days.get(p["team"], [])
        log = logs.get(pid, {})
        played = [g for _, g in sorted(log.items()) if g["played"]]
        # --- minutes and shots: last 3 games he played vs the 7 before ---
        if len(played) >= LAST + 4:
            last, prior = played[-LAST:], played[-(LAST + PRIOR):-LAST]
            m_last, m_prior = avg([g["min"] for g in last]), avg([g["min"] for g in prior])
            if m_last is not None and m_prior is not None and abs(m_last - m_prior) >= MIN_DELTA:
                up = m_last > m_prior
                n = {"last": r1(m_last), "prior": r1(m_prior), "games_last": LAST, "games_prior": len(prior)}
                if n["last"] != n["prior"]:
                    add(pid, "min_up" if up else "min_down",
                        f"minutes {'up' if up else 'down'} to {n['last']} a game in his last {LAST} ({n['prior']} in the {len(prior)} before)",
                        n, 3 if abs(m_last - m_prior) >= 6 else 2, 1 if up else -1)
            fl = [g["fga"] for g in last if g["fga"] is not None]
            fp = [g["fga"] for g in prior if g["fga"] is not None]
            if len(fl) == LAST and len(fp) >= 4:
                a, b = avg(fl), avg(fp)
                if abs(a - b) >= FGA_DELTA and r1(a) != r1(b):
                    up = a > b
                    n = {"last": r1(a), "prior": r1(b), "games_last": LAST, "games_prior": len(fp)}
                    add(pid, "fga_up" if up else "fga_down",
                        f"shots {'up' if up else 'down'} to {n['last']} a game in his last {LAST} ({n['prior']} in the {len(fp)} before)",
                        n, 2, 1 if up else -1)
            sl = [g["start"] for g in last if g["start"] is not None]
            sp = [g["start"] for g in prior if g["start"] is not None]
            if len(sl) == LAST and len(sp) >= 4:
                if all(sl) and sum(sp) <= 2:
                    n = {"last": LAST, "prior": sum(sp), "games_prior": len(sp)}
                    add(pid, "starter_in", f"started his last {LAST} games ({sum(sp)} of the {len(sp)} before)", n, 3, 1)
                elif not any(sl) and sum(sp) >= len(sp) - 2:
                    n = {"last": 0, "prior": sum(sp), "games_prior": len(sp)}
                    add(pid, "starter_out", f"came off the bench in his last {LAST} games (started {sum(sp)} of the {len(sp)} before)", n, 3, -1)
        # --- Bad Luck or Real?: low minutes in a 20+ pt blowout last game (tested 6 Dec: minutes bounce back 3x faster than close-game dips) ---
        if len(played) >= 6:
            cur_g, prev_g = played[-1], played[-7:-1]
            am, asc = avg([g["min"] for g in prev_g]), avg([g["sc"] for g in prev_g])
            if (cur_g.get("margin") or 0) >= 20 and am is not None and am >= 22 and asc is not None:
                if cur_g["min"] <= am - 6 and cur_g["sc"] <= asc - 8:
                    n = {"min": r1(cur_g["min"]), "avg_min": r1(am), "margin": int(cur_g["margin"])}
                    add(pid, "blowout_dip",
                        f"played only {n['min']} min in a {n['margin']}-pt blowout last game (averages {n['avg_min']} min)",
                        n, 2, 1)
        # --- a $9M+ teammate is out ---
        for x in stars_out.get(p["team"], []):
            if x["id"] == pid or (x.get("price") or 0) <= (p.get("price") or 0) * 0.8:
                continue
            xlog = logs.get(x["id"], {})
            recent = [d for d in days if d in log and log[d]["played"]][-10:]
            without = [log[d]["sc"] for d in recent if d in xlog and xlog[d]["played"] is False]
            with_x = [log[d]["sc"] for d in recent if d in xlog and xlog[d]["played"]]
            back = until(x.get("injury_return"), today)
            if len(without) >= 2 and len(with_x) >= 2 and avg(without) - avg(with_x) >= BOOST_MIN and r1(avg(without)) > r1(avg(with_x)):
                n = {"without": r1(avg(without)), "with": r1(avg(with_x)), "games_without": len(without), "games_with": len(with_x),
                     "teammate": x["name"], "teammate_id": x["id"], "return": x.get("injury_return")}
                add(pid, "teammate_out_boost",
                    f"averages {n['without']} a game without {x['name']} ({n['with']} with him), and {surname(x['name'])} is out{back}",
                    n, 4, 1)
            elif set(str(x.get("pos") or "").split("/")) & set(str(p.get("pos") or "").split("/")):
                n = {"teammate": x["name"], "teammate_id": x["id"], "price": x["price"], "return": x.get("injury_return")}
                add(pid, "teammate_out", f"teammate {x['name']} ({money_m(x['price'])}, same position) is out{back}", n, 1, 1)
        # --- breakeven vs projection (live round) ---
        proj = player_projection(p)
        be = breakeven_now(p, live_round) if not p.get("isInactive") else None
        if be is not None and proj is not None and (p.get("games") or 0) > 0:
            gap = proj - be
            n = {"be": be, "proj": int(proj), "round": live_round}
            if gap >= BE_EASY:
                add(pid, "be_easy", f"breakeven {signed(be)} vs projected {int(proj)} in Round {live_round}", n, 2 if gap < 30 else 3, 1)
            elif gap <= BE_HARD:
                add(pid, "be_hard", f"breakeven {signed(be)} vs projected {int(proj)} in Round {live_round}", n, 2, -1)
        # --- 4-game rounds ---
        if int(p.get("games") or 0) >= 4:
            add(pid, "four_games", f"{int(p['games'])} games in Round {live_round}", {"games": int(p["games"]), "round": live_round}, 1, 1)
        if int(p.get("next_round_games") or 0) >= 4:
            add(pid, "four_games", f"{int(p['next_round_games'])} games in Round {live_round + 1}",
                {"games": int(p["next_round_games"]), "round": live_round + 1}, 2, 1)
        # --- bookmakers' player props for his next game (props_live.py; already 45% inside the projection) ---
        pr = p.get("props") or []
        if pr and p.get("exp_ppg") and int(p.get("games_played") or 0) == 0:
            line, ppg = r1(pr[0][1]), r1(float(p["exp_ppg"]))
            if abs(line - ppg) >= PROPS_GAP:
                n = {"line": line, "ppg": ppg, "round": live_round}
                add(pid, "props_up" if line > ppg else "props_down",
                    f"bookmakers' lines add up to about {line} SC pts in his next game", n, 2, 1 if line > ppg else -1)
        # --- injuries ---
        st = str(p.get("injury_status") or "")
        part = body_part(p)
        if st.lower().startswith("out"):
            n = {"status": st, "return": p.get("injury_return"), "part": part}
            when = until(p.get("injury_return"), today)
            add(pid, "injury_out", f"out{when}{f' ({part})' if part else ''}", n, 5, -1)
        elif st:
            n = {"status": st, "return": p.get("injury_return"), "part": part}
            add(pid, "injury_doubt", f"listed {st.lower()}{f' ({part})' if part else ''}", n, 2, -1)
    for pid in out:
        out[pid].sort(key=lambda s: -s["w"])
    return {"generated": now, "round": live_round, "players": out}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=ROOT)
    ap.add_argument("--out", default=None)
    ap.add_argument("--now", default=None)
    a = ap.parse_args()
    sc, nba, espn = load(a.root)
    if not sc:
        print("player_signals: no supercoach_data.json, nothing to do")
        return 0
    res = build(sc, nba, espn, a.now)
    out = a.out or os.path.join(a.root, "data", "player_signals.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
    kinds = {}
    for sigs in res["players"].values():
        for s in sigs:
            kinds[s["k"]] = kinds.get(s["k"], 0) + 1
    print(f"player_signals: {len(res['players'])} players, " + ", ".join(f"{k} {v}" for k, v in sorted(kinds.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
