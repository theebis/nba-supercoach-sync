"""This round's scores between SuperCoach reads (owner, 2 Dec 2026): NBA.com box scores first, ESPN otherwise; only
games in the round's fixtures; a player's numbers only replaced when the box scores have more games."""
import json
import os

import update_supercoach as u


def write(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f)


def test_nba_first_then_espn_only_round_games(tmp_path):
    data = {"round": 7, "fixtures": {"7": [{"t": "2026-12-02T14:00:00+11:00", "home": "GSW", "away": "UTA"}]},
            "players": [
                {"id": 1, "name": "Yaxel Lendeborg", "team": "GSW", "games_played": 0, "actual_points": 0, "photo": "https://a.espncdn.com/i/headshots/nba/players/full/111.png"},
                {"id": 2, "name": "Alexandre Sarr", "team": "UTA", "games_played": 0, "actual_points": 0},
                {"id": 3, "name": "Only Espn", "team": "UTA", "games_played": 0, "actual_points": 0, "photo": "https://a.espncdn.com/i/headshots/nba/players/full/333.png"},
                {"id": 4, "name": "Already Official", "team": "GSW", "games_played": 1, "actual_points": 30, "photo": "https://a.espncdn.com/i/headshots/nba/players/full/444.png"}]}
    row = lambda pid, name, team, pts: {"e": "g1", "t": "2026-12-02T03:00Z", "team": team, "id": pid, "name": name, "dnp": False, "min": 30,
                                        "pts": pts, "reb": 0, "ast": 0, "stl": 0, "blk": 0, "to": 0, "fgm": 0, "fga": 0, "ftm": 0, "fta": 0, "tpm": 0}
    write(tmp_path / "games.json", {"games": {"g1": {"t": "2026-12-02T03:00Z", "teams": ["GS", "UTAH"]}, "other": {"t": "2026-12-08T03:00Z", "teams": ["GS", "LAL"]}},
                                    "rows": [row("111", "Yaxel Lendeborg", "GS", 20), row("333", "Only Espn", "UTAH", 12), row("444", "Already Official", "GS", 31),
                                             dict(row("111", "Yaxel Lendeborg", "GS", 50), e="other", t="2026-12-08T03:00Z")]})
    write(tmp_path / "nba_games.json", {"games": {"0022600001": {"t": "2026-12-02T03:00Z", "teams": ["GSW", "UTA"]}},
                                        "rows": [{"g": "0022600001", "t": "2026-12-02T03:00Z", "team": "GSW", "pid": "9", "name": "Yaxel Lendeborg", "played": True, "sc": 21},
                                                 {"g": "0022600001", "t": "2026-12-02T03:00Z", "team": "UTA", "pid": "8", "name": "Alex Sarr", "played": True, "sc": 17}]})
    n = u.espn_round_scores(data, 7, games_path=str(tmp_path / "games.json"))
    by = {p["id"]: p for p in data["players"]}
    assert (by[1]["actual_points"], by[1]["games_played"], by[1]["score_src"]) == (21, 1, "nba")   # NBA.com beats ESPN's 20; game 2 isn't in the round
    assert (by[2]["actual_points"], by[2]["score_src"]) == (17, "nba")                              # name alias
    assert (by[3]["actual_points"], by[3]["score_src"]) == (12, "espn")                             # no NBA.com row: ESPN
    assert by[4]["actual_points"] == 30 and "score_src" not in by[4]                                # same games: SuperCoach's stays
    assert n == 3 and data.get("scoresUpdated")


def test_mid_game_supercoach_read_is_replaced(tmp_path):
    """4 Dec: SuperCoach read 1h39m after tip-off saved a half-game score; it isn't official, so the box score replaces
    it at the same game count. A read 3.5 h+ after the tip stays official."""
    tip = "2026-12-02T04:00Z"
    write(tmp_path / "games.json", {"games": {"g1": {"t": tip, "teams": ["POR", "MIN"]}},
                                    "rows": [{"e": "g1", "t": tip, "team": "POR", "id": "77", "name": "Deni Avdija", "dnp": False, "min": 34,
                                              "pts": 31, "reb": 0, "ast": 0, "stl": 0, "blk": 0, "to": 0, "fgm": 0, "fga": 0, "ftm": 0, "fta": 0}]})
    def data(read):
        return {"round": 7, "scUpdated": read, "fixtures": {"7": [{"t": "2026-12-02T04:00:00Z", "home": "POR", "away": "MIN"}]},
                "players": [{"id": 1, "name": "Deni Avdija", "team": "POR", "games_played": 1, "actual_points": 16,
                             "photo": "https://a.espncdn.com/i/headshots/nba/players/full/77.png"}]}
    mid = data("2026-12-02T05:39:13+00:00")
    assert u.espn_round_scores(mid, 7, games_path=str(tmp_path / "games.json")) == 1
    assert (mid["players"][0]["actual_points"], mid["players"][0]["score_src"]) == (31, "espn")
    after = data("2026-12-02T08:00:00+00:00")
    assert u.espn_round_scores(after, 7, games_path=str(tmp_path / "games.json")) == 0
    assert after["players"][0]["actual_points"] == 16 and "score_src" not in after["players"][0]
