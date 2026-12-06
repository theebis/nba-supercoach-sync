# SCHOOPS roadmap

Goal: pilot now, then the go-to hub for NBA SuperCoach. Anyone can use it with no setup; numbers are trusted because accuracy is measured and published (privately first).

## Agreed principles (from the requirements interviews)
- No accounts yet; everything per-browser. Squad import must be instant (screenshot or type-ahead), no extensions.
- Confidence over noise: show likely ranges when they're tight enough to help; only call a trade "Strong" when it beats typical error.
- Our numbers are measured every round in a private accuracy report (private repo `theebis/schoops-private`) until the owner chooses to publish.
- Injury/news refresh: 8 times a day around NBA tip-offs.

## Done
- Fitted price/breakeven model (median miss ~$50K, direction ~95%); round snapshots fixed and chained.
- ESPN injuries; Round briefing panel; Form & price column; fluid layout for any screen width.
- Squad import: screenshot OCR in the browser, type-ahead search with a 15-slot tray, paste-a-list.
- SCHOOPS projection model v2 (form + price + SC blend × expected games, injury-aware, refits each round). Honest test (corrected 1 Dec, see below): beats SuperCoach's real pre-round projection by about 4 pts a player (Round 5: 11.2 vs 15.7 mean miss; Round 6: 13.4 vs 17.5; what we published at Round 6 tip-off: 11.9). The old "11 vs 19" compared against a SuperCoach number saved after the round.
- Trade advisor (1–2 trades, points / balanced / cash, chance-it-helps).
- Private accuracy report, workflow tests, data checks, UI/OCR checks.
- Hover tooltips (form bars, price dots, projection likely range).
- Captain picks on the front page (top 3 C/VC, one-line reason, chance of top score, "Use C & VC"). Shipped 25 Nov 2026, with a fix for squashed Market columns on phones.

## Agreed next (round 3 answers, 25 Nov 2026)
2. **Projection v3: use every available source to raise confidence.** Status:
   - Done: all box scores via ESPN (`scripts/fetch_games.py` -> `data/games.json`); SuperCoach scoring verified:
     PTS + REB + AST + 2*STL + 2*BLK - TO - missed FG - missed FT (exact 96%, within 3 pts 100% vs SC round totals).
   - Tested honestly (`projection_v3.py`): minutes-based model 13.9 mean miss (worse than v2's 11.4); v2 + minutes trend +
     back-to-backs 11.4 (no gain). Not shipped. Re-test as rounds accumulate.
   - Next sources to try: in-round live projections (actual so far + remaining games), teammate-out minutes redistribution,
     ESPN fantasy projections, betting player props (check free availability first).
3. **Multi-round trade planner** (next 3 rounds, NBA Cup R7-8 game counts, "sell before he peaks").
4. **Share my squad** link + QR, installable phone app (PWA).
6. **Public launch prep**: Beta label + feedback button, share with a small group after one more round of private accuracy.

## Round 4 answers (25 Nov 2026)
Facts from the owner:
- You can't change captain once his game has started, so no "captain loophole" helper.
- Trading only opens between rounds (Monday afternoon to Tuesday morning AEDT); no trades during the week.
- SuperCoach's own site lags well behind real time. Reference sites: supercoachinsight.com.au NBA match centre (live SC per game) and footypig.com live scores (AFL, compact two-column team lists). Build a hybrid with its own look, not a copy.

Agreed, in order:
1. **Live round tracker**: shipped 25 Nov 2026 (`live.js`). Free: ESPN public box scores read in the browser, scored with our verified formula (matched SuperCoach exactly for 8/8 players tested); round games from SuperCoach's fixture list (saved by the scraper). Finished games switch to SuperCoach's official scores once our data sync has them. Your team's live total (best 9 + captain x2), per-player live score and games left, game cards, per-game player lists, top scorers.
2. **Round recap** after each round (captain choice gain/loss, best trade you didn't make, value change).
3. **Trade-advice scorecard** (private repo only): how often the advisor's suggested trades actually gained points/cash.
4. **Rival compare**: paste a friend's squad, see differences and who's ahead.
5. **Schedule planner**: games per day for your 15 over the next 3 rounds.
6. **UI**: bigger player photos, lockout countdown in the header, light mode option.
7. **Price-rise alarm** and **Who's hot**: wanted, but the home page is full. Plan: show them during the trade window (Mon–Tue), inside Trade Lab / the briefing, not as new home-page blocks.
8. Undecided: "changed since your last visit" dots (owner unsure of value).

## Round 5 answers (25 Nov 2026), preview on branch `preview/round5`
Built:
- Live: SC play-by-play feed per game (every play that moved a score, by quarter, "My players" filter, photos), full box scores (SC, MIN, PTS, REB, AST, STL, BLK, TO, FG, FT). Play scoring verified: 227/227 players match the box score (heaves don't count as missed shots; travelling is a turnover). Game centre beside My team on wide screens.
- Player profile: the score slider is gone; "Round N live" shows score so far, projected finish, vs BE, est. cash and new price from live scores.
- My Court renamed **My Squad**; the sidebar filter formerly "My Squad" is now **My Players**. New **Injured** view (all injured players; briefing links "See all").
- Bigger Market stat tiles (clickable); My Squad header with projected cash gen, captain, games, not-counted, squad value.
- Trade Lab: lockout countdown banner (trades open/closed, next lockout from the fixture list). Advisor: 1-4 trades, "+ Add" per swap to mix suggestions into the current plan, "Add to Plan X" / "Start a new plan with this", card layout, 4-trade search 0.8 s (was 15 s).
- Every plain hover is now the styled info box; the games boxes show one clean per-round box; advisor chance box explains the numbers.
- Likely range widened from middle 50% to middle 80% (held the real score 87% of the time on rounds it wasn't built from). Wording: "In testing, N% of real scores landed inside this range." Trade/captain maths read the range level from the data.
- Past snapshots carry form + price history; Round 1 shows "first round" + its price move.
- Round rollover: hourly syncs Monday 3-11 PM AEDT. Not yet proven on a live Monday; check Mon 30 Nov evening that Round 7 + Round 6 snapshot appeared.
- "How it works" text checked against the real screens for Market, My Squad, Trade Lab, Live.
- Shipped 25 Nov 2026 (with the command menu removed at the owner's request).

## Round 6 answers (25 Nov 2026)
- Remove the Cmd/Ctrl+K command menu entirely (done, shipped).
- No phone push notifications yet. Instead **in-app notifications** (`notify.js`, preview on `preview/notifications`): a bell (sidebar top; header on phones) with unread count and a panel.
  - Since your last visit: injury changes for squad + watchlist, big projection moves (same round, >= max(10, 20%)), new round started with squad value.
  - Live while the site is open: squad player "on fire" (>= ppg + 12 and 1.35x), final well above/below projection (>= max(15, 40%)), DNPs. Live ones pop up in the corner for 7 s.
  - No spam: squad only (watchlist for injuries), one per player per game per kind, catch-up items go to the panel without pop-ups, first-ever visit starts clean, live alerts switch.
- Ideas still open: phone push alerts (needs the PWA), captain hindsight line on Live, breakeven progress bar in My Squad.

## Round 7 answers (25 Nov 2026), preview on branch `preview/round6`
Built:
1. My Squad **Projected / Live** switch (defaults to Live once your starters' games have started; remembered). Live: hero "so far", heading for (vs projected), starter games played, on court now; red-tinted header; cards show live score, "→ finish", game pips, on-court glow. Totals come from `SchoopsLive.team()` so they match the Live page.
2. Player profile: "This week" schedule (date, opponent, W/L + his score, live, or tip-off); each game opens it on the Live page. "Projected finish" renamed "Heading for" with "X so far + Y to come".
3. Games hover box: general NBA Cup note for Rounds 7–8 (knockouts Dec 4–11) until the bracket is known; set `NBA_CUP.teams` in index.html once it is for team-specific notes. Disappears after Dec 11.
5. SC feed: your players' plays get an accent wash, ringed photo (when he made the play) and points in an accent pill.
7. Import made obvious: big "Import your SuperCoach team" banner at the top of the Market until the squad has 15 (slim version when partly filled); My Squad's main button is now "Import team".
Still to do: 4. Trade Advisor overhaul + rename (examples on request); 6. likely-range approach (discuss).

## Round 8 answers (25 Nov 2026), preview on branch `preview/round7`
- Bug fixed: My Squad "Projected" button did nothing (its click was wired to the header-buttons handler).
- **Likely range redone** (owner agreed): range is now per game *if he plays* ("Most games 17–33 a game"), with availability shown separately ("about 1.6 of 3"). Spread blends a league spread by scoring band (0–15 / 15–25 / 25+ a game; low scorers swing far more) with the player's own round-to-round consistency. Held 76% on rounds it wasn't built from (target 80%). Old round-total range kept only for internal maths (trade/captain chances). Stored as `ppg_lo`/`ppg_hi`; params `ppg_sd` in model/projection_params.json.
- **Trade Lab renamed Trade Advisor and redesigned** (owner picked B, phones A): suggestion list (+ Add toggles in/out of the plan) beside a sticky "Your plan" scoreboard (points, price change, plan tabs, hand-picked trades, bank, apply, copy to compare); mid-size screens put numbers under the names; phones get cards and a bottom plan tray with Review.

## Round 9 interview (25 Nov 2026): plan to launch
Decisions:
- Trade Advisor look: owner is happy enough for now. Make it smarter instead: look 3 rounds ahead, use injury return dates, and flag long-term injured players as sell priorities (Cameron Boozer, out ~4 weeks, ranked low because the advisor only valued this round and he sits on the bench).
- Live: the captain sorts by his doubled score.
- Safety net: automatic click-through tests of every page before shipping; alert if the Monday rollover doesn't happen (GitHub already emails on failed syncs).
- Beta pill by the logo + "Send feedback" form (Tally, emailed to the owner).
- Private visitor counter (GoatCounter: no cookies, dashboard behind the owner's login only) + "Don't count my visits" switch in Settings.
- "Send to my phone" QR/link for the squad, AND optional sign-in (Supabase: email link, Google later) to sync squads across devices. Must say clearly that sign-in is optional and no feature needs it.
- Round recap with a shareable portrait image each Monday.
- Phone pass: every page, most useful info first, as polished as possible.
- Player page + compare two players.
- Off-season: season review + "back next season" (roadmap only, build ~March).

Order (owner agreed):
1. Captain sort fix + click-through safety tests
2. Trade Advisor: 3-round horizon, injury return dates, sell-priority flags
3. Beta pill, feedback form, private visitor counter
4. Phone pass
5. QR "send to my phone"
6. Launch to a small group
7. Optional sign-in (Supabase)
8. Round recap + share image
9. Multi-round planner
10. Rival compare
11. Player page + compare
12. Off-season review (build ~March)

Waiting on the owner (free sign-ups, steps given in chat): GoatCounter, Tally, Supabase.

Progress (25 Nov 2026, branch preview/launch1, not pushed): steps 1-3 built and tested (captain sort, click-through check npm run check:clicks, rollover alarm scripts/check_rollover.py, 3-round advisor with Sell first / Hot buys, Beta pill, feedback via Tally form xVJAvG, Cloudflare analytics with a Don't count me switch). Supabase project for step 7: https://zbhvwaunbnwggqsfxxtk.supabase.co (publishable key given by owner in chat; public by design). Next: step 4 phone pass, step 5 QR link.

## Handoff (25 Nov 2026, end of session)
Where things stand:
- Live on main: launch steps 1-4 (captain sort, click-through check `npm run check:clicks`, rollover alarm, 3-round Trade Advisor with Sell first / Hot buys, Beta pill, Tally feedback form xVJAvG, Cloudflare analytics + "Don't count me" switch, phone pass).
- Shipped 25 Nov 2026: **Market Cash / Points switch** (top right of the Market, remembered in prefs as `marketMode`). Points mode sorts by points over this round + next two (`horizonOf()` in index.html, now shared with the Trade Advisor via `SCHOOPS.horizon`), columns Pts/Game, 3-round Pts (hover = split by round), Pts / $1M (green at 15+). New sidebar view **Top Scorers** (top 50 by 3-round points), placed above Cash Cows at the owner's request; clicking it switches to Points, Cash Cows / Bleeding switch to Cash.

## Round 10 answers (25 Nov 2026): tidy-up + QR (shipped without preview, owner said "I trust you")
- Trade Advisor "Keep an eye on" is now its own amber-headed list of player rows (photo, status tag, likely games, projection); a row opens the profile.
- Sidebar: PODs <5% view removed (still in Filter). 4-Games Round kept (owner: very important).
- Market top slimmed: stat tiles are one slim line; partial import banner is one line; on phones the stat tiles hide while the Your round card (same numbers) shows. Import banner already disappears at 15 players.
- **QR "send to my phone"** (`share.js`): My Squad header button "Send to phone" ("Share" on phones) shows a QR code + copyable link. The squad (ids, C, VC, bank) is in the link's #hash, so nothing is uploaded; opening it asks "Load this squad?" before replacing that device's squad. QR drawn with qrcode-generator 1.4.4 from jsDelivr, loaded on first use.
- Briefing panel and Form & price column: keep both for now.
- Next features: owner said ignore the rest of the order for now (launch, planner, sign-in etc. wait for the owner's call).

Next (when the owner picks it up again), the earlier agreed order: 5. QR "send to my phone" link -> 6. launch to a small group -> 7. optional sign-in (Supabase project https://zbhvwaunbnwggqsfxxtk.supabase.co, publishable key is in the owner's chat history; ask the owner to paste it again, it is public by design; never ask for the service_role key; site must say sign-in is optional and no feature needs it) -> 8. round recap + share image -> 9. multi-round planner -> 10. rival compare -> 11. player page + compare -> 12. off-season review (build ~March).
Also open: trade-advice scorecard (measure whether the advisor's suggestions actually gained points); check Monday 30 Nov evening that Round 7 rolled over (alarm emails if not).
Benched by owner: monetisation (decision notes are private).

## 26 Nov 2026 fixes
- Live box score: starters with no stats yet show their line; bench says "Yet to check in"; DNP only once final (shipped).
- **Score fix:** a data sync that ran mid-game saved half-game SuperCoach totals, and the site treated them as official (26 players wrong, e.g. Lendeborg 15 of 23). Official totals now only count when saved 3.5 h+ after the player's last tip-off. `npm run check:scores` audits every so-far score against ESPN.
- **Captain picks lock at tip-off** (owner's request): each player's projection is frozen at his first tip-off of the round (`lock` in the data); the picks use frozen numbers for locked players and show a Locked tag. Odds then never move once he can't be made captain. Same locks are the pre-game record for the accuracy scorecard (still to build: use `lock.proj` vs actual each round, and the trade-advice scorecard).

## 28 Nov 2026 (shipped)
- **Live: who's on court.** ESPN's box score "active" flag drives an On court / Bench tag per player, a green marker in the box score, and the real on-court count in My team (Live) and My Squad (Live). Each player also shows this game's score beside his round total.

## 29 Nov 2026 status check
- All data syncs and site deploys since 25 Nov succeeded (two deploys were cancelled because a newer one replaced them; harmless). Tests: 13/13 model, 14/14 scraper, data check passed (live Round 6, snapshots 1-6, 643 players).
- GitHub runs scheduled syncs 30-70 min late. Fine for injuries; worth knowing for the Monday rollover (hourly 3-11 PM AEDT, so a late run still lands that evening).

## Round 11 answers (30 Nov 2026, Monday morning AEDT), branch claude/magical-dirac-p0ovnj
Feedback from the owner and a friend (phone user). Decisions (all recommended answers accepted):
1. **Projected = frozen at each player's tip-off.** My Squad's Projected tab (and Live's "Projected" number) uses each player's projection as it stood when his first game of the round started (`p.lock`). Unlocked players use today's numbers. The total stops moving once all 15 have played. `SCHOOPS.roundLock` in index.html (`isLocked`, `frozen`).
2. **Live tab has its own cash gen:** "Cash gen, heading for" = price change if each player finishes on his heading-for score (live so far + projection for games left), shown against the frozen projected cash gen (hover: biggest differences). Previously both tabs showed the same number.
3. **Optimise follows SuperCoach's lockout:** only players who haven't played can move; a locked captain stays captain; a new captain/VC is never a locked player. Button says "Optimise unlocked" mid-round and "Lineup locked" once everyone has played. **Undo** after every optimise (20 s). Manual moves stay allowed so a mid-round import can match the real SuperCoach lineup. "Locked" tag on played players' cards; the old bench "lock" is now called "pin". `npm run check:locks` proves it on a faked mid-round.
4. **Live bench not faded:** Starters / Bench are clear section bands with counts ("best 9 count", "don't count this round").
5. **Phone Market (friend's feedback):** Import box has an × that shrinks it to one line (remembered); phone names are short ("B. Burries"), columns tighter (BE, Proj, Proj Chg fit, Price peeks), smaller + button with a full-size touch area; empty-squad $0 tiles hidden on phones.
6. **Learning round to round (most important):** private round scorecard at the top of the accuracy report (schoops-private): projections judged on frozen tip-off numbers (within 10, inside range, vs SuperCoach, lean, availability vs points-per-game share, biggest misses with reasons), breakevens/prices, captain picks, Trade Advisor replay, and "what to try next". Each round I read it after the rollover, write what I'll change, test changes on past rounds, and only ship what beats the current model.
   - Trade Advisor replay (`scripts/advisor_backtest.mjs`): today's advisor on the data saved just before lockout (from git history), 30 ownership-weighted squads, scored with real results (lineup from projections, best 9 + captain; real price changes). Rounds before 25 Nov had no SCHOOPS projections saved, so `scripts/project_round.py` recreates them from earlier rounds only.
   - **First (provisional, round unfinished) Round 6 result:** advice over-promises (predicted about +30 pts a trade, delivered about −5 for the default; +20 vs +46 for points-this-round) and "chance it helps" is overconfident (said ~95%, helped ~55%). Re-run with final scores after the rollover, then fix: shrink predicted gains for the best-of-many effect, and widen the uncertainty to include lineup/captain swings.
   - Results stay private: written to `.private/` locally (git-ignored) and to `advisor/` in the private repo by the data sync.

Also built: `.github/workflows/ui-preview.yml` screenshots every view on any branch except main (artifact "ui-shots") and records ESPN traffic; `SCHOOPS_HAR=replay npm run check:ui` replays it (cloud sessions can't reach ESPN/SuperCoach: blocked above the environment's settings).

Open: a Trade Advisor overhaul once the final Round 6 replay is in (owner wants to review it after the rollover).

## Round 12 answers (30 Nov 2026): phone redesign, installable app, safety nets
Owner: "the phone is basically all the web's information on one page: scroll, scroll, scroll; only 7 players, no photos." All recommendations accepted:
1. **Phone-first redesign** (not patches): bottom tab bar (Market · My Squad · Trades · Live); Market as player cards with photos and sort chips; My Squad as a compact list (all 15 in ~1.5 screens); one-line round summary; tap opens a bottom sheet, never a hover box over numbers. Preview with screenshots before shipping.
2. **Installable app (PWA):** home-screen icon, opens instantly from saved data, works on bad signal, the base for phone notifications later.
3. **Safety nets:** (a) data can't go backwards: `check_data.py` refuses a sync whose round is lower than the committed one or that loses snapshots (24 Nov glitch); (b) `.github/workflows/live-check.yml` clicks through the LIVE site (desktop + phone) after every deploy and daily at 4:17 PM AEDT, GitHub emails on failure. Error reporting from users' phones (Sentry, free sign-up) waits for launch.
4. **Order:** Trade Advisor fixes (after final Round 6 numbers) → phone redesign + installable app → late-out alerts (starter ruled out before his tip-off: alert + one-tap swap with a bench player who hasn't played) → round recap + share image → launch to a small group → rival compare → multi-round planner → optional sign-in.

30 Nov: GitHub emailed "UI preview: all jobs have failed": the screenshot tool waited for the page to go quiet, which never happens while live games refresh every 30 s. Fixed (waits for load; a failing view no longer stops the run).

Progress 30 Nov (preview branch): phone redesign part 1 built: tab bar, Market cards (photos, full names, three lined-up numbers, sort by tapping a label), compact round summary, My Squad slim rows + action sheet, no tap-triggered hover boxes. Installable app (manifest, icons, offline layer, Install button in More). Part 2 to do: Trade Advisor and Live phone layouts, tighter My Squad header.
Shipped 30 Nov 2026 (owner: "do everything in one go, you have my permission to put it live"): phone redesign parts 1 + 2 (tab bar, Market cards, compact My Squad + action sheet, compact Trade Advisor cards), installable app with offline layer, safety nets (data can't go backwards; live-site click-through after every deploy + daily). Live tab on phones kept as is (already worked well in real-game screenshots).

## Round 13 (30 Nov 2026): owner's phone test, import
- Owner tested on iPhone 13 Pro: How it works ran off the screen (fixed: full-width panel, phone wording); live pop-ups unwanted on phones (now bell only); My Squad should be a board like the SuperCoach app (built: two starters per position + bench column, short names, whole squad on one screen); hero numbers overlapped (fixed).
- **Import must not make mistakes** (owner). Fixed on the owner's real SuperCoach app screenshot (13 found + a wrong extra → 15/15 all sure). Rule: the team (from the opponent on the card) decides between same-surname players BEFORE ownership; anything uncertain is asked, never guessed. check:import now includes a SuperCoach-app-style screenshot.
- Open: reduce SuperCoach fetching without losing the "snap to official scores" (owner: live scores must end on SuperCoach's official numbers). Proposal in chat: SuperCoach twice a day after games are final + Monday rollover; ESPN-only refreshes otherwise.
- Shipped 30 Nov: SuperCoach read only at 6:30 PM + 10:30 PM AEDT and the Monday rollover (owner: Live must still snap to SuperCoach's official scores; it does, the same evening). Other syncs ESPN-only. Tested on GitHub (ESPN-only run: 95 injuries matched, SuperCoach not contacted).
- **Independent mode check** (measured 30 Nov): from official stats alone, prices rolled forward from Round 1 with our formula + real scores were, after 5 rounds, a median $80K off (75% within $220K, 90% within $420K), direction right 97%. (The formula was fitted on Rounds 3–5, so slightly flattering.) Scores from ESPN match SuperCoach's ~96% exactly. Ownership % would be lost (replace with "% of SCHOOPS users"). Re-anchor prices from users' screenshots to stop drift. Owner to decide whether to build an "independent mode" switch in advance.
- Owner said yes (30 Nov): (1) build an **independent-mode switch** after the Trade Advisor fixes: roster/positions/ownership frozen from the last SuperCoach read, prices rolled forward with our formula from ESPN-computed scores, rounds from the NBA schedule (Tue–Mon AEDT weeks), projections without SuperCoach's input; re-anchor prices from users' screenshots. Weekly drift line added to the private scorecard ( 4 rounds ago → median $120K off, start of season → $80K; direction right 97%). (2) Every future format is built source-independent from day one (official stats + our own price model, SuperCoach only as a cross-check).

## Round 14 (30 Nov 2026): Rivals
Owner: "import my friend's team and see how he's going: cash generation and everything." Decisions (recommended accepted, plus trade ideas):
1. Inside My Squad: a "My team | Rivals" switch (rivals.js).
2. Add rivals from a screenshot / pasted names (the importer in rival mode: "Save as rival", your own squad untouched) or from their Share link ("Add as rival").
3. Several rivals as a mini-league: ranks you all on score (live so far → heading for once games start, else projected frozen at tip-off), cash gen, squad value; tap one for the head-to-head.
4. Head-to-head: score, cash gen, squad value (you vs them, ahead/behind), captains (theirs assumed best-projected unless you set it), players only you / only they have, shared players, and ideas for your NEXT trade window (owner: you only see their real team after lockout, when trades are closed).
Rival lineups are assumed (best by our projections). Saved per browser (localStorage schoops_rivals_v1).
- 30 Nov, owner testing Rivals with real friends: a rival imported from the SuperCoach WEBSITE list view (small 345px crop, "B Burries" with no full stop, "PG | MIL v OKC") came out 11/15, and a mirrored list 14/15 ("Final Rendle" for J Randle). Fixed: bare initials count as names, "X v Y" puts the player in that game (strong team evidence), rows are no longer split at "|", the whole line under a name is joined to it, comma-misread initials ("D, Acuff"), small screenshots enlarged up to 4x, misread surnames accepted only with team evidence. check:import now has 4 layouts (incl. the website list) and requires 15/15 with no wrong extras on every one. Rivals: "X of 15 players" warning + Add missing players, Edit players (untick to remove, search to add), New screenshot, Delete rival; the importer warns "N missing" before saving.

## Round 15 (30 Nov 2026, Monday afternoon): what's next
Owner said yes to all. Order:
1. **Trade Advisor fix** (tonight, after Round 6 is final): final replay numbers; shrink predicted gains by what past advice delivered (best-of-many effect); honest "chance it helps" from whole-team simulation (each player drawn from his likely range, best 9 + captain recalculated), checked against real outcomes; "Hold" as a real option when no trade beats normal noise; ship only what beats the current advisor on rounds it wasn't built from.
2. **Rivals v2:** read the C/VC badges and the bench from screenshots, so a rival's captain and lineup are real, not assumed.
3. **Late-out alerts + phone notifications.**
4. **Projection improvements** (61% of the miss is games played vs expected: back-to-back rest, minutes trends, injury report timing).
5. Round recap + share image. 6. Player page + compare. 7. Independent mode. 8. **Light mode** (owner: yes).
Checked 30 Nov: a rival's squad value $209.75M matches SuperCoach's own prices exactly (15/15 screenshot prices identical to the feed; squad value = SuperCoach prices, not our model).
Import stress test (npm run check:import-stress, 5 hard squads x 4 layouts): players right 100% / 95% / 97% / 93% (plain / website / mirrored / app board), 6 wrong picks in 300 deliberately hard cases; all 3 real screenshots 15/15.
- 30 Nov: a rival's score was 985 vs SuperCoach's 1,044. Cause: captain assumed (Jokic, best projected) while the rival captained Wembanyama (141 x2). Verified: SuperCoach's 9 scorers + Wembanyama doubled = 1,044 exactly. Fix: the importer reads the captain badge (ⓒ, read as "©"/"(C)") from screenshots and sets the rival's captain (your own import sets your captain too); rivals with an assumed captain show "C?" in the table and "assumed: check this" in the head-to-head. My Squad's empty page now also shows the Rivals switch.

## 30 Nov 2026, evening: Round 7 rollover + Round 6 results
- **Rollover fix (live):** the sync couldn't save Round 7 (refitted model file not staged) and the rebuild dropped Round 6's tip-off locks. Fixed both, restored Round 6, added a retrying save, a "live site is behind" alarm and a "snapshot lost fields" data check.
- **Round 6 (final) Trade Advisor replay:** "this round only" advice helped 63% (+23.9 pts avg); default 3-round advice helped 47% on this round alone (it's built for 3 rounds; Rounds 7–8 will judge it). Points ran ~1.7x high and cash ~2.4x high before correction.
- **Corrections learned (model/advisor_params.json):** points x0.60, cash x0.42 (new; also used when ranking "Balanced"), chance widened (temperature 1.9). In-sample on Round 6 only; Round 7 is the honest test.
- **Scorecard:** projections 70% within 10 pts, 78% closer than SuperCoach; price direction 95%, breakeven 98%.

## Round 16 (30 Nov 2026, late): Season archive, Team Value, Trade Advisor names
Owner's answers: 1 yes (save squad, C/VC, bank, prices at each lockout; then score, cash gen, Team Value, trades). 2 yes, a Season tab in My Squad, **plus bank history in it** (and in the Trade Advisor). 3 yes (this device + download backup; sync later if sign-in). 4 yes: fill in past rounds the way the owner listed trades (copy a round, then make the trades), and **rebuild the bank from the starting budget ($164.961M, owner) and the trades**.
- Verified on the owner's real history: Team Value Rounds 4–6 = SuperCoach's $187.96M / $198.37M / $201.04M exactly; bank rebuilt from one known figure: $5.11M / $3.53M / $5.31M (owner confirmed $3.53M from memory).
- SuperCoach's Team Value excludes the bank: trades that sell dearer than they buy lower it without losing money. My Squad shows "Team Value after" under cash gen; the Trade Advisor shows each plan's Team Value after the round and the money it moves to/from the bank.
- Trade Advisor: player names in suggestions open the player profile; games this round shown on each suggestion.

## Round 17 (1 Dec 2026): Trade Advisor + import are standing work
Owner: "I want this and the screenshot importer to be something you're constantly working on."
- Shipped: bank-funded deals (premium + the downgrade that pays for it). Replay over Rounds 2-6 (2-5 reconstructed, no injury news), best pair of trades, 30 squads/round: +14.3 -> +19.1 pts/round, cash $1.27M -> $1.38M, helped 59% -> 61%; never worse on points.
- Import: automatic page layout for light screenshots; 6 real screenshots 15/15; stress test website layouts 98.9%, no wrong picks.
- Tried 1 Dec: re-learning the honesty corrections from Rounds 2-6 (leave-one-round-out): no better than the Round 6 ones (cash slightly better, points/chance slightly worse), so the live corrections stay. Corrections vs none: points miss 41 -> 35, cash miss $570K -> $365K. Re-try once more REAL rounds (with injury news) exist.
- Advisor backlog (in order): (1) re-learn corrections when Rounds 7-8 are in; (2) find out why Round 4 advice lost points (-32 avg); (3) projections: games-played misses (rest, late outs); (4) plan trades across rounds (when, not just what; bank for a later premium); (5) value of a trade (trades left in the season); (6) cash cow sell timing; (7) reasons you can check (minutes, recent games, team injuries); (8) rival-aware picks.
- Weekly check-in (Tuesday morning before lockout): replay + refit + import tests + report.

## 1 Dec 2026: why Round 4 advice "lost" points (advisor backlog item 2): a replay bug, plus a data leak
- **Cause:** a finished round's snapshot is re-saved from SuperCoach after the round, and by then its `proj` field holds a
  LATER SuperCoach projection (usually next round's, made after these games, for next round's game count). The replay's
  reconstructed Rounds 2-5 used it as if it were the pre-round projection. Round 4: Jaden McDaniels (2 games) had "136",
  which our model read as 54 points a game; 21 of 30 replayed squads were sent to him (he scored 50).
- **Also:** SuperCoach's real round projection barely scales with games (actual / projection: ~0.8 for 2-game rounds,
  ~1.2 for 4-game rounds, on real pre-round numbers), and the projection model was fitted on the leaked numbers.
- **Fixed:** `sc_pre(p)` in projection_model.py = SuperCoach's real pre-round projection (Round 5 backfilled as `sc_pre`
  from data saved during that round; Round 6+ from the tip-off lock), or none. Model fitting, the accuracy report and the
  replay reconstruction use only that; Rounds 2-4 replay without SuperCoach's input. New fitted setting `sc_alpha` for
  the game scaling (default = old behaviour). Live projections are unchanged today: the corrected refit was no more
  accurate (Round 5: 11.1 -> 11.2 mean miss; Round 6: 13.5 -> 13.4, each fitted without the round tested), so the saved
  settings stay until the automatic refit after Round 7 (which will use the honest inputs).
- **Replay redone, Rounds 2-6, 30 squads each, best pair of trades** (Rounds 2-4 without SuperCoach's projection or
  injury news): +41.9 pts/round, helped 71%, cash $1.46M (was reported +19.1 / 61% / $1.38M on the leaky
  reconstruction). Without bank-funded deals: +26.4 / 66% / $1.26M, so funded deals win in every round (R2 26.6 vs 17.3,
  R3 58.7 vs 29.1, R4 90.3 vs 63.8, R5 19.7 vs 12.6, R6 14.2 vs 9.4). Round 4 default advice: -22 -> +39.5 pts.
  The leak flattered some rounds too: "points this round" over Rounds 2-6 is +21.4 (was +27.7).
- **Honesty corrections re-learned on the honest replays (leave-one-round-out, Rounds 2-5 held out):** cash would be
  estimated better (cash miss $552K -> $410K; the Round 6 cash correction x0.42 looks too strong for other rounds, ~x0.75),
  but points (38.1 -> 39.6) and "chance it helps" (log loss 0.585 -> 0.597) slightly worse. Not adopted; Round 7 (real
  pre-lockout data with injury news) decides.
- Advisor backlog now: (1) re-learn corrections when Rounds 7-8 are in (look hardest at cash); (2) done; (3) projections:
  games-played misses; (4)-(8) unchanged.

## 1 Dec 2026 (early morning): outside audit (Gemini) follow-up
- Audit reviewed claim by claim (replies kept outside the repo). Adopted: 3-round bench-points bug, squad legality,
  funded-deal search, card vs plan numbers. Pushed back: OCR "drops players" (no evidence: 6 real screenshots 15/15),
  dictionary-off OCR (tested: no change), unknown-return Out players (0 of 71 today), regex reorder (breaks "not expected
  to play").
- **Round 7 is two weeks (Dec 1-14), none of the NBA Cup knockout games count** (fixtures confirm). Fixed: round end from
  the fixture list; Out players get their team's games after the return date (shipped before lockout); round date labels,
  3-round injury windows (`roundWindow`/`availIn`) from fixtures.
- **Trade legality = SuperCoach's real rule** (owner tested the S button on the trade screen): a trade is legal when the
  whole squad can fill every slot, sliding dual-position players (`isLegalSquad`, `swingMoves`, `planSwings` in court.js).
  Cards and the plan say which players to press S on, in order, from the My Squad board (slides that keep starters on the
  court preferred). Replaces "must share a position".
- **3-round advice scores future rounds with the real lineup** (best 9 + captain on projected Round +1/+2), so bench
  swaps no longer count as gains. Funded deals search every downgrade (not the top 150), legality checked before counting.
- **Replay A/B, same 30 squads/round, Rounds 2-6** (`advisor_backtest.mjs` now also scores 3 full rounds where final):
  default advice +11.9 -> +27.0 pts on round 1, helped 57% -> 67%; over 3 rounds (R2-4) +56.7 -> +88.0. Best pair
  +41.9 -> +60.3 (3 rounds +144 -> +179). "Points this round" +21.4 -> +32.5 (from the legality rule alone). 3-round cash
  a little lower (pair $2.87M -> $2.41M).
- **Honesty corrections re-learned on the new advisor (all 5 rounds):** points x0.89 (was 0.60), cash x0.80 (was 0.42),
  temperature 1.35 (was 1.9). The cards and "Your plan" now show the same expected numbers (raw projection in the hover).
- Sidebar claim corrected: "4 pts closer than SuperCoach" (was 7, from the leaked comparison).
- **Pricing finding (to build):** SuperCoach doesn't move a price until the player has 3 games this season (68/68
  unchanged at 1-2 games, 12/12 changed at 3+). pricing.js doesn't know this yet.
- ESPN injury report every 15-30 min through the tip-off window (owner's request).
- Next: injury notes about games already played (22 of 24 day-to-day notes), riskCost this-round-only + symmetric,
  pricing 3-game rule, "averages X-Y a game this round" wording, simChance antithetic draws + re-clip, bank precision.

## Round 18 interview (1 Dec 2026, Round 7 lockout morning)
Owner's answers:
- Trades: 59 left before Round 7, 3 trades a round, boosts = 4 trades that round (5 a season, 4 left; a boost activated
  but unused comes back). 17 windows left (Rounds 7-23) x 3 + 4 boosts = 55 usable at most, so trades never run out:
  use them every round when they help.
- **Order: Rivals v2 first** (owner: "very important"): rivals + import leagues, or at minimum track my opponent's
  projected score vs mine through the week, with a live "chance you win this matchup" (SuperCoach's app is poor at it).
  Then: season trade planner (budget, boosts, two-week rounds, cash cow timing), late-out alerts, round recap + share
  image, player page + compare, independent mode, light mode.
- **Launch to a small group only once the Trade Advisor earns real confidence.** It must be tested continually: many
  random squads (realistic and deliberately odd), see what it said, what worked and what didn't, every round.
- The already-agreed fixes (stale injury notes, SuperCoach's 3-game price rule, "a game this round" wording, small
  fixes, wrong-Wiggins importer fix) ship before the next trade window (Dec 14-15).
- Built 1 Dec (Round 18 list): stale injury notes (scraper `injury_note_status`: a Day-To-Day note about a game
  already played costs 0.25 of a game, not 1; "will play"/"not on the report" = 0; "probable" = 0.1; 16 players change
  today, e.g. Avdija 47 -> 68, LeBron 29 -> 51), SuperCoach's 3-game price rule in pricing.js (116/116 real cases),
  "Trades left / Boosts" on the Trade Advisor (23 rounds, 3 a round, boost = 4; a per-trade hurdle only when trades
  are tighter than rounds left x 3 + boosts), injury tax this round only and credited when selling an injured player,
  antithetic draws in "chance it helps", bank to $1K, "averages X-Y a game this round" wording, wrong-Wiggins importer
  fix (stress test: website 100% / 0 wrong, mirrored 0 wrong, app 93.3%; real 6/6 all sure), training rows chosen
  from pre-round info only. Replay (same squads): default +27.0 -> +24.2 pts/round, pair +60.3 -> +57.0 (the 3-game
  rule removes rookie price rises that never happened; kept because the rule is proven).
- **Rivals v2 built (1 Dec):** rival lineups read from screenshots (bench right on all 4 checked real screenshots; app
  board's bench column found by position, the website's non-scoring group by its last "Completed" band), Starter/Bench
  switches in the review + "Edit lineup", never re-optimised. "My opponent this round" + league name per rival; matchup
  card per opponent: both scores (projected frozen at tip-off, or live so far -> heading for), chance you win (identical
  teams = 50%), games left each side, the players who decide it (yours / theirs, captains doubled, shared players
  cancel). Your own screenshot import now sets your My Squad lineup to the screenshot's starters/bench too.
  Next for Rivals: read the website list's slot labels (FLX etc.) for exact positions; league import (later).
- **1 Dec fixes (owner):** (1) choosing a past-round snapshot no longer drops the live round from the round menu
  (snapshots carry an older round list; now merged). (2) **Undo + History in My Squad, always there:** before Optimise,
  applying trades, importing or restoring, the whole team (players, lineup, C/VC, pins, bank) is saved
  (`schoops_squad_history_v1`, last 30); "Start of Round N" = last round's team from the Season tab + its rebuilt bank,
  i.e. before this round's trades. Restoring saves the current team first.
- **H2H Matchups tab (owner's spec, 1 Dec):** My Squad tabs are now My team · H2H Matchups · Rivals · Season. Rivals
  (season-long friends) and H2H (this round's opponent per league) are separate. Leagues default "League 1" /
  "Opponent 1" (renamable), fold open/shut (League 1 open), any number. Each matchup: every player on both teams
  (projected, or live score / on court / bench / done / out like the Live page; "not counting" marked), chance you win
  (capped 1-99% until it's over), games left per side not counting players who are out (hover: who and how many games),
  "players who decide it" as one quiet line. Phones: Your team / Opponent switch instead of one long list.
- H2H opponent lineups stay editable all round (owner: opponents can still change players who haven't played; the
  screenshot only shows the lineup at that moment): captain / vice-captain dropdowns + "Edit starters / bench".
- **Next (agreed order):** advisor lab (hundreds of test squads replayed every round, worst calls explained; launch bar:
  3 real rounds, top trade helps 70%+, beats holding on average, no illegal trades, chance honest within 10%; aim late
  December) -> season trade planner -> late-out alerts -> round recap + share image -> player page + compare ->
  independent mode -> light mode. Pending from the owner: the pre-game website-list screenshot of their opponent, as a
  file, for the import tests. Round 7 ends Dec 14: first fully real replay + refits then.

## 1 Dec 2026 (afternoon): advisor lab, rebuilt injury news, season planner, import fixes
- **Advisor lab built** (`scripts/advisor_lab.mjs`, weekly `.github/workflows/advisor-lab.yml`, results private in
  schoops-private/lab): 230 test squads per finished round (realistic + deliberately odd) x 1-4 trades x points /
  balanced / cash x this round / 3 rounds. First run (Rounds 2-6, before rebuilt injuries): top trade helped 90% of
  questions (84% on realistic squads), default advice 83% (74% realistic), beats holding for every goal, 0 illegal
  trades, "chance it helps" 3 pts off on average, worst band 11 off (too confident at 20-60%). Losses: the player sold
  outscored his projection 40%, the player bought missed games 32%, played but scored low 27%. Selling stars is not
  consistently bad (lost in R2, won big in R3-4): no rule added. Rule: no advisor change ships if the lab's A/B gate
  says it does worse.
- **Fixed from the lab (not live yet):** "Holding looks just as good" showed on 56% of cash-goal advice that made money
  95% of the time (it used the points chance). Cash advice now holds only when it adds under $50K. Gate: PASS.
- **Injury news for Rounds 2-6 rebuilt** from box scores before each lockout (`scripts/injury_proxy.py`; SCHOOPS only
  saved ESPN's report from 25 Nov, so even Round 6 had none). Flagged players played 41-52% of their games vs ~80%;
  projections 14.6 -> 14.2 mean miss (flagged 19 -> 15), better in every round. Used by the replay and the lab.
- **Season trade planner: owner said yes to all 4** (a "Season plan" view in the Trade Advisor with the next 4 trade
  windows; a suggested, editable plan; cash cow sell timing; boost window with the reason). Built (`planner.js`, on the
  branch): exact lineup solver per round, prices rolled forward with the price formula, form fading measured on Rounds
  1-6 (a lead over the price-implied average keeps ~75% / 68% / 65% in later rounds), funded pairs, trades-left hurdle,
  drop-a-trade re-planning, "Add these to my plan". Scraper now saves fixtures 5 rounds ahead (needed for windows 3-4).
  Next: a replay test of the planner on past rounds before it goes live.
- **Import:** opponent's pre-game website list and a friend's mirrored list added to the private tests (8 real
  screenshots). Fixed: OCR junk in the "Completed" band ("0 / 5S") put 8 players on the bench; a misread initial
  ("Cc Anderson") lost the game line and bench mark. Now all 8 pass, the friend's list 15/15 all sure.
- Owner (1 Dec): hold pushing live until told; resume at 12:10 PM after usage limits.
- **Season planner replay (honest, first test):** following the 4-window plan blindly from Round 2 / Round 3 (30
  squads each, real prices): points helped 43% / 50% (+17 / +37 pts over 4 rounds vs +210 / +291 predicted), cash
  +$2.2M / +$3.3M (predicted ~$1.9M); ~20% of later trades impossible with real prices. Not going live until fixed:
  next = re-plan each window on that week's data (how it'd really be used), much stronger shrink on later rounds,
  and judge it against the advisor's own week-by-week advice.
- **Late-out alerts: owner said yes to all 4** (starter ruled Out/Doubtful before his tip-off; bell + pop-up + phone
  notification while SCHOOPS is open/installed, real push later only with a free server sign-up; suggest the best
  bench player who hasn't played with one-tap swap + reminder to do it in SuperCoach; while open, re-check ESPN every
  5 min in the 2 h before each of your players' games).
- **H2H v2 (owner's feedback, built on the branch):** SuperCoach-style board (Unique / Common / Not counting incl. the
  lowest starter), live score big with the projection readable under it, C/VC buttons beside the photo (players who
  haven't played; phones: "Change C/VC"), "Watch two friends" matchups (both teams imported or from saved Rivals),
  "players who decide it" and the dropdowns removed. Idea for later: import BOTH teams from one SuperCoach matchup
  screenshot.

## 1 Dec 2026 (evening): shipped
- Owner said "push everything live": H2H v2 (+ game clock, emergencies, "Watch two friends"), frozen projection as a
  green/red "heading for" with a hover (owner picked option 2 of 4), "heading for" counts games at his chance of playing
  (fixes "949 vs 939 but 31%"), cash-advice hold fix, import fixes (bench marks, misread initials, captain/VC from
  colour), accuracy-report table tidy, scraper saves fixtures 5 rounds ahead, daily box-score workflow, weekly advisor
  lab workflow. Season planner shipped hidden (?planner=1) until its replay test passes.

## 1 Dec 2026 (night): owner feedback round, shipped
- Box score look restored (the planner's ".pl" style leaked into it; style-clash test added). Player profile live stat
  strip; starting budget fixed; Live day outlines (colour per day).
- Trade Advisor tidy (owner): top boxes fold away (open by default), one control row, one number per idea + Details,
  top 3 + Show more, trades left/boosts in the plan panel. **3-round advice hidden until Round 7 is judged.** Season
  planner stays hidden.
- **Tracked** replaces Rivals: squad per round, trades from each screenshot at that round's prices, team value, bank
  rebuilt from the starting budget + Round 1 team + every trade ("Add an earlier round"), H2H-style board.
- Phone pass (hero numbers wrap, controls wrap). **Optional sign-in + sync** live (account.js, Supabase).
- Next: phone push notifications (needs one GitHub secret from the owner), late-out alerts, projection tests from box
  scores after Round 7 (minutes trends, back-to-back rest, teammate-out minutes), importer: cut-off app names, speed.

## 2 Dec 2026 (overnight): owner feedback round, shipped with the owner's go-ahead
- **Fixed: My Squad went blank on the H2H tab** as soon as a league had an opponent (a helper was removed with the old Rivals card). The click check now opens H2H with an opponent, so this can't slip through again.
- Phone notifications (late-out alerts) are in the account panel. They start sending once the `SUPABASE_SERVICE_KEY` secret and the `alerts_sent` table exist.
- H2H: the extra "+ Add another league / + Watch two friends" row is gone; the header buttons are enough.
- Tracked: your own bank (Season, else the bank typed in Trade Advisor) and trades this round (from Season) now show. C/VC buttons on tracked/opponent teams always work, even after tip-off, so a misread captain can be fixed. A team whose captain wasn't read defaults to its highest projection.
- Trade Advisor: "Your plan" is shorter: no Out/In words (the red/green edge says it), smaller photos, short chips (+13 pts · +$840K price · frees $270K; full meaning on hover), bank + trades left + boosts in one row, Apply/Copy/Clear in one row. The list shows 4 ideas (was 3).
- My Squad Live: hovering "Heading for" lists where the gap to the projection comes from, player by player (adds up exactly).
- Season: a You / tracked coach switch shows each tracked coach's season (points, Team Value, bank, trades by round), built from the imported screenshots; "Add an earlier round" fills gaps.
- Importer review: Starters on top, Bench underneath ("Bench + the starter not counting" when there are 6).

## 2 Dec 2026: SuperCoach's exact price formula
- An outside audit found SuperCoach's price formula; checked independently on our snapshots: **1,916 / 1,916 price changes in Rounds 2-6 exact to the dollar** (any constant nudged breaks it). Now in `pricing.js` / `pricing_model.py`: breakevens, projected price changes, Live cash, Tracked value change, Season planner, reports.
- Without SuperCoach (Round 1 prices + ESPN scores only), after 6 rounds: 85% of prices exact, 99% within $50K. Tracked every round in the private `tracking.md` (2c).
- **Advisor lab gate FAILED when the advisor also switched** (-3.1 goal pts a question overall; -4.5 Balanced, -4.7 Most cash; points unchanged; "chance it helps" 6.4 vs 3.7 pts off). Cause: our projections under-rate breakout players on 4-game weeks (e.g. Round 3 Acuff projected 53, scored 98); the old model's "x games this round" happened to make up for it, the exact formula doesn't. So the Trade Advisor keeps picking on the old estimate (`projectPriceLegacy`, `priceChangeAdv`) and everything else shows the exact formula.
- **Advisor backlog, next:** fix the projection for rising players (rookies / form surges, 4-game weeks), then switch the advisor to the exact formula and re-run the lab; refit `advisor_params.json` (cashShrink / temperature were fitted on the old cash numbers).
- Also found: predicted price changes for players who won't play must use expected games (the site does; a 0-game player keeps his price).
- Scores vs SuperCoach: 96.1% exact on all 2,434 player-rounds (name aliases + trade-day duplicate rows fixed). Next test: NBA.com's own box scores (manual workflow `nba-compare.yml`).

## 2 Dec 2026: Batch 2 Stage 2A (projections, exact pricing A/B, binomial chance, planner, tooltip)
- **Tooltip fixed:** "chance it helps" on Most cash now shows the expected price rise and the cash swing (it showed points, e.g. "-64 pts" under "96%"); Balanced shows points and price rise; numbers never wrap.
- **Projection research (none shipped)**, Rounds 2-6, baseline mean miss 14.223 (LORO) / 14.344 (walk-forward), only NBA.com games before each round: minutes × points-per-minute 14.219 / 14.309; minutes trend 14.145 / 14.327 (Round 4, cheap and 4-game players worse in walk-forward); back-to-backs 14.217 / 14.335 (gate: -0.10 and 4 of 5 rounds). Regulars played 71.9% of second nights vs 74.9% of other nights; $12M+ 0.895×, under $8M 1.025× (cheap players fill in). Re-test as rounds accumulate.
- **Exact pricing for the advisor's ranking: still no** (-0.62 goal pts overall, Balanced -1.54, Most cash -0.32, Round 6 -2.12). Kept legacy for ranking, exact for everything shown.
- **Binomial games in "chance it helps": no** (same trades; calibration better on Points and Most cash, worse on Balanced and overall; no speed cost).
- **Season planner:** funded pairs now downgrade first (SuperCoach's order) and are replayed as a pair; future prices use the exact expected-price formula. Plan vs holding: Round 2 -117 → +63 pts, Round 3 +109 → +256 pts (skipped trades 39 / 47 → 0 / 3). Still hidden: owner's call.
- Lab vs live main (57938b7, its own projections): +3.33 ± 1.09 goal pts a question (all from Round 6, the real pre-lockout round), 0 illegal trades.

## 4 Dec 2026: past seasons become the advisor's exam (owner: "Yes")
- **Past-season exam** (`scripts/advisor_history.mjs`, `scripts/history/`): 4 rebuilt seasons (2022-23..2025-26) from
  NBA.com game logs, SuperCoach's exact price formula, injury news rebuilt from the official NBA reports, the real
  projection model walk-forward. 76 rounds. A/A check (same code twice): identical on 21,720 questions. Rule: an advisor
  change must pass this AND the advisor lab.
- **Hot streaks / projection ideas on 4 seasons (none shipped):** momentum, rookie shrink, price target, minutes trend
  (+0.03, premiums worse in 2023-24), teammate out (+0.01), back-to-backs (worse), game lines from ESPN (total, spread:
  ~0). The live model already captures them.
- **Season planner replay** (57 start weeks): following the 4-week plan +355 points+cash vs holding, asking the advisor
  each week +683; plan behind in 56 of 57 weeks, predicted +454 pts, got +293. **Owner: planner stays hidden, not a
  priority ("my main priority is having the best trade advisor to get an edge on my opponents").**
- **Owner's answers:** game lines + player props from ESPN (free, no sign-up): yes. Realistic test squads from real
  ownership: yes. **Advisor test queue (owner: "do all of them in whatever order"):** 1 exact pricing (running),
  2 realistic test squads (ownership model fit on real 2026-27: squad overlap 63% vs 47% for the old proxy, every round
  better), 3 player props for this round's projections, 4 trust far-off weeks less in the 3-round view, 5 when to hold,
  6 honest "chance it helps" on 76 rounds, 7 timing tips (cash cow peak, hold a trade for 4-game weeks).
- **Results so far (4 Dec evening):** 1 exact pricing: past seasons PASS (+0.79 ± 0.79, cash +1.78), real lab still
  FAIL (2 Dec) -> re-test after Round 7. 2 realistic squads: switched (ownership_model.py). 3 player props (ESPN, free):
  props + our projection 45/55 beats ours by 0.13-0.24 pts a game in every season; advisor exam with lockout-time props
  running. 6 "chance it helps": honest on real rounds (1-4 pts off), no change. 8 3-round advice asking every week:
  points +56 ± 37, balanced +96 ± 42 (32 start weeks); real Rounds 2-4 +60 points with 3 trades. **Owner: "Next 3
  rounds" goes live as the default** ("push it live"), with a weekly report line + alarm.
- **3 player props: PASSED both exams** (4 Dec night). Past seasons (76 rounds): +1.31 ± 0.69 goal pts a question
  (points +1.34, balanced +1.66, cash +0.92; worse in 21 of 76 rounds). Real Rounds 2-6 (27,600 questions): +1.83 ± 0.50
  (points +1.25, balanced +2.94, cash +1.30) but Rounds 5-6 level (0.00, -0.16). 8 re-run with 3 trades a week: points
  +42 ± 38, balanced +128 ± 52 (3-round ahead in 20 / 27 of 32 start weeks). **Owner: "Build now"**, with an eye on it
  every round: the private round review (health check 7, "Player props": tip-off projections with vs without props,
  action if worse overall or 3 rounds in a row) and the weekly advisor lab ("Player props vs no props", same squads,
  ALARM on the same rule). Audit notes for the owner's other agent in the private repo.

## 5 Dec 2026: owner's answers (next builds)
- **1 Rival-aware trade advice: yes.** Owner: after the round's first game you can see your opponent's team while
  players whose games haven't started can still be traded; that window is the real edge. Design questions sent
  (goal = chance to win the matchup, which league counts, cost to the season, opponent-aware captain).
- **2 Import both teams from one matchup screenshot: yes.** Needs one real matchup screenshot from the owner.
- **3 Independent mode: not now** (keep gathering data). Price formula itself is exact (1,916 / 1,916); the
  independent-mode gap comes from ESPN scores matching SuperCoach's exactly 96% of the time.
- **4 Launch prep:** explained the launch bar (Rounds 7-9 real, top trade helps 70%+, beats holding, 0 illegal,
  "chance it helps" within 10 pts). Competitor review given (public pages only); ideas: public track record, team
  schedule grid with back-to-backs, past seasons + with/without teammate on the player page.

## 5 Dec 2026 (later): owner's follow-ups
- **Independence is a main background priority** (standing priority 3 in CLAUDE.md): shadow pipeline every round from
  official NBA data, drift in the private round review, fix the biggest cause each week.
- When to hold: owner agrees it will rarely fire (trades don't run out) -> folded into timing tips. Timing tips: the
  season planner (incl. cash cow timing) failed its replay; narrow tips are still untested, stay in the queue.
- New idea to test: game-level "teammate ruled out" boost for the opponent-aware window (players not yet locked).
- Owner agrees: articles (auto-drafted from our numbers, owner approves each), public track record page (hidden until
  the launch bar passes), schedule grid as a menu page (rows = my squad by default, next 5 rounds, back-to-back dot),
  past seasons + with/without a teammate on the player page (from the NBA.com box scores we already have), an
  onboarding / "this week" pass (site is dense for new users; Trade Advisor's controls push the first idea down on phones).
- **Opponent-aware trades: owner accepted all 4 recommendations** (win chance, opponent's team as imported +
  opponent-aware captain, show 3-round cost, chosen league or average across leagues). Next build.

## 5 Dec 2026 (evening): owner's go-aheads
- **Props pushed live** (owner: "push props"). Reason line now reads "bookmakers' lines add up to about X SC pts in his
  next game" (owner: so it isn't read as real points). First visible before Round 8 locks (lines appear ~1 day before
  each game; props only apply before a player's first game of the round).
- **Matchup import: real screenshot received** (`.private/import-fixtures/matchup-website-r7.png`, both teams + C/VC +
  non-scoring group in `expected_matchup.json`; backed up in schoops-private). Owner's steps to get it, to show as help
  text in the H2H import (only for H2H; importing your own team keeps its own steps):
  1. Open your matchup in SuperCoach. 2. Tap the share/export button (the square with an arrow; no "Share" label).
  3. Tap Copy. 4. Paste it into SC Lab's H2H import. So the H2H import must accept a pasted image (Ctrl+V on a
  computer, long-press Paste on a phone) as well as a file.
- **Opponent-aware trades: building now.**
- **How SuperCoach mid-round trading works (owner, 5 Dec: "yes" to all 4):** (1) after the round's first game you can
  still trade, but NOT a locked player: anyone on a team that has already tipped off this round can't be traded out,
  and nobody from those teams can be traded in (e.g. first game DEN v CHI: Jokic and every Bull are untradeable, and
  no Nugget/Bull can come in); (2) a player brought in mid-round scores for you this round; (3) mid-round trades use
  the normal trade allowance; (4) you only see your opponent's team after the round's first game. So the "edge
  window" = after the first tip-off, trading among teams that haven't played yet. SC Lab's "Trades closed" after the
  first tip-off is wrong and gets fixed with this build.
- Owner, 5 Dec: the matchup share steps (open matchup -> share/export button -> Copy -> paste) are the same on a PC
  as on a phone, so the H2H import help text can be one set of steps for both.

## 5 Dec 2026 (owner away): built locally, NOT live, waiting for the owner's preview + yes
- **Beat my opponent** (Trade Advisor chip, shows once an H2H opponent is loaded): trades ranked by your chance to win
  this matchup, best captain for it, "next 2 rounds" cost. Past-season exam (2,268 matchups, 76 rounds, after each
  round's first night), vs the normal advice (Balanced, 3 rounds): wins this week +1.1 in 100 (t 2.2) but -8.2 pts over
  the next 2 rounds (~2 wins). Every variant tried lands ~1 win in 100 behind overall: no future weight -4.1, weights
  0.0012 / 0.0024 / 0.0048 / 0.01 = -1.0 / -0.9 / -1.1 / -0.9, re-ordering the normal advice's top 4 by win chance -1.4.
  Captain choice for the matchup changed nothing (0.0). **Decision for the owner** (below).
- **Lock-aware Trade Advisor**: mid-round it only suggests players on teams that haven't played yet; once every team
  has played it plans the next round as before. Advisor lab gate PASS (27,600 identical questions); past-season gate
  running. "Trades open for N teams" in the lock pill and round banner.
- **Matchup import**: one screenshot of a SuperCoach matchup (both teams) reads the opponent's side (fewer of your
  players), C/VC and non-scoring group; "Paste" button; owner's 4 steps as help. check:import 15/15 on every real
  screenshot + the matchup both ways; fixed on the way: VC badge after a comma (a real app screenshot lost its VC),
  2-letter team codes ("vNY"), stuck initials, "Wembany..". Stress test unchanged (app board 2 wrong picks, same before).
- **Schedule page** (masthead tab + side menu, #schedule): squad / All teams, next 5 rounds, 4-game rounds tinted,
  back-to-back dot, tap a number for dates + opponents, phones 4 rounds + swipe.
- **Player page**: past 4 seasons (NBA.com logs, `data/player_history.json`, built by hand) and with / without key
  teammates this season (`data/player_splits.json`, fetch-games workflow), samples under 3 games greyed.
- **This week page** (side menu, #week): lockout line, 4 steps with live status (team, captain, best trade,
  head-to-head), your squad in the next round (4 games, 2 or fewer, out, injury list).
- **Phones**: Trade Advisor's 3 settings rows fold into one line + "Change".
- **Track record** (hidden, #track only; `data/track_record.json` git-ignored until the owner says publish): Round 6
  tip-off projections, 126 players who played: SC Lab miss 10.8 vs SuperCoach 13.3, closer 66%, inside range 82%;
  breakevens right 99.8% (1,307 cases, Rounds 2-6).
- **Independence, score mismatch**: NBA.com box scores 98.6% exact; the rest are teammate pairs with opposite errors
  (a stat credited to a different player: unfixable from box scores, all within 2) + players traded mid-round (fixed in
  the scraper: their games for both teams now count).
- **Questions for the owner**: (1) Beat my opponent: ship as is (honest label: wins more this week, costs a little
  later), ship only the win chance on the normal cards, or hold? (2) Where should This week live: start page, side menu
  only, or a masthead tab? (3) Schedule as a masthead tab (6 tabs) or side menu only? (4) Publish the track record?
- **Owner answers (5 Dec, evening)**: (1) Beat my opponent: **hold**, keep working on it until the exams say it wins
  more overall, not just this week. (4) Track record: **wait** until more rounds with frozen projections exist.
  (2) This week and (3) Schedule: owner asked for options; still open.
- **This week = end-of-round recap (owner, 5 Dec)**: not a getting-ready checklist (owner turned down the checklist,
  the reminder bar and the bell). Pops up once, first visit after a round finishes. Owner picked look **A (Scorecard)**:
  score, matchup result(s), 4 tiles (captain vs best captain, best player, cash made, team value), trade review, best
  bench score left out, Share image + Plan next round; desktop = centred box. Matchups: one league = the single line
  ("WON 827 – 791 against your matchup opponent"); several = one line only, "You won 2 of 3 matchups this round"
  (owner, 5 Dec: no per-league list). Leagues with no opponent added aren't counted. Built on recap.js.

## 6 Dec 2026: audit fixes live + 8 fresh features approved
- **Joint audit (Gemini 4 Neon + Claude Opus 5.5) fixes pushed live (`c6fb3ec`):** `season.js` keeps `B_*` bench slots
  on reload and auto-saves mid-round trades while unlocked teams are open; `recap.js` applies emergencies, excludes
  "Watch two friends" matchups, waits for rebuilt final snapshots, and never invents a final score when no lineup was
  saved; `tradelab.js` uses the live round for "Why" signals and `tradeBudget` during rolling lockout; `h2h.js` count
  excludes watch matchups; `playerctx.js` retries failed loads; `sw.js` precaches current shell versions.
- **Score accuracy check (Rounds 1-6, 2,433 player-rounds):** NBA.com box scores + traded-player fix = **98.64% exact**,
  **99.42% within 1 pt**, **100.00% within 2 pts** (0 unmatched, 1 game-count diff). 26 of 33 diffs are teammate
  stat reassignments. ESPN `sc0` vs `sc` showed SuperCoach took **13 of 14** in-round stat corrections; only post-rollover
  corrections diverge. `fetch_nba_box.py` already keeps timestamped `v[]` revisions, so Round 7+ will test freezing at
  rollover vs 4-day re-check. 23-round price simulation confirms 1-2 pt diffs decay (not snowball): 96.2% within $20K,
  99.5% within $50K, max $60K by Round 23.
- **8 fresh features approved by owner (Rival Forecast turned down):**
  - **Batch 1:** (1) **Line Moves silent logger** (`props_live.py`: log opening vs current prop lines for Round 8+ before
    showing alerts); (2) **Emergency-Aware Optimise** (`court.js`: position-match bench emergencies for Questionable /
    Doubtful starters, proven by simulation).
  - **Batch 2:** (3) **Price Weather** (games dropping out of the 6-game window next round + next BE); (4) **Mid-Round
    "Open Now" Radar** (one-tap Unlocked teams filter + next-to-lock team countdown).
  - **Batch 3:** (5) **Live Foul-Trouble & Blowout Pulse** (compact play-by-play tags on Live); (6) **Bad Luck or Real?**
    (blowout/foul-trouble vs real minutes drop, tested on 4 past seasons first).
  - **Batch 4:** (7) **Late-Out Lifeline** (best unlocked trade alongside bench swap on late-out alerts, tested on past
    seasons); (8) **Your Trades vs the Advisor** (private season scorecard in Season).
