"""Track record (hidden page, #track): how SC Lab's calls made BEFORE each round turned out. Only real forecasts count:
- projections frozen at each player's first tip-off (p["lock"], saved from Round 6): our miss vs SuperCoach's own
  projection frozen at the same moment, how often we were closer, how often the result landed inside our range;
- captain: our highest projection at tip-off, and where he finished among all players that round;
- breakevens (pricing.js formula, from prices known before the round): when a player beat / missed his breakeven
  by 10+, did his price go the way it said?
Rounds before Round 6 have no frozen projections, so only the breakeven line is shown for them (re-running today's
model on old rounds would flatter it).

Writes data/track_record.json (git-ignored: the owner decides when it goes public).
    python scripts/track_record.py
"""
import json
import os
import statistics as st
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import pricing_model as prc  # noqa: E402


def hist_of(p):
    """Earlier completed rounds as [(points, games)], oldest first (same as accuracy_report.py)."""
    return [(pts, g) for _, pts, g, _ in (p.get("trend") or [])]


def round_record(r, snap):
    out = {"round": r}
    played = [p for p in snap["players"] if (p.get("games_played") or 0) > 0]
    act = lambda p: p.get("actual_points") or 0  # noqa: E731
    rows = [(p, p["lock"]) for p in snap["players"] if isinstance(p.get("lock"), dict) and p["lock"].get("proj") is not None
            and (p.get("games_played") or 0) > 0 and not p["lock"].get("approx")]
    # (players who played; locks marked approx were taken after their team had tipped off, so they don't count)
    if len(rows) >= 50:
        ours = [abs(act(p) - L["proj"]) for p, L in rows]
        both = [(p, L) for p, L in rows if L.get("sc_proj") is not None]
        sc = [abs(act(p) - L["sc_proj"]) for p, L in both]
        closer = [abs(act(p) - L["proj"]) < abs(act(p) - L["sc_proj"]) for p, L in both if abs(act(p) - L["proj"]) != abs(act(p) - L["sc_proj"])]
        rng = [L["lo"] <= act(p) <= L["hi"] for p, L in rows if L.get("lo") is not None and L.get("hi") is not None]
        top = max(rows, key=lambda x: x[1]["proj"])[0]
        order = sorted(played, key=lambda p: -act(p))
        rank = next((i + 1 for i, p in enumerate(order) if p["id"] == top["id"]), None)
        out["proj"] = {"n": len(rows), "ours_avg_miss": round(st.mean(ours), 1), "sc_avg_miss": round(st.mean(sc), 1) if sc else None,
                       "closer": round(sum(closer) / len(closer), 3) if closer else None, "in_range": round(sum(rng) / len(rng), 3) if rng else None,
                       "within10": round(sum(m <= 10 for m in ours) / len(ours), 3)}
        out["captain"] = {"name": top["name"], "proj": top["lock"]["proj"], "scored": act(top), "rank": rank, "of": len(order)}
    be_ok = be_n = 0
    for p in played:
        if "price_after" not in p:
            continue
        actual = p["price_after"] - p["price"]
        be = prc.breakeven(p["price"], hist_of(p), int(p["games_played"] or 0))
        if be is not None and abs(act(p) - be) >= 10 and abs(actual) >= 50000:
            be_n += 1
            be_ok += (act(p) > be) == (actual > 0)
    if be_n:
        out["breakeven"] = {"n": be_n, "right": round(be_ok / be_n, 3)}
    return out


def main():
    live = int(json.load(open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8"))["round"])
    rounds = []
    for r in range(2, live):
        path = os.path.join(ROOT, "history", f"round_{r}.json")
        if os.path.exists(path):
            rounds.append(round_record(r, json.load(open(path, encoding="utf-8"))))
    dest = os.path.join(ROOT, "data", "track_record.json")
    json.dump({"built": datetime.now(timezone.utc).isoformat(timespec="seconds"), "rounds": rounds}, open(dest, "w", encoding="utf-8"), indent=1)
    print(json.dumps(rounds, indent=1))


if __name__ == "__main__":
    main()
