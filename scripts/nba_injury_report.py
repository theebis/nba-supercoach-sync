"""The NBA's official injury report (PDF, published every 15 minutes on game days) -> status for each player's next game.

ESPN's report says "Day-To-Day" for anyone from "fine, resting a sore ankle" to "out tonight". The NBA's own report,
which teams must file before every game, gives one of five levels for that game: Available, Probable, Questionable,
Doubtful, Out. Measured on 7,462 same-day decisions (2024-25 to 2026-27, rotation players): Available 97.6% played,
Probable 96.7%, Questionable 57.0%, Doubtful 0.0%, Out 0.1% (projection_model.next_game_miss turns these into odds).

    fetch_latest_report(now)   -> {"url", "published", "rows": [...]} or None (never raises, short timeouts)
    parse_pdf(bytes)           -> rows {name, first, last, status, reason, team, team_name, game_date, game_time, matchup}
    match_rows(rows, players)  -> {player id: row}   (team first, then a unique name, then team + surname + initial)
    missed_streaks(players, games_path, nba_path, now) -> {player id: team games missed in a row going in}

G League rows ("G League - Two-Way" / "- On Assignment") are dropped: they're about the minor league, not injuries.
Read-only: nothing here writes files. update_supercoach.merge_official_injuries applies the result.
"""
import io
import json
import re
import unicodedata
from datetime import datetime, timedelta, timezone
try:
    from zoneinfo import ZoneInfo
    _NY_TZ = ZoneInfo("America/New_York")
except Exception:
    _NY_TZ = None

US_EASTERN = -5   # fallback offset if tzdata is unavailable
STATUSES = ("Available", "Probable", "Questionable", "Doubtful", "Out")
PDF_URL = "https://ak-static.cms.nba.com/referee/injury/Injury-Report_{date}_{hh}_{mm}{ap}.pdf"
INDEX_URL = "https://official.nba.com/nba-injury-report-{season}-season/"
LINK_RE = re.compile(r"https://ak-static\.cms\.nba\.com/referee/injury/Injury-Report_(\d{4}-\d{2}-\d{2})_(\d{2})(?:_(\d{2}))?(AM|PM)\.pdf")
G_LEAGUE_RE = re.compile(r"g[\s-]*league", re.I)

TEAM_CODES = {
    "atlanta hawks": "ATL", "boston celtics": "BOS", "brooklyn nets": "BKN", "charlotte hornets": "CHA",
    "chicago bulls": "CHI", "cleveland cavaliers": "CLE", "dallas mavericks": "DAL", "denver nuggets": "DEN",
    "detroit pistons": "DET", "golden state warriors": "GSW", "houston rockets": "HOU", "indiana pacers": "IND",
    "la clippers": "LAC", "los angeles clippers": "LAC", "los angeles lakers": "LAL", "la lakers": "LAL",
    "memphis grizzlies": "MEM", "miami heat": "MIA", "milwaukee bucks": "MIL", "minnesota timberwolves": "MIN",
    "new orleans pelicans": "NOP", "new york knicks": "NYK", "oklahoma city thunder": "OKC", "orlando magic": "ORL",
    "philadelphia 76ers": "PHI", "phoenix suns": "PHX", "portland trail blazers": "POR", "sacramento kings": "SAC",
    "san antonio spurs": "SAS", "toronto raptors": "TOR", "utah jazz": "UTA", "washington wizards": "WAS",
}
NICKNAMES = {k.split()[-1]: v for k, v in TEAM_CODES.items() if k.split()[-1] not in ("lakers", "clippers")}
NICKNAMES.update({"lakers": "LAL", "clippers": "LAC", "blazers": "POR", "76ers": "PHI"})
TRICODE_FIX = {"GS": "GSW", "NO": "NOP", "NY": "NYK", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS", "PHO": "PHX"}
ESPN_TO_SC = {"GS": "GSW", "NO": "NOP", "NY": "NYK", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS"}
SUFFIXES = ("jr", "sr", "ii", "iii", "iv", "v")


# ---------- names ----------
def name_key(name):
    """'Pippen Jr., Scotty' / 'Scotty Pippen Jr.' / 'Nikola Jokić' -> compact key ('scottypippen', 'nikolajokic')."""
    s = unicodedata.normalize("NFKD", str(name or ""))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    s = re.sub(r"['’`.\-,]", " ", s)
    return "".join(t for t in s.split() if t not in SUFFIXES)


def _tokens(name):
    s = unicodedata.normalize("NFKD", str(name or ""))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    s = re.sub(r"['’`.\-,]", " ", s)
    return [t for t in s.split() if t not in SUFFIXES]


def flip_name(raw):
    """'Holmes II, DaRon' -> ('DaRon Holmes II', 'DaRon', 'Holmes II'); None if it isn't 'Last, First'."""
    raw = " ".join(str(raw or "").split())
    if "," not in raw:
        return None
    last, first = (x.strip() for x in raw.split(",", 1))
    if not last or not first or re.search(r"\d", last + first):
        return None
    return f"{first} {last}", first, last


def team_code(team_name):
    t = " ".join(str(team_name or "").lower().split())
    if not t:
        return None
    if t in TEAM_CODES:
        return TEAM_CODES[t]
    for k, v in TEAM_CODES.items():
        if k in t:
            return v
    words = t.split()
    return NICKNAMES.get(words[-1]) if words else None


# ---------- the PDF ----------
_HEADER_DEFAULT = {"date": 23.0, "time": 119.6, "matchup": 200.0, "team": 264.2, "player": 425.0, "status": 585.7,
                   "reason": 666.1}


def _page_items(page):
    items = []

    def visit(text, cm, tm, font, size):
        if not text or not text.strip():
            return
        x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
        y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
        items.append((x, y, " ".join(text.split())))

    page.extract_text(visitor_text=visit)
    return items


def _header(items):
    """Column left edges from the 'Game Date | Game Time | Matchup | Team | Player Name | Current Status | Reason' row."""
    row = {}
    hdr_y = None
    for x, y, t in items:
        if t == "Matchup":
            hdr_y = y
            break
    if hdr_y is None:
        return None, None
    same = sorted((x, t) for x, y, t in items if abs(y - hdr_y) < 2.0)
    games = [x for x, t in same if t == "Game"]
    for x, t in same:
        key = {"Matchup": "matchup", "Team": "team", "Player": "player", "Current": "status", "Reason": "reason"}.get(t)
        if key and key not in row:
            row[key] = x
    if len(games) >= 2:
        row["date"], row["time"] = games[0], games[1]
    if len(row) < 7:
        return None, hdr_y
    return row, hdr_y


def _column(x, edges):
    col = "date"
    for k in ("date", "time", "matchup", "team", "player", "status", "reason"):
        if x >= edges[k] - 4:
            col = k
    return col


def parse_pdf(data):
    """Rows from one report PDF (bytes). Uses each word's position (pypdf's text visitor): the date / time / matchup
    / team cells are printed on the FIRST row of their group, so they carry down (and across pages) until the next
    one. Reasons that wrap onto lines above/below a row are attached to the nearest row. G League rows are dropped."""
    import pypdf   # imported here: a missing package only disables the official feed, never the sync

    reader = pypdf.PdfReader(io.BytesIO(data))
    cur = {"date": None, "time": None, "matchup": None, "team": None}
    edges = dict(_HEADER_DEFAULT)
    sign = 1
    out = []
    for page in reader.pages:
        items = _page_items(page)
        found, hdr_y = _header(items)
        if found:
            edges = found
        if hdr_y is not None:
            # reading direction: data rows sit on the far side of the header from the page title
            status_ys = [y for x, y, t in items if t in STATUSES]
            sign = 1 if (not status_ys or sum(1 for y in status_ys if y > hdr_y) >= len(status_ys) / 2) else -1
            body = [(x, sign * y, t) for x, y, t in items if sign * y > sign * hdr_y + 2.0]
        else:
            # later pages repeat only the title and page number (both skipped below): every other word is table
            body = [(x, sign * y, t) for x, y, t in items]
        body.sort(key=lambda it: (it[1], it[0]))
        lines = []
        for x, y, t in body:
            if lines and abs(lines[-1][0] - y) <= 1.5:
                lines[-1][1].append((x, t))
            else:
                lines.append([y, [(x, t)]])
        rows, reason_only = [], []
        for y, words in lines:
            cols = {}
            for x, t in sorted(words):
                cols.setdefault(_column(x, edges), []).append(t)
            cols = {k: " ".join(v) for k, v in cols.items()}
            joined = " ".join(cols.values())
            if re.match(r"^Page\s*\d+\s*of\s*\d+$", joined) or "Injury Report:" in joined.replace("  ", " "):
                continue
            m = re.search(r"\d{2}/\d{2}/\d{4}", cols.get("date", ""))
            if m:
                mm, dd, yy = m.group(0).split("/")
                cur["date"] = f"{yy}-{mm}-{dd}"
            m = re.search(r"\d{1,2}:\d{2}\s*\(ET\)", cols.get("time", ""))
            if m:
                cur["time"] = m.group(0)
            m = re.search(r"\b([A-Z]{2,4})@([A-Z]{2,4})\b", cols.get("matchup", ""))
            if m:
                cur["matchup"] = f"{m.group(1)}@{m.group(2)}"
            team_txt = cols.get("team", "").strip()
            if team_txt and team_code(team_txt):
                cur["team"] = team_txt
            status = cols.get("status", "").strip()
            player = cols.get("player", "")
            nm = flip_name(player) if status in STATUSES else None
            if nm:
                rows.append({"y": y, "name": nm[0], "first": nm[1], "last": nm[2], "status": status,
                             "reason": cols.get("reason", ""), "team_name": cur["team"], "team": team_code(cur["team"]),
                             "game_date": cur["date"], "game_time": cur["time"], "matchup": cur["matchup"]})
            elif set(cols) == {"reason"}:
                reason_only.append((y, cols["reason"]))
        for y, txt in reason_only:
            near = min(rows, key=lambda r: abs(r["y"] - y), default=None)
            if near is not None and abs(near["y"] - y) <= 12:
                near.setdefault("_extra", []).append((y, txt))
        for r in rows:
            parts = sorted(r.pop("_extra", []) + [(r["y"], r["reason"])])
            r["reason"] = " ".join(" ".join(t for _, t in parts if t).split())
            del r["y"]
            out.append(r)
    kept = [r for r in out if not G_LEAGUE_RE.search(r["reason"])]
    return kept


# ---------- finding and downloading the newest report ----------
def _et(now):
    if _NY_TZ is not None:
        return now.astimezone(_NY_TZ)
    return now.astimezone(timezone.utc) + timedelta(hours=US_EASTERN)


def _slot_dt(date, hh, mm, ap):
    h = int(hh) % 12 + (12 if ap == "PM" else 0)
    return datetime.fromisoformat(f"{date}T{h:02d}:{int(mm or 0):02d}:00")


def season_label(now):
    et = _et(now)
    y = et.year if et.month >= 8 else et.year - 1
    return f"{y}-{str(y + 1)[2:]}"


def candidate_urls(now, slots=12):
    """Newest-first 15-minute report slots for today (US Eastern) going back `slots` x 15 minutes."""
    et = _et(now).replace(tzinfo=None)
    t = et.replace(minute=et.minute - et.minute % 15, second=0, microsecond=0)
    out = []
    for _ in range(slots):
        h12 = t.hour % 12 or 12
        out.append((t, PDF_URL.format(date=t.strftime("%Y-%m-%d"), hh=f"{h12:02d}", mm=f"{t.minute:02d}",
                                      ap="PM" if t.hour >= 12 else "AM")))
        t -= timedelta(minutes=15)
    return out


def _get(url, timeout):
    from curl_cffi import requests
    return requests.get(url, impersonate="chrome", timeout=timeout)


def latest_from_index(now, timeout=8, getter=None):
    """The newest report link on the NBA's season page (one request), not later than now; None if unreachable."""
    getter = getter or _get
    r = getter(INDEX_URL.format(season=season_label(now)), timeout)
    if getattr(r, "status_code", 0) != 200:
        return None
    et_now = _et(now).replace(tzinfo=None)
    best = None
    for m in LINK_RE.finditer(r.text or ""):
        try:
            at = _slot_dt(*m.groups())
        except ValueError:
            continue
        if at <= et_now + timedelta(minutes=5) and (best is None or at > best[0]):
            best = (at, m.group(0))
    return best


def fetch_latest_report(now=None, timeout=8, max_probes=12, getter=None, log=print):
    """Newest official report within the last ~30 hours -> {"url", "published" (ET, 'YYYY-MM-DDTHH:MM'), "rows"}.
    Never raises: any network / HTTP / PDF problem prints one line and returns None (the sync then uses ESPN only).
    Tries the season index page first (one request), then probes today's 15-minute slots newest first."""
    now = now or datetime.now(timezone.utc)
    getter = getter or _get
    try:
        found = None
        try:
            found = latest_from_index(now, timeout, getter)
        except Exception as err:
            log(f"NBA injury report index note: {type(err).__name__}: {str(err)[:80]}")
        tries = []
        if found and (_et(now).replace(tzinfo=None) - found[0]) <= timedelta(hours=30):
            tries.append(found)
        tries += [c for c in candidate_urls(now, max_probes) if not found or c[1] != found[1]]
        net_errors = 0
        for at, url in tries:
            try:
                r = getter(url, timeout)
            except Exception:
                net_errors += 1
                if net_errors >= 2:
                    break
                continue
            body = getattr(r, "content", b"") or b""
            if getattr(r, "status_code", 0) == 200 and body[:4] == b"%PDF":
                rows = parse_pdf(body)
                return {"url": url, "published": at.strftime("%Y-%m-%dT%H:%M"), "rows": rows}
        log("NBA official injury report: none found for today yet (ESPN only).")
        return None
    except Exception as err:   # parse errors, missing pypdf, anything else
        log(f"NBA official injury report skipped ({type(err).__name__}: {str(err)[:100]}); ESPN only.")
        return None


# ---------- matching rows to the SuperCoach roster ----------
def match_rows(rows, players, aliases=None):
    """{player id (str): row}. Order: same team + same name; a name only one player has (traded players); same team
    + surname + first initial (nicknames: 'Nic'/'Nicolas'). Two players with one name on different teams are told
    apart by team; if it's still ambiguous the row is skipped (never guessed). aliases: SuperCoach compact name ->
    box-score compact name (update_supercoach.NAME_ALIASES)."""
    aliases = aliases or {}
    by_team_name, by_name, by_team_last = {}, {}, {}
    for p in players:
        pid = str(p.get("id"))
        k = name_key(p.get("name"))
        keys = {k, aliases.get(k, k)}
        toks = _tokens(p.get("name"))
        for kk in keys:
            by_team_name.setdefault((p.get("team"), kk), []).append(pid)
            by_name.setdefault(kk, set()).add(pid)
        if len(toks) >= 2:
            by_team_last.setdefault((p.get("team"), "".join(toks[1:]), toks[0][:1]), set()).add(pid)
    out = {}
    for r in rows:
        k = name_key(r["name"])
        pid = None
        c = set(by_team_name.get((r.get("team"), k), []))
        if len(c) == 1:
            pid = next(iter(c))
        elif not c and len(by_name.get(k, ())) == 1:
            pid = next(iter(by_name[k]))
        if pid is None and not c:
            first, last = _tokens(r.get("first")), _tokens(r.get("last"))
            if first and last:
                c2 = by_team_last.get((r.get("team"), "".join(last), first[0][:1]), set())
                if len(c2) == 1:
                    pid = next(iter(c2))
        if pid is None:
            continue
        prev = out.get(pid)
        # a player on two games' lists (today's and tomorrow's): keep the earlier game
        if prev is None or (r.get("game_date") or "9") < (prev.get("game_date") or "9"):
            out[pid] = r
    return out


# ---------- team games missed in a row ----------
def _parse_t(t):
    return datetime.fromisoformat(str(t).replace("Z", "+00:00"))


def _us_day(t):
    return (_parse_t(t).astimezone(timezone.utc) + timedelta(hours=US_EASTERN)).strftime("%Y-%m-%d")


def missed_streaks(players, games_path="data/games.json", nba_path="data/nba_games.json", now=None, aliases=None):
    """{player id: his team's completed games in a row he hasn't appeared in, going in} (None = he hasn't played a
    game this season, so the streak is unknown). Box scores: ESPN (data/games.json, appearance = not DNP; matched by
    the ESPN athlete id in his photo link) and NBA.com (data/nba_games.json, appearance = played; matched by team +
    name). Team games = both files' completed games before now, one per US Eastern day (regular season only once
    NBA.com's first regular-season game is known). Traded players: games after his last appearance for ANY team."""
    now = now or datetime.now(timezone.utc)
    aliases = aliases or {}

    def load(path):
        try:
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}

    espn, nba = load(games_path), load(nba_path)
    reg = [g.get("t") for gid, g in (nba.get("games") or {}).items() if str(gid).startswith("0022") and g.get("t")]
    season_start = min((_parse_t(t) for t in reg), default=None)
    team_days = {}
    for src, fix in ((espn, ESPN_TO_SC), (nba, {})):
        for g in (src.get("games") or {}).values():
            try:
                t = _parse_t(g["t"])
            except Exception:
                continue
            if t >= now or (season_start and t < season_start - timedelta(hours=6)):
                continue
            for team in g.get("teams") or []:
                team_days.setdefault(fix.get(team, team), set()).add(_us_day(g["t"]))
    last_espn, last_nba_tn, last_nba_n = {}, {}, {}
    for r in espn.get("rows") or []:
        if r.get("dnp") or not r.get("t"):
            continue
        d = _us_day(r["t"])
        k = str(r.get("id"))
        if d > last_espn.get(k, ""):
            last_espn[k] = d
    for r in nba.get("rows") or []:
        if not r.get("played") or not r.get("t"):
            continue
        d = _us_day(r["t"])
        k = name_key(r.get("name"))
        tk = (r.get("team"), k)
        if d > last_nba_tn.get(tk, ""):
            last_nba_tn[tk] = d
        if d > last_nba_n.get(k, ""):
            last_nba_n[k] = d
    out = {}
    for p in players:
        pid = str(p.get("id"))
        m = re.search(r"/full/(\d+)\.png", p.get("photo") or "")
        k = name_key(p.get("name"))
        k = aliases.get(k, k)
        seen = [d for d in (last_espn.get(m.group(1)) if m else None, last_nba_tn.get((p.get("team"), k)),
                            last_nba_n.get(k)) if d]
        if not seen:
            out[pid] = None
            continue
        last = max(seen)
        out[pid] = sum(1 for d in team_days.get(p.get("team"), ()) if d > last)
    return out
