#!/usr/bin/env python3
"""
update_supercoach.py
Live NBA SuperCoach scraper using the public CloudFront (players-cf) JSON feed.
- Uses curl_cffi (plain requests get 403 on GitHub Actions)
- Smart Rollover: only flips to next_round when BOTH is_lockout and is_partial_lockout are False
  (meaning the entire previous round has concluded and salaries have updated, not mid-round gaps)
- Multi-Round Fixtures: pulls R, R+1, and R+2 team game counts from SuperCoach real_fixture
- Player Headshots: enriches each player with official NBA/ESPN transparent PNG headshot URLs
- Historical Snapshots: saves history/round_X.json and automatically backfills past rounds
- NEVER runs fake offline rollovers: if the API fails, it exits cleanly without corrupting data
"""
import json
import os
import re
import sys
import unicodedata
from datetime import datetime, timedelta, timezone
from curl_cffi import requests

DATA_FILE = "supercoach_data.json"
HISTORY_DIR = "history"

# Price model, fitted to 1,231 real SuperCoach NBA price changes (Rounds 3-5, 2026-27):
#   avg       = points per game over this round + last round (pooled: total points / total games)
#   new price = price + PER_GAME_RATE * games_played_this_round * (MAGIC_NUMBER * avg - price)
# Players with 0 games in a round do not change price. Median error ~$50k, direction right 95%.
DEFAULT_MAGIC_NUMBER = 712000
PER_GAME_RATE = 0.0415
PRICE_MODEL = {
    "magic": DEFAULT_MAGIC_NUMBER,
    "perGameRate": PER_GAME_RATE,
    "windowRounds": 2,
    "calibratedOn": "2026-27 Rounds 3-5 (1,231 price changes)",
}

BASE_URLS = [
    "https://www.supercoach.com.au/2026/api/nba/classic/v1",
    "https://supercoach.com.au/2026/api/nba/classic/v1",
    "https://www.supercoach.com.au/2027/api/nba/classic/v1",
]

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Origin": "https://www.supercoach.com.au",
    "Referer": "https://www.supercoach.com.au/",
}

ESPN_ATHLETES_URLS = [
    "https://sports.core.api.espn.com/v3/sports/basketball/nba/athletes?limit=2000&active=true",
    "https://sports.core.api.espn.com/v3/sports/basketball/nba/athletes?limit=2000",
]

ESPN_TEAMS_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams?limit=40"

# SuperCoach's NBA feed has injury fields but leaves them empty, so injuries come from ESPN.
ESPN_INJURIES_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries"


def fetch_json(url, extra_headers=None, timeout=25):
    hdrs = dict(HEADERS)
    if extra_headers:
        hdrs.update(extra_headers)
    res = requests.get(url, headers=hdrs, impersonate="chrome", timeout=timeout)
    if res.status_code != 200:
        raise RuntimeError(f"HTTP {res.status_code}")
    try:
        return res.json()
    except Exception:
        snippet = res.text[:120].replace("\n", " ")
        raise RuntimeError(f"Non-JSON response: {snippet!r}")


def normalize_name_key(name):
    """Normalizes player names for resilient cross-feed headshot matching."""
    if not name:
        return ""
    s = unicodedata.normalize("NFKD", str(name))
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = s.lower().strip()
    # Remove punctuation & standardize whitespace
    s = re.sub(r"['’`.\-,]", " ", s)
    # Remove generational suffixes
    tokens = [t for t in s.split() if t not in ("jr", "sr", "ii", "iii", "iv", "v")]
    return " ".join(tokens)


def normalize_compact_key(name):
    """Aggressive fallback key removing all spaces (handles P.J. vs PJ, etc.)."""
    return normalize_name_key(name).replace(" ", "")


def fetch_headshot_map():
    """
    Builds { normalized_name: headshot_url } from public ESPN NBA endpoints.
    Never raises — returns empty map if external headshot services are unreachable.
    """
    headshots = {}
    compact = {}

    def register(full_name, url):
        if not full_name or not url:
            return
        k = normalize_name_key(full_name)
        ck = normalize_compact_key(full_name)
        if k and k not in headshots:
            headshots[k] = url
        if ck and ck not in compact:
            compact[ck] = url

    # Source 1: ESPN NBA active athletes bulk feed (fast single request)
    for url in ESPN_ATHLETES_URLS:
        try:
            payload = fetch_json(
                url,
                extra_headers={"Origin": "https://www.espn.com", "Referer": "https://www.espn.com/"},
                timeout=20,
            )
            items = payload.get("items") or []
            for item in items:
                aid = item.get("id")
                fname = item.get("fullName") or item.get("displayName") or ""
                hs = item.get("headshot")
                href = hs.get("href") if isinstance(hs, dict) else None
                if not href and aid:
                    href = f"https://a.espncdn.com/i/headshots/nba/players/full/{aid}.png"
                if fname and href:
                    register(fname, href)
            if headshots:
                print(f"Loaded {len(headshots)} NBA player headshots from ESPN athletes feed.")
                break
        except Exception as err:
            print(f"ESPN bulk athletes headshot fetch note ({url}): {err}")

    # Source 2: If bulk feed returned fewer than 400 players, supplement via ESPN team rosters
    if len(headshots) < 400:
        try:
            teams_data = fetch_json(
                ESPN_TEAMS_URL,
                extra_headers={"Origin": "https://www.espn.com", "Referer": "https://www.espn.com/"},
                timeout=15,
            )
            sports = teams_data.get("sports") or []
            leagues = (sports[0].get("leagues") or []) if sports else []
            teams = (leagues[0].get("teams") or []) if leagues else []
            for entry in teams:
                t = entry.get("team") or entry
                tid = t.get("id")
                if not tid:
                    continue
                try:
                    roster = fetch_json(
                        f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{tid}/roster",
                        extra_headers={"Origin": "https://www.espn.com", "Referer": "https://www.espn.com/"},
                        timeout=12,
                    )
                    for ath in roster.get("athletes") or []:
                        aid = ath.get("id")
                        fname = ath.get("fullName") or ath.get("displayName") or ""
                        hs = ath.get("headshot")
                        href = hs.get("href") if isinstance(hs, dict) else None
                        if not href and aid:
                            href = f"https://a.espncdn.com/i/headshots/nba/players/full/{aid}.png"
                        if fname and href:
                            register(fname, href)
                except Exception:
                    continue
            print(f"Supplemented NBA headshots via team rosters (total {len(headshots)}).")
        except Exception as err:
            print(f"ESPN team rosters fallback skipped: {err}")

    return headshots, compact


def fetch_injury_map():
    """
    Builds { normalized_name: injury_dict } from ESPN's public NBA injury report.
    Also returns a compact-key map. Never raises: returns empty maps if ESPN is unreachable.
    """
    injuries, compact = {}, {}
    try:
        payload = fetch_json(
            ESPN_INJURIES_URL,
            extra_headers={"Origin": "https://www.espn.com", "Referer": "https://www.espn.com/"},
            timeout=20,
        )
        for team_block in payload.get("injuries") or []:
            for item in team_block.get("injuries") or []:
                ath = item.get("athlete") or {}
                name = ath.get("displayName") or f"{ath.get('firstName', '')} {ath.get('lastName', '')}".strip()
                status = str(item.get("status") or "").strip()
                if not name or not status or status.lower() in HEALTHY_VALUES:
                    continue
                details = item.get("details") or {}
                entry = {
                    "status": status,
                    "type": details.get("type") or None,
                    "detail": item.get("shortComment") or None,
                    "return_date": details.get("returnDate") or None,
                    "updated": item.get("date") or None,
                }
                k, ck = normalize_name_key(name), normalize_compact_key(name)
                injuries.setdefault(k, entry)
                compact.setdefault(ck, entry)
        print(f"Loaded {len(injuries)} injury reports from ESPN.")
    except Exception as err:
        print(f"ESPN injury report fetch note: {err}")
    return injuries, compact


def short_injury_label(entry):
    """'Out · Hip' / 'Day-To-Day · Ankle' style label for the site's injury text."""
    if not entry:
        return None
    return " · ".join(x for x in (entry.get("status"), entry.get("type")) if x)


BE_KEYS = ("be", "breakeven", "break_even", "breakEven", "be_next", "nbe")
INJURY_KEYS = (
    "injury_suspension_status_text",
    "injury_suspension_status",
    "injury_status",
    "injury",
    "injury_text",
    "suspension",
)
HEALTHY_VALUES = ("", "none", "null", "available", "fit", "healthy", "active", "ok", "false", "0")


def is_blank(val):
    return val is None or (isinstance(val, str) and val.strip() == "") or val == [] or val == {}


def first_present(sources, keys):
    """Returns the first non-blank value for any of `keys` across the dicts in `sources`."""
    for src in sources:
        if not isinstance(src, dict):
            continue
        for key in keys:
            val = src.get(key)
            if not is_blank(val):
                return val
    return None


def describe_injury_value(val):
    """Flattens an injury field (string, dict or list) into a short readable label, or None if healthy."""
    if is_blank(val) or val is False:
        return None
    if isinstance(val, dict):
        val = first_present([val], ("text", "status_text", "description", "status", "type", "name"))
        return describe_injury_value(val)
    if isinstance(val, list):
        parts = [describe_injury_value(v) for v in val]
        parts = [x for x in parts if x]
        return "; ".join(parts) if parts else None
    text = str(val).strip()
    return None if text.lower() in HEALTHY_VALUES else text


def extract_injury(p):
    """Reads injury/suspension status from the player object, falling back to injury-flagged notes."""
    label = describe_injury_value(first_present([p], INJURY_KEYS))
    if label:
        return label
    notes = p.get("notes")
    if isinstance(notes, dict):
        notes = [notes]
    if isinstance(notes, list):
        for note in notes:
            if not isinstance(note, dict):
                continue
            kind = str(note.get("type") or note.get("category") or "").lower()
            if "injur" in kind or "suspen" in kind:
                text = first_present([note], ("text", "note", "body", "description", "title"))
                label = describe_injury_value(text) or kind.title()
                if label:
                    return label
    return None


def summarize_keys(objs, max_examples=4):
    """Key inventory for a list of dicts: how often each key is filled, its types and a few example values."""
    inv = {}
    for obj in objs:
        if not isinstance(obj, dict):
            continue
        for k, v in obj.items():
            e = inv.setdefault(k, {"present": 0, "non_blank": 0, "types": set(), "examples": []})
            e["present"] += 1
            e["types"].add(type(v).__name__)
            if not is_blank(v):
                e["non_blank"] += 1
                ex = v if isinstance(v, (int, float, bool)) else json.dumps(v, default=str)[:160]
                if ex not in e["examples"] and len(e["examples"]) < max_examples:
                    e["examples"].append(ex)
    for e in inv.values():
        e["types"] = sorted(e["types"])
    return dict(sorted(inv.items()))


def inspect_feed(base_url, round_num, out_path="debug/feed_inspection.json"):
    """
    Diagnostic mode (--inspect): records which fields the live SuperCoach feed actually sends,
    so breakeven/injury/price field names can be mapped exactly. Never touches the live data files.
    """
    settings = fetch_json(f"{base_url}/settings?min=false")
    comp = settings.get("competition") if isinstance(settings.get("competition"), dict) else {}
    payload = fetch_json(f"{base_url}/players-cf?embed=notes,odds,player_stats,positions&round={round_num}")
    players = payload if isinstance(payload, list) else payload.get("players", [])

    all_stats = [s for p in players for s in (p.get("player_stats") or []) if isinstance(s, dict)]
    all_notes = []
    for p in players:
        n = p.get("notes")
        all_notes.extend(n if isinstance(n, list) else [n] if isinstance(n, dict) else [])

    def scalars(d):
        return {k: v for k, v in d.items() if isinstance(v, (str, int, float, bool)) or v is None}

    interesting = re.compile(r"(^be$|break|inj|susp|status|note|price|avg|ppts|proj|owned|active|out)", re.I)
    top_inv = summarize_keys(players)
    stat_inv = summarize_keys(all_stats)

    by_price = sorted(players, key=lambda p: float(p.get("price") or 0), reverse=True)
    flagged = [p for p in players if any(not is_blank(p.get(k)) for k in INJURY_KEYS) or p.get("notes")]
    samples = by_price[:2] + flagged[:3]

    report = {
        "generated": datetime.now(timezone.utc).isoformat(),
        "base_url": base_url,
        "round": round_num,
        "player_count": len(players),
        "settings_top_level": scalars(settings),
        "settings_competition": scalars(comp),
        "player_stats_rows_per_player": sorted({len(p.get("player_stats") or []) for p in players}),
        "player_stats_rounds_seen": sorted({s.get("round") for s in all_stats if s.get("round") is not None}),
        "interesting_player_keys": {k: v for k, v in top_inv.items() if interesting.search(k)},
        "interesting_stat_keys": {k: v for k, v in stat_inv.items() if interesting.search(k)},
        "player_keys": top_inv,
        "player_stats_keys": stat_inv,
        "notes_keys": summarize_keys(all_notes),
        "players_with_injury_or_notes": len(flagged),
        "sample_players": samples,
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, default=str)

    print(f"Inspection saved to {out_path} ({len(players)} players, {len(all_stats)} stat rows).")
    print("Player keys:", ", ".join(top_inv))
    print("Stat keys:", ", ".join(stat_inv))
    print("Notes keys:", ", ".join(report["notes_keys"]))
    print(f"Players with injury fields or notes: {len(flagged)}")


PRICE_HISTORY_FIELDS = (
    "price", "price_change", "total_price_change", "points", "games", "total_points",
    "total_games", "avg", "avg3", "avg5", "ppts", "ppts1", "updated_at",
)


def collect_price_history(base_url, max_round, out_path="debug/price_history.json"):
    """
    Calibration data (--inspect): every player's price, price change, score and games for each
    round 1..max_round+1, as compact rows. Used to fit the real price formula / magic number.
    """
    report = {"generated": datetime.now(timezone.utc).isoformat(), "fields": ["id", *PRICE_HISTORY_FIELDS], "rounds": {}}
    for r in range(1, max_round + 3):
        try:
            payload = fetch_json(f"{base_url}/players-cf?embed=player_stats&round={r}")
        except Exception as err:
            print(f"  price history round {r}: {err}")
            continue
        players = payload if isinstance(payload, list) else payload.get("players", [])
        rows = []
        for p in players:
            stats = [s for s in (p.get("player_stats") or []) if isinstance(s, dict)]
            row_stat = next((s for s in stats if s.get("round") == r), None)
            if row_stat is None and len(stats) == 1:
                row_stat = stats[0]
            if row_stat is None:
                continue
            rows.append([str(p.get("id", "")), *[row_stat.get(f) for f in PRICE_HISTORY_FIELDS]])
        stat_rounds = sorted({s.get("round") for p in players for s in (p.get("player_stats") or []) if isinstance(s, dict)})
        report["rounds"][str(r)] = {"stat_rounds_returned": stat_rounds, "rows": rows}
        print(f"  price history round {r}: {len(rows)} rows (stat rounds returned: {stat_rounds})")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, separators=(",", ":"), default=str)
    print(f"Price history saved to {out_path}.")


def extract_supercoach_photo(p):
    """Checks whether the SuperCoach payload already includes a direct photo/headshot URL."""
    for key in ("photo", "headshot", "avatar", "image", "image_url", "portrait_url"):
        val = p.get(key)
        if isinstance(val, str) and val.startswith("http"):
            return val
        if isinstance(val, dict):
            for sub in ("url", "href", "src"):
                sval = val.get(sub)
                if isinstance(sval, str) and sval.startswith("http"):
                    return sval
    return None


def next_round_rows_exist(base, round_num):
    """True when most players already have a player_stats row for `round_num` (its prices are set)."""
    try:
        payload = fetch_json(f"{base}/players-cf?embed=player_stats&round={round_num}")
        players = payload if isinstance(payload, list) else payload.get("players", [])
        with_row = sum(
            1 for p in players
            if any(isinstance(s, dict) and s.get("round") == round_num for s in (p.get("player_stats") or []))
        )
        return len(players) >= 50 and with_row >= 0.5 * len(players)
    except Exception as err:
        print(f"  -> Could not probe Round {round_num} rows: {err}")
        return False


def detect_working_base_and_round():
    for base in BASE_URLS:
        try:
            print(f"Checking SuperCoach settings: {base}/settings?min=false")
            settings = fetch_json(f"{base}/settings?min=false")
            comp = settings.get("competition") or settings
            curr_round = comp.get("current_round") or settings.get("current_round") or settings.get("round")
            next_round = comp.get("next_round") or settings.get("next_round")
            is_lockout = bool(comp.get("is_lockout", False))
            is_partial = bool(comp.get("is_partial_lockout", False))

            if curr_round:
                curr_round = int(curr_round)
                next_round = int(next_round) if next_round else curr_round

                # Only roll over to next_round when the ENTIRE round has finished
                if not is_lockout and not is_partial and next_round > curr_round:
                    target_round = next_round
                    print(
                        f"Connected! Round {curr_round} fully concluded "
                        f"(is_lockout=False, is_partial_lockout=False). Targeting Round {target_round}."
                    )
                elif next_round > curr_round and next_round_rows_exist(base, next_round):
                    # SuperCoach's settings flag lags (it still said Round 5 on Tue 24 Nov 2026), but the
                    # next round's price rows are created as soon as the previous round's prices are final.
                    target_round = next_round
                    print(
                        f"Connected! Settings still say Round {curr_round}, but Round {next_round} price rows "
                        f"already exist, so Round {curr_round} is final. Targeting Round {target_round}."
                    )
                else:
                    target_round = curr_round
                    print(
                        f"Connected! Round {curr_round} still in progress "
                        f"(is_lockout={is_lockout}, is_partial_lockout={is_partial}). Staying on Round {target_round}."
                    )
                return base, target_round

            print(f"Connected to {base} (no round field in settings)")
            return base, None
        except Exception as err:
            print(f"  -> {base} failed: {err}")
    return None, None


def fetch_round_scores(base_url, round_num, cache):
    """Returns { player_id: {"points": int, "games": int} } for a specific completed round (cached)."""
    if not round_num or round_num < 1:
        return {}
    if round_num in cache:
        return cache[round_num]

    url = f"{base_url}/players-cf?embed=player_stats&round={round_num}"
    try:
        payload = fetch_json(url)
        raw_list = payload if isinstance(payload, list) else payload.get("players", [])
        scores = {}
        for p in raw_list:
            pid = str(p.get("id", ""))
            stats = p.get("player_stats") or []
            pts, gms = 0, 0
            for s in stats:
                if s.get("round") == round_num or len(stats) == 1:
                    pts = int(s.get("points") or 0)
                    gms = int(s.get("games") or 0)
                    break
            scores[pid] = {"points": pts, "games": gms}
        print(f"Fetched Round {round_num} scores for {len(scores)} players.")
        cache[round_num] = scores
        return scores
    except Exception as err:
        print(f"Could not fetch Round {round_num} scores: {err}")
        cache[round_num] = {}
        return {}


# Rounds of fixtures saved beyond the live one (team_schedule + fixtures): the season trade planner looks 4 trade
# windows ahead, plus a round to see the last window's games
SCHEDULE_AHEAD = 5


def fetch_team_game_counts(base_url, round_num, fixture_cache):
    """Counts how many NBA games each team plays in the target round (cached)."""
    if not round_num or round_num < 1:
        return {}
    if round_num in fixture_cache:
        return fixture_cache[round_num]

    url = f"{base_url}/real_fixture?round={round_num}"
    counts = {}
    try:
        fixtures = fetch_json(url)
        if not isinstance(fixtures, list):
            fixtures = fixtures.get("fixtures") or fixtures.get("matches") or []
        games = []
        for fx in fixtures:
            t1, t2 = fx.get("team1") or {}, fx.get("team2") or {}
            if isinstance(t1, dict) and isinstance(t2, dict) and fx.get("kickoff"):
                # Tip-off time + teams: lets the site find each round's games in ESPN's live feed
                games.append({"t": fx.get("kickoff"), "home": t1.get("abbrev"), "away": t2.get("abbrev")})
            for key in ("team1", "team2", "home_team", "away_team"):
                t = fx.get(key)
                if isinstance(t, dict):
                    abbrev = t.get("abbrev") or t.get("team_abbrev")
                    if abbrev:
                        counts[abbrev] = counts.get(abbrev, 0) + 1
            for id_key in ("team1_id", "team2_id"):
                tid = fx.get(id_key)
                if tid is not None:
                    counts[str(tid)] = counts.get(str(tid), 0) + 1
        games.sort(key=lambda g: _iso_ts(g["t"]))
        fixture_cache.setdefault("_games", {})[round_num] = games
        print(f"Fetched Round {round_num} fixture game counts ({len(fixtures)} games).")
    except Exception as err:
        print(f"Could not fetch Round {round_num} fixtures: {err}")
    fixture_cache[round_num] = counts
    return counts


def resolve_future_games(team, team_id, counts_map):
    """Returns team's scheduled games for a future round, or None if fixture feed is empty."""
    if not counts_map:
        return None
    if team in counts_map:
        return int(counts_map[team])
    if team_id and team_id in counts_map:
        return int(counts_map[team_id])
    return 0


def parse_player(
    p,
    existing_status_map,
    existing_photo_map,
    scores_r1,
    scores_r2,
    team_games,
    team_games_next,
    team_games_after,
    headshot_map,
    compact_headshot_map,
    injury_map=None,
    compact_injury_map=None,
):
    pid = str(p.get("id", ""))
    first_name = str(p.get("first_name", "")).strip()
    last_name = str(p.get("last_name", "")).strip()
    full_name = p.get("name") or f"{first_name} {last_name}".strip()

    team_obj = p.get("team") or {}
    team = team_obj.get("abbrev") or p.get("team_abbrev") or "NBA"
    team_id = str(p.get("team_id") or team_obj.get("id") or "")

    positions_arr = p.get("positions") or []
    if isinstance(positions_arr, list) and positions_arr:
        pos = "/".join(str(x.get("position", "")) for x in positions_arr if x.get("position"))
    else:
        pos = str(p.get("position") or "UTIL")

    stats = p.get("player_stats") or []
    latest_stat = stats[-1] if stats else {}

    # Exact past 2 round scores (round totals) and games played in those rounds
    prev1 = scores_r1.get(pid)
    prev2 = scores_r2.get(pid)
    r_minus_1 = prev1["points"] if prev1 else None
    r_minus_2 = prev2["points"] if prev2 else None
    r_minus_1_games = prev1["games"] if prev1 else None
    r_minus_2_games = prev2["games"] if prev2 else None

    if r_minus_1 is None or r_minus_2 is None:
        # Only rounds BEFORE this one (the last row is this round itself)
        completed = [s for s in stats[:-1] if s.get("points") is not None]
        if r_minus_1 is None:
            r_minus_1 = int(completed[-1].get("points") or 0) if len(completed) >= 1 else 0
        if r_minus_2 is None:
            r_minus_2 = int(completed[-2].get("points") or 0) if len(completed) >= 2 else 0

    # A round's stat row holds the price AFTER that round's change (price_change is caused by that
    # round's own games). The price during the round is therefore price - price_change. For the live
    # round before any games this is the same number (price_change is 0).
    row_price = int(latest_stat.get("price") or p.get("price") or 3800000)
    row_change = int(latest_stat.get("price_change") or 0)
    price = row_price - row_change
    games_played = int(latest_stat.get("games") or 0)
    actual_points = int(latest_stat.get("points") or 0)

    proj_raw = (
        latest_stat.get("ppts1")
        or p.get("ppts1")
        or latest_stat.get("avg3")
        or latest_stat.get("avg")
        or p.get("points_average")
        or 0
    )
    proj = int(round(float(proj_raw))) if proj_raw else 0

    avg5_raw = latest_stat.get("avg5") or p.get("avg5")
    avg5 = round(float(avg5_raw), 1) if avg5_raw not in (None, "", 0) else None

    # Official breakeven: check the stat rows newest-first, then the player object itself.
    # 0 is a valid breakeven, so test for presence rather than truthiness.
    be_raw = first_present([*reversed(stats), p], BE_KEYS)
    try:
        be = int(round(float(be_raw))) if be_raw is not None else None
    except (TypeError, ValueError):
        be = None

    owned_raw = latest_stat.get("owned")
    if owned_raw is None:
        owned_raw = p.get("owned") or p.get("ownership") or 0
    if isinstance(owned_raw, dict):
        owned = float(owned_raw.get("percentage") or 0)
    else:
        owned = float(owned_raw or 0)

    games = team_games.get(team) or team_games.get(team_id) or int(latest_stat.get("games") or p.get("games") or 3)
    next_round_games = resolve_future_games(team, team_id, team_games_next)
    round_after_games = resolve_future_games(team, team_id, team_games_after)

    # Injury: ESPN report first (SuperCoach leaves its own fields empty), SuperCoach fields as fallback
    inj_entry = (
        (injury_map or {}).get(normalize_name_key(full_name))
        or (compact_injury_map or {}).get(normalize_compact_key(full_name))
        or (compact_injury_map or {}).get(alias_key(full_name))
    )
    injury = short_injury_label(inj_entry) or extract_injury(p)

    saved_status = existing_status_map.get(full_name.lower())
    status = saved_status if saved_status == "squad" else "watchlist"

    # Resolve headshot: SuperCoach direct field -> ESPN exact normalized -> ESPN compact/alias -> cached existing
    nkey = normalize_name_key(full_name)
    ckey = normalize_compact_key(full_name)
    akey = alias_key(full_name)
    photo = (
        extract_supercoach_photo(p)
        or headshot_map.get(nkey)
        or compact_headshot_map.get(ckey)
        or compact_headshot_map.get(akey)
        or existing_photo_map.get(pid)
        or existing_photo_map.get(full_name.lower())
        or None
    )

    sc_stats = extract_sc_stats(latest_stat)
    out = {
        "id": pid or full_name,
        "name": full_name,
        "team": team,
        "pos": pos or "UTIL",
        "price": price,
        "r_minus_2": int(r_minus_2),
        "r_minus_1": int(r_minus_1),
        "r_minus_2_games": r_minus_2_games,
        "r_minus_1_games": r_minus_1_games,
        "proj": proj,
        "avg5": avg5,
        "be": be,
        "games": int(games),
        # What actually happened in this round (0 until games are played; final for past rounds)
        "games_played": games_played,
        "actual_points": actual_points,
        "actual_price_change": row_change,
        "price_after": row_price,
        "next_round_games": next_round_games,
        "round_after_games": round_after_games,
        "owned": round(owned, 2),
        "injury": injury,
        "injury_status": (inj_entry or {}).get("status") or (injury and "Injured") or None,
        "injury_detail": (inj_entry or {}).get("detail"),
        "injury_return": (inj_entry or {}).get("return_date"),
        "injury_updated": (inj_entry or {}).get("updated"),
        "photo": photo,
        "status": status,
    }
    if sc_stats:
        out["sc_stats"] = sc_stats
    return out


SC_STAT_FIELDS = (
    ("points_scored", "pts", int),
    ("rebounds", "reb", int),
    ("assists", "ast", int),
    ("steals", "stl", int),
    ("blocks", "blk", int),
    ("turnovers", "to", int),
    ("missed_shots", "miss", int),
    ("livepts", "livepts", int),
    ("livegames", "livegames", int),
    ("updated_at", "upd", str),
)


def extract_sc_stats(stat_row):
    """Extract SuperCoach's per-stat breakdown from player_stats when present (for exact score auditing)."""
    if not isinstance(stat_row, dict):
        return None
    out = {}
    for src, dst, cast in SC_STAT_FIELDS:
        val = stat_row.get(src)
        if val is None or val == "":
            continue
        try:
            out[dst] = cast(val)
        except (TypeError, ValueError):
            continue
    return out or None


def build_round_dataset(
    base_url,
    round_num,
    existing_status_map,
    existing_photo_map,
    magic_number,
    scores_cache,
    fixture_cache,
    headshot_map,
    compact_headshot_map,
    injury_map=None,
    compact_injury_map=None,
):
    players_url = f"{base_url}/players-cf?embed=notes,odds,player_stats,positions&round={round_num}"
    print(f"Fetching Round {round_num} player pool: {players_url}")
    payload = fetch_json(players_url)
    raw_list = payload if isinstance(payload, list) else payload.get("players", [])
    if not isinstance(raw_list, list) or len(raw_list) < 50:
        raise RuntimeError(f"Unexpected player count ({len(raw_list)}) for Round {round_num}")

    scores_r1 = fetch_round_scores(base_url, round_num - 1, scores_cache)
    scores_r2 = fetch_round_scores(base_url, round_num - 2, scores_cache)
    team_games = fetch_team_game_counts(base_url, round_num, fixture_cache)
    team_games_next = fetch_team_game_counts(base_url, round_num + 1, fixture_cache)
    team_games_after = fetch_team_game_counts(base_url, round_num + 2, fixture_cache)
    # Further ahead for the season trade planner (game counts per team, 1 Dec 2026): 3 small requests a SuperCoach read
    for k in range(3, SCHEDULE_AHEAD + 1):
        fetch_team_game_counts(base_url, round_num + k, fixture_cache)

    parsed = [
        parse_player(
            p,
            existing_status_map,
            existing_photo_map,
            scores_r1,
            scores_r2,
            team_games,
            team_games_next,
            team_games_after,
            headshot_map,
            compact_headshot_map,
            injury_map,
            compact_injury_map,
        )
        for p in raw_list
    ]

    matched_photos = sum(1 for x in parsed if x.get("photo"))
    print(f"Round {round_num}: matched headshots for {matched_photos}/{len(parsed)} players.")
    if injury_map:
        matched_inj = sum(1 for x in parsed if x.get("injury"))
        print(f"Round {round_num}: matched injuries for {matched_inj}/{len(injury_map)} ESPN reports.")

    # Compact team_schedule map by team abbreviation
    team_schedule = {}
    all_teams = {x["team"] for x in parsed if x.get("team")}
    for abbrev in sorted(all_teams):
        team_schedule[abbrev] = {
            str(round_num): team_games.get(abbrev),
            str(round_num + 1): team_games_next.get(abbrev) if team_games_next else None,
            str(round_num + 2): team_games_after.get(abbrev) if team_games_after else None,
        }
        for k in range(3, SCHEDULE_AHEAD + 1):
            counts = fixture_cache.get(round_num + k) or {}
            team_schedule[abbrev][str(round_num + k)] = counts.get(abbrev) if counts else None

    return {
        "round": int(round_num),
        "magicNumber": magic_number,
        "priceModel": PRICE_MODEL,
        "totalPlayersScraped": len(parsed),
        "lastUpdated": datetime.now(timezone.utc).isoformat(),
        "injurySource": "ESPN" if injury_map else None,
        "team_schedule": team_schedule,
        # Each round's games (tip-off time, teams) for this round and the next SCHEDULE_AHEAD (rounds not out yet: empty)
        "fixtures": {str(r): fixture_cache.get("_games", {}).get(r, []) for r in range(round_num, round_num + SCHEDULE_AHEAD + 1)},
        "players": parsed,
    }


def attach_trends(live_data, rounds, target_round, keep=8):
    """
    Adds each player's completed-round history to the live data as compact rows
    trend = [[round, points, games_played, price_after], ...] (oldest first, last `keep` rounds),
    so the site can draw form bars and a price line without downloading every snapshot.
    """
    by_id = {p["id"]: [] for p in live_data["players"]}
    for r in sorted(x for x in rounds if x < target_round)[-keep:]:
        path = os.path.join(HISTORY_DIR, f"round_{r}.json")
        try:
            with open(path, encoding="utf-8") as f:
                snap = json.load(f)
        except Exception as err:
            print(f"  trend: skipped Round {r} ({err})")
            continue
        for p in snap.get("players", []):
            if p.get("id") in by_id and "price_after" in p:
                by_id[p["id"]].append([r, int(p.get("actual_points") or 0), int(p.get("games_played") or 0), int(p["price_after"])])
    for p in live_data["players"]:
        p["trend"] = by_id.get(p["id"], [])


def attach_snapshot_trends(rounds, target_round, keep=8):
    """Past-round snapshots get the same trend rows (rounds before them), so the site can draw
    form bars and price lines when you look back at an old round."""
    for r in sorted(x for x in rounds if x < target_round):
        path = os.path.join(HISTORY_DIR, f"round_{r}.json")
        try:
            with open(path, encoding="utf-8") as f:
                snap = json.load(f)
        except Exception as err:
            print(f"  snapshot trend: skipped Round {r} ({err})")
            continue
        before = [p.get("trend") for p in snap.get("players", [])]
        attach_trends(snap, rounds, r, keep)
        if before != [p.get("trend") for p in snap.get("players", [])]:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(snap, f, indent=2)


def _official_module():
    """scripts/nba_injury_report.py (the NBA's official injury report), or None if it can't load."""
    try:
        here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "scripts")
        if here not in sys.path:
            sys.path.insert(0, here)
        import nba_injury_report
        return nba_injury_report
    except Exception as err:
        print(f"NBA official injury report module unavailable: {err}")
        return None


def fetch_official_report(now=None):
    """The newest NBA official injury report ({url, published, rows}) or None. Never raises, short timeouts."""
    nir = _official_module()
    if nir is None:
        return None
    try:
        rep = nir.fetch_latest_report(now)
    except Exception as err:   # belt and braces: fetch_latest_report already catches everything
        print(f"NBA official injury report skipped: {err}")
        return None
    if rep:
        print(f"NBA official injury report {rep['published']} ET: {len(rep['rows'])} rows (G League left out).")
    return rep


OFFICIAL_FIELDS = ("injury_official", "injury_official_game", "injury_official_reason", "injury_source", "missed_streak")


def merge_official_injuries(data, report, rnd, now=None, previous=None, games_path=None, nba_path=None):
    """Lays the NBA's official injury report over ESPN's (3 Dec 2026). Run after injury_note is set from ESPN.
    A row counts only when its game is the player's NEXT game this round (his team's earliest round fixture not
    finished: tip-off + 3 h still ahead; with no saved fixtures, any game today or later). Then:
      injury_official        "Available" | "Probable" | "Questionable" | "Doubtful" | "Out"  (else None)
      injury_official_game   that game's US Eastern date; injury_official_reason = the report's reason
      injury_note            the official level for that game ("clear" for Available), replacing what ESPN's note said
      injury_source          "nba" (official row used) | "espn" (ESPN only) | None (healthy)
      missed_streak          his team's games missed in a row going in (injured / listed players only)
    ESPN's injury_status / injury_detail / injury_return stay as they were: a long-term Out keeps his return date,
    and a player only on the NBA's list isn't given an ESPN status (projection_model reads injury_official).
    report None (NBA.com down / nothing published): a previous official status is kept while its game is still his
    next one (previous = {player id: player as last saved}), otherwise ESPN alone. Returns players with an official row."""
    now = now or datetime.now(timezone.utc)
    nir = _official_module()
    players = data.get("players") or []
    today = _us_day(now.isoformat())
    next_game, has_fx = {}, set()
    for g in (data.get("fixtures") or {}).get(str(rnd)) or []:
        try:
            ts = _iso_ts(g["t"])
        except Exception:
            continue
        for team in (g.get("home"), g.get("away")):
            if not team:
                continue
            has_fx.add(team)
            if ts + 3 * 3600 > now.timestamp() and (team not in next_game or ts < next_game[team][0]):
                next_game[team] = (ts, _us_day(g["t"]))
    rows = (report or {}).get("rows") or []
    matched = nir.match_rows(rows, players, NAME_ALIASES) if (nir and rows) else {}
    try:
        streaks = nir.missed_streaks(players, games_path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "games.json"),
                                     nba_path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "nba_games.json"),
                                     now, NAME_ALIASES) if nir else {}
    except Exception as err:
        print(f"Missed-game streaks skipped: {err}")
        streaks = {}
    previous = previous or {}
    used = 0
    changes = []
    for p in players:
        pid = str(p.get("id"))
        team = p.get("team")
        nd = next_game.get(team, (None, None))[1]
        def is_next(day):
            if not day:
                return False
            return day == nd if team in has_fx else day >= today
        off = None
        row = matched.get(pid)
        if row and is_next(row.get("game_date")):
            off = (row["status"], row["game_date"], row.get("reason") or None)
        elif not report:
            prev = previous.get(pid) or {}
            if prev.get("injury_official") and is_next(prev.get("injury_official_game")):
                off = (prev["injury_official"], prev["injury_official_game"], prev.get("injury_official_reason"))
        espn_note = p.get("injury_note")
        if off:
            used += 1
            p["injury_official"], p["injury_official_game"], p["injury_official_reason"] = off
            p["injury_note"] = "clear" if off[0] == "Available" else off[0].lower()
            p["injury_source"] = "nba"
            if p.get("injury_status") and str(p.get("injury_status")).lower() != off[0].lower():
                changes.append(f"{p.get('name')} ({team}) ESPN {p.get('injury_status')}"
                               f"{'/' + espn_note if espn_note else ''} -> NBA {off[0]}")
        else:
            p["injury_official"] = p["injury_official_game"] = p["injury_official_reason"] = None
            p["injury_source"] = "espn" if p.get("injury_status") else None
        p["missed_streak"] = streaks.get(pid) if (off or p.get("injury_status")) else None
    data["injuryOfficial"] = ({"url": report.get("url"), "published": report.get("published"), "rows": len(rows),
                               "matched": len(matched), "used": used} if report else
                              {"url": None, "published": None, "rows": 0, "matched": 0, "used": used})
    if report:
        print(f"NBA official injury report: {len(matched)}/{len(rows)} rows matched to players, {used} for their next "
              f"game; {len(changes)} differ from ESPN.")
    return used


def attach_projections(live_data, target_round, official=None, previous=None):
    """Adds the SCHOOPS projection (proj_v2, likely range, expected games) to every live player.
    The model refits itself whenever a new round has finished (see projection_model.py). official = the NBA's
    official injury report (fetch_official_report), laid over ESPN's by merge_official_injuries."""
    try:
        import projection_model as pm
    except Exception as err:
        print(f"Projection model unavailable: {err}")
        return
    hist = pm.load_history()
    params = pm.maybe_refit(hist, target_round)
    # Round end + each team's game dates come from the round's fixture list. Rounds are usually Tuesday to Monday
    # (Sydney), but not always: Round 7 runs Dec 1-14 around the NBA Cup knockouts (Dec 5-12, none of which count).
    # The model compares them with ESPN's return dates, which are US dates, so it gets US Eastern days (a 7 PM tip in
    # New York is the next morning in Sydney: comparing Sydney days returned players a day early). The site's
    # roundEnd stays a Sydney date. Fallback without fixtures: the coming Monday (Sydney) = Sunday US.
    game_days = round_game_days(live_data, target_round)
    if game_days:
        round_end = max(d for days in game_days.values() for d in days)
        round_end_syd = max(d for days in round_game_days(live_data, target_round, sydney=True).values() for d in days)
    else:
        now_syd = datetime.now(_SYD_TZ) if _SYD_TZ is not None else datetime.now(timezone.utc) + timedelta(hours=11)
        end_syd = now_syd + timedelta(days=(0 - now_syd.weekday()) % 7)
        round_end_syd = end_syd.strftime("%Y-%m-%d")
        round_end = (end_syd - timedelta(days=1)).strftime("%Y-%m-%d")
    now = datetime.now(timezone.utc)
    today = pm.us_today(now)
    for p in live_data["players"]:
        p["injury_note"] = (injury_note_status(p.get("injury_detail"), p.get("injury_updated"), now, p.get("injury_status"))
                            if p.get("injury_status") else None)
    try:
        merge_official_injuries(live_data, official, target_round, now, previous)
    except Exception as err:   # never let the official report block projections: ESPN alone, as before
        print(f"NBA official injury merge skipped: {err}")
        for p in live_data["players"]:
            for k in OFFICIAL_FIELDS:
                p[k] = None
            p["injury_source"] = "espn" if p.get("injury_status") else None
            p["injury_note"] = (injury_note_status(p.get("injury_detail"), p.get("injury_updated"), now,
                                                   p.get("injury_status")) if p.get("injury_status") else None)
    for p in live_data["players"]:
        p.update(pm.project_player(params, p, p["id"], target_round, hist, round_end, game_days.get(p.get("team")), today))
    # Bookmakers' player props for the next two days' games, 45% into this round's projection (props_live.py; tested
    # on 4 past seasons + real Rounds 2-6 before going live, 4 Dec 2026). Never blocks: any failure = model only.
    try:
        import props_live
        props_live.attach(live_data, target_round, now)
    except Exception as err:
        print(f"Player props skipped: {err}")
    # rangeLevel: how much of real outcomes the likely range covers (0.8 = middle 80%), so the site sizes spreads right
    try:
        with open(pm.PARAMS_FILE, encoding="utf-8") as f:
            pinfo = json.load(f)
    except Exception:
        pinfo = {}
    live_data["projectionModel"] = {"version": 2, "roundEnd": round_end_syd, "roundEndUs": round_end,
                                    "rangeLevel": pinfo.get("range_level", 0.5),
                                    "rangeCoverage": pinfo.get("range_coverage_cv") or pinfo.get("range_coverage"),
                                    "ppgRangeCoverage": pinfo.get("ppg_range_coverage_cv")}
    print(f"Added SCHOOPS projections for {len(live_data['players'])} players (round ends {round_end_syd} Sydney).")


LOCK_FIELDS = {"proj": "proj_v2", "lo": "proj_lo", "hi": "proj_hi", "exp_games": "exp_games", "exp_ppg": "exp_ppg",
               "ppg_lo": "ppg_lo", "ppg_hi": "ppg_hi", "sc_proj": "proj", "injury": "injury_status",
               "injury_note": "injury_note", "injury_detail": "injury_detail", "injury_return": "injury_return",
               "official": "injury_official", "missed_streak": "missed_streak", "props_adj": "props_adj"}


def round_game_days(live_data, round_num, sydney=False):
    """{team: sorted game dates (YYYY-MM-DD) of its games this round}, from the saved fixtures. US Eastern dates (the
    NBA's own game day, what ESPN's return dates mean); sydney=True for the site's Sydney dates."""
    days = {}
    for g in (live_data.get("fixtures") or {}).get(str(round_num), []) or []:
        try:
            d = _sydney_day(g["t"]) if sydney else _us_day(g["t"])
        except Exception:
            continue
        for team in (g.get("home"), g.get("away")):
            if team:
                days.setdefault(team, []).append(d)
    return {k: sorted(v) for k, v in days.items()}


WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
# Says he's playing. Not "has been cleared" on its own: rehab notes say "cleared for full basketball activities" weeks
# before a return (Mobley, DiVincenzo, 3 Dec), so a clearance only counts for playing / game action.
NOTE_CLEAR = re.compile(r"(isn'?t|is not|not) (listed|on) (on )?the injury report|will be available|cleared to play|"
                        r"cleared to return|cleared for (game action|a return to (play|action))|"
                        r"is expected to play|will play\b|will suit up|is available|off the injury report|"
                        r"will return to action", re.I)
# Rehab / practice wording right after a "clear" phrase means it isn't about playing ("will be available for
# practice", "is available to practice"), and so does a re-evaluation earlier in the same sentence ("will be
# re-evaluated next week before he will return to action"). "Took part in shootaround and is expected to play" counts.
NOTE_NOT_CLEAR_AFTER = re.compile(r"^\W*(\w+\W+){0,3}?(basketball activities|practice|shootaround|workouts?\b|drills|"
                                  r"contact|on-court|rehab)", re.I)
NOTE_NOT_CLEAR_BEFORE = re.compile(r"re-?evaluat|before (he|she) (can|will|could)|ramp(ing)? up", re.I)
NOTE_NEG = re.compile(r"\b(not|won'?t|isn'?t|unlikely to) (be )?(expected to play|available|play\b|suit up)", re.I)
# Hurt during a game (Josh Green, 2 Dec: "won't return to Tuesday's game ... finished with two points"): fresh news,
# not a stale note about a past game and never a clearance
NOTE_LEFT_GAME = re.compile(r"\b(won'?t|will not|did ?n[o']t|didn'?t|would not|wouldn'?t) return to\b|"
                            r"\b(left|exited|departed) (\w+'s |the |during |early )*(game|contest|loss|win|matchup)\b|"
                            r"\bexited\b.*\b(injury|ankle|knee|foot|hamstring|back|hip|calf|shoulder|wrist|hand|head)\b|"
                            r"\bforced to leave\b|\bleft early\b", re.I)
NOTE_TO_LEVEL = re.compile(r"\b(?:upgraded|downgraded|moved|changed)\b[^.]*?\bto (probable|questionable|doubtful|out)\b", re.I)
NOTE_OUT = re.compile(r"\bruled out\b|\b(is|remains|will be) out\b|\bwon'?t play\b|\bwill not play\b|"
                      r"\bnot expected to play\b|\bwill (sit|miss)\b|\bis sidelined\b|\bwill be sidelined\b", re.I)
NOTE_DOUBTFUL = re.compile(r"\bdoubtful\b|\bunlikely to play\b", re.I)
NOTE_QUESTIONABLE = re.compile(r"\bquestionable\b|\bgame-?time decision\b|\buncertain\b", re.I)


def _note_clear(text):
    for m in NOTE_CLEAR.finditer(text):
        before = text[:m.start()].split(".")[-1]   # the same sentence
        if not NOTE_NOT_CLEAR_AFTER.search(text[m.end():m.end() + 40]) and not NOTE_NOT_CLEAR_BEFORE.search(before):
            return True
    return False


def injury_note_status(detail, updated=None, now=None, status=None):
    """What an ESPN injury note says about his NEXT game (projection_model.next_game_miss turns it into a miss chance):
      "left_game"    hurt during a game ("won't return to Tuesday's game") - never "clear" or "past"
      "clear"        says he's playing / not on the report
      "past"         about a game already played ("ruled out for Sunday's game" read on Tuesday: 22 of 24 Day-To-Day
                     notes on 1 Dec 2026)
      "out"          ruled out / won't play his next game
      "doubtful" / "questionable" / "probable"   that level for his next game
      None           can't tell (the status alone decides)
    For a player listed Out or suspended, a playing note about a game already gone is "past" (old news; he was
    re-listed since). US games, so dates are compared in US Eastern time."""
    text = str(detail or "")
    if not text:
        return None
    if NOTE_LEFT_GAME.search(text):
        return "left_game"
    kind = str(status or "").strip().lower()
    listed_out = kind.startswith("out") or kind.startswith("susp")
    past = _note_game_passed(text, updated, now)
    if _note_clear(text) and not NOTE_NEG.search(text):
        return "past" if (listed_out and past) else "clear"
    if past:
        return "past"
    m = NOTE_TO_LEVEL.search(text)
    if m:
        return m.group(1).lower()
    if NOTE_OUT.search(text):
        return "out"
    if NOTE_DOUBTFUL.search(text):
        return "doubtful"
    if NOTE_QUESTIONABLE.search(text):
        return "questionable"
    if re.search(r"\bprobable\b", text, re.I):
        return "probable"
    return None


def _note_game_passed(text, updated, now):
    """True if the note is about a named game day that has already been played, False if it's about one still to
    come, None if it names no day (or it's today: can't tell). "next Monday" is never in the past (Curry, 30 Nov:
    "could return as soon as next Monday", written on a Monday, was read as that same Monday = already gone)."""
    m = re.search(r"\b(?:(next|this|last) )?(" + "|".join(WEEKDAYS) + r")(?:'s)?\b", text, re.I)
    if not m:
        return None
    which = (m.group(1) or "").lower()
    if which in ("next", "this"):
        return False
    if which == "last":
        return True
    now = now or datetime.now(timezone.utc)
    today_et = (now - timedelta(hours=5)).date()
    wd = WEEKDAYS.index(m.group(2).lower())
    try:
        upd = datetime.fromisoformat(str(updated).replace("Z", "+00:00")) if updated else None
    except Exception:
        upd = None
    if upd:
        base = (upd.astimezone(timezone.utc) - timedelta(hours=5)).date()
        # the named day nearest the note's date: ESPN re-dates notes after the game ("out for Sunday's game", dated
        # Monday = yesterday; LaMelo Ball, 1 Dec), and notes written ahead name a day in the next few days
        ahead = (wd - base.weekday()) % 7
        game = base + timedelta(days=ahead if ahead <= 3 else ahead - 7)
    else:
        game = today_et - timedelta(days=(today_et.weekday() - wd) % 7)  # no date saved: the most recent such day
        if game == today_et:
            return None
    return game < today_et


def first_tips(live_data, round_num):
    """Each team's first tip-off of the round (UTC datetime), from the saved fixtures."""
    tips = {}
    for g in (live_data.get("fixtures") or {}).get(str(round_num), []) or []:
        try:
            t = datetime.fromisoformat(str(g["t"]).replace("Z", "+00:00"))
            t = (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)
        except Exception:
            continue
        for team in (g.get("home"), g.get("away")):
            if team and (team not in tips or t < tips[team]):
                tips[team] = t
    return tips


def keep_own_fields(new_snap, old_snap):
    """When a finished round's snapshot is rebuilt from SuperCoach (to pick up final scores and price changes),
    keep everything only SCHOOPS added to the old one: the tip-off locks, our projections and ranges, the
    projection-model info. SuperCoach's own fields always come from the fresh build. (30 Nov: the Round 7
    rollover dropped Round 6's locks this way.)"""
    if not isinstance(old_snap, dict):
        return new_snap
    for k, v in old_snap.items():
        if k not in new_snap:
            new_snap[k] = v
    old_players = {p.get("id"): p for p in old_snap.get("players") or [] if p.get("id") is not None}
    for p in new_snap.get("players") or []:
        old = old_players.get(p.get("id"))
        if old:
            for k, v in old.items():
                if k not in p:
                    p[k] = v
    return new_snap


def attach_locks(live_data, existing_data, round_num, now=None):
    """Freezes each player's projection at his first tip-off of the round as p["lock"].
    Captain picks use it (odds as they stood before his first game), and it's the pre-game record for accuracy checks.
    Frozen from the last sync BEFORE tip-off when we have one; later syncs carry it over unchanged."""
    now = now or datetime.now(timezone.utc)
    tips = first_tips(live_data, round_num)
    same_round = int(existing_data.get("round") or 0) == int(round_num)
    prev_by_id = {str(p.get("id")): p for p in existing_data.get("players", [])} if same_round else {}
    prev_at = existing_data.get("lastUpdated") if same_round else None
    try:
        prev_dt = datetime.fromisoformat(str(prev_at).replace("Z", "+00:00")) if prev_at else None
    except ValueError:
        prev_dt = None
    locked = 0
    for p in live_data["players"]:
        tip = tips.get(p.get("team"))
        if not tip or now < tip:
            continue
        prev = prev_by_id.get(str(p.get("id")))
        if prev and isinstance(prev.get("lock"), dict):
            p["lock"] = prev["lock"]
        else:
            src = prev if prev and prev_dt and prev_dt < tip else p
            lock = {k: src.get(f) for k, f in LOCK_FIELDS.items()}
            lock["at"] = (prev_at if src is prev else now.isoformat())
            lock["tip"] = tip.isoformat()
            p["lock"] = lock
        locked += 1
    print(f"Locked pre-game projections: {locked} players whose first game of Round {round_num} has started.")


def refresh_from_espn(data, injury_map, compact_injury_map, now=None, official=None):
    """ESPN-only refresh (no SuperCoach request): new injury report -> injury fields, SCHOOPS projections and
    pre-game locks recomputed from the saved data. lastUpdated moves; scUpdated (when SuperCoach was last read,
    which decides when live scores snap to SuperCoach's official totals) does NOT."""
    import copy
    existing = copy.deepcopy(data)
    now = now or datetime.now(timezone.utc)
    matched = 0
    for p in data.get("players", []):
        name = p.get("name", "")
        inj = (
            (injury_map or {}).get(normalize_name_key(name))
            or (compact_injury_map or {}).get(normalize_compact_key(name))
            or (compact_injury_map or {}).get(alias_key(name))
        )
        if inj:
            matched += 1
        p["injury"] = short_injury_label(inj)
        p["injury_status"] = (inj or {}).get("status") or (p["injury"] and "Injured") or None
        p["injury_detail"] = (inj or {}).get("detail")
        p["injury_return"] = (inj or {}).get("return_date")
        p["injury_updated"] = (inj or {}).get("updated")
    data["scUpdated"] = existing.get("scUpdated") or existing.get("lastUpdated")
    data["lastUpdated"] = now.isoformat()
    data["injurySource"] = "ESPN" if injury_map else data.get("injurySource")
    rnd = int(data.get("round") or 0)
    # Order matters (3 Dec 2026): scores first, so the mid-round step sees this round's games so far; projections
    # are always the pure pre-round model; locks freeze that pre-round number; THEN the mid-round step turns it into
    # "points so far + the games still to come" (Wembanyama sat Game 1 and was still projected for 3 games).
    try:
        filled = espn_round_scores(data, rnd)
    except Exception as e:  # never let the score top-up block an injury refresh
        filled = 0
        print(f"ESPN round scores skipped: {e}")
    attach_projections(data, rnd, official, {str(p.get("id")): p for p in existing.get("players", [])})
    attach_locks(data, existing, rnd, now=now)
    apply_round_progress(data, rnd)
    print(f"ESPN-only refresh for Round {rnd}: {matched} injury reports matched; {filled} players' round scores "
          f"updated from ESPN box scores; SuperCoach not contacted.")
    return data


ESPN_TO_SC_TEAM = {"GS": "GSW", "NO": "NOP", "NY": "NYK", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS"}


def espn_round_scores(data, rnd, games_path=None):
    """Owner, 2 Dec 2026: SuperCoach is read once a week, so this round's scores so far come from ESPN's box scores
    (data/games.json, refreshed twice a day with stat corrections) between SuperCoach reads. Only the round's own
    games count (matched to the saved fixtures by both teams and tip-off time, so NBA Cup knockouts don't), scored
    with SuperCoach's formula. A player's SuperCoach numbers are only replaced when ESPN has MORE games for him
    (newer); with the same games SuperCoach's official total stays. Rounds 1-6: 96% exact, 98.7% within 1 point.
    4 Dec 2026: SuperCoach's numbers only count as official when they were read (scUpdated) 3.5 h+ after the
    player's last counted tip-off. The feed updates during games, so a read mid-game saved half-game scores (Round 7:
    read 1h39m into POR/MIN, Avdija kept 16 while the game finished on 31) that the box scores may now replace."""
    games_path = games_path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "games.json")
    fixtures = (data.get("fixtures") or {}).get(str(rnd)) or []
    if not fixtures or not os.path.exists(games_path):
        return 0
    with open(games_path, encoding="utf-8") as f:
        box = json.load(f)
    def ts(t):
        t = datetime.fromisoformat(t.replace("Z", "+00:00"))
        return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).timestamp()
    fx = [(ts(g["t"]), {g.get("home"), g.get("away")}) for g in fixtures if g.get("t")]
    in_round = {}
    for eid, g in (box.get("games") or {}).items():
        try:
            t = ts(g["t"])
        except Exception:
            continue
        teams = {ESPN_TO_SC_TEAM.get(x, x) for x in g.get("teams") or []}
        in_round[eid] = any(abs(t - ft) <= 3 * 3600 and teams == fteams for ft, fteams in fx)
    tot = {}
    # a traded-that-day duplicate (0 minutes, no stats, another row the same day) isn't a game (scripts/score_accuracy.py)
    seen = {}
    for r in box.get("rows") or []:
        if not r.get("dnp"):
            try:
                day_et = (datetime.fromisoformat(str(r.get("t", "")).replace("Z", "+00:00")).astimezone(timezone.utc) - timedelta(hours=5)).strftime("%Y-%m-%d")
            except Exception:
                day_et = str(r.get("t", ""))[:10]
            seen.setdefault((str(r.get("id")), day_et), []).append(r)
    ghosts = {id(r) for v in seen.values() if len(v) > 1 for r in v
              if not r.get("min") and not any(r.get(k) for k in ("pts", "reb", "ast", "stl", "blk", "to", "fga", "fta"))}
    for r in box.get("rows") or []:
        if id(r) in ghosts:
            continue
        if not in_round.get(r.get("e")) or r.get("dnp"):  # SuperCoach counts 0-minute appearances, not sit-outs
            continue
        name_key = (ESPN_TO_SC_TEAM.get(r.get("team"), r.get("team")), alias_key(r.get("name")))
        keys = {name_key}
        if r.get("id"):
            keys.add(("id", str(r.get("id"))))
        sc = (r["pts"] + r["reb"] + r["ast"] + 2 * r["stl"] + 2 * r["blk"] - r["to"]
              - (r["fga"] - r["fgm"]) - (r["fta"] - r["ftm"]))
        try:
            t_row = ts(r.get("t") or "")
        except Exception:
            t_row = 0
        for k in keys:
            a = tot.setdefault(k, [0, 0, 0])
            a[0] += sc
            a[1] += 1
            a[2] = max(a[2], t_row)
    # NBA.com's own box scores (data/nba_games.json) match SuperCoach better than ESPN's (98.6% vs 96.1% exact,
    # Rounds 1-6): used for every player they cover, ESPN for the rest (2 Dec 2026)
    nba = {}
    nba_name = {}
    name_count = {}
    for p in data.get("players", []):
        name_count[alias_key(p.get("name"))] = name_count.get(alias_key(p.get("name")), 0) + 1
    nba_path = os.path.join(os.path.dirname(games_path), "nba_games.json")
    if os.path.exists(nba_path):
        with open(nba_path, encoding="utf-8") as f:
            nbox = json.load(f)
        nba_in = {}
        g_t = {gid: g.get("t") for gid, g in (nbox.get("games") or {}).items()}
        for gid, g in (nbox.get("games") or {}).items():
            try:
                t = ts(g["t"])
            except Exception:
                continue
            nba_in[gid] = any(abs(t - ft) <= 3 * 3600 and set(g.get("teams") or []) == fteams for ft, fteams in fx)
        for r in nbox.get("rows") or []:
            if not r.get("played") or not nba_in.get(r.get("g")):
                continue
            # by team + name, and by name alone (a player traded mid-round has rows under both teams: 5 Dec 2026,
            # Nique Clifford and Carson Cooper went unmatched in Rounds 1-3 and Cameron Johnson lost a game)
            for a in (nba.setdefault((r.get("team"), alias_key(r.get("name"))), [0, 0, 0]),
                      nba_name.setdefault(alias_key(r.get("name")), [0, 0, 0])):
                a[0] += int(r.get("sc") or 0)
                a[1] += 1
                try:
                    a[2] = max(a[2], ts(r.get("t") or g_t.get(r.get("g")) or ""))
                except Exception:
                    pass
    # Source precedence for same-game-count updates (allows NBA.com to upgrade ESPN and stat corrections to apply,
    # without ever letting ESPN downgrade NBA.com or SuperCoach official scores).
    src_rank = {"": 0, "espn": 1, "nba": 2, "sc": 3}
    try:
        sc_read = ts(data["scUpdated"]) if data.get("scUpdated") else None
    except Exception:
        sc_read = None
    changed = 0
    for p in data.get("players", []):
        m = re.search(r"/full/(\d+)\.png", p.get("photo") or "")  # ESPN athlete id from his photo link (names differ)
        e = (tot.get(("id", m.group(1))) if m else None) or tot.get((p.get("team"), alias_key(p.get("name"))))
        n = nba.get((p.get("team"), alias_key(p.get("name"))))
        k = alias_key(p.get("name"))
        if name_count.get(k) == 1 and nba_name.get(k) and (not n or nba_name[k][1] > n[1]):
            n = nba_name[k]  # traded this round: his games for both teams (only when no other player shares the name)
        best, src = (n, "nba") if n and (not e or n[1] >= e[1]) else (e, "espn")
        cur_gp = int(p.get("games_played") or 0)
        cur_src = p.get("score_src") or ("sc" if cur_gp > 0 else "")
        if not best:
            continue
        # SuperCoach read while his last game was still on: a half-game number, not official
        if cur_src == "sc" and sc_read is not None and best[1] == cur_gp and best[2] and sc_read < best[2] + 3.5 * 3600:
            cur_src = ""
        newer_games = best[1] > cur_gp
        same_games_upgrade = (
            best[1] == cur_gp and cur_gp > 0
            and src_rank.get(src, 0) >= src_rank.get(cur_src, 0)
            and (best[0] != int(p.get("actual_points") or 0) or src != cur_src)
        )
        now_iso = datetime.now(timezone.utc).isoformat()
        if newer_games or same_games_upgrade:
            p["actual_points"], p["games_played"], p["score_src"] = best[0], best[1], src
            p["score_updated_at"] = now_iso
            changed += 1
    if changed:
        data["scoresUpdated"] = datetime.now(timezone.utc).isoformat()
    return changed


def _iso_ts(t):
    t = datetime.fromisoformat(str(t).replace("Z", "+00:00"))
    return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).timestamp()


try:
    from zoneinfo import ZoneInfo as _ZoneInfo
    _SYD_TZ = _ZoneInfo("Australia/Sydney")
except Exception:
    _SYD_TZ = None


def _sydney_day(t):
    t = datetime.fromisoformat(str(t).replace("Z", "+00:00"))
    t = t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    if _SYD_TZ is not None:
        return t.astimezone(_SYD_TZ).strftime("%Y-%m-%d")
    return (t.astimezone(timezone.utc) + timedelta(hours=11)).strftime("%Y-%m-%d")


def _us_day(t):
    """The NBA's game day (US Eastern, UTC-5) of a tip-off time: what ESPN's return dates mean. Every NBA tip is
    between noon and midnight Eastern, so a fixed UTC-5 never moves a game to another day (daylight saving or not)."""
    t = datetime.fromisoformat(str(t).replace("Z", "+00:00"))
    t = t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    return (t.astimezone(timezone.utc) - timedelta(hours=5)).strftime("%Y-%m-%d")


def finished_fixtures(data, rnd, games_path=None, nba_path=None):
    """Indexes into fixtures[str(rnd)] of the round's games that have a COMPLETED box score saved (data/games.json:
    ESPN, completed games only; data/nba_games.json: NBA.com, gameStatus 3 only). Same matching rule as
    espn_round_scores (both teams + tip-off within 3 h). A game that tipped off hours ago with no box score yet is NOT
    finished: it stays "to come" rather than being counted as missed (we never guess from the clock)."""
    here = os.path.dirname(os.path.abspath(__file__))
    games_path = games_path or os.path.join(here, "data", "games.json")
    nba_path = nba_path or os.path.join(os.path.dirname(games_path), "nba_games.json")
    fixtures = (data.get("fixtures") or {}).get(str(rnd)) or []
    fx = []
    for i, g in enumerate(fixtures):
        try:
            fx.append((i, _iso_ts(g["t"]), {g.get("home"), g.get("away")}))
        except Exception:
            continue
    done = set()
    for path, team_map in ((games_path, ESPN_TO_SC_TEAM), (nba_path, {})):
        if not fx or not os.path.exists(path):
            continue
        try:
            with open(path, encoding="utf-8") as f:
                box = json.load(f)
        except Exception as e:
            print(f"Box scores unreadable ({os.path.basename(path)}): {e}")
            continue
        for g in (box.get("games") or {}).values():
            try:
                t = _iso_ts(g["t"])
            except Exception:
                continue
            teams = {team_map.get(x, x) for x in g.get("teams") or []}
            for i, ft, fteams in fx:
                if abs(t - ft) <= 3 * 3600 and teams == fteams:
                    done.add(i)
    return done


def apply_round_progress(data, rnd, games_path=None, nba_path=None, params=None):
    """Mid-round projections (3 Dec 2026). attach_projections gives the pre-round number over ALL the round's games;
    once a player's team has played, that's wrong both ways: Wembanyama sat Game 1, came off the injury report and
    was projected for 2.8 games with 2 left (126); Castle scored 35 in Game 1, went Out and was projected 22.
    Per player: games done = his team's round games with a completed box score (or SuperCoach's games played if
    that's more), the chance he plays each game still to come (base availability; Out = misses his next game, then
    plays games on/after his return date; Day-To-Day = the note-based miss on his next game only), and
        proj_v2 = points so far + expected ppg x expected games still to come
    with the range = points so far + the rest-of-round projection x the usual range ratios. Before his team's first
    game (nothing done, nothing played) the pre-round numbers are left exactly as they are. Adds to every player:
    avail, game_odds [[tip-off, chance], ...] for the games still to come, progress {done, left, pts, gp, src}.
    The pre-game lock (attach_locks) is never touched. Range calibration mid-round is untested."""
    try:
        import projection_model as pm
    except Exception as err:
        print(f"Mid-round projections skipped (model unavailable): {err}")
        return 0
    if params is None:
        params = pm.load_params()
    fixtures = (data.get("fixtures") or {}).get(str(rnd)) or []
    done_idx = finished_fixtures(data, rnd, games_path, nba_path)
    team_fx = {}
    for i, g in enumerate(fixtures):
        try:
            ts = _iso_ts(g["t"])
        except Exception:
            continue
        for team in (g.get("home"), g.get("away")):
            if team:
                team_fx.setdefault(team, []).append((ts, i, g["t"]))
    for v in team_fx.values():
        v.sort()
    pmodel = data.get("projectionModel") or {}
    round_end = pmodel.get("roundEndUs") or pmodel.get("roundEnd")
    today = pm.us_today()
    moved = 0
    for p in data.get("players", []):
        games = int(p.get("games") or 0)
        gp = int(p.get("games_played") or 0)
        actual = int(p.get("actual_points") or 0)
        tf = team_fx.get(p.get("team"), [])
        team_done = sum(1 for _, i, _ in tf if i in done_idx)
        done = min(games, max(team_done, gp))
        left = max(0, games - done)
        # games still to come: his team's fixtures without a box score; when SuperCoach is ahead of the box files
        # (or he was traded mid-round) the earliest ones go first; missing fixtures = no tip-off time
        unplayed = [t for _, i, t in tf if i not in done_idx][max(0, gp - team_done):]
        if left == 0:
            rem = []
        elif len(unplayed) >= left:
            rem = unplayed[len(unplayed) - left:]
        else:
            rem = unplayed + [None] * (left - len(unplayed))
        if p.get("avail") is not None:
            a = float(p["avail"])
        else:
            a = min(1.0, float(p.get("exp_games") or 0) / games) if games > 0 else 0.0
        a = min(1.0, max(0.0, a))
        # US Eastern game days (ESPN's return dates are US dates); the shared injury maths in projection_model:
        # Out / suspended miss games until the return date, Day-To-Day = the official-report miss rate on his next game
        days = [_us_day(t) if t else None for t in rem]
        odds = pm.game_chances(p.get("injury_status"), p.get("injury_note"), p.get("injury_return"), a, days, today,
                               round_end, p.get("missed_streak"), p.get("injury_official"))
        odds = [round(min(1.0, max(0.0, c)), 3) for c in odds]
        p["avail"] = round(a, 4)
        p["game_odds"] = [[t, c] for t, c in zip(rem, odds)]
        p["progress"] = {"done": done, "left": left, "pts": actual, "gp": gp,
                         "src": p.get("score_src") or ("sc" if gp > 0 else "")}
        if done == 0 and gp == 0:
            continue   # his team hasn't played yet: the pre-round projection stands, bit for bit
        rem_exp = sum(odds)
        exp_ppg = float(p.get("exp_ppg") or 0.0)
        p["exp_games"] = round(gp + rem_exp, 1)
        if rem_exp <= 1e-9:
            p["proj_v2"] = p["proj_lo"] = p["proj_hi"] = actual
        else:
            rem_proj = exp_ppg * rem_exp
            p["proj_v2"] = int(round(actual + rem_proj))
            lo_r, hi_r = pm.range_ratios(params, rem_proj)
            p["proj_lo"] = min(p["proj_v2"], int(round(actual + rem_proj * lo_r)))
            p["proj_hi"] = max(p["proj_v2"], int(round(actual + rem_proj * hi_r)))
        moved += 1
    print(f"Mid-round projections: {moved} players now = points so far + games to come "
          f"({len(done_idx)} of {len(fixtures)} round games have a box score).")
    return moved


# SuperCoach name -> box-score name for the few that differ (NBA.com and ESPN use the short forms)
NAME_ALIASES = {"alexandresarr": "alexsarr", "christophercenac": "chriscenac", "ejharkless": "elijahharkless",
                "gregoryjackson": "ggjackson", "hansenyang": "yanghansen"}


def alias_key(name):
    k = normalize_compact_key(name)
    return NAME_ALIASES.get(k, k)


def main_espn_only():
    if not os.path.exists(DATA_FILE):
        print("ERROR: no saved data to refresh; run a full sync first.")
        sys.exit(1)
    with open(DATA_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    injury_map, compact_injury_map = fetch_injury_map()
    if not injury_map:
        print("ESPN injury report unavailable; leaving data untouched.")
        return
    refresh_from_espn(data, injury_map, compact_injury_map, official=fetch_official_report())
    rnd = int(data.get("round") or 0)
    with open(os.path.join(HISTORY_DIR, f"round_{rnd}.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)


def main():
    if "--espn-only" in sys.argv:
        main_espn_only()
        return
    if os.path.exists(DATA_FILE):
        with open(DATA_FILE, "r", encoding="utf-8") as f:
            existing_data = json.load(f)
    else:
        existing_data = {"round": 5, "magicNumber": DEFAULT_MAGIC_NUMBER, "players": []}

    # The old 0.75/0.25 model stored a magic number around 178k; the per-game model's is ~712k
    magic_number = DEFAULT_MAGIC_NUMBER
    existing_status_map = {
        p.get("name", "").lower(): str(p.get("status", "")).lower()
        for p in existing_data.get("players", [])
    }
    existing_photo_map = {}
    for p in existing_data.get("players", []):
        if p.get("photo"):
            if p.get("id"):
                existing_photo_map[str(p["id"])] = p["photo"]
            if p.get("name"):
                existing_photo_map[p["name"].lower()] = p["photo"]

    base_url, active_round = detect_working_base_and_round()
    if not base_url:
        print("ERROR: Could not connect to any SuperCoach API endpoint. Leaving existing JSON untouched.")
        sys.exit(1)

    if "--inspect" in sys.argv:
        inspect_round = active_round or int(existing_data.get("round") or 1)
        inspect_feed(base_url, inspect_round)
        collect_price_history(base_url, inspect_round)
        return

    existing_round = int(existing_data.get("round") or 0)
    max_history_round = 0
    if os.path.isdir(HISTORY_DIR):
        for fname in os.listdir(HISTORY_DIR):
            if fname.startswith("round_") and fname.endswith(".json"):
                try:
                    max_history_round = max(max_history_round, int(fname.replace("round_", "").replace(".json", "")))
                except ValueError:
                    pass

    floor_round = max(existing_round, max_history_round)
    detected_round = active_round or existing_round or 5
    if detected_round < floor_round:
        print(
            f"Monotonic guard: API reported Round {detected_round}, but Round {floor_round} is already active/saved. "
            f"Keeping target_round = {floor_round} so live data never reverts backwards."
        )
        target_round = floor_round
    else:
        target_round = detected_round

    scores_cache = {}
    fixture_cache = {}
    headshot_map, compact_headshot_map = fetch_headshot_map()
    # Injuries are a live report, so they only go on the live round (not on backfilled history)
    injury_map, compact_injury_map = fetch_injury_map()

    # 1. Build live target round dataset
    try:
        live_data = build_round_dataset(
            base_url,
            target_round,
            existing_status_map,
            existing_photo_map,
            magic_number,
            scores_cache,
            fixture_cache,
            headshot_map,
            compact_headshot_map,
            injury_map,
            compact_injury_map,
        )
    except Exception as err:
        print(f"ERROR: {err}. Aborting without modifying JSON.")
        sys.exit(1)

    # 2. Save historical snapshot for current round + backfill any missing past rounds
    os.makedirs(HISTORY_DIR, exist_ok=True)
    current_snap_path = os.path.join(HISTORY_DIR, f"round_{target_round}.json")
    with open(current_snap_path, "w", encoding="utf-8") as f:
        json.dump(live_data, f, indent=2)

    # Past snapshots: build missing ones, always refresh the round that just finished (so it gets its
    # final scores and price change), and rebuild everything with --rebuild-history.
    rebuild_all = "--rebuild-history" in sys.argv
    for past_r in range(1, target_round):
        snap_path = os.path.join(HISTORY_DIR, f"round_{past_r}.json")
        if rebuild_all or past_r == target_round - 1 or not os.path.exists(snap_path):
            try:
                print(f"Building historical snapshot for Round {past_r}...")
                past_data = build_round_dataset(
                    base_url,
                    past_r,
                    existing_status_map,
                    existing_photo_map,
                    magic_number,
                    scores_cache,
                    fixture_cache,
                    headshot_map,
                    compact_headshot_map,
                )
                if os.path.exists(snap_path):
                    with open(snap_path, encoding="utf-8") as f:
                        keep_own_fields(past_data, json.load(f))
                with open(snap_path, "w", encoding="utf-8") as f:
                    json.dump(past_data, f, indent=2)
            except Exception as err:
                print(f"  -> Skipped backfill for Round {past_r}: {err}")

    # Collect all available snapshot rounds
    available_rounds = []
    for fname in os.listdir(HISTORY_DIR):
        if fname.startswith("round_") and fname.endswith(".json"):
            try:
                r_num = int(fname.replace("round_", "").replace(".json", ""))
                available_rounds.append(r_num)
            except ValueError:
                pass
    if target_round not in available_rounds:
        available_rounds.append(target_round)
    available_rounds.sort()

    live_data["availableRounds"] = available_rounds
    # When SuperCoach itself was last read (ESPN-only refreshes keep this): Live trusts SuperCoach's round
    # totals as official only if this is 3.5 h+ after a player's last tip-off
    live_data["scUpdated"] = live_data.get("lastUpdated")
    attach_trends(live_data, available_rounds, target_round)
    attach_snapshot_trends(available_rounds, target_round)
    same_round = int(existing_data.get("round") or 0) == int(target_round)
    attach_projections(live_data, target_round, fetch_official_report(),
                       {str(p.get("id")): p for p in existing_data.get("players", [])} if same_round else None)
    attach_locks(live_data, existing_data, target_round)
    apply_round_progress(live_data, target_round)
    # Keep the live round's snapshot in step with the live file (it now carries our projections too)
    with open(current_snap_path, "w", encoding="utf-8") as f:
        json.dump(live_data, f, indent=2)

    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(live_data, f, indent=2)

    print(
        f"SUCCESS: Saved {len(live_data['players'])} live NBA SuperCoach players for Round {target_round}. "
        f"Snapshots available: {available_rounds}"
    )


if __name__ == "__main__":
    main()
