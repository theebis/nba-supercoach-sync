# SCHOOPS: technical handoff for a code audit

Written 1 Dec 2026 for an outside reviewer; **updated after the Round 4 investigation (see "Update" just below, and
sections 5–6 for what an auditor should look at first).** SCHOOPS is a free fan-made NBA SuperCoach companion: breakevens, price
projections, a lineup optimiser, a Trade Advisor, live scores, a season archive and a screenshot squad importer.
Static site (vanilla JS, no build step) on GitHub Pages; data refreshed by GitHub Actions. For deeper detail read
`CLAUDE.md` (working notes, data quirks) and `docs/ROADMAP.md` (decisions and backlog).

## Update: what changed since the first version of this handoff

**Public repo (branch `claude/magical-dirac-p0ovnj`, merged to `main`)** — one fix, measurement only; nothing on the
site looks or behaves differently today:
- **Data leak found.** When a round finishes, the scraper re-saves that round's snapshot from SuperCoach
  (`update_supercoach.py`, past-round rebuild + `keep_own_fields()`). By then SuperCoach's `ppts1` (saved as `proj`)
  holds a *later* projection, usually next round's, made after these games and for next round's game count. Evidence:
  Round 6 snapshot `proj` equals the Round 7 live `proj` for 469/469 players; SuperCoach's "miss" on Round 6 looked
  like 12.3 pts with it vs 17.5 with the real pre-round number. `ppts1` itself is frozen during a round (checked across
  ~40 saved syncs of Round 6), so the number saved *while* a round is live is the honest one.
- **Effect 1, advisor replay:** the reconstructed Rounds 2–5 used the leaked `proj`. Round 4: Jaden McDaniels (2 games)
  carried "136", read as 54 pts a game; 21/30 replayed squads were sent to him (scored 50). That was the whole
  "Round 4 lost 32 points" mystery.
- **Effect 2, projection model fit + accuracy report:** both used the leaked number as "SuperCoach's projection".
- **Effect 3, scaling:** SuperCoach's real round projection barely scales with games (actual/projection ≈ 0.8 for
  2-game rounds, ≈ 1.2 for 4-game rounds), but `project()` divided it by scheduled games.
- **Fix:** `projection_model.sc_pre(p)` returns SuperCoach's real pre-round projection: `sc_pre` (Round 5, backfilled
  into `history/round_5.json` from the copy saved during Round 5, git `d67eda0`) or the tip-off lock's `sc_proj`
  (Round 6+, carried by `keep_own_fields`), else `None` (Rounds 1–4: never saved). Model fitting
  (`backtest_rows`), the accuracy report and the replay reconstruction (`advisor_backtest.mjs` →
  `project_round.py --sc-pre-only`) use only that. New fitted parameter `sc_alpha` (divisor = games^α × 3^(1−α));
  default 1.0 = old behaviour. Tests: `tests/test_projection_model.py` (2 new).
- **Live numbers deliberately unchanged:** `model/projection_params.json` was NOT refitted. The corrected refit was no
  more accurate (leave-one-round-out mean miss, Round 5: 11.1 → 11.2; Round 6: 13.5 → 13.4). The scraper's
  `maybe_refit()` will refit automatically once Round 7 is final, now on honest inputs (expect roughly
  decay 0.7, k 2, w_sc 0.35, sc_alpha 0.5 instead of decay 1.0, k 6, w_sc 0.7).
- **Corrected claims:** "beats SuperCoach 11 vs 19" was against the leaked number. Real gap ≈ 4 pts a player
  (Round 5: 11.2 vs 15.7; Round 6: 13.4 vs 17.5; what the site actually published at Round 6 tip-off: 11.9).
- **Replays redone (Rounds 2–6, 30 squads each, best pair of trades):** with bank-funded deals +41.9 pts/round,
  helped 71%, cash $1.46M; without them +26.4 / 66% / $1.26M (funded better in all 5 rounds). Round 4 default advice
  −22 → +39.5. The leak also flattered some rounds: "points this round only" is +21.4, not +27.7.
- **Honesty corrections re-tested** on the honest replays (leave-one-round-out): cash correction would improve
  (miss $552K → $410K on Rounds 2–5; current ×0.42 looks too strong, other rounds want ≈ ×0.75), points and
  "chance it helps" slightly worse. Not adopted; Round 7 (first new real round) decides.

**Private repo (`theebis/schoops-private`, not readable by auditors)** — holds the owner's real import screenshots +
expected answers (`import-fixtures/`), the replay result files (`replays/advisor_backtest_rN[_no-funded].json`, now
replaced by the honest-reconstruction versions), the published accuracy report (`README.md`) and private notes. No code
lives there; every script that produced those files is in this repo.

**Still caveats on the replay:** Rounds 2–4 replay with no SuperCoach input and no injury news (the live advisor has
both); Round 5 has SuperCoach's number but no injury news; lockout times for Rounds 2–5 are approximate; the
projection settings used are today's (mild leakage: fitted on rounds that include the replayed ones); 3-round advice
is judged on its first round only; snapshot `avg5` and `owned` were also re-saved after the round (`avg5` includes the
round's own score; only used for a "relevant player" filter; `owned` drives which squads are sampled).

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
- Round 4 replay "lost 32 points": solved (see Update). Finished-round snapshots hold a SuperCoach projection re-saved AFTER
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

## 5. Not yet reviewed by anyone but the author: start here

These have no independent check beyond the tests named. Each item says what it does, what's assumed, and what we'd
like an auditor to test or challenge.

**`pricing.js` (37 lines; price + breakeven).** `new = price + 0.0415 × games × (712,000 × avg − price)`, avg = points
per game over last round + this round, rounded to $10K; 0 games = no change. Fitted on 1,231 changes from Rounds 3–5
only (in-sample); out-of-sample check is the private accuracy report each round (Round 6: direction right 95%,
breakeven right 98%, median miss ~$55K). Assumptions to challenge: `prevRoundGames()` guesses 3 when last round's games
are unknown; the rate and magic number are constants (no drift across the season, no price floor/ceiling);
`calcBreakeven()` ignores the $10K rounding; a player who missed last round entirely (r_minus_1 = 0, 0 games) gets an
average from this round alone. Tests: `tests/pricing.test.js`. Independent-mode drift (prices rolled forward from
scores alone): median $80K off after 5 rounds.

**`sharesPosition()` and dual-position (DPP) swaps, `tradelab.js` ~line 468.** A trade is allowed when the player in
and the player out share ANY position ("PF/SF" ↔ "SF" passes). SuperCoach's squad is 10 starters in fixed slots
(2 PG, 2 SG, 1 C, 2 SF, 2 PF + 1 flex any position; see `STARTER_SLOTS` in `court.js`) plus a 5-man bench, one per position. Whether the
squad can still be filled legally after the trade is never checked explicitly: the solver just scores the best lineup
it can make, and an unfillable slot only shows up as fewer points. Open questions: does SuperCoach's own trade rule
match "any overlap", or does the incoming player need to fit the exact slot the outgoing one held? Can a chain of two
DPP trades in a plan produce a squad SuperCoach would reject? Is a bench slot left empty or illegal anywhere?

**`simChance()` — "chance it helps", `tradelab.js` ~line 561.** 400 Monte Carlo draws (fixed seed 7, so
deterministic). Each player's round score ~ Normal(projection, σ), σ = likely-range width / 2.563 (80% range,
`SCHOOPS.projSigma`), floored at 4 (6 / 22% of projection when we have no range); scores clipped at −5. Both lineups
(before/after) are picked once from projections, then best 9 of 10 + captain ×2 is applied to each draw; kept players
share the same draw. Then `honestChance()` widens it by temperature 1.9 learned from Round 6. Assumptions to
challenge: draws are independent (no shared team/minutes effects, no game-count uncertainty except injury tags);
symmetric Normal although the ranges are skewed (e.g. ×0.48 to ×1.25 of projection for big scorers); DNP risk only
enters through ESPN injury tags; a fixed seed means rankings between near-equal trades can depend on the seed.

**Injury handling: `injuryTag()` / `riskCost()` / `injuryRisk()`, `tradelab.js` ~line 638.** Status + ESPN note
text → doubtful (misses next game 75%, tax 8%), questionable/game-time (40%, 4%), probable/expected to play (10%, 1%),
any other day-to-day (25%, 3%); "Out" players are never suggested. The tax is charged on the incoming player's
projected points AND price rise over the horizon (this round + 2 more × 0.85). In `simChance()` the missed-game risk
is mean-preserving (wider, not lower), because the projection already counts the likely missed game. All percentages
are judgement, not fitted; they rely on ESPN's wording; the tax applies only to players coming IN, not to injured
players you keep; and it can double-count with the projection's own injury handling (`projection_model.project`:
Out → 0 games or −1.5 games if back in time, Day-To-Day → −1 game).

**Also unreviewed:** the lineup solver (`court.js` `solveOptimalLineup`, prunes to the top 18 by projection);
greedy multi-trade search and `fundedPairs()` limits (top 15 premiums, gap ≤ $12M, 150 cheap candidates, 40 exact
evaluations); `horizonOf()` 3-round outlook (`index.html`: future rounds = per-game projection × games × availability,
cash ahead = this round's change × availability × 0.6); `CASH_PER_POINT` $50K = 1 point for the Balanced goal.

## 6. What's working and what isn't (evidence as of 1 Dec 2026)

| Area | Status | Evidence |
|---|---|---|
| Data sync + rollover | Working | All syncs green since 30 Nov fixes; `check_data.py`, `check_rollover.py` alarms |
| Price model | Working | Round 6: direction 95%, breakeven 98%, median miss ~$55K |
| Projections | Working, modest edge | ~4 pts a player better than SuperCoach on real pre-round numbers; 70% within 10 pts (Round 6, frozen at tip-off) |
| Likely ranges | Slightly wide | Round-total range held 86–87% (target 80%); per-game range 75–76% (target 80%) |
| Trade Advisor, best pair | Working in replay | +41.9 pts/round, helped 71% (Rounds 2–6; only Round 6 is real pre-lockout data) |
| Trade Advisor, default 3-round single | Weak on round 1 | +11.9 pts, helped 57% on its first round (it's built for 3 rounds; Rounds 7–8 will judge it) |
| "Chance it helps" | Roughly calibrated | Round 4 replay: said 60–75% → helped 79%; 0–60% → 41% |
| Predicted cash | Overstated / correction unsure | Raw cash predictions ~2× too high; current ×0.42 may over-correct |
| Screenshot import | Working on real data | 6 real screenshots 15/15, 0 wrong picks; stress test 91% (app board) – 99% (website) |
| Live scores | Working | ESPN box scores scored with SC formula: 96% exact vs SuperCoach, 100% within 3 |
| Not measured yet | — | 3-round advice over 3 rounds; captain picks over several rounds; trade timing; DPP legality |
