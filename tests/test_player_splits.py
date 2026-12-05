"""With / without splits for the player page (scripts/player_splits.py, 5 Dec 2026)."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))
import player_splits as ps  # noqa: E402


def row(e, t, pid, name, pts, dnp=False):
    return {"e": e, "t": t, "team": "DAL", "id": pid, "name": name, "dnp": dnp, "min": 0 if dnp else 30,
            "pts": pts, "reb": 0, "ast": 0, "stl": 0, "blk": 0, "to": 0, "fgm": 0, "fga": 0, "ftm": 0, "fta": 0}


def test_with_without_counts_dnp_rows_and_missing_rows():
    data = {"players": [{"id": 1, "name": "Star Player", "team": "DAL", "photo": "x/full/11.png"},
                        {"id": 2, "name": "Key Mate", "team": "DAL", "photo": "x/full/22.png"},
                        {"id": 3, "name": "Bench Guy", "team": "DAL", "photo": "x/full/33.png"}]}
    rows = []
    for i in range(8):
        e, t = f"g{i}", f"2026-11-{10 + i}T01:00Z"
        rows.append(row(e, t, "11", "Star Player", 30 if i < 5 else 40))
        rows.append(row(e, t, "33", "Bench Guy", 5, dnp=i == 0))
        if i < 5:
            rows.append(row(e, t, "22", "Key Mate", 25))
        elif i == 5:
            rows.append(row(e, t, "22", "Key Mate", 0, dnp=True))   # sat out with a DNP row
        # games 6-7: no row at all (ESPN leaves injured players out of the box score)
    out = ps.build(data, {"rows": rows})
    assert out["1"] == [[2, 30.0, 5, 40.0, 3]]   # with Key Mate 30 (5 games), without 40 (3 games); Bench Guy (5 a game) ignored
