"""props_live.py: bookmakers' player props blended into this round's projection (offline, fake ESPN)."""
import os, sys, json
from datetime import datetime, timezone
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import props_live as pl


def item(aid, stat, line, american):
    return {"type": {"name": stat}, "athlete": {"$ref": f"http://x/athletes/{aid}?lang=en"},
            "odds": {"total": {"open": str(line)}, "american": {"open": american}}}


def test_main_line_is_the_one_nearest_even_money():
    items = [item("1", "Total Points", 4.5, "-2000"), item("1", "Total Points", 24.5, "-110"),
             item("1", "Total Points", 39.5, "+900"), item("1", "Total Rebounds", 7.5, "+100")]
    assert pl.main_lines(items) == {"1": {"pts": 24.5, "reb": 7.5}}


def test_estimate_uses_lines_then_season_averages():
    T = {"gp": 10, "pts": 200, "reb": 50, "ast": 30, "stl": 10, "blk": 5, "to": 20, "fga": 160, "fgm": 70, "fta": 40, "ftm": 30}
    # missed per point = (90 + 10) / 200 = 0.5; lines for pts/reb, averages for the rest
    est = pl.estimate({"pts": 20, "reb": 6}, T)
    assert abs(est - (20 + 6 + 3 + 2 * 1 + 2 * 0.5 - 2 - 0.5 * 20)) < 1e-9
    assert pl.estimate({"pts": 20}, {"gp": 2}) is None


def _player(**kw):
    p = {"id": "9", "team": "BOS", "photo": "https://a.espncdn.com/i/headshots/nba/players/full/777.png",
         "games": 3, "games_played": 0, "exp_games": 2.7, "exp_ppg": 30.0, "proj_v2": 81, "proj_lo": 60, "proj_hi": 100}
    p.update(kw)
    return p


T = {"777": {"gp": 10, "pts": 200, "reb": 0, "ast": 0, "stl": 0, "blk": 0, "to": 0, "fga": 100, "fgm": 100, "fta": 0, "ftm": 0}}
TIPS = {"BOS": ["2026-12-08T00:00:00Z", "2026-12-10T00:00:00Z", "2026-12-12T00:00:00Z"]}


def test_blend_moves_projection_by_weight_times_gap_times_chance():
    games = {"e1": {"t": "2026-12-08T00:30Z", "lines": {"777": {"pts": 40}}}}   # est 40 (no misses, nothing else)
    p = _player()
    assert pl.blend([p], games, T, TIPS) == 1
    delta = 0.45 * (40 - 30) * (2.7 / 3)
    assert p["props_adj"] == round(delta, 1)
    assert p["proj_v2"] == round(81 + delta) and p["proj_lo"] == round(60 + delta) and p["proj_hi"] == round(100 + delta)
    assert p["props"] == [["2026-12-08T00:30Z", 40.0]]


def test_blend_skips_started_players_other_games_and_unknown_ids():
    games = {"e1": {"t": "2026-12-08T00:30Z", "lines": {"777": {"pts": 40}}},
             "e2": {"t": "2026-12-20T00:00Z", "lines": {"777": {"pts": 40}}}}   # e2 isn't one of his round games
    started = _player(games_played=1)
    other = _player(photo="https://a.espncdn.com/i/headshots/nba/players/full/555.png")
    one = _player()
    assert pl.blend([started, other, one], games, T, TIPS) == 1
    assert "props_adj" not in started and "props_adj" not in other
    assert len(one["props"]) == 1


def test_attach_never_raises_clears_old_props_and_has_off_switch(monkeypatch):
    now = datetime(2026, 12, 7, 20, 0, tzinfo=timezone.utc)
    data = {"fixtures": {"8": [{"t": "2026-12-08T00:30Z", "home": "BOS", "away": "NYK"}]},
            "players": [_player(props=[["x", 1]], props_adj=5.0)]}

    def boom(url):
        raise RuntimeError("ESPN down")
    monkeypatch.delenv("SCHOOPS_NO_PROPS", raising=False)
    assert pl.attach(data, 8, now=now, get=boom) == 0
    assert "props_adj" not in data["players"][0] and data["propsInfo"]["players"] == 0
    monkeypatch.setenv("SCHOOPS_NO_PROPS", "1")
    assert pl.attach(data, 8, now=now, get=boom) == 0 and data["propsInfo"]["off"] is True


def test_attach_end_to_end_with_fake_espn(monkeypatch, tmp_path):
    monkeypatch.delenv("SCHOOPS_NO_PROPS", raising=False)
    gp = tmp_path / "games.json"
    gp.write_text(json.dumps({"rows": [{"id": "777", "t": "2026-11-0%dT00:00Z" % k, "min": 30, "pts": 20, "fga": 10, "fgm": 10}
                                       for k in range(1, 6)]}))
    now = datetime(2026, 12, 7, 20, 0, tzinfo=timezone.utc)

    def fake(url):
        if "scoreboard" in url:
            return {"events": [{"id": "e1", "date": "2026-12-08T00:30Z", "status": {"type": {"state": "pre"}}},
                               {"id": "e0", "date": "2026-12-07T00:30Z", "status": {"type": {"state": "post"}}}]}
        if url.endswith("/odds"):
            return {"items": [{"provider": {"id": "100", "name": "DraftKings"}}]}
        if "propBets" in url:
            return {"items": [item("777", "Total Points", 40, "-110")], "pageCount": 1}
        return None
    data = {"fixtures": {"8": [{"t": "2026-12-08T00:30Z", "home": "BOS", "away": "NYK"}]}, "players": [_player()]}
    assert pl.attach(data, 8, now=now, get=fake, games_path=str(gp)) == 1
    assert data["propsInfo"]["games"] == 1 and data["players"][0]["props_adj"] > 0


def test_line_moves_logged_silently_without_changing_projection():
    items = [{"type": {"name": "Total Points"}, "athlete": {"$ref": "http://x/athletes/777?lang=en"},
              "odds": {"total": {"open": "40", "current": "34"}, "american": {"open": "-110", "current": "-110"}}}]
    assert pl.main_lines(items, "open") == {"777": {"pts": 40.0}}
    assert pl.main_lines(items, "current") == {"777": {"pts": 34.0}}
    games = {"e1": {"t": "2026-12-08T00:30Z", "lines": {"777": {"pts": 40}}, "cur": {"777": {"pts": 34}}}}
    p = _player()
    assert pl.blend([p], games, T, TIPS) == 1
    # Projection still uses opening line (40), while props_cur/props_move silently log the -6.0 drop
    delta = 0.45 * (40 - 30) * (2.7 / 3)
    assert p["props_adj"] == round(delta, 1)
    assert p["props_cur"] == [["2026-12-08T00:30Z", 34.0]]
    assert p["props_move"] == -6.0
