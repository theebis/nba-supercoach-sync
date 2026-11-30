# SCHOOPS — NBA SuperCoach breakeven terminal

Standing brief from the owner: [docs/BRIEF.md](docs/BRIEF.md). Read it. Roadmap/specs live in `docs/`.

## Working rules (from the brief)
- You are lead engineer + product owner. Change anything that's wrong; existing code is not a constraint. Suggest the bigger version.
- Plain language with the owner; explain jargon once. They are new to coding agents and GitHub.
- Routine work (reading, editing, installing, running, local commits): just do it.
- **Ask first** before: pushing to GitHub (= going live), deleting data not in git, spending money, signing up for things, sending anything, rewriting git history.
- **Standing exception (owner, 30 Nov):** a fix that only restores the data sync (workflows, scraper, data checks; nothing users see changes) may be pushed to main without asking, when all tests + `check_data.py` pass. Tell the owner straight after, with evidence. Anything visible on the site still needs a preview + yes.
- **History was rewritten on 30 Nov 2026** (owner approved) to replace a personal email on old commits. A copy cloned before then (the owner's Windows PC) is stale: before any work there, save uncommitted changes elsewhere, then `git fetch origin` and `git reset --hard origin/main`, and set `git config --global user.email 357652161+theebis@users.noreply.github.com`. Never push from a stale copy (it would bring the old commits back).
- **This repo is PUBLIC.** Never write here: legal/data-source strategy, talk about the data owner, real people's names (owner, friends, rivals), emails or personal details. Those go in the private repo `theebis/schoops-private` → `notes/PRIVATE_NOTES.md`. Commits use a no-reply email, never a personal one.
- Verify before saying done: tests, data check, UI screenshots at desktop + phone. Show evidence.
- UI work: read the relevant skills in `.claude/skills/` first (emil-design-eng, interface-polish, transitions-dev/-polish, design-taste-frontend, break-ui, review-animations). Polish is part of done.
- Blocked? Unblock yourself → find another source → ask for exactly what you need with steps → only then report it as blocked. Never silently drop a goal.

## Owner preferences (learned while working together)
- Plain language, short answers; explain any jargon once. The owner is not a developer.
- **Show a preview (screenshots) of visual changes before shipping**, and always ask before pushing to main.
- Be honest about numbers: report real test results (including "no improvement"), never overstate confidence.
- Run the requirements-interview style (numbered questions, recommended answer, "yes" accepts) for roadmap decisions; record answers in `docs/ROADMAP.md`.
- Never ask for or accept secrets in chat; keys go straight into GitHub secrets. (`ACCURACY_TOKEN` exists for the private repo.)
- The owner's screen is 2560px wide (1440p) — check `npm run check:ui` xwide/wide screenshots, not just 1440.
- Current status and what's next: `docs/ROADMAP.md`.

## Layout
- `index.html` — the whole app shell, styles and Market/Inspector/Settings logic (vanilla JS, no build step).
- `court.js` — My Court (lineup board, captaincy, Best-9-of-10 optimiser). `tradelab.js` — Trade Lab.
- Round lockout: `SCHOOPS.roundLock` (index.html) — `isLocked(p)` (his team's first tip-off of the round has passed), `frozen(p)` (his row with the projection/price change frozen at tip-off from `p.lock`). My Squad's Projected tab, Live's "Projected" and the lock-aware Optimise (`solveWithLocks` in court.js) use it.
- `mobile.js` — phone layer (≤760px only; desktop untouched): bottom tab bar (Market · My Squad · Trades · Live · More = side menu), Market as cards from `state.visibleRows` (sort via `state.sortKey`/`sortCol`), compact My Squad rows + bottom action sheet (fires the tile's hidden C/VC/pin/info/remove buttons), "Install SCHOOPS" in the More menu. Hover boxes are skipped on touch screens (index.html).
- Installable app: `manifest.webmanifest`, `icons/`, `sw.js` (offline layer: page + data network-first with a saved fallback, `?v=` files cache-first, ESPN never cached; bump `VERSION` in sw.js to clear old copies). Registered only on the live site (or `?sw=1`), so local checks aren't affected. `npm run check:offline` proves it opens with the network cut.
- `captains.js` — Captain picks strip above the Market: top 3 C/VC options (My team = starters or squad, Everyone = league), one-line reason, chance of top score (simulation from likely ranges), "Use C & VC" sets them in My Court. Shrinks to one line on phones.
- `live.js` — Live round tracker (sidebar "Live"): ESPN box scores read in the browser (free, no server), scored with the SC formula; round games = `fixtures` in supercoach_data.json (saved by the scraper) matched to ESPN by time + team. My team total (best 9 of 10 + captain x2, VC doubles if captain plays 0), projected finish, games strip, two-column game view, top scorers. Finished games cached in localStorage (`schoops_live_box_v1`); polls every 30 s only while games are live.
- `live.js` — Live page: ESPN scoreboard + box scores + play-by-play read in the browser (free, CORS open), scored with the SC formula; SC feed by quarter; switches finished games to SuperCoach's official totals once synced. Exposes `window.SchoopsLive.player(id)` (used by the player profile). ESPN blocks "Headless" user agents, so checks present a normal browser UA.
- `notify.js` — In-app notifications (bell + panel + live pop-ups), all in the browser: "since your last visit" diff of squad/watchlist (localStorage `schoops_notify_v1`) and live alerts from `SchoopsLive.games(id)`. Anti-spam rules are documented at the top of the file.
- `briefing.js` — Round briefing panel on wide screens (your squad's news, injury report, cash cows). What fits beside the Market (briefing, Form & price column) is decided by `marketExtras()` in index.html.
- `share.js` — "Send to phone" (My Squad header): QR code + link with the squad in the #hash (ids, C, VC, bank; nothing uploaded). Opening a link asks before replacing that device's squad. QR library qrcode-generator 1.4.4 from jsDelivr, loaded on first use.
- `importer.js` + `importmatch.js` — squad import (screenshot read in-browser by Tesseract.js from jsDelivr, or pasted names) with a review step. `npm run check:import` runs real OCR on four generated layouts (light/dark list, SuperCoach app board, SuperCoach website list) and on any real screenshots in `.private/import-fixtures/` (expected.json; private, never committed), and requires 15/15 with no wrong extras. Where jsDelivr is blocked: `npm i tesseract.js@5.1.1 tesseract.js-core@5.1.1 @tesseract.js-data/eng` in a scratch folder and set `SCHOOPS_OCR_DIR` to its node_modules. Matching rules (importmatch.js): team evidence first (the game "MIL v OKC" or opponent "@ LAL" on the card), then price, ownership last; uncertain = ask, never guess.
- `scripts/advisor_backtest.mjs [round]` — Trade Advisor replay: today's advisor on the data saved just before lockout (git history; needs full history, `git fetch --unshallow`), 30 ownership-weighted squads, scored with real results. Writes to `$SCHOOPS_ADVISOR_OUT` or `.private/` (git-ignored: results are private). `scripts/project_round.py` recreates SCHOOPS projections for data saved before 25 Nov.
- `scripts/accuracy_report.py [out] [--preview-live]` — round scorecard first (projections frozen at tip-off, breakevens/prices, captain picks, advisor replay from `$SCHOOPS_ADVISOR_DIR`, "what to try next"), then per finished round: projection miss, price-model miss, breakeven hit rate. Published by the data sync to the PRIVATE repo theebis/schoops-private (README.md) when the `ACCURACY_TOKEN` secret exists; it's the owner's private page until they choose to publish it.
- `projection_model.py` — SCHOOPS projections (v2): points-per-game blend (EWMA form, price/magic, SC projection, shrinkage) × expected games (availability + ESPN injuries). Grid-fitted, leave-one-round-out tested vs SuperCoach; refits automatically when a new round finishes (`maybe_refit`, called by the scraper). Params + honest-test results in `model/projection_params.json`. Run `python projection_model.py` to refit/print the backtest. The site uses these by default (Settings → Projections switches to SuperCoach).
- Trade advisor (in `tradelab.js`): ranks single/double trades by exact lineup gain (solver), goal (points / balanced: $50K = 1 pt / cash) and "chance it helps" from projection ranges.
- `pricing.js` — the price/breakeven model. Shared by the site and `tests/pricing.test.js`.
- `update_supercoach.py` — scraper → `supercoach_data.json` (live round) + `history/round_N.json`.
- `debug/` — feed inspection report and `price_history.json` (per-round price rows used to fit/backtest the model).

## Run and check locally (Windows; Node 22+, Python 3.12)
- `npm run serve` → http://localhost:8765. On localhost the site reads the **local** `supercoach_data.json`; the live site reads `main` on GitHub.
- `python update_supercoach.py` refreshes local data (works from this PC via curl_cffi). `--rebuild-history` rebuilds all snapshots. `--inspect` writes `debug/feed_inspection.json` + `debug/price_history.json`.
- `npm test` (model + backtest), `python -m pytest -q tests` (scraper), `npm run check:data` (data sanity incl. round chaining).
- `npm run check:locks` — fakes a mid-round moment and proves Optimise only moves unlocked players, keeps a locked captain, and Undo restores the lineup.
- Cloud sessions (claude.ai/code) can't reach ESPN or SuperCoach (blocked above the environment settings), so Live screenshots there come from GitHub: `.github/workflows/ui-preview.yml` runs check:ui on every non-main branch push (artifact "ui-shots", incl. recorded ESPN traffic in `har/`); download it and run `SCHOOPS_HAR=replay npm run check:ui` to replay. In a fresh cloud container: `pip install curl_cffi` and `ln -s $(npm root -g)/playwright node_modules/playwright`.
- `npm run check:ui [view]` → screenshots in `.checks/` (market, inspector, court, tradelab, settings × desktop 1440 / phone 390). Fails on console errors, failed requests, sideways scroll. Uses the system Edge via Playwright. Look at the PNGs yourself.
- Git: if `git` isn't on PATH in a fresh shell, refresh it: `$env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")`. Credential helper is `manager` (browser sign-in, already done).

## Deploying
- The live site is GitHub Pages from `main` (https://theebis.github.io/nba-supercoach-sync/). Pushing to `main` = live within ~1 minute. Ask the owner first.
- Data is refreshed by `.github/workflows/weekly-sync.yml`. **SuperCoach is read only at 6:30 PM + 10:30 PM AEDT (after games are final) and hourly during the Monday rollover**; the other scheduled syncs run `update_supercoach.py --espn-only` (injuries + projections + locks from the saved data, no SuperCoach request). `scUpdated` = when SuperCoach was last read (Live's "official score" rule uses it); `lastUpdated` = last save of any kind. Manual runs: "Run workflow" (tick ESPN-only to skip SuperCoach). It runs `scripts/check_data.py` and won't commit failing data.
- `checks.yml` runs tests + data check on every push. Check Actions after pushing: `https://api.github.com/repos/theebis/nba-supercoach-sync/actions/runs`.
- After going live, check the live site; if broken, `git revert` + push first, then fix.
- Bump the `?v=N` query on `<script src>` tags in index.html when changing a JS file so browsers don't use a cached copy.
- **Never rewrite files with Windows PowerShell `Get-Content`/`Set-Content`**: it reads UTF-8 as ANSI and saves mojibake (⌘K became "âŒ˜K"). Use the Edit tool or Node/Python with explicit UTF-8.

## Data facts and quirks (learned the hard way)
- Source: SuperCoach public JSON (`/2026/api/nba/classic/v1/players-cf?embed=...&round=N`, `settings`, `real_fixture?round=N`). Read with curl_cffi; plain requests get 403.
- **No breakeven in the feed** (official BEs are paywalled). We compute them with the fitted model in `pricing.js`.
- **Injury fields in the SuperCoach feed are always empty.** Injuries come from ESPN's public report (`site.api.espn.com/.../nba/injuries`), matched by normalized name.
- A round's score is the **total over that round's games** (2–4 games). Scores can be negative.
- A round's stat row `price` is the price **after** that round's change; `price_change` is caused by **that same round's** games. Price during round N = row N price − row N price_change. SuperCoach's own price chart labels week N with the end-of-week price.
- Price model: `new = price + 0.0415 × games_played × (712,000 × avg − price)`, avg = points per game over last round + this round. 0 games → no change. Median error ~$50k, direction 95% (see backtest).
- The `settings` current_round lags (said Round 5 on Tue 24 Nov while Round 6 had started). The scraper moves to round N+1 as soon as round N+1 stat rows exist. Rounds run Tuesday–Tuesday AEDT. Rounds 7–8 include the NBA Cup (odd game counts; championship game doesn't score).
- ESPN live API: one date per scoreboard request (`dates=YYYYMMDD`; ranges return 400). It refuses the HeadlessChrome user agent, so `check-ui.mjs` presents as normal Edge. ESPN team codes GS/NO/NY/SA/UTAH/WSH = SC GSW/NOP/NYK/SAS/UTA/WAS.
- **The SuperCoach feed updates during games**, so a data sync that runs mid-game saves half-game round scores (`actual_points`/`games_played`). live.js only treats them as official once the data was saved 3.5 h+ after the player's last finished tip-off; otherwise it keeps the ESPN box-score total. `npm run check:scores [-- url]` fails if any so-far score differs from the ESPN box scores by more than 3.
- **Pre-game locks:** `attach_locks()` in the scraper freezes each player's projection fields as `p.lock` (proj, lo, hi, exp_games, exp_ppg, ppg range, SC proj, injury, `at`, `tip`) from the last sync BEFORE his team's first tip-off of the round, and carries it over unchanged afterwards. Captain picks use it, so a player's odds never move after he can't be made captain. It's also the honest pre-game record for accuracy checks. Round 6 was backfilled from git history (`approx: true` = tipped off before Round 6 data was first saved, so taken from the earliest Round 6 version).
- **Rollover (30 Nov lesson):** when a round finishes the scraper rebuilds that round's snapshot from SuperCoach and refits `model/projection_params.json`. The sync commits `model/` too and pulls with `--autostash` (an unstaged model file blocked Round 7 for 4 h); `keep_own_fields()` carries SCHOOPS-only fields (locks, proj_v2, ranges) into the rebuilt snapshot; `check_data.py` fails if a snapshot loses fields it had; the safety-net step (`CHECK_PUBLISHED=1 check_rollover.py`) runs even when the save fails and alarms if main is behind the round just built.
- SuperCoach's `ppts1` projection gives scores to players who haven't played in weeks; the site treats no games in the last two rounds as "likely DNP" (projected to hold price).
- Saved prefs in the browser use `localStorage` key `schoops_terminal_v3`; old magic numbers (<400k) are ignored.
