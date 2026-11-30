# SCHOOPS: technical handoff for a code audit

Written 1 Dec 2026 for an outside reviewer. SCHOOPS is a free fan-made NBA SuperCoach companion: breakevens, price
projections, a lineup optimiser, a Trade Advisor, live scores, a season archive and a screenshot squad importer.
Static site (vanilla JS, no build step) on GitHub Pages; data refreshed by GitHub Actions. For deeper detail read
`CLAUDE.md` (working notes, data quirks) and `docs/ROADMAP.md` (decisions and backlog).

## 1. Files and how the data flows

```
SuperCoach public JSON ──► update_supercoach.py (Python, curl_cffi) ──► supercoach_data.json  (live round)
ESPN public injury report ─┘    │  + projection_model.py (refit each round)   history/round_N.json (one per round)
                                 │  + attach_locks() (projection frozen at tip-off)
                                 └─ scripts/check_data.py blocks bad data before commit
.github/workflows/weekly-sync.yml runs it on a schedule and commits to main (= live)

Browser: index.html loads supercoach_data.json (raw.githubusercontent main), normalizePlayer() → state.players
  → state.computedById (per-player derived fields: proj, priceChange, breakeven via pricing.js, horizon() for
    3-round outlook, injury flags) → every view reads computedById
ESPN scoreboard/box scores are read directly in the browser by live.js (CORS-open), never stored server-side.
```

| File | Lines | Role |
|---|---|---|
| `update_supercoach.py` | ~1100 | Scraper: SuperCoach players/settings/fixtures + ESPN injuries → live file + per-round snapshots. Rollover logic, locks, `keep_own_fields()` |
| `projection_model.py` | ~300 | SCHOOPS projection v2: points-per-game blend (form EWMA, price, SC projection, shrinkage) × expected games (availability + injuries). Grid-fitted, leave-one-round-out tested |
| `pricing.js` | 37 | Price model `new = price + 0.0415 × games × (712,000 × avg − price)`, breakeven. Shared by site and tests |
| `index.html` | ~4750 | App shell, state, Market table, player profile, settings, `window.SCHOOPS` API (`getState`, `render`, `horizon`, `roundLock`, `tradeWindow`, `historyUrl`) |
| `court.js` | ~2040 | My Squad: lineup board, best-9-of-10 + captain solver (`SCHOOPS_SOLVER`), lock-aware optimise, Team Value line |
| `tradelab.js` | ~1670 | Trade Advisor (see section 2) and manual trade plans |
| `importer.js` / `importmatch.js` | ~720 / ~290 | Screenshot import (Tesseract.js OCR in browser) and name→player matching |
| `season.js` | ~490 | Season tab: squad per round, Team Value, bank rebuilt from trades |
| `live.js` | ~1100 | Live round scores from ESPN box scores, scored with the SuperCoach formula |
| `rivals.js`, `share.js`, `captains.js`, `notify.js`, `briefing.js`, `mobile.js` | | Rivals, send-to-phone link, captain picks, notifications, briefing panel, phone layer |
| `scripts/advisor_backtest.mjs` | ~210 | Replays the Trade Advisor on pre-lockout data for 30 ownership-weighted squads, scores with real results |
| `scripts/fit_advisor.py` | | Learns honesty corrections from replays → `model/advisor_params.json` |
| `scripts/check-import*.mjs`, `check-ui.mjs`, `check-season.mjs`, `check_data.py`, `check_rollover.py` | | Verification (see section 4) |

Key data facts: a round's score is the total over its 2–4 games; a snapshot row's `price` is the price during the
round and `price_after` the price after it; SuperCoach's feed has no breakevens and empty injury fields (injuries
come from ESPN, matched by name); rounds run Tuesday–Tuesday Sydney time.

## 2. Recent changes (30 Nov – 1 Dec 2026)

**Data sync / rollover**
- Sync commits `model/` too and pulls with `--autostash` (an unstaged refit file blocked the Round 7 rollover).
- `keep_own_fields()` keeps SCHOOPS-only fields (locks, projections) when a finished round's snapshot is rebuilt;
  `check_data.py` fails if a snapshot loses fields; `check_rollover.py` (CHECK_PUBLISHED=1) alarms if main is
  behind the round just built, and runs even when the save step fails.

**Trade Advisor (`tradelab.js`)**
- Singles: `bestSingles()` ranks every legal swap (positions must overlap, bank must cover) by a proxy, then scores
  the top ones exactly with the lineup solver (`memoMetrics` → `evaluateSquadMetrics`). Goals: points / balanced
  ($50K price rise = 1 point) / cash; horizon this round or 3 rounds (future rounds × 0.85).
- 2–4 trades: greedy chains from the best singles, PLUS `fundedPairs()`: a premium unaffordable straight up, paid for
  by a second trade that frees the gap (top 15 premiums by points, gap ≤ $12M, 150 cheap candidates, 40 exact
  evaluations via `evalCombo()`), topped up to n trades. Cards say "Downgrades X to Y to afford Z". Deduplicated by
  the SET of players out and in (pairing ignored). "Find who to sell" on a Hot buy runs the same search for him.
- Honesty corrections (`model/advisor_params.json`, learned from the Round 6 replay): predicted points × 0.597,
  cash × 0.418 (also used inside ranking via `goalValue`), "chance it helps" widened (temperature 1.9). Chance comes
  from `simChance()`: 400 Monte Carlo draws of the whole squad, best 9 + captain each time.
- Injuries: `Out` players are never suggested. Others: `injuryTag()` reads the status + ESPN note text →
  doubtful (miss next game 75%, tax 8%), questionable (40%, 4%), day-to-day (25%, 3%), probable (10%, 1%).
  `riskCost()` charges the tax on the player's 3-round points AND price rise; `simChance()` adds a mean-preserving
  missed-game draw (this round's projection already counts the likely missed game). Cards show "Keep an eye on".
  (`injrisk.py` mentioned in chat was a throwaway edit script, not part of the repo.)
- "Sell first": the league's top-12 projected scorers aren't flagged for a small price dip (<5% of price) or one
  quiet round (only below half their usual).

**Replay / measurement (`scripts/advisor_backtest.mjs`)**
- Real pre-lockout data exists only from Round 6 (git history starts 17 Nov). Rounds 2–5 are RECONSTRUCTED from the
  round snapshot with outcomes stripped (scores, games played, price changes, injury notes) and projections
  recreated from earlier rounds (`scripts/project_round.py`). `SCHOOPS_NO_FUNDED=1` replays without funded deals.
- Result, best pair of trades, Rounds 2–6, 30 squads each (honest reconstruction, 1 Dec): without funded deals +26.4
  points per round, with them +41.9; cash $1.26M → $1.46M; helped 66% → 71%; better on points in every round.
- Re-learning corrections from Rounds 2–6 (leave-one-round-out) was no better than the Round 6 ones → not adopted.

**Screenshot import (`importer.js`, `importmatch.js`)**
- Two OCR passes combined by word position (`toCanvas` maps between canvases): normal (≤4×, no margin) and, for
  light pages, `nocolor` (logos/badges/scores blanked, greys made solid, whole-number 4×, white margin). Automatic
  page layout (Tesseract PSM 3) for light screenshots; the library default (single block) lost most names.
- Matching: team evidence first ("HOU v OKC" on the line, "@ LAL" on app cards, checked against ONE round's
  fixtures), then price, ownership last. A clashing initial is a penalty, not a veto; popularity decides only at
  10%+ owned and 50× the alternative; anything uncertain is shown as "Check" for the user to confirm.
- 6 real user screenshots: all 15/15, no wrong picks. Stress test (6 random hard squads × 4 layouts): website
  layouts 98.9%, app board 91.1%, one known wrong "sure" pick (a 0.1%-owned player vs a 46%-owned namesake).

**Also:** My Squad "Team Value after" line, Season tab, privacy test (`tests/test_privacy.py`) blocking personal
emails and private notes in public files.

## 3. Known gaps, edge cases and TODOs

Trade Advisor
- Search is heuristic: greedy chains + funded pairs, not a full combinatorial optimum; funded search limits above.
- No model of trades remaining in the season, of trade timing across rounds, or of when to sell a cash cow.
- 3-round advice is replayed against the first round's results only.
- Corrections learned from one real round (90 suggestions); Rounds 2–5 replays lack injury news, use approximate
  lockout times, and the projection params are today's (fitted on rounds that include them: mild leakage).
- Round 4 replay "lost 32 points": found 1 Dec. Finished-round snapshots hold a SuperCoach projection re-saved AFTER
  the round; the reconstruction used it as the pre-round one. Fixed (`sc_pre()` in projection_model.py); Rounds 2-6
  re-replayed: best pair +41.9 pts/round, Round 4 +90. See ROADMAP "1 Dec 2026".
- Injury probabilities/taxes are judgement, not fitted; they rely on ESPN note wording ("doubtful", "questionable").
- Positions: `sharesPosition` = any overlap; full lineup legality is left to the solver.

Import
- Tesseract OCR is fragile on small, low-contrast crops; app-board layout is the weakest (91% in the stress test).
- Real-world coverage = 6 screenshots from one owner and two rivals; other layouts/devices untested.

Data / site
- Price model median error ~$50K per player; breakevens are model-derived (official ones aren't public).
- Season data lives in the browser (localStorage) per device; bank rebuild assumes trades at round-start prices.
- Projections: about half the error is games played (rest days, late scratches, injury timing).
- Single data source for prices/ownership; an "independent mode" (prices rolled forward from scores) is planned.

## 4. What an auditor can and can't do with this repo

Can: read all code, tests (`tests/`: 21 Node tests, 26 pytest), workflows (`.github/workflows/`), check scripts.

Can't (so treat findings that depend on these as hypotheses to be tested):
- **Real user screenshots**: kept in `.private/import-fixtures/`, git-ignored, never committed. `npm run check:import`
  without them runs only the 5 generated layouts.
- **Replay results and the private scorecard**: written to `.private/` or a separate private repository; not in this
  repo. Only `model/advisor_params.json` (two numbers + metadata) is public.
- **Running OCR checks** needs Tesseract.js files (from jsDelivr, or a local copy via `SCHOOPS_OCR_DIR`) and
  Playwright with Chromium.
- **Live data**: SuperCoach and ESPN endpoints are called by the scheduled workflow and in the browser; the repo holds
  snapshots only. The maintainer's cloud environment cannot reach those hosts either, so live-score screenshots come
  from the `ui-preview.yml` workflow (recorded traffic in its artifact).
- **Browser state**: squads, season archive, rivals and preferences live in each user's localStorage.

How to verify a suggestion: `npm test`, `python -m pytest -q tests`, `npm run check:data`, `npm run check:ui`,
`npm run check:season`, `node scripts/advisor_backtest.mjs 6` (and `SCHOOPS_NO_FUNDED=1` for an A/B).
