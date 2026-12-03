"""3 Dec 2026: the NBA's official injury report (PDF) laid over ESPN's, and the missed-streak Questionable split."""
import json
import os
import sys
from datetime import datetime, timezone

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import nba_injury_report as nir  # noqa: E402
import projection_model as pm  # noqa: E402
import update_supercoach as us  # noqa: E402

pypdf = pytest.importorskip("pypdf")


# ---------- a tiny real PDF with words placed like the NBA's report ----------
def make_pdf(pages):
    """pages = [[(x, y, text), ...], ...] (PDF points, y up from the bottom) -> PDF bytes (Helvetica, one word run each)."""
    objs = []
    kids = []
    font_id = 3
    page_ids = []
    next_id = 4
    contents = []
    for words in pages:
        stream = "".join(f"BT /F1 8 Tf 1 0 0 1 {x} {y} Tm ({t.replace('(', '[').replace(')', ']')}) Tj ET\n"
                         for x, y, t in words).encode("latin-1")
        page_ids.append(next_id)
        contents.append((next_id + 1, stream))
        next_id += 2
    objs.append((1, b"<< /Type /Catalog /Pages 2 0 R >>"))
    kids = " ".join(f"{i} 0 R" for i in page_ids)
    objs.append((2, f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode()))
    objs.append((font_id, b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"))
    for pid, (cid, stream) in zip(page_ids, contents):
        objs.append((pid, f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 3 0 R >> >> "
                          f"/Contents {cid} 0 R >>".encode()))
        objs.append((cid, b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"endstream"))
    objs.sort()
    out = bytearray(b"%PDF-1.4\n")
    offsets = {}
    for oid, body in objs:
        offsets[oid] = len(out)
        out += f"{oid} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    n = max(offsets) + 1
    out += f"xref\n0 {n}\n0000000000 65535 f \n".encode()
    for i in range(1, n):
        out += f"{offsets[i]:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {n} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


X = {"date": 24, "time": 120, "matchup": 201, "team": 265, "player": 426, "status": 587, "reason": 667}


def row(y, player=None, status=None, reason=None, date=None, time=None, matchup=None, team=None):
    out = []
    for k, v in (("date", date), ("time", time), ("matchup", matchup), ("team", team), ("player", player),
                 ("status", status), ("reason", reason)):
        if v:
            out.append((X[k], y, v))
    return out


def report_pages():
    title = [(289, 560, "Injury Report: 12/02/26 08:15 PM")]
    header = [(23, 500, "Game"), (53, 500, "Date"), (119, 500, "Game"), (149, 500, "Time"), (200, 500, "Matchup"),
              (264, 500, "Team"), (425, 500, "Player"), (457, 500, "Name"), (585, 500, "Current"), (624, 500, "Status"),
              (666, 500, "Reason")]
    p1 = title + header + [(398, 40, "Page 1 of 2")]
    p1 += row(480, "Braun, Christian", "Available", "Injury/Illness - Illness", "12/02/2026", "07:00 (ET)", "DEN@PHI",
              "Denver Nuggets")
    p1 += row(460, "Jones, Spencer", "Out", "Injury/Illness - Left Thumb Sprain")
    p1 += row(440, "Whitmore, Cam", "Out", "G League - Two-Way")
    p1 += row(420, "Holmes II, DaRon", "Out", "G League - On Assignment")
    # a reason that wraps above and below its row (as the real report prints long ones)
    p1 += row(400, "Pippen Jr., Scotty", "Questionable", None, team="Philadelphia 76ers")
    p1 += row(407, reason="Injury/Illness - Lumbar Disc") + row(393, reason="Herniation")
    p1 += row(380, "Embiid, Joel", "Doubtful", "Injury/Illness - Right Knee")
    p1 += row(360, "Jokic, Nikola", "Probable", "Injury/Illness - Left Wrist")
    p2 = [(289, 560, "Injury Report: 12/02/26 08:15 PM"), (398, 40, "Page 2 of 2")]
    p2 += row(480, "Maxey, Tyrese", "Out", "Injury/Illness - Left Hamstring")   # PHI group carries across the page
    p2 += row(460, "Holmgren, Chet", "Questionable", "Injury/Illness - Back", "12/03/2026", "08:00 (ET)", "BKN@OKC",
              "Oklahoma City Thunder")
    return [p1, p2]


def test_parse_pdf_reads_levels_teams_and_games_and_drops_g_league():
    rows = nir.parse_pdf(make_pdf(report_pages()))
    got = {r["name"]: r for r in rows}
    assert set(got) == {"Christian Braun", "Spencer Jones", "Scotty Pippen Jr.", "Joel Embiid", "Nikola Jokic",
                        "Tyrese Maxey", "Chet Holmgren"}   # G League two-way / assignment rows dropped
    assert got["Christian Braun"]["status"] == "Available" and got["Christian Braun"]["team"] == "DEN"
    assert got["Spencer Jones"]["team"] == "DEN" and got["Spencer Jones"]["game_date"] == "2026-12-02"
    assert got["Scotty Pippen Jr."]["status"] == "Questionable" and got["Scotty Pippen Jr."]["team"] == "PHI"
    assert got["Scotty Pippen Jr."]["reason"] == "Injury/Illness - Lumbar Disc Herniation"
    assert got["Joel Embiid"]["status"] == "Doubtful" and got["Nikola Jokic"]["status"] == "Probable"
    assert got["Tyrese Maxey"]["team"] == "PHI" and got["Tyrese Maxey"]["matchup"] == "DEN@PHI"
    assert got["Chet Holmgren"]["team"] == "OKC" and got["Chet Holmgren"]["game_date"] == "2026-12-03"
    assert got["Chet Holmgren"]["matchup"] == "BKN@OKC"


def test_name_and_team_helpers():
    assert nir.flip_name("Holmes  II, DaRon")[0] == "DaRon Holmes II"
    assert nir.flip_name("NOT YET SUBMITTED") is None
    assert nir.name_key(nir.flip_name("Pippen Jr., Scotty")[0]) == nir.name_key("Scotty Pippen Jr.") == "scottypippen"
    assert nir.name_key("Nikola Jokić") == "nikolajokic"
    assert nir.team_code("LA Clippers") == "LAC" and nir.team_code("Los Angeles Lakers") == "LAL"
    assert nir.team_code("Oklahoma   City Thunder") == "OKC" and nir.team_code("Portland Trail Blazers") == "POR"


ROSTER = [
    {"id": 1, "name": "Nikola Jokić", "team": "DEN"},
    {"id": 2, "name": "Scotty Pippen Jr.", "team": "PHI"},
    {"id": 3, "name": "Jalen Smith", "team": "CHI"},
    {"id": 4, "name": "Jalen Smith", "team": "MIA"},          # same name, other team: told apart by team
    {"id": 5, "name": "Nicolas Claxton", "team": "BKN"},      # report says "Nic Claxton"
    {"id": 6, "name": "Dean Wade", "team": "PHI"},            # traded: report still has his old team
    {"id": 7, "name": "Gregory Jackson", "team": "MEM"},      # SuperCoach long name, report "GG Jackson"
    {"id": 8, "name": "Jaylin Williams", "team": "OKC"},
    {"id": 9, "name": "Jalen Williams", "team": "OKC"},
]


def r(name, team, status="Out", date="2026-12-02"):
    full, first, last = nir.flip_name(name)
    return {"name": full, "first": first, "last": last, "team": team, "status": status, "reason": "", "game_date": date}


def test_match_rows_by_team_then_unique_name_then_surname_initial():
    rows = [r("Jokic, Nikola", "DEN"), r("Pippen Jr., Scotty", "PHI"), r("Smith, Jalen", "MIA", "Questionable"),
            r("Claxton, Nic", "BKN"), r("Wade, Dean", "CLE"), r("Jackson, GG", "MEM"), r("Williams, Jalen", "OKC"),
            r("Smith, Jalen", "BOS"),   # ambiguous: two Jalen Smiths, neither on Boston -> never guessed
            r("Nobody, Some", "DEN")]
    m = nir.match_rows(rows, ROSTER, us.NAME_ALIASES)
    assert m["1"]["name"] == "Nikola Jokic" and m["2"]["team"] == "PHI"
    assert m["4"]["status"] == "Questionable" and "3" not in m
    assert m["5"]["name"] == "Nic Claxton"
    assert m["6"]["team"] == "CLE"
    assert m["7"]["name"] == "GG Jackson"
    assert m["9"]["name"] == "Jalen Williams" and "8" not in m
    assert len(m) == 7


def test_match_keeps_the_earlier_game_when_listed_twice():
    rows = [r("Jokic, Nikola", "DEN", "Questionable", "2026-12-03"), r("Jokic, Nikola", "DEN", "Probable", "2026-12-02")]
    assert nir.match_rows(rows, ROSTER)["1"]["status"] == "Probable"


# ---------- fetching: short, bounded, never raises ----------
NOW = datetime(2026, 12, 3, 1, 34, tzinfo=timezone.utc)   # Wed 2 Dec 8:34 PM US Eastern


class Resp:
    def __init__(self, status, content=b"", text=""):
        self.status_code, self.content, self.text = status, content, text


def test_slot_urls_are_15_minute_and_newest_first():
    c = nir.candidate_urls(NOW, 3)
    assert [u.rsplit("/", 1)[1] for _, u in c] == ["Injury-Report_2026-12-02_08_30PM.pdf",
                                                    "Injury-Report_2026-12-02_08_15PM.pdf",
                                                    "Injury-Report_2026-12-02_08_00PM.pdf"]
    assert nir.season_label(NOW) == "2026-27"


def test_network_down_returns_none_without_raising():
    calls = []

    def boom(url, timeout):
        calls.append(url)
        raise ConnectionError("down")

    logs = []
    assert nir.fetch_latest_report(NOW, getter=boom, log=logs.append) is None
    assert len(calls) <= 3 and logs   # gives up after 2 failed downloads, says so in one line


def test_nothing_published_returns_none():
    assert nir.fetch_latest_report(NOW, getter=lambda u, t: Resp(403, b"<?xml"), log=lambda m: None) is None


def test_broken_pdf_returns_none():
    def get(url, timeout):
        return Resp(200, b"%PDF-1.4 garbage") if url.endswith(".pdf") else Resp(404)
    assert nir.fetch_latest_report(NOW, getter=get, log=lambda m: None) is None


def test_index_page_gives_the_newest_report():
    pdf = make_pdf(report_pages())
    base = "https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-12-02_"
    page = f'<a href="{base}07_45PM.pdf">x</a><a href="{base}08_15PM.pdf">y</a><a href="{base}11_45PM.pdf">later</a>'
    seen = []

    def get(url, timeout):
        seen.append(url)
        if "official.nba.com" in url:
            return Resp(200, text=page)
        return Resp(200, pdf) if url.endswith("08_15PM.pdf") else Resp(403)

    rep = nir.fetch_latest_report(NOW, getter=get, log=lambda m: None)
    assert rep["url"].endswith("08_15PM.pdf") and rep["published"] == "2026-12-02T20:15"
    assert len(rep["rows"]) == 7 and len(seen) == 2   # index + one PDF (11:45 PM is in the future)


# ---------- team games missed in a row ----------
def write_box(tmp_path):
    games = {"e1": {"t": "2026-11-25T00:00Z", "teams": ["GS", "BOS"]},
             "e2": {"t": "2026-11-27T00:00Z", "teams": ["GS", "MIA"]},
             "e3": {"t": "2026-11-29T00:00Z", "teams": ["GS", "LAL"]},
             "e4": {"t": "2026-12-01T00:00Z", "teams": ["GS", "NY"]}}
    rows = [{"e": "e1", "t": "2026-11-25T00:00Z", "team": "GS", "id": "111", "name": "Steph Curry", "dnp": False},
            {"e": "e2", "t": "2026-11-27T00:00Z", "team": "GS", "id": "111", "name": "Steph Curry", "dnp": True},
            {"e": "e4", "t": "2026-12-01T00:00Z", "team": "GS", "id": "222", "name": "Draymond Green", "dnp": False},
            {"e": "e1", "t": "2026-11-25T00:00Z", "team": "BOS", "id": "333", "name": "Traded Guy", "dnp": False}]
    (tmp_path / "games.json").write_text(json.dumps({"games": games, "rows": rows}), encoding="utf-8")
    nba = {"games": {"0022600001": {"t": "2026-10-21T00:00Z", "teams": ["DET", "BOS"]},   # season opener
                     "0022600100": {"t": "2026-11-29T00:00Z", "teams": ["GSW", "LAL"]}},
           "rows": [{"g": "0022600100", "t": "2026-11-29T00:00Z", "team": "GSW", "pid": "9", "name": "Jimmy Butler III",
                     "played": True}]}
    (tmp_path / "nba_games.json").write_text(json.dumps(nba), encoding="utf-8")
    return str(tmp_path / "games.json"), str(tmp_path / "nba_games.json")


def test_missed_streaks_from_box_scores(tmp_path):
    g, n = write_box(tmp_path)
    players = [{"id": 1, "name": "Stephen Curry", "team": "GSW", "photo": "https://a.espncdn.com/i/headshots/nba/players/full/111.png"},
               {"id": 2, "name": "Draymond Green", "team": "GSW", "photo": "https://x/full/222.png"},
               {"id": 3, "name": "Jimmy Butler", "team": "GSW"},        # NBA.com rows, matched by name
               {"id": 4, "name": "Never Played", "team": "GSW"},
               {"id": 5, "name": "Traded Guy", "team": "GSW", "photo": "https://x/full/333.png"}]
    s = nir.missed_streaks(players, g, n, datetime(2026, 12, 2, 12, tzinfo=timezone.utc))
    # GSW games (US days): 24, 26, 28, 30 Nov. Curry played the 24th, DNP the 26th -> missed 3. Traded Guy last
    # played on the 24th for Boston -> his new team's 3 games since
    assert s == {"1": 3, "2": 0, "3": 1, "4": None, "5": 3}
    # a game that hasn't tipped yet doesn't count
    assert nir.missed_streaks(players[:1], g, n, datetime(2026, 11, 30, 12, tzinfo=timezone.utc))["1"] == 2


# ---------- the Questionable split (projection_model) ----------
def test_questionable_split_by_missed_streak():
    m = pm.next_game_miss
    assert m("Day-To-Day", "questionable", 0) == 0.50
    assert m("Day-To-Day", "questionable", 1) == 0.37 and m("Day-To-Day", "questionable", 4) == 0.37
    assert m("Day-To-Day", "questionable", 5) == 0.26 and m("Day-To-Day", "questionable", 20) == 0.26
    assert m("Day-To-Day", "questionable", None) == 0.45          # streak unknown: the pooled rate
    assert m("Questionable", None, 2) == 0.37 and m("Out", "questionable", 6) == 0.26
    # a plain Day-To-Day isn't an explicit Questionable: stays at the gate-passing level whatever the streak
    assert m("Day-To-Day", None, 0) == pm.DTD_MISS == 0.62 and m("Day-To-Day", "past", 7) == pm.DTD_MISS
    assert m("Day-To-Day", "probable", 3) == 0.05 and m("Day-To-Day", "doubtful", 3) == 0.98
    assert m("Day-To-Day", "out", 3) == 1.0


def test_official_level_beats_espn():
    m = pm.next_game_miss
    assert m("Day-To-Day", "clear", 0, "Available") == 0.02
    assert m("Out", None, 9, "Available") == 0.02                 # cleared on the official report
    assert m(None, None, 0, "Available") == 0.0                   # ESPN had him healthy anyway
    assert m(None, None, 0, "Questionable") == 0.50 and m(None, None, 6, "Questionable") == 0.26
    assert m("Day-To-Day", None, None, "Probable") == 0.05 and m("Day-To-Day", None, None, "Doubtful") == 0.98
    assert m("Day-To-Day", None, None, "Out") == 1.0 and m(None, None, None, "out") == 1.0
    assert m("Suspension", None, None, None) == 1.0


def test_official_out_without_espn_out_costs_only_tonight():
    A = 0.9
    days = ["2026-12-03", "2026-12-05", "2026-12-07"]
    assert pm.game_chances("Day-To-Day", "out", None, A, days, "2026-12-03", official="Out") == [0.0, A, A]
    assert pm.game_chances(None, "out", None, A, days, "2026-12-03", official="Out") == [0.0, A, A]
    # ESPN long-term Out + official Out: ESPN's return date still decides the later games
    c = pm.game_chances("Out", "out", "2026-12-07", A, days, "2026-12-03", official="Out")
    assert c == [0.0, 0.0, A * (1 - pm.RETURN_DAY_MISS)]
    c = pm.game_chances("Out", "clear", None, A, days, "2026-12-03", official="Available")
    assert abs(c[0] - A * 0.98) < 1e-12 and c[1:] == [A, A]


def test_project_reads_official_status_without_an_espn_status():
    past = [(120, 3, 3), (130, 3, 3)]
    days = ["2026-12-05", "2026-12-07", "2026-12-09"]
    P = dict(pm.PRIOR_PARAMS)
    a = min(1.0, pm.availability(P, past))
    _, eg, _ = pm.project(P, 20_000_000, 0, 3, past, None, None, "2026-12-13", days, "questionable", "2026-12-03",
                          7, "Questionable")
    assert abs(eg - (3 * a - 0.26 * a)) < 1e-9


# ---------- merge: official over ESPN ----------
NOW_M = datetime(2026, 12, 2, 20, 0, tzinfo=timezone.utc)   # Wed 2 Dec 3 PM US Eastern


def merge_data():
    fx = {"7": [{"t": "2026-12-01T00:00:00Z", "home": "PHI", "away": "DEN"},    # 30 Nov ET, finished
                {"t": "2026-12-03T00:00:00Z", "home": "PHI", "away": "DEN"},    # 2 Dec 7 PM ET, still to come
                {"t": "2026-12-03T00:30:00Z", "home": "OKC", "away": "BKN"},
                {"t": "2026-12-04T00:00:00Z", "home": "MIA", "away": "WAS"}]}   # 3 Dec ET
    players = [
        {"id": 1, "name": "Joel Embiid", "team": "PHI", "injury_status": "Day-To-Day", "injury_note": None},
        {"id": 2, "name": "Tyrese Maxey", "team": "PHI", "injury_status": "Out", "injury_note": None,
         "injury_return": "2026-12-20", "injury_detail": "Maxey (hamstring) will be re-evaluated in two weeks."},
        {"id": 3, "name": "Christian Braun", "team": "DEN", "injury_status": "Day-To-Day", "injury_note": None},
        {"id": 4, "name": "Chet Holmgren", "team": "OKC", "injury_status": "Out", "injury_note": None,
         "injury_return": "2027-01-10", "injury_detail": "Long one."},
        {"id": 5, "name": "Bam Adebayo", "team": "MIA", "injury_status": None, "injury_note": None},
        {"id": 6, "name": "Jamal Murray", "team": "DEN", "injury_status": None, "injury_note": None},
    ]
    return {"round": 7, "fixtures": fx, "players": players}


def rep(rows):
    return {"url": "u", "published": "2026-12-02T14:30", "rows": rows}


def test_merge_precedence(tmp_path):
    g, n = write_box(tmp_path)
    data = merge_data()
    rows = [r("Embiid, Joel", "PHI", "Questionable"), r("Maxey, Tyrese", "PHI", "Out"),
            r("Braun, Christian", "DEN", "Available"),
            r("Adebayo, Bam", "MIA", "Doubtful", "2026-12-03"),   # tomorrow's game, but it IS his next one
            r("Murray, Jamal", "DEN", "Out", "2026-12-04")]       # not his next game (DEN plays tonight): ignored
    used = us.merge_official_injuries(data, rep(rows), 7, NOW_M, None, g, n)
    p = {x["id"]: x for x in data["players"]}
    assert used == 4
    # official Questionable beats a vague ESPN Day-To-Day
    assert p[1]["injury_official"] == "Questionable" and p[1]["injury_note"] == "questionable"
    assert p[1]["injury_source"] == "nba" and p[1]["injury_status"] == "Day-To-Day"
    # long-term Out on today's report keeps ESPN's return date and note
    assert p[2]["injury_official"] == "Out" and p[2]["injury_return"] == "2026-12-20"
    assert p[2]["injury_detail"].startswith("Maxey")
    # official Available clears a stale ESPN Day-To-Day
    assert p[3]["injury_official"] == "Available" and p[3]["injury_note"] == "clear"
    assert pm.next_game_miss(p[3]["injury_status"], p[3]["injury_note"], p[3]["missed_streak"],
                             p[3]["injury_official"]) == 0.02
    # long-term Out not on tonight's report: ESPN as before
    assert p[4]["injury_official"] is None and p[4]["injury_source"] == "espn" and p[4]["injury_return"] == "2027-01-10"
    assert p[5]["injury_official"] == "Doubtful" and p[5]["injury_official_game"] == "2026-12-03"
    assert p[5]["injury_status"] is None and p[5]["injury_source"] == "nba"
    assert p[6]["injury_official"] is None and p[6]["injury_source"] is None and p[6]["missed_streak"] is None
    assert data["injuryOfficial"]["matched"] == 5 and data["injuryOfficial"]["used"] == 4


def test_merge_without_a_report_keeps_a_still_valid_status_only(tmp_path):
    g, n = write_box(tmp_path)
    data = merge_data()
    prev = {"1": {"injury_official": "Questionable", "injury_official_game": "2026-12-02", "injury_official_reason": "x"},
            "3": {"injury_official": "Available", "injury_official_game": "2026-11-30"}}   # that game is over
    us.merge_official_injuries(data, None, 7, NOW_M, prev, g, n)
    p = {x["id"]: x for x in data["players"]}
    assert p[1]["injury_official"] == "Questionable" and p[1]["injury_note"] == "questionable"
    assert p[3]["injury_official"] is None and p[3]["injury_note"] is None and p[3]["injury_source"] == "espn"
    assert data["injuryOfficial"]["rows"] == 0


def test_attach_projections_survives_a_broken_merge(monkeypatch):
    """The official layer can never take the sync down: a crash in it = ESPN only, fields still present."""
    def broken(*a, **k):
        raise RuntimeError("boom")
    monkeypatch.setattr(us, "merge_official_injuries", broken)
    monkeypatch.setattr(pm, "maybe_refit", lambda hist, rnd: pm.load_params())   # never refit/write in a test
    data = json.load(open(os.path.join(ROOT, "supercoach_data.json"), encoding="utf-8"))
    data["players"] = data["players"][:20]
    rnd = int(data["round"])
    us.attach_projections(data, rnd, official={"rows": []})
    for p in data["players"]:
        assert all(k in p for k in us.OFFICIAL_FIELDS) and p["injury_official"] is None


def test_sync_workflows_install_pypdf():
    for name in ("weekly-sync.yml", "checks.yml"):
        with open(os.path.join(ROOT, ".github", "workflows", name), encoding="utf-8") as f:
            assert "pypdf" in f.read(), name
