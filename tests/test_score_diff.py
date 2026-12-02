"""Unit tests for Batch 3B exact scoring stat capture and score_diff diagnostics."""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import fetch_nba_box as fnb  # noqa: E402
import score_diff as sd  # noqa: E402
import update_supercoach as us  # noqa: E402


def test_extract_sc_stats_captures_individual_categories():
    raw = {
        "points": 55,
        "games": 2,
        "points_scored": 44,
        "rebounds": 14,
        "assists": 9,
        "steals": 3,
        "blocks": 2,
        "turnovers": 5,
        "missed_shots": 17,
        "livepts": 55,
        "livegames": 2,
        "updated_at": "2026-12-01T12:00:00Z",
    }
    got = us.extract_sc_stats(raw)
    assert got == {
        "pts": 44,
        "reb": 14,
        "ast": 9,
        "stl": 3,
        "blk": 2,
        "to": 5,
        "miss": 17,
        "livepts": 55,
        "livegames": 2,
        "upd": "2026-12-01T12:00:00Z",
    }
    # Minimal payload without individual stat categories returns None (omitted from player dict)
    assert us.extract_sc_stats({"points": 55, "games": 2}) is None


def test_nba_parse_and_revision_tracking():
    box1 = {
        "game": {
            "homeTeam": {
                "teamTricode": "IND",
                "players": [
                    {
                        "personId": 101,
                        "name": "Kelly Oubre Jr.",
                        "played": "1",
                        "statistics": {
                            "minutes": "PT30M00.00S",
                            "points": 20,
                            "reboundsTotal": 5,
                            "assists": 2,
                            "steals": 1,
                            "blocks": 0,
                            "turnovers": 2,
                            "fieldGoalsMade": 7,
                            "fieldGoalsAttempted": 14,
                            "freeThrowsMade": 4,
                            "freeThrowsAttempted": 5,
                        },
                    }
                ],
            },
            "awayTeam": {"teamTricode": "BOS", "players": []},
        }
    }
    rows1 = fnb.parse(box1, "0022600001", "2026-12-01T00:00Z")
    assert len(rows1) == 1
    assert rows1[0]["s"] == [20, 5, 2, 1, 0, 2, 7, 14, 4, 5]
    assert rows1[0]["sc"] == 20 + 5 + 2 + 2 - 2 - 7 - 1  # 19

    # Stat correction adds 1 steal (+2 SC)
    box2 = {
        "game": {
            "homeTeam": {
                "teamTricode": "IND",
                "players": [
                    {
                        "personId": 101,
                        "name": "Kelly Oubre Jr.",
                        "played": "1",
                        "statistics": {
                            "minutes": "PT30M00.00S",
                            "points": 20,
                            "reboundsTotal": 5,
                            "assists": 2,
                            "steals": 2,
                            "blocks": 0,
                            "turnovers": 2,
                            "fieldGoalsMade": 7,
                            "fieldGoalsAttempted": 14,
                            "freeThrowsMade": 4,
                            "freeThrowsAttempted": 5,
                        },
                    }
                ],
            },
            "awayTeam": {"teamTricode": "BOS", "players": []},
        }
    }
    rows2 = fnb.parse(box2, "0022600001", "2026-12-01T00:00Z")
    changed = fnb.merge_revisions(rows1, rows2, "2026-12-01T04:00:00Z", "2026-12-02T04:00:00Z")
    assert changed == 1
    assert len(rows2[0]["v"]) == 2
    assert rows2[0]["v"][0]["sc"] == 19
    assert rows2[0]["v"][1]["sc"] == 21
    assert rows2[0]["v"][0]["s"][3] == 1 and rows2[0]["v"][1]["s"][3] == 2


def test_score_diff_classifies_modes_and_stat_deltas():
    assert sd.classify_mismatch(61, 59, 61) == "mode_a"
    assert sd.classify_mismatch(80, 79, 79) == "mode_b"
    assert sd.classify_mismatch(50, 52, 51) == "mode_c"

    nba_d = sd.nba_stat_dict([20, 5, 2, 2, 0, 2, 7, 14, 4, 5])
    sc_d = {"pts": 20, "reb": 5, "ast": 2, "stl": 1, "blk": 0, "to": 2, "miss": 8}
    assert sd.stat_deltas(sc_d, nba_d) == {"stl": 1}


def test_merge_revisions_played_flip_and_old_rows_without_stats():
    played = {"pid": "7", "played": True, "sc": 12, "s": [10, 2, 1, 0, 0, 1, 4, 8, 2, 2]}
    dnp = {"pid": "7", "played": False, "sc": 0}
    # Played -> ruled a DNP: score drops to 0, recorded with the flip
    new = [dict(dnp)]
    assert fnb.merge_revisions([dict(played)], new, "T0", "T1") == 1
    assert [h["sc"] for h in new[0]["v"]] == [12, 0]
    assert new[0]["v"][0]["played"] is True and new[0]["v"][1]["played"] is False
    # DNP -> played (late box score): recorded too
    back = [dict(played)]
    assert fnb.merge_revisions(new, back, "T1", "T2") == 1
    assert [h["sc"] for h in back[0]["v"]] == [12, 0, 12]
    # Row saved before stat vectors existed (no "s"), same score: no false revision
    old = {"pid": "7", "played": True, "sc": 12}
    same = [dict(played)]
    assert fnb.merge_revisions([old], same, "T0", "T1") == 0
    assert "v" not in same[0]
