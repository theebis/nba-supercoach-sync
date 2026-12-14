/* SCHOOPS: Live round tracker
 * Live SuperCoach scores for this round, straight from ESPN's free public box scores (read in the
 * browser, no server). Each box-score line is scored with SuperCoach's formula (verified against
 * official round totals: 96% exact, 100% within 3 points):
 *   PTS + REB + AST + 2×STL + 2×BLK − TO − missed FG − missed FT
 * Which games count: the round's fixture list saved by the scraper (supercoach_data.json "fixtures",
 * SuperCoach's tip-off times), matched to ESPN games by time + team. The NBA Cup final isn't in it.
 * Shows: a games strip, your team's live total (best 9 of 10 starters + captain ×2), each player's
 * live round score / games left / current game line, top scorers, and a two-column game view.
 * Finished games are cached in this browser; while games are live we poll ESPN every 30 s.
 */
(function () {
  "use strict";

  const ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
  const CACHE_KEY = "schoops_live_box_v1";
  const POLL_LIVE_MS = 30000;      // box scores of games in progress
  const POLL_BOARD_MS = 60000;     // scoreboard while any game is live (or about to tip off)
  const POLL_IDLE_MS = 10 * 60000; // scoreboard when nothing is on
  const OFFICIAL_AFTER_TIP_MS = 3.5 * 3600000; // SuperCoach totals only count as final this long after the last tip-off (covers overtime + their update lag)
  // ESPN team codes -> SuperCoach team codes
  const TEAM_FIX = { GS: "GSW", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS" };
  const teamCode = (abbr) => TEAM_FIX[abbr] || abbr;

  const live = {
    round: null,
    fixtures: [],          // [{t, home, away}] from our data
    games: [],             // fixtures matched to ESPN: {key, t, home, away, eventId, state, detail, period, clock, homeScore, awayScore, logos}
    box: {},               // eventId -> [rows]
    plays: {},             // eventId -> [{q, clock, text, ev: [{id, v}]}] scoring-relevant plays (not cached)
    playsPending: {},
    feedQ: null,           // quarter shown in the play feed (null = latest)
    feedMine: false,       // play feed: only your players
    gcTab: "box",          // compact-height toggle: "box" | "feed"
    cache: {},             // eventId -> rows for finished games (also in localStorage)
    selected: null,        // game key shown in the game view
    lastFetch: null,
    error: null,
    loading: false,
    started: false,
    timers: {},
    prevScores: {},        // playerId -> last shown live score (to flash changes)
  };

  const store = {
    load() { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") || {}; } catch (err) { return {}; } },
    save(obj) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(obj)); } catch (err) {} }
  };

  function injectStyles() {
    const style = document.createElement("style");
    style.textContent = `
      .lv { padding: 14px 18px 28px; display: flex; flex-direction: column; gap: 14px; min-width: 0; }
      .lv-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--neg); display: inline-block; flex-shrink: 0; }
      @media (prefers-reduced-motion: no-preference) {
        .lv-dot.pulse { animation: none; /* SC Lab: no looping motion */ }
        .lv-flash { animation: lvFlash 1.2s ease-out; }
      }
      @keyframes lvPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
      @keyframes lvFlash { 0% { background-color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.28); } 100% { background-color: transparent; } }

      .sb-live-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--neg); display: none; margin-left: 6px; }
      .sb-item.has-live .sb-live-dot { display: inline-block; }

      /* Games strip */
      .lv-strip-wrap { position: relative; }
      .lv-strip { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; scrollbar-width: thin; scroll-snap-type: x proximity; }
      .lv-day { display: flex; flex-direction: column; gap: 6px; flex-shrink: 0; padding: 6px 6px 7px; border-radius: 12px;
        border: 1px solid rgba(var(--day), 0.38); background: rgba(var(--day), 0.06); }
      .lv-day-label { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 11px; font-weight: 600; color: rgb(var(--day)); padding: 0 4px; white-space: nowrap; }
      .lv-day-label span { font-weight: 400; color: var(--text-tertiary); }
      .lv-day-games { display: flex; gap: 6px; }
      .lv-game { width: 148px; flex-shrink: 0; padding: 8px 10px; border-radius: 9px; border: 1px solid var(--border-subtle); background: var(--bg-elevated);
        color: var(--text-primary); text-align: left; cursor: pointer; scroll-snap-align: start;
        transition: border-color 120ms ease, background-color 120ms ease, transform 160ms var(--ease-press); }
      .lv-game:active { transform: scale(0.97); }
      @media (hover: hover) { .lv-game:hover { border-color: var(--border-strong); } }
      .lv-game.sel { border-color: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.6); background: linear-gradient(180deg in oklab, rgba(var(--th-indigo-rgb, 110, 123, 242), 0.12), rgba(var(--th-indigo-rgb, 110, 123, 242), 0.03)), var(--bg-elevated); }
      .lv-game:focus-visible, .lv-btn:focus-visible, .lv-row:focus-visible, .lv-prow:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .lv-g-status { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 10.5px; color: var(--text-tertiary); margin-bottom: 5px; white-space: nowrap; }
      .lv-g-status .live { color: var(--neg-soft); font-weight: 600; display: inline-flex; align-items: center; gap: 5px; }
      .lv-g-status .mine { color: var(--th-accent-ink, #A5AEFF); }
      .lv-g-team { display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 500; height: 20px; }
      .lv-g-team img { width: 16px; height: 16px; object-fit: contain; }
      .lv-g-team .sc { margin-left: auto; font-family: var(--mono); font-weight: 600; }
      .lv-g-team.lose { color: var(--text-secondary); }
      .lv-g-team.lose .sc { font-weight: 400; }

      /* Layout: My team + Top scorers side by side, game centre full width below */
      /* Phones / narrow: My team, game, top scorers stacked. Wide: My team + top scorers on the left, game on the right */
      .lv-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; align-items: start; }
      @media (min-width: 1300px) {
        .lv-grid { grid-template-columns: clamp(410px, 31%, 468px) minmax(0, 1fr); grid-template-areas: "team game" "top game"; }
        .lv-grid > .lv-myteam { grid-area: team; }
        .lv-grid > .lv-gc { grid-area: game; }
        .lv-grid > .lv-top { grid-area: top; }
      }

      /* Game centre sizes itself to its own width (container query), not the screen's */
      .lv-gc { container-type: inline-size; }
      .lv-gc-body { display: grid; grid-template-columns: minmax(0, 1fr); }
      .lv-boxes { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; align-content: start; }
      .lv-boxes > .lv-box + .lv-box { border-top: 1px solid var(--border-subtle); }
      /* Away and Home box scores side by side once the game centre is 880px+ wide (owner, 4 Dec); compact cells so
         Player | SC | MIN | PTS | REB | AST | STL | BLK | TO | FG | FT fit for both teams without clipping */
      @container (min-width: 880px) {
        .lv-boxes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .lv-boxes > .lv-box + .lv-box { border-top: none; border-left: 1px solid var(--border-subtle); }
        .lv-boxes .lv-bt th, .lv-boxes .lv-bt td { padding-left: 4px; padding-right: 4px; }
        .lv-boxes .lv-bt .pl { padding-left: 12px; }
        .lv-boxes .lv-bt td.pl .nm { max-width: 128px; }
        .lv-boxes .lv-bt td.pl .sc-avatar { margin-right: 6px; }
      }
      .lv-box { min-width: 0; }
      .lv-box-h { display: flex; align-items: center; gap: 8px; padding: 10px 12px 6px; font-size: 12.5px; font-weight: 600; }
      .lv-box-h img { width: 18px; height: 18px; object-fit: contain; }
      .lv-box-h .dim-text { margin-left: auto; font-family: var(--mono); font-weight: 500; font-size: 11.5px; }
      .lv-box-scroll { overflow-x: auto; overscroll-behavior-x: contain; }
      .lv-bt { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
      .lv-bt th { padding: 5px 6px; font-size: 10.5px; font-weight: 500; color: var(--text-tertiary); text-align: right; white-space: nowrap; border-bottom: 1px solid var(--border-subtle); }
      .lv-bt td { padding: 4px 6px; text-align: right; font-family: var(--mono); color: var(--text-secondary); white-space: nowrap; border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.03); }
      .lv-bt .pl { text-align: left; font-family: var(--sans); padding-left: 12px; }
      .lv-bt td.pl { color: var(--text-primary); font-size: 12.5px; }
      .lv-bt td.pl > * { vertical-align: middle; }
      .lv-bt td.pl .sc-avatar { display: inline-flex; margin-right: 7px; }
      .lv-bt td.pl .nm { display: inline-block; max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
      .lv-bt td.pl .lv-sq { margin-left: 6px; }
      .lv-bt .scv { color: var(--text-primary); font-weight: 700; font-size: 13px; background: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.07); }
      .lv-bt th.scv { color: var(--th-accent-ink, #A5AEFF); font-weight: 600; }
      .lv-bt td.scv.neg { color: var(--neg-soft); }
      .lv-bt .sh { color: var(--text-tertiary); }
      .lv-bt tr[data-lv-player] { cursor: pointer; }
      @media (hover: hover) { .lv-bt tbody tr[data-lv-player]:hover td { background-color: var(--bg-hover); } }
      .lv-bt tr.mine td { background-color: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.08); }
      .lv-bt tr.mine td.pl { }
      .lv-bt tr.dnp td { color: var(--text-tertiary); }
      .lv-bt td.why { text-align: left; font-family: var(--sans); font-size: 11px; }
      .lv-bt td.why .lv-wait { color: var(--text-tertiary); opacity: 0.85; }
      .lv-bt tr:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }

      /* SC feed */
      .lv-feed { border-top: 1px solid var(--border-subtle); min-width: 0; display: flex; flex-direction: column; }
      .lv-feed-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 12px 14px 10px; border-bottom: 1px solid var(--border-subtle); }
      .lv-feed-ctrls { display: flex; align-items: center; gap: 8px; }
      .lv-seg { display: inline-grid; grid-auto-flow: column; gap: 2px; padding: 2px; border-radius: 7px; background: var(--bg-input); border: 1px solid var(--border-subtle); }
      .lv-seg button { height: 24px; min-width: 34px; padding: 0 8px; border: none; border-radius: 5px; background: transparent; color: var(--text-tertiary); font-size: 11.5px; font-weight: 600; cursor: pointer; transition: color 120ms ease, background-color 120ms ease; }
      .lv-seg button.on { background: var(--bg-active); color: var(--text-primary); }
      @media (hover: hover) { .lv-seg button:hover:not(.on) { color: var(--text-secondary); } }
      .lv-chip { height: 28px; padding: 0 10px; border-radius: 999px; border: 1px solid var(--border-default); background: transparent; color: var(--text-secondary); font-size: 11.5px; font-weight: 500; cursor: pointer; white-space: nowrap; transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease; }
      .lv-chip.on { background: var(--accent-soft); border-color: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.5); color: var(--th-accent-ink, #C7CCFF); }
      .lv-seg button:focus-visible, .lv-chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .lv-qdot { display: inline-block; width: 6px; height: 6px; margin-right: 5px; border-radius: 50%; background: var(--neg); vertical-align: 1px; }
      .lv-qhead { position: sticky; top: 0; z-index: 1; padding: 6px 14px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; color: var(--text-secondary); background: var(--th-card, #141419); border-top: 1px solid var(--border-subtle); border-bottom: 1px solid var(--border-subtle); }
      .lv-qlive { margin-left: 6px; padding: 1px 6px; border-radius: 4px; background: var(--neg-bg); color: var(--neg-soft); font-size: 10px; text-transform: uppercase; }
      .lv-follow { display: flex; align-items: center; gap: 7px; padding: 7px 14px; font-size: 11.5px; color: var(--text-tertiary); border-bottom: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.04); }
      .lv-follow i { width: 6px; height: 6px; border-radius: 50%; background: var(--neg); }
      @media (prefers-reduced-motion: no-preference) { .lv-follow i, .lv-qdot { animation: none; /* SC Lab: no looping motion */ } }
      .lv-plays { list-style: none; margin: 0; padding: 0; max-height: 560px; overflow-y: auto; overscroll-behavior: contain; }
      .lv-play { display: grid; grid-template-columns: 40px 26px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 7px 14px; border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.035); }
      .lv-play:first-child { border-top: none; }
      .lv-play[data-lv-player] { cursor: pointer; }
      @media (hover: hover) { .lv-play[data-lv-player]:hover { background: var(--bg-hover); } }
      /* Your players: soft accent wash from the left, ringed photo, points in an accent pill */
      .lv-play.mine { background: linear-gradient(90deg in oklab, rgba(var(--th-indigo-rgb, 110, 123, 242), 0.16), rgba(var(--th-indigo-rgb, 110, 123, 242), 0.03) 60%); }
      .lv-play.main-mine .sc-avatar { box-shadow: 0 0 0 2px var(--th-panel, #0F0F12), 0 0 0 3.5px var(--accent); }
      .lv-play.mine .lv-play-t { color: var(--th-accent-ink, #A5AEFF); }
      .lv-play-t { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); }
      .lv-play-txt { font-size: 12.5px; color: var(--text-primary); line-height: 1.4; text-wrap: pretty; min-width: 0; }
      .lv-play-ev { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; }
      .lv-ev { display: inline-flex; align-items: baseline; gap: 5px; font-family: var(--mono); font-size: 12.5px; font-weight: 700; white-space: nowrap; }
      .lv-ev small { font-family: var(--sans); font-size: 10.5px; font-weight: 500; color: var(--text-tertiary); }
      .lv-ev.pos { color: var(--pos-bright); }
      .lv-ev.neg { color: var(--neg-soft); }
      .lv-ev.mine { padding: 2px 8px 2px 7px; border-radius: 999px; background: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.2); box-shadow: inset 0 0 0 1px rgba(var(--th-indigo-rgb, 110, 123, 242), 0.45); }
      .lv-ev.mine small { color: var(--th-accent-ink, #C7CCFF); font-weight: 600; }
      .lv-pre-cols .lv-prow { grid-template-columns: 22px minmax(0, 1fr) auto; }

      .lv-card { border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--th-panel, #0F0F12); min-width: 0; overflow: hidden; }
      .lv-myteam { container-type: inline-size; }
      .lv-card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 14px; border-bottom: 1px solid var(--border-subtle); }
      .lv-card-title { font-size: 13px; font-weight: 600; color: var(--text-primary); }
      .lv-card-sub { font-size: 11.5px; color: var(--text-tertiary); margin-top: 1px; }

      /* My team summary */
      .lv-sum { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px; background: var(--border-subtle); border-bottom: 1px solid var(--border-subtle); }
      .lv-sum > div { background: var(--th-panel, #0F0F12); padding: 9px 14px; min-width: 0; }
      .lv-sum-l { font-size: 11px; color: var(--text-tertiary); white-space: nowrap; }
      .lv-sum-v { font-family: var(--mono); font-size: 21px; font-weight: 600; color: var(--text-primary); margin-top: 2px; white-space: nowrap; }
      .lv-sum-v small { font-size: 12px; font-weight: 500; margin-left: 6px; }
      .lv-prog { height: 3px; background: rgba(var(--th-ink, 255, 255, 255), 0.06); border-radius: 2px; margin-top: 6px; overflow: hidden; }
      .lv-prog i { display: block; height: 100%; background: var(--accent); border-radius: 2px; transform-origin: left; }
      @media (prefers-reduced-motion: no-preference) { .lv-prog i { transition: transform 400ms var(--ease-out); } }
      /* Compact live H2H matchup bar inside My team (shown when an H2H opponent is set) */
      .lv-h2h { width: 100%; display: flex; align-items: stretch; border-bottom: 1px solid var(--border-subtle); background: rgba(var(--th-ink, 255, 255, 255), 0.02); }
      .lv-h2h-main { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 14px; border: none;
        background: transparent; color: var(--text-primary); font-family: var(--sans); font-size: 12px; cursor: pointer; text-align: left; transition: background-color 100ms ease; }
      @media (hover: hover) { .lv-h2h-main:hover { background: var(--bg-hover); } }
      .lv-h2h-sw { flex-shrink: 0; display: inline-flex; align-items: center; gap: 4px; padding: 0 10px; border: none; border-left: 1px solid var(--border-subtle);
        background: transparent; color: var(--text-tertiary); font-family: var(--mono); font-size: 11px; cursor: pointer; transition: color 100ms ease, background-color 100ms ease; }
      @media (hover: hover) { .lv-h2h-sw:hover { color: var(--text-primary); background: var(--bg-hover); } }
      .lv-h2h-sw:focus-visible, .lv-h2h-main:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
      .lv-h2h-side { display: inline-flex; align-items: baseline; gap: 5px; font-family: var(--mono); white-space: nowrap; }
      .lv-h2h-who { font-family: var(--sans); font-size: 10.5px; font-weight: 600; color: var(--text-tertiary); text-transform: uppercase; letter-spacing: 0.03em; }
      .lv-h2h-side b { font-size: 13.5px; font-weight: 700; color: var(--text-primary); }
      .lv-h2h-side small { font-size: 11px; color: var(--text-tertiary); }
      .lv-h2h-mid { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
      .lv-h2h-pct { font-family: var(--mono); font-size: 11.5px; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: rgba(var(--th-ink, 255, 255, 255), 0.05); white-space: nowrap; }
      .lv-h2h-pct.win { color: var(--pos-bright); background: rgba(var(--th-mint-rgb, 52, 211, 153), 0.1); }
      .lv-h2h-pct.lose { color: var(--neg-soft); background: rgba(var(--th-red-rgb, 248, 113, 113), 0.1); }
      .lv-h2h-pct.even { color: var(--warn-bright); background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.1); }
      .lv-h2h-vs { font-size: 11.5px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .lv-h2h-go { font-size: 11px; color: var(--th-accent-ink, #A5AEFF); font-weight: 500; white-space: nowrap; }

      /* Section bands: Starters (count) and Bench (doesn't count) are told apart by the band, not by fading the players */
      .lv-sec { display: flex; align-items: center; gap: 8px; padding: 6px 14px; margin-top: 0; font-size: 11.5px; font-weight: 600; color: var(--text-primary);
        background: rgba(var(--th-ink, 255, 255, 255), 0.025); border-top: 1px solid var(--border-subtle); }
      .lv-sec b { font-weight: 600; font-variant-numeric: tabular-nums; color: var(--text-tertiary); }
      .lv-sec > span { margin-left: auto; font-weight: 400; color: var(--text-tertiary); white-space: nowrap; }
      .lv-sec.lv-sec-cols { display: grid; grid-template-columns: 36px minmax(0, 1fr) 38px 64px 66px; gap: 0 10px; align-items: center; }
      .lv-sec.lv-sec-cols > span { margin-left: 0; }
      .lv-sec.lv-sec-cols .lv-sec-title { grid-column: 1 / 3; font-weight: 600; color: var(--text-primary); }
      .lv-sec.lv-sec-cols .lv-sec-title b { margin-left: 5px; }
      .lv-sec.lv-sec-cols .lv-sec-g { text-align: right; }
      .lv-sec.lv-sec-cols .lv-sec-now { text-align: center; }
      .lv-sec.lv-sec-cols .lv-sec-t { text-align: right; padding-right: 4px; }
      @container (max-width: 519px) {
        .lv-sec.lv-sec-cols { grid-template-columns: 36px minmax(0, 1fr) 38px 60px 62px; gap: 0 8px; }
      }
      .lv-sec.bench { margin-top: 4px; }
      .lv-row.bench .lv-pts b { color: var(--text-secondary); }
      /* [photo][name + status][game pips][THIS GAME][total]. Owner, 3 Dec: no pace bar; the pips column is exactly 4 pips
         wide (4 x 7 + 3 x 3 = 37px) and hugs THIS GAME. Narrow cards (< 520px) keep the same columns, a little tighter. */
      .lv-row { width: 100%; display: grid; grid-template-columns: 36px minmax(0, 1fr) 38px 64px 66px; gap: 0 10px; align-items: center; padding: 7px 14px;
        border: none; border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.035); background: transparent; color: var(--text-primary); text-align: left; cursor: pointer;
        transition: background-color 100ms ease; }
      @container (max-width: 519px) {
        .lv-row { grid-template-columns: 36px minmax(0, 1fr) 38px 60px 62px; gap: 4px 8px; }
        .lv-row .lv-stats-sep { display: none; }
        .lv-row .lv-stats { flex-basis: 100%; }
      }
      @media (hover: hover) { .lv-row:hover { background: var(--bg-hover); } }
      .lv-row.dropped .lv-pts b { opacity: 0.55; }
      /* In tonight's game: on the floor = green edge (below); on the bench = calm neutral edge. Red is only for OUT. */
      .lv-row.is-live { background: rgba(var(--th-ink, 255, 255, 255), 0.018); }
      .lv-row.is-out { }
      .lv-av { display: flex; align-self: center; }
      .lv-main { min-width: 0; }
      .lv-line { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 6px; font-size: 11.5px; color: var(--text-secondary); margin-top: 2px; line-height: 1.3; }
      .lv-line-t { white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; }
      .lv-stats { font-size: 11.5px; color: var(--text-secondary); white-space: normal; line-height: 1.3; }
      .lv-stats-sep { color: var(--text-tertiary); margin-right: 4px; }
      /* Game pips: one square per game this round, right-aligned against THIS GAME */
      .lv-pcol { display: flex; flex-direction: row; justify-content: flex-end; align-self: center; min-width: 0; }
      .lv-pcol .lv-pips { justify-content: flex-end; }
      /* THIS GAME sits in its own fixed column, so the pills line up row under row */
      .lv-gcol { display: flex; justify-content: center; }
      .lv-name { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; line-height: 1.25; min-width: 0; }
      .lv-name > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .lv-pill { font-size: 9.5px; font-weight: 700; padding: 1px 5px; border-radius: 4px; white-space: nowrap; letter-spacing: 0.02em; }
      .lv-pill.c { background: var(--accent); color: #fff; }
      .lv-pill.vc { background: var(--accent-soft); color: var(--th-accent-ink, #A5AEFF); }
      .lv-pill.drop { background: rgba(var(--th-ink, 255, 255, 255), 0.06); color: var(--text-tertiary); font-weight: 500; }
      .lv-pill.out { background: rgba(var(--th-red-rgb, 248, 113, 113), 0.16); color: var(--th-neg-ink, #FCA5A5); box-shadow: none; border: 1px solid rgba(var(--th-red-rgb, 248, 113, 113), 0.36); padding: 0 5px; line-height: 15px; letter-spacing: 0.04em; }
      .lv-pill.q { background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.12); color: var(--warn-bright); box-shadow: inset 0 0 0 1px rgba(var(--th-gold-rgb, 255, 196, 0), 0.28); }
      .lv-pill.prob { background: rgba(var(--th-ink, 255, 255, 255), 0.06); color: var(--text-secondary); }
      .lv-line .live { color: var(--text-secondary); font-family: var(--mono); font-weight: 500; font-variant-numeric: tabular-nums; }
      .lv-pips { display: flex; gap: 3px; }
      .lv-pip { width: 7px; height: 7px; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.1); }
      .lv-pip.done { background: var(--text-secondary); }
      .lv-pip.dnp { background: transparent; box-shadow: inset 0 0 0 1px var(--text-tertiary); }
      /* the game on now follows his status: green on the floor, light grey on the bench / waiting, red only when he's out */
      .lv-pip.now { background: var(--th-text-hi2, #C9CCD3); }
      .lv-pip.now.oc { background: var(--pos-bright); }
      .lv-pip.now.out { background: var(--neg-soft); }
      .lv-pts { text-align: right; font-family: var(--mono); white-space: nowrap; border-radius: 6px; padding: 0 4px; line-height: 1.2; }
      .lv-pts b { display: block; font-size: 16px; font-weight: 600; }
      .lv-pts small { display: block; font-size: 12.5px; font-weight: 600; margin-top: 1px; letter-spacing: -0.01em; color: var(--text-secondary); }
      .lv-pts .vsx { font-size: 10.5px; }
      .lv-pts.cap b { color: var(--warn-bright); }
      /* Status chips + THIS GAME tiles: one look for Live, My Squad and H2H (owner-approved 3 Dec). Global classes,
         defined here once because live.js is what supplies the live data they show.
         ● On court | Q4 6:12  (soft green, pulsing dot, white clock)   ○ Bench | Q4 1:39  (calm grey, hollow dot)
         OUT (stronger red pill) + a quiet grey clock.  THIS GAME tile: green on the floor, neutral grey on the bench. */
      .sc-chip { display: inline-flex; align-items: center; gap: 6px; height: 20px; padding: 0 7px; border-radius: 5px; font: 600 11.5px/1 var(--sans); white-space: nowrap; box-sizing: border-box; flex-shrink: 0; vertical-align: middle; }
      .sc-chip .dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex-shrink: 0; }
      .sc-chip .ck { font: 500 11.5px/1 var(--mono); font-variant-numeric: tabular-nums; padding-left: 6px; margin-left: 1px; border-left: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.1); height: 11px; display: inline-flex; align-items: center; }
      .sc-chip.on { color: var(--pos-bright); background: rgba(var(--th-mint-rgb, 34, 197, 139), 0.09); border: 1px solid rgba(var(--th-mint-rgb, 52, 211, 153), 0.22); }
      .sc-chip.on .dot { box-shadow: 0 0 0 3px rgba(var(--th-mint-rgb, 52, 211, 153), 0.14); }
      .sc-chip.on .ck { color: var(--text-primary); border-left-color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.22); }
      .sc-chip.bn { color: var(--text-secondary); background: rgba(var(--th-ink, 255, 255, 255), 0.04); border: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.09); }
      .sc-chip.bn .dot { background: transparent; box-shadow: inset 0 0 0 1.5px currentColor; }
      .sc-chip.bn .ck { color: var(--th-text-hi, #E4E6EC); }
      .sc-outp { display: inline-flex; align-items: center; height: 17px; padding: 0 5px; border-radius: 4px; box-sizing: border-box; flex-shrink: 0; background: rgba(var(--th-red-rgb, 248, 113, 113), 0.16); border: 1px solid rgba(var(--th-red-rgb, 248, 113, 113), 0.36); color: var(--th-neg-ink, #FCA5A5); font: 700 10px/1 var(--sans); letter-spacing: 0.04em; }
      .sc-ock { font: 500 11.5px/1 var(--mono); font-variant-numeric: tabular-nums; color: var(--text-secondary); white-space: nowrap; }
      .sc-tile { display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-width: 50px; padding: 4px 6px 3px; border-radius: 6px; box-sizing: border-box; line-height: 1; }
      .sc-tile b { font: 600 14px/1 var(--mono); font-variant-numeric: tabular-nums; }
      .sc-tile small { font: 600 8.5px/1 var(--sans); letter-spacing: 0.05em; text-transform: uppercase; white-space: nowrap; }
      .sc-tile small.sc-clk { display: inline-flex; align-items: center; gap: 4px; font: 400 11px/1 var(--num, var(--mono)); letter-spacing: 0; text-transform: none; margin-top: 2px; }
      .sc-tile .sc-dot { width: 5px; height: 5px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
      .sc-tile.on .sc-dot { background: var(--pos-bright); }
      .sc-tile.bn .sc-dot { background: transparent; box-shadow: inset 0 0 0 1.25px currentColor; }
      .sc-tile.on { background: rgba(var(--th-mint-rgb, 52, 211, 153), 0.07); border: 1px solid rgba(var(--th-mint-rgb, 52, 211, 153), 0.18); }
      .sc-tile.on b { color: var(--pos-bright); } .sc-tile.on small { color: rgba(var(--th-mint-rgb, 110, 231, 183), 0.62); }
      .sc-tile.bn { background: rgba(var(--th-ink, 255, 255, 255), 0.035); border: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.08); }
      .sc-tile.bn b { color: var(--th-text-hi, #E4E6EC); } .sc-tile.bn small { color: var(--text-tertiary); }
      @media (prefers-reduced-motion: no-preference) { .sc-chip.on .dot { animation: none; /* SC Lab: no looping motion */ } }
      @keyframes scChipPulse { 0%, 100% { box-shadow: 0 0 0 3px rgba(var(--th-mint-rgb, 52, 211, 153), 0.14); } 50% { box-shadow: 0 0 0 4px rgba(var(--th-mint-rgb, 52, 211, 153), 0.04); } }
      .lv-oc-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--pos-bright); display: inline-block; flex-shrink: 0; }
      .lv-row.is-oncourt { background: rgba(var(--th-mint-rgb, 52, 211, 153), 0.05); }
      .lv-nowcount { display: inline-flex; align-items: center; gap: 6px; color: var(--pos-bright); white-space: nowrap; }
      .lv-bt td.pl .lv-oc-dot { margin-left: 6px; vertical-align: 1px; }
      .lv-bt tr.oc td.pl { }
      @media (prefers-reduced-motion: no-preference) { .lv-oc-dot.pulse { animation: none; /* SC Lab: no looping motion */ } }

      /* Game view: two compact team columns */
      .lv-gv-score { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid var(--border-subtle); }
      .lv-gv-team { display: flex; align-items: center; gap: 8px; min-width: 0; }
      .lv-gv-team.r { justify-content: flex-end; text-align: right; }
      .lv-gv-team img { width: 26px; height: 26px; object-fit: contain; }
      .lv-gv-team b { font-family: var(--mono); font-size: 22px; font-weight: 600; }
      .lv-gv-team span { font-size: 12px; color: var(--text-secondary); }
      .lv-gv-mid { font-size: 11px; color: var(--text-tertiary); text-align: center; white-space: nowrap; display: flex; flex-direction: column; align-items: center; gap: 3px; }
      .lv-gv-mid .live { color: var(--neg-soft); font-weight: 600; display: inline-flex; align-items: center; gap: 5px; }
      .lv-gv-cols { display: grid; grid-template-columns: 1fr 1fr; }
      .lv-gv-cols > div + div { border-left: 1px solid var(--border-subtle); }
      .lv-gv-h { display: flex; justify-content: space-between; padding: 8px 12px 4px; font-size: 10.5px; color: var(--text-tertiary); }
      .lv-prow { width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 5px 12px; border: none;
        background: transparent; color: var(--text-primary); text-align: left; cursor: pointer; font-size: 12.5px; transition: background-color 100ms ease; }
      @media (hover: hover) { .lv-prow:hover { background: var(--bg-hover); } }
      .lv-prow .nm { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 6px; min-width: 0; }
      .lv-prow .nm span:first-child { overflow: hidden; text-overflow: ellipsis; }
      .lv-prow .min { font-family: var(--mono); font-size: 10.5px; color: var(--text-tertiary); margin-right: 6px; }
      .lv-prow .v { font-family: var(--mono); font-weight: 600; }
      .lv-prow.mine { background: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.08); }
      .lv-prow.dnp { color: var(--text-tertiary); }
      .lv-prow.dnp .v { font-weight: 400; }
      .lv-sq { font-size: 9.5px; font-weight: 700; color: var(--th-accent-ink, #A5AEFF); }
      .lv-pre { padding: 14px; font-size: 12px; color: var(--text-tertiary); line-height: 1.5; }

      /* Top scorers */
      .lv-top { counter-reset: lvtop; }
      .lv-top .lv-prow { grid-template-columns: 18px 26px minmax(0, 1fr) auto; padding: 6px 12px; }
      .lv-rank { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); }

      .lv-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: 11.5px; color: var(--text-tertiary); line-height: 1.5; }
      .lv-foot p { margin: 0; max-width: 72ch; text-wrap: pretty; }
      .lv-btn { height: 28px; padding: 0 11px; border-radius: 6px; border: 1px solid var(--border-default); background: transparent; color: var(--text-secondary);
        font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap; transition: color 120ms ease, background-color 120ms ease, transform 160ms var(--ease-press); }
      .lv-btn:active { transform: scale(0.97); }
      @media (hover: hover) { .lv-btn:hover { color: var(--text-primary); background: var(--bg-hover); } }
      .lv-empty { padding: 16px 14px; font-size: 12.5px; color: var(--text-secondary); line-height: 1.5; }
      .lv-empty .lv-btn { margin-top: 10px; }
      .lv-err { padding: 10px 12px; border-radius: 8px; background: var(--warn-bg); color: var(--warn-bright); font-size: 12px; }

      @media (max-width: 760px) {
        .lv { padding: 10px 12px 24px; gap: 12px; }
        .lv-strip { margin: 0 -12px; padding: 0 12px 4px; scroll-padding: 0 12px; scrollbar-width: none; }
        .lv-strip::-webkit-scrollbar { display: none; }
        .lv-game { width: 136px; }
        .lv-sum-v { font-size: 18px; }
        .lv-sum > div { padding: 10px 10px; }
        .lv-row { grid-template-columns: 30px minmax(0, 1fr) 46px 60px; gap: 4px 8px; padding: 8px 12px; }
        .lv-row .lv-pcol { display: none; }
        .lv-row .lv-av .sc-avatar { width: 30px !important; height: 30px !important; }
        .lv-row .lv-stats-sep { display: none; }
        .lv-row .lv-stats { flex-basis: 100%; }
        .lv-h2h-main { padding: 7px 12px; gap: 6px; font-size: 11.5px; }
        .lv-h2h-sw { min-height: 36px; }
        .lv-h2h-vs, .lv-h2h-side small { display: none; }
        .lv-gcol .sc-tile { min-width: 0; width: 46px; padding: 3px 3px 2px; }
        .lv-gcol .sc-tile b { font-size: 13px; }
        .lv-gcol .sc-tile small { font-size: 7.5px; letter-spacing: 0.02em; }
        .lv-line .sc-chip { height: 19px; padding: 0 6px; gap: 5px; font-size: 11px; }
        .lv-line .sc-chip .ck { font-size: 11px; padding-left: 5px; }
        .lv-name { font-size: 13px; gap: 4px; }
        .lv-pill { padding: 1px 4px; font-size: 9.5px; }
        .lv-prow { padding: 5px 10px; font-size: 12px; }
        .lv-prow .min { display: none; }
        .lv-gv-team b { font-size: 18px; }
        .lv-play { grid-template-columns: 34px 22px minmax(0, 1fr) auto; gap: 8px; padding: 7px 12px; }
        .lv-play-txt { font-size: 12px; }
        .lv-ev small { display: none; }
        .lv-feed-head { padding: 10px 12px; }
      }
    `;
    document.head.appendChild(style);
  }

  /* ---------- Scoring and data ---------- */

  const madeAtt = (s) => { const m = String(s || "0-0").split("-"); return [Number(m[0]) || 0, Number(m[1]) || 0]; };

  // What to say for a player with no stats. ESPN fills in "DNP · Coach's decision" for every bench player
  // from tip-off, so mid-game that only means he hasn't come on yet. Real absences (injury, illness,
  // suspension, not with team, rest) are known before the game, so those keep their reason.
  const ABSENT_RE = /injur|illness|sick|suspen|not with team|personal|rest|health|protocol|g league|two-way|inactive/i;
  function notPlayedText(r, gameState) {
    if (gameState === "post") return `DNP${r.reason ? ` ${esc(r.reason)}` : ""}`;
    if (r.reason && ABSENT_RE.test(r.reason)) return `Out ${esc(r.reason)}`;
    if (!r.espnDnp) return `<span class="lv-wait">No stats yet</span>`; // checked in, under a minute played
    return `<span class="lv-wait">Yet to check in</span>`;
  }

  // One ESPN box-score team group -> compact rows
  function parseSummary(summary) {
    const rows = [];
    ((summary && summary.boxscore && summary.boxscore.players) || []).forEach((team) => {
      const abbr = teamCode((team.team || {}).abbreviation || "");
      (team.statistics || []).forEach((grp) => {
        const labels = (grp.labels || grp.names || []).map((l) => String(l).toUpperCase());
        (grp.athletes || []).forEach((a) => {
          const ath = a.athlete || {};
          const stats = a.stats || [];
          const rec = {};
          labels.forEach((l, i) => { rec[l] = stats[i]; });
          const n = (k) => { const v = parseInt(rec[k], 10); return Number.isNaN(v) ? 0 : v; };
          const [fgm, fga] = madeAtt(rec.FG);
          const [ftm, fta] = madeAtt(rec.FT);
          // ESPN flags real no-shows with didNotPlay. An all-zero line only counts as "didn't play" for a bench
          // player ESPN doesn't list as active: at tip-off the starters are on court with nothing yet.
          const zeroLine = n("MIN") === 0 && fga === 0 && fta === 0 && n("PTS") === 0 && n("REB") === 0 && n("AST") === 0 && n("STL") === 0 && n("BLK") === 0 && n("TO") === 0;
          const dnp = !!a.didNotPlay || !stats.length || (zeroLine && !a.starter && !a.active);
          const s = { pts: n("PTS"), reb: n("REB"), ast: n("AST"), stl: n("STL"), blk: n("BLK"), to: n("TO") };
          const sc = s.pts + s.reb + s.ast + 2 * s.stl + 2 * s.blk - s.to - (fga - fgm) - (fta - ftm);
          rows.push({ id: String(ath.id || ""), name: ath.displayName || ath.shortName || "", short: ath.shortName || ath.displayName || "",
            team: abbr, min: n("MIN"), dnp, espnDnp: !!a.didNotPlay, sc: dnp ? 0 : sc, ...s, reason: a.reason || "",
            fg: `${fgm}-${fga}`, ft: `${ftm}-${fta}`, tp: String(rec["3PT"] || "0-0"), pf: n("PF"), starter: !!a.starter,
            // ESPN's "active" = on the floor right now (always exactly 5 per team during a game; checked 28 Nov)
            onCourt: !!a.active && !a.didNotPlay });
        });
      });
    });
    return rows;
  }

  // Play-by-play -> SuperCoach points per player. Same scoring as the box score (checked: 227 of 227
  // players matched across two nights): made shot +pts (+1 assist), missed shot -1 (end-of-quarter heaves
  // don't count as attempts), block +2, rebound +1, turnover -1 (steal +2). Fouls score nothing.
  function parsePlays(summary) {
    const out = [];
    ((summary && summary.plays) || []).forEach((p) => {
      const t = String((p.type && p.type.text) || "").toLowerCase();
      const txt = String(p.text || "");
      const low = txt.toLowerCase();
      const sd = String(p.shortDescription || "").toLowerCase();
      const a = (p.participants || []).map((x) => String((x.athlete && x.athlete.id) || ""));
      const ev = [];
      if (p.shootingPlay) {
        const ft = t.startsWith("free throw");
        if (p.scoringPlay) { ev.push({ id: a[0], v: Number(p.scoreValue) || 0 }); if (!ft && a[1]) ev.push({ id: a[1], v: 1, ast: true }); }
        else { if (!t.includes("heave")) ev.push({ id: a[0], v: -1 }); if (!ft && a[1] && low.includes("block")) ev.push({ id: a[1], v: 2 }); }
      } else if (t.includes("rebound")) { if (a[0]) ev.push({ id: a[0], v: 1 }); }
      else if (t.includes("turnover") || sd === "turnover" || t.includes("traveling")) {
        if (a[0]) ev.push({ id: a[0], v: -1 });
        if (a[1] && low.includes("steal")) ev.push({ id: a[1], v: 2 });
      }
      const real = ev.filter((e) => e.id && e.v);
      if (!real.length) return;
      out.push({ q: (p.period && p.period.number) || 0, clock: (p.clock && p.clock.displayValue) || "", text: txt.replace(/\s+/g, " ").trim(), ev: real, seq: Number(p.sequenceNumber) || 0 });
    });
    return out;
  }

  async function getJson(url, timeoutMs = 12000) {
    const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, ac ? { cache: "no-store", signal: ac.signal } : { cache: "no-store" });
      if (!res.ok) throw new Error(`ESPN ${res.status}`);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function loadFixtures() {
    // The Live view always follows the live round, even when another round's snapshot is on screen
    try {
      const url = (typeof DATA_URL !== "undefined") ? DATA_URL : "supercoach_data.json";
      const data = await getJson(`${url}?cb=${Date.now()}`);
      live.round = Number(data.round) || null;
      live.fixtures = ((data.fixtures || {})[String(data.round)] || []).map((g) => ({ ...g, ms: new Date(g.t).getTime() }));
    } catch (err) {
      live.fixtures = [];
    }
  }

  const ymd = (ms) => {
    // ESPN's scoreboard dates are US Eastern; step back 5 h from UTC so evening tips land on the right day
    const d = new Date(ms - 5 * 3600000);
    return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  };

  async function refreshBoard() {
    if (!live.fixtures.length) return;
    // ESPN only takes one date per request: ask for each round day, and skip days whose games are all final
    const days = [...new Set(live.fixtures.map((f) => ymd(f.ms)))];
    live.days = live.days || {};
    await Promise.allSettled(days.map(async (d) => {
      const prev = live.days[d];
      if (prev && prev.length && prev.every((ev) => ((ev.competitions || [])[0] || {}).status?.type?.completed)) return;
      const board = await getJson(`${ESPN}/scoreboard?dates=${d}`);
      live.days[d] = board.events || [];
    }));
    const raw = days.flatMap((d) => live.days[d] || []);
    const events = raw.map((ev) => {
      const comp = (ev.competitions || [])[0] || {};
      const st = (comp.status || ev.status || {});
      const by = {};
      (comp.competitors || []).forEach((c) => { by[c.homeAway] = c; });
      const code = (c) => teamCode(((c || {}).team || {}).abbreviation || "");
      return {
        id: ev.id, ms: new Date(ev.date).getTime(),
        home: code(by.home), away: code(by.away),
        homeScore: by.home ? Number(by.home.score) : null, awayScore: by.away ? Number(by.away.score) : null,
        homeLogo: by.home && by.home.team ? by.home.team.logo : "", awayLogo: by.away && by.away.team ? by.away.team.logo : "",
        state: (st.type || {}).state || "pre", detail: (st.type || {}).shortDetail || "", period: st.period || 0, clock: st.displayClock || "",
        completed: !!(st.type || {}).completed,
      };
    });
    live.games = live.fixtures.map((f, i) => {
      const teams = new Set([f.home, f.away]);
      const ev = events.find((e) => Math.abs(e.ms - f.ms) < 4 * 3600000 && teams.has(e.home) && teams.has(e.away));
      return { key: ev ? ev.id : `f${i}`, eventId: ev ? ev.id : null, t: f.t, ms: f.ms, home: f.home, away: f.away,
        state: ev ? ev.state : "pre", detail: ev ? ev.detail : "", period: ev ? ev.period : 0, clock: ev ? ev.clock : "",
        homeScore: ev ? ev.homeScore : null, awayScore: ev ? ev.awayScore : null, homeLogo: ev ? ev.homeLogo : "", awayLogo: ev ? ev.awayLogo : "",
        completed: ev ? ev.completed : false };
    });
  }

  async function refreshBoxes(onlyLive) {
    const want = live.games.filter((g) => g.eventId && g.state !== "pre" && (!onlyLive || g.state === "in"));
    const todo = want.filter((g) => !(g.completed && live.cache[g.eventId]));
    want.forEach((g) => { if (g.completed && live.cache[g.eventId]) live.box[g.eventId] = live.cache[g.eventId]; });
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const g = todo[i++];
        try {
          const summary = await getJson(`${ESPN}/summary?event=${g.eventId}`);
          const rows = parseSummary(summary);
          live.plays[g.eventId] = parsePlays(summary);
          if (rows.length) {
            live.box[g.eventId] = rows;
            if (g.completed) live.cache[g.eventId] = rows;
          }
        } catch (err) { /* keep the last good copy */ }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    // Keep only this round's finished games in the cache
    const keep = {};
    live.games.forEach((g) => { if (g.eventId && live.cache[g.eventId]) keep[g.eventId] = live.cache[g.eventId]; });
    live.cache = keep;
    store.save(keep);
  }

  async function refreshAll(boxesOnlyLive) {
    if (live.loading) return;
    live.loading = true;
    try {
      if (!live.fixtures.length) await loadFixtures();
      await refreshBoard();
      await refreshBoxes(boxesOnlyLive);
      live.lastFetch = Date.now();
      live.error = null;
    } catch (err) {
      live.error = "Couldn't reach ESPN's live scores. Retrying shortly.";
    }
    live.loading = false;
    schedule();
    updateNav();
    if (isOpen()) render();
    // Let the rest of the site (player profile) pick up new live scores
    document.dispatchEvent(new CustomEvent("schoops:live"));
  }

  // Poll only while it helps: fast while games are live, slow (or until the next tip-off) otherwise
  function schedule() {
    clearTimeout(live.timers.board);
    clearTimeout(live.timers.box);
    if (document.hidden) return;
    const now = Date.now();
    const anyLive = live.games.some((g) => g.state === "in");
    const nextTip = live.games.filter((g) => g.state === "pre" && g.ms > now - 3600000).map((g) => g.ms).sort((a, b) => a - b)[0];
    let wait = POLL_IDLE_MS;
    if (anyLive || (nextTip && nextTip - now < 15 * 60000)) wait = POLL_BOARD_MS;
    else if (nextTip) wait = Math.min(POLL_IDLE_MS * 3, Math.max(POLL_BOARD_MS, nextTip - now - 5 * 60000));
    if (live.error) wait = POLL_BOARD_MS;
    live.timers.board = setTimeout(() => refreshAll(false), wait);
    if (anyLive && isOpen()) {
      live.timers.box = setTimeout(async () => {
        await refreshBoxes(true);
        live.lastFetch = Date.now();
        if (isOpen()) render();
        document.dispatchEvent(new CustomEvent("schoops:live"));
        schedule();
      }, POLL_LIVE_MS);
    }
  }

  /* ---------- Joining ESPN players to SuperCoach players ---------- */

  const NAME_ALIASES = {
    alexandresarr: "alexsarr",
    christophercenac: "chriscenac",
    ejharkless: "elijahharkless",
    gregoryjackson: "ggjackson",
    hansenyang: "yanghansen",
  };
  const normName = (s) => {
    const k = String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
      .replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, "");
    return NAME_ALIASES[k] || k;
  };

  function playerIndex(state, listOverride) {
    const byEspn = {}, byName = {};
    const list = listOverride || (Object.keys(state.computedById || {}).length ? Object.values(state.computedById) : (state.players || []));
    list.forEach((p) => {
      const m = /\/full\/(\d+)\.png/.exec(p.photo || "");
      if (m) byEspn[m[1]] = p;
      byName[`${normName(p.name)}|${p.team}`] = p;
      if (!byName[normName(p.name)]) byName[normName(p.name)] = p;
    });
    return (row) => byEspn[row.id] || byName[`${normName(row.name)}|${row.team}`] || byName[normName(row.name)] || null;
  }

  // Everything the views need, built from the latest box scores
  function compute(state, listOverride) {
    const find = playerIndex(state, listOverride);
    const byId = listOverride ? Object.fromEntries(listOverride.map((p) => [p.id, p])) : (state.computedById || {});
    const perPlayer = {};   // SC id -> {sc, played, lines: [{game, row}]}
    const perEvent = {};    // eventId -> rows with .p (SC player or null)
    live.games.forEach((g) => {
      const rows = g.eventId ? live.box[g.eventId] : null;
      if (!rows) return;
      perEvent[g.eventId] = rows.map((r) => {
        const p = find(r);
        if (p) {
          const e = perPlayer[p.id] || (perPlayer[p.id] = { sc: 0, played: 0, lines: [] });
          e.lines.push({ game: g, row: r });
          if (!r.dnp) { e.sc += r.sc; e.played += 1; }
        }
        return { ...r, p };
      });
    });
    // Finished games: use SuperCoach's official total once our data sync has caught up with them,
    // plus our live score for any game in progress. "Caught up" means the same number of finished games
    // AND the data was saved after his last finished game was over. SuperCoach's feed updates during games,
    // so a sync that runs mid-game saves half-game scores with a matching game count (25 Nov: Lendeborg 15
    // of 23, Wembanyama, Cissoko, Acuff). Until a later sync, those games keep the ESPN box-score total.
    // When SuperCoach was last READ (ESPN-only refreshes move lastUpdated but not scUpdated)
    // or when the ESPN-only refresh last filled this round's scores from NBA.com's box scores (state.scoresUpdated)
    const scSavedMs = Date.parse(state.scUpdated || state.lastUpdated || "") || 0;
    const globalScoresMs = Date.parse(state.scoresUpdated || "") || 0;
    Object.entries(perPlayer).forEach(([id, e]) => {
      const p = byId[id];
      if (!p || !p.scRoundGames) return;
      const done = e.lines.filter((l) => l.game.state === "post" && !l.row.dnp);
      const inPlay = e.lines.filter((l) => l.game.state !== "post" && !l.row.dnp);
      const lastTip = Math.max(0, ...done.map((l) => l.game.ms || 0));
      const playerSavedMs = p.scoreUpdatedAt ? (Date.parse(p.scoreUpdatedAt) || 0) : (p.scoreSrc && p.scoreSrc !== "sc" ? globalScoresMs : 0);
      const savedMs = Math.max(scSavedMs, playerSavedMs);
      const savedAfterFinal = savedMs > 0 && lastTip > 0 && savedMs >= lastTip + OFFICIAL_AFTER_TIP_MS;
      if (done.length && p.scRoundGames === done.length && savedAfterFinal) {
        e.ourSc = e.sc;
        e.sc = p.scRoundPoints + inPlay.reduce((s, l) => s + l.row.sc, 0);
        e.played = Math.max(e.played, p.scRoundGames + inPlay.length);
        e.official = true;
      }
    });
    return { perPlayer, perEvent };
  }

  const teamGames = (team) => live.games.filter((g) => g.home === team || g.away === team);

  function rawPlayerStatus(p, perPlayer) {
    const tg = teamGames(p.team);
    const e = perPlayer[p.id] || { sc: 0, played: 0, lines: [] };
    const now = tg.find((g) => g.state === "in") || null;
    const leftGames = tg.filter((g) => g.state === "pre");
    const done = tg.filter((g) => g.state === "post").length;
    const nowLine = now ? e.lines.find((l) => l.game.key === now.key) : null;
    // While a game is in progress, only ESPN's real didNotPlay flag counts as DNP: bench players waiting to sub in
    // have an all-zero line and shouldn't lose their game from projections/prices until the game ends.
    const liveDnp = !!(nowLine && nowLine.row.espnDnp);
    const inGame = !!(nowLine && !nowLine.row.dnp);
    // Period 0 (pre-tip delay) clamps to 0 elapsed; OT (period > 4) has 0 regulation time left so don't add full-game ppg
    const elapsed = now ? (now.period > 4 ? 48 : Math.max(0, Math.min(48, (Math.max(1, now.period || 1) - 1) * 12 + (12 - clockMins(now.clock))))) : 0;
    const pips = tg.map((g) => {
      const l = e.lines.find((x) => x.game.key === g.key);
      if (g.state === "in") return "now";
      if (g.state === "post") return l && !l.row.dnp ? "done" : "dnp";
      return "";
    });
    // This game's score, and whether he's on the floor right now (not shown during breaks: nobody is "on" then)
    const liveRow = now && nowLine && !nowLine.row.dnp ? nowLine.row : null;
    const gameSc = liveRow ? liveRow.sc : null;
    const absentReason = nowLine && nowLine.row.espnDnp && nowLine.row.reason && ABSENT_RE.test(nowLine.row.reason) ? nowLine.row.reason : "";
    const offOutTonight = /^out$/i.test(String(p.injuryOfficial || "")) && !!p.injuryOfficialGame && !!now;
    const liveOut = !!absentReason || (!!now && !inGame && (offOutTonight || (/^(out|susp)/i.test(String(p.injuryStatus || "")) && Number(p.expGames ?? 1) === 0)));
    const onCourt = !!(now && nowLine && nowLine.row.onCourt && !atBreak(now));
    return {
      sc: e.sc, official: !!e.official, played: e.played, total: tg.length, done,
      left: leftGames.length, leftGames, preTips: leftGames.map((g) => g.ms),
      now, nowLine, next: leftGames[0] || null, liveDnp, liveOut, absentReason, hasNowRow: !!nowLine, inGame, elapsed,
      pips, lines: e.lines, gameSc, onCourt, onBench: !!(now && !atBreak(now) && !onCourt && !liveOut)
    };
  }

  function playerStatus(p, perPlayer) {
    const raw = rawPlayerStatus(p, perPlayer);
    const rf = window.SCHOOPS && window.SCHOOPS.roundFinish ? window.SCHOOPS.roundFinish(p, raw) : null;
    const finish = rf ? rf.proj : Math.round(raw.sc);
    return { ...raw, finish, roundFinish: rf };
  }

  // Under a minute ESPN shows tenths ("6.4 - 1st Qtr"): show it as a clock, "Q1 0:06"
  const clockOf = (c) => (/^\d+(?:\.\d+)?$/.test(c) ? `0:${String(Math.floor(Number(c))).padStart(2, "0")}` : c);
  const shortClock = (d) => {
    const t = String(d || "");
    let m = /^([\d:.]+)\s*-\s*(\d)(?:st|nd|rd|th)\b/i.exec(t);
    if (m) return `Q${m[2]} ${clockOf(m[1])}`;
    m = /^([\d:.]+)\s*-\s*(\d*)\s*OT\b/i.exec(t);
    if (m) return `OT${m[2] || ""} ${clockOf(m[1])}`;
    m = /^end of (\d)(?:st|nd|rd|th)/i.exec(t);
    if (m) return `End Q${m[1]}`;
    return t;
  };
  const atBreak = (g) => /halftime|end of|end \d|delay/i.test(String((g && g.detail) || ""));
  // The shared status chip (Live, My Squad, H2H): s = { onCourt, onBench } and the ESPN status text for the clock.
  // Neither on court nor on the bench (a break, or out) = just the quiet clock.
  function statusChip(s, detail) {
    const e = window.SCHOOPS.escapeHtml;
    const clk = shortClock(detail);
    if (s.onCourt) return `<span class="sc-chip on" title="${e(`On the floor right now ${detail}`)}"><i class="dot"></i><span class="lb">On court</span><span class="ck">${e(clk)}</span></span>`;
    if (s.onBench) return `<span class="sc-chip bn" title="${e(`In tonight's game, on the bench right now ${detail}`)}"><i class="dot"></i><span class="lb">Bench</span><span class="ck">${e(clk)}</span></span>`;
    return clk ? `<span class="sc-ock" title="${e(detail)}">${e(clk)}</span>` : "";
  }
  // A game pip: the one on now is green on the floor, light grey on the bench / waiting, red only when he's out tonight
  const pipCls = (c, s) => (c === "now" ? `now ${s.onCourt ? "oc" : s.liveOut ? "out" : ""}` : c);

  function clockMins(c) {
    const m = /^(\d+):(\d+)/.exec(String(c || ""));
    return m ? Number(m[1]) + Number(m[2]) / 60 : 0;
  }

  /* ---------- Formatting ---------- */

  const dayFmt = (ms) => new Date(ms).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const timeFmt = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const shortName = (n) => { const parts = String(n).split(" "); return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(" ")}` : n; };
  const statLine = (r) => {
    const bits = [`${r.pts} pts`, `${r.reb} reb`, `${r.ast} ast`];
    if (r.stl) bits.push(`${r.stl} stl`);
    if (r.blk) bits.push(`${r.blk} blk`);
    if (r.to) bits.push(`${r.to} to`);
    return bits.join(" ");
  };
  const gameStatus = (g) => {
    if (g.state === "in") return `<span class="live"><span class="lv-dot pulse"></span>${esc(g.detail || "Live")}</span>`;
    if (g.state === "post") return esc(g.detail || "Final");
    return esc(timeFmt(g.ms));
  };
  const esc = (s) => window.SCHOOPS.escapeHtml(String(s ?? ""));
  // Hover box: bold heading, label/value rows, optional grey note. Returned already escaped for a data-tip attribute.
  const tipBox = (head, rows, note) => esc(`<div class="tip-h">${esc(head)}</div>${rows.filter(Boolean).map(([l, v, cls]) => `<div class="tip-row"><span>${esc(l)}</span><b class="${cls || ""}">${esc(v)}</b></div>`).join("")}${note ? `<div class="tip-dim" style="margin-top:4px">${esc(note)}</div>` : ""}`);

  /* ---------- Views ---------- */

  function lineup(state, squad, perPlayer) {
    const solver = window.SCHOOPS_SOLVER;
    if (!solver || !squad.length) return null;
    const byId = {};
    squad.forEach((p) => { byId[p.id] = p; });
    let slots = (state.court && state.court.slots) || {};
    let cap = state.court && state.court.captainId, vc = state.court && state.court.viceCaptainId;
    const filled = solver.STARTER_SLOTS.filter((s) => slots[s.key] && byId[slots[s.key]]).length;
    if (filled < 5) { const sol = solver.solveOptimalLineup(squad, {}); if (!sol) return null; slots = sol.slots; cap = sol.captainId; vc = sol.viceCaptainId; }
    // Emergencies: a starter who won't play a game this round is replaced by the bench player in his position
    // (SuperCoach's rule, court.js applyEmergencies)
    let subs = [];
    if (perPlayer && solver.applyEmergencies) {
      const zero = (p) => {
        const out = /^(out|susp)/i.test(String(p.injuryStatus || "")) && Number(p.expGames ?? 1) === 0;
        const s = playerStatus(p, perPlayer);
        if (s.total > 0) return s.played === 0 && !s.now && (s.left === 0 || out);
        return (Number(p.games) || 0) === 0 || out;
      };
      ({ slots, subs } = solver.applyEmergencies(slots, byId, zero, cap));
    }
    const ev = solver.evaluateLineup(slots, byId, cap, vc);
    // The projection to beat: each player's number frozen at his first tip-off (same as My Squad's Projected tab)
    const RL = window.SCHOOPS.roundLock;
    const fById = {};
    squad.forEach((p) => { fById[p.id] = RL ? RL.frozen(p) : p; });
    const frozenProj = solver.evaluateLineup(slots, fById, cap, vc).totalProj;
    return { ev, fromCourt: filled >= 5, frozenProj, subs };
  }

  // His projection frozen at his first tip-off and how far he's running over / under it (owner, 1 Dec: projections
  // locked once they play, so you can see who over- or under-performed). Heading for minus projected.
  // Over / under only once he has started playing: before that "heading for" assumes he plays every game left while
  // the projection allows for the games he may miss, so a gap there isn't a performance (Wembanyama "+39" unplayed).
  function vsProj(p, finish, mult, started) {
    const RL = window.SCHOOPS.roundLock;
    const f = RL ? RL.frozen(p) : p;
    const proj = Math.round((f.proj || 0) * (mult || 1));
    if (!proj && !finish) return "";
    return window.SCHOOPS.vsHtml(proj, finish, started);
  }

  function renderMyTeam(state, perPlayer) {
    const squad = Object.values(state.computedById).filter((p) => p.inSquad);
    if (!squad.length) {
      return `<section class="lv-card lv-myteam"><div class="lv-card-head"><div><div class="lv-card-title">My team</div></div></div>
        <div class="lv-empty">Add your players and this panel follows them live: each one's score so far, games left and your team total against the projection.<br>
        <button type="button" class="lv-btn" data-lv-go="court">Add my players</button></div></section>`;
    }
    const lu = lineup(state, squad, perPlayer);
    if (!lu) return "";
    const { ev } = lu;
    const st = {};
    [...ev.starters, ...ev.bench].forEach((p) => { st[p.id] = playerStatus(p, perPlayer); });
    // Captain counts double; if he won't play at all this round (finished 0 games, or ruled Out for the round), VC doubles
    let cap = ev.captain;
    const capOutAll = cap && /^(out|susp)/i.test(String(cap.injuryStatus || "")) && Number(cap.expGames ?? 1) === 0;
    const capOut = cap && st[cap.id] && st[cap.id].played === 0 && !st[cap.id].now && (st[cap.id].left === 0 || capOutAll);
    if (capOut && ev.viceCaptain) cap = ev.viceCaptain;
    const total = (key) => {
      const vals = ev.starters.map((p) => ({ p, v: st[p.id][key] }));
      let drop = null;
      if (vals.length === 10) drop = vals.filter((x) => !cap || x.p.id !== cap.id).sort((a, b) => a.v - b.v)[0];
      const sum = vals.reduce((s, x) => s + (drop && x.p.id === drop.p.id ? 0 : x.v), 0) + (cap ? st[cap.id][key] : 0);
      return { sum: Math.round(sum), drop: drop ? drop.p.id : null };
    };
    const soFar = total("sc");
    const finish = total("finish");
    const proj = lu.frozenProj;
    const diff = finish.sum - proj;
    const doneGames = ev.starters.reduce((s, p) => s + (st[p.id].total - st[p.id].left - (st[p.id].now ? 1 : 0)), 0);
    const allGames = ev.starters.reduce((s, p) => s + st[p.id].total, 0) || 1;
    const liveNow = ev.starters.filter((p) => st[p.id].now).length;
    const onCourtNow = ev.starters.filter((p) => st[p.id].onCourt).length;

    const statusPill = (p, s) => {
      if (s.liveOut) return `<span class="lv-pill out" title="${esc(s.absentReason || p.injuryOfficialReason || p.injury || "Out tonight")}">OUT</span>`;
      if (s.inGame) return ""; // actively playing tonight: don't show stale pre-game tag
      const off = String(p.injuryOfficial || "").toLowerCase();
      if (off === "available") return "";
      const tip = esc([off ? `NBA official: ${p.injuryOfficial}${p.injuryOfficialReason ? ` (${p.injuryOfficialReason})` : ""}` : "", p.injury, p.injuryDetail].filter(Boolean).join(", ") || p.injuryStatus || p.injuryOfficial || "");
      if (off === "out") return `<span class="lv-pill out" title="${tip}">OUT</span>`;
      if (off === "doubtful") return `<span class="lv-pill out" title="${tip}">DOUBT</span>`;
      if (off === "questionable") return `<span class="lv-pill q" title="${tip}">Q</span>`;
      if (off === "probable") return `<span class="lv-pill prob" title="${tip}">PROB</span>`;
      const stStr = String(p.injuryStatus || "").toLowerCase();
      if (!stStr || p.injuryNote === "clear") return "";
      if (stStr.startsWith("susp")) return `<span class="lv-pill out" title="${tip}">SUSP</span>`;
      if (stStr.startsWith("out")) return `<span class="lv-pill out" title="${tip}">OUT</span>`;
      const det = `${stStr} ${String(p.injuryDetail || "").toLowerCase()}`;
      if (p.injuryNote === "doubtful" || p.injuryNote === "out" || /doubtful|ruled out|not expected/.test(det)) return `<span class="lv-pill out" title="${tip}">DOUBT</span>`;
      if (p.injuryNote === "probable" || /probable|expected to play/.test(det)) return `<span class="lv-pill prob" title="${tip}">PROB</span>`;
      if (p.injuryNote === "questionable" || /questionable|game-time/.test(det)) return `<span class="lv-pill q" title="${tip}">Q</span>`;
      return `<span class="lv-pill q" title="${tip}">DTD</span>`;
    };
    const row = (p, isBench) => {
      const s = st[p.id];
      const pill = cap && p.id === cap.id ? `<span class="lv-pill c">C ×2</span>`
        : (ev.viceCaptain && p.id === ev.viceCaptain.id && !capOut ? `<span class="lv-pill vc">VC</span>` : "");
      const dropPill = !isBench && finish.drop === p.id && ev.starters.length === 10 ? `<span class="lv-pill drop">lowest</span>` : "";
      const injPill = statusPill(p, s);
      let line;
      const stats = s.now && s.nowLine && !s.nowLine.row.dnp ? statLine(s.nowLine.row) : "";
      const clk = s.now ? shortClock(s.now.detail) : "";
      const outDuringGame = !!(s.now && (s.liveOut || (s.gameSc === null && window.SCHOOPS.isOutNow && window.SCHOOPS.isOutNow(p))));
      if (outDuringGame) line = esc(s.absentReason || p.injuryOfficialReason || p.injury || "Out tonight");
      else if (stats) line = esc(stats);
      else if (s.now) line = `<span>Yet to check in</span>`;
      else if (s.next) line = `Next: ${esc(dayFmt(s.next.ms).split(",")[0])} ${esc(timeFmt(s.next.ms))} ${s.next.home === p.team ? "vs" : "@"} ${esc(s.next.home === p.team ? s.next.away : s.next.home)}`;
      else if (s.total) line = `Done ${s.played} of ${s.total} game${s.total === 1 ? "" : "s"} played`;
      else line = "No games this round";
      // Captain (or the VC standing in) shows his doubled score, as it counts in your total
      const isCapRow = !isBench && cap && p.id === cap.id;
      const prev = live.prevScores[p.id];
      const flash = prev !== undefined && prev !== s.sc ? "lv-flash" : "";
      live.prevScores[p.id] = s.sc;
      const mult = isCapRow ? 2 : 1;
      const remRows = [];
      if (s.now) {
        const opp = s.now.home === p.team ? `vs ${s.now.away}` : `@ ${s.now.home}`;
        remRows.push(["Now", `${opp} (${shortClock(s.now.detail) || "Live"})`, "tip-pos"]);
      }
      (s.leftGames || []).forEach((g) => {
        const opp = g.home === p.team ? `vs ${g.away}` : `@ ${g.home}`;
        remRows.push([`${dayFmt(g.ms)}, ${timeFmt(g.ms)}`, opp]);
      });
      const gamesTip = tipBox(
        remRows.length ? "Remaining games this round" : (s.total ? "All games played" : "No games this round"),
        remRows,
        !remRows.length && s.total ? `${s.played} of ${s.total} game${s.total === 1 ? "" : "s"} played.` : ""
      );
      // Option 1 + live-OUT coral box: this game's score on top + on-court/bench dot & live clock underneath, freeing Line 2 for 100% full stats
      let gamePill = "";
      let liveTag = "";
      let pulsePill = "";
      if (s.onCourt) liveTag = `<span class="lv-st-tag on">On court</span>`;
      else if (s.now && !outDuringGame) liveTag = `<span class="lv-st-tag bn">Bench</span>`;
      if (s.now && s.nowLine && !s.nowLine.row.dnp && !outDuringGame) {
        const det = String(s.now.detail || "");
        const q = Number(s.now.period) || (/half/i.test(det) ? 2 : (Number((det.match(/(\d)(?:st|nd|rd|th)/i) || [])[1]) || (/OT/i.test(det) ? 5 : 0)));
        const qLbl = q >= 5 ? "OT" : `Q${q}`;
        const pf = Number(s.nowLine.row.pf) || 0;
        if ((q > 0 && q <= 2 && pf >= 3) || (q === 3 && pf >= 4) || (q >= 4 && pf >= 5)) {
          pulsePill += `<span class="lv-pill ${pf >= 5 ? "out" : "q"}" title="${pf} personal fouls in ${qLbl}: foul-trouble risk">${pf} PF</span>`;
        }
        const margin = Math.abs((Number(s.now.homeScore) || 0) - (Number(s.now.awayScore) || 0));
        if (q >= 3 && margin >= 20) {
          pulsePill += `<span class="lv-pill prob" title="${margin}-point margin in ${qLbl}: blowout / garbage-time risk">±${margin}</span>`;
        }
      }
      if (s.gameSc !== null && s.gameSc !== undefined) {
        const stLbl = s.onCourt ? "On court right now" : (s.onBench ? "On the bench right now" : (s.now && s.now.detail) || "Live");
        const dotHtml = (s.onCourt || s.onBench) ? `<i class="sc-dot" aria-hidden="true"></i>` : "";
        const gTip = tipBox(stLbl, [
          ["This game", `${s.gameSc * mult}${isCapRow ? " (×2 captain)" : ""}`],
          clk ? ["Clock", s.now ? s.now.detail : clk] : null
        ]);
        gamePill = `<span class="sc-tile ${s.onCourt ? "on" : "bn"}" data-tip="${gTip}"><b>${s.gameSc * mult}</b><small class="sc-clk">${dotHtml}${esc(clk || "Live")}</small></span>`;
      } else if (outDuringGame) {
        const gTip = tipBox("Out tonight", [(s.absentReason || p.injuryOfficialReason || p.injury) ? ["Reason", s.absentReason || p.injuryOfficialReason || p.injury] : null, clk ? ["Clock", s.now ? s.now.detail : clk] : null]);
        gamePill = `<span class="sc-tile out" data-tip="${gTip}"><b>OUT</b><small class="sc-clk">${esc(clk || "Live")}</small></span>`;
      } else if (s.now) {
        const gTip = tipBox("Yet to check in", [clk ? ["Clock", s.now.detail] : null]);
        gamePill = `<span class="sc-tile bn" data-tip="${gTip}"><b>–</b><small class="sc-clk"><i class="sc-dot" aria-hidden="true"></i>${esc(clk || "Live")}</small></span>`;
      }
      const fproj = Math.round(((window.SCHOOPS.roundLock ? window.SCHOOPS.roundLock.frozen(p) : p).proj || 0) * mult);
      const started = s.played > 0 || !!s.now;
      const isOnBench = !!(s.now && !s.onCourt && !outDuringGame);
      const isLiveOut = outDuringGame;
      return `<button type="button" class="lv-row ${isBench ? "bench" : ""} ${s.now && !outDuringGame ? "is-live" : ""} ${s.onCourt ? "is-oncourt" : ""} ${isOnBench ? "is-onbench" : ""} ${s.liveOut ? "is-out" : ""} ${isLiveOut ? "is-liveout" : ""} ${dropPill ? "dropped" : ""}" data-lv-player="${esc(p.id)}">
        <span class="lv-av">${window.SCHOOPS.renderAvatar(p, 36)}</span>
        <span class="lv-main"><span class="lv-name"><span>${esc(p.name)}</span>${pill}${liveTag}${pulsePill}${injPill}${dropPill}</span><span class="lv-line"><span class="lv-line-t">${line}</span></span></span>
        <span class="lv-pcol" data-tip="${gamesTip}"><span class="lv-pips" aria-hidden="true">${s.pips.map((c) => `<i class="lv-pip ${pipCls(c, s)}"></i>`).join("")}</span></span>
        <span class="lv-gcol">${gamePill}</span>
        <span class="lv-pts ${flash} ${isCapRow ? "cap" : ""}"><b>${isCapRow ? s.sc * 2 : s.sc}</b><small class="${window.SCHOOPS.vsCls(fproj, s.finish * mult, started)}" title="${esc(window.SCHOOPS.vsTitle(fproj, s.finish * mult, started))}"><i class="lv-arr">→ </i>${isCapRow ? s.finish * 2 : s.finish}</small>${vsProj(p, s.finish * mult, mult, started)}</span>
      </button>`;
    };
    const h2hSum = window.SchoopsH2H && window.SchoopsH2H.primarySummary ? window.SchoopsH2H.primarySummary() : null;
    const h2hStrip = h2hSum ? `<div class="lv-h2h"><button type="button" class="lv-h2h-main" data-lv-go="h2h" title="${esc(`${h2hSum.leagueName}: open your live H2H matchup in Versus`)}">
      <span class="lv-h2h-side"><span class="lv-h2h-who">You</span><b>${h2hSum.started ? h2hSum.mySoFar : h2hSum.myProj}</b>${h2hSum.started ? `<small>→ ${h2hSum.myFinish}</small>` : ""}</span>
      <span class="lv-h2h-mid"><span class="lv-h2h-pct ${h2hSum.tone}">${h2hSum.over ? h2hSum.result : `${h2hSum.pct}% win`}</span><span class="lv-h2h-vs">vs ${esc(h2hSum.oppName)}</span><span class="lv-h2h-go">H2H →</span></span>
      <span class="lv-h2h-side">${h2hSum.started ? `<small>${h2hSum.oppFinish} ←</small>` : ""}<b>${h2hSum.started ? h2hSum.oppSoFar : h2hSum.oppProj}</b><span class="lv-h2h-who">Opp</span></span>
    </button>${h2hSum.count > 1 ? `<button type="button" class="lv-h2h-sw" data-lv-h2h-cycle="1" aria-label="Switch pinned H2H matchup" title="Switch pinned matchup (${h2hSum.idx} of ${h2hSum.count})">${h2hSum.idx}/${h2hSum.count} ⇄</button>` : ""}</div>` : "";
    // Sort by what each player actually adds: the captain counts double
    const eff = (p) => st[p.id].sc * (cap && p.id === cap.id ? 2 : 1);
    // On the floor first, then active in tonight's live game (not OUT tonight), then by points
    const rank = (p) => (st[p.id].onCourt ? 2 : (st[p.id].now && !st[p.id].liveOut) ? 1 : 0);
    const order = (arr) => [...arr].sort((a, b) => rank(b) - rank(a) || eff(b) - eff(a));
    return `<section class="lv-card lv-myteam" aria-label="My team live">
      <div class="lv-card-head"><div class="lv-card-title">My team</div>
        ${liveNow
          ? `<span class="lv-card-sub lv-nowcount"><span class="lv-oc-dot ${onCourtNow ? "pulse" : ""}"></span>${onCourtNow} on court${liveNow > onCourtNow ? `<span class="dim-text"> ${liveNow - onCourtNow} on bench</span>` : ""}</span>`
          : `<span class="lv-card-sub">Best 9 of 10 + captain&nbsp;×2</span>`}
      </div>
      <div class="lv-sum">
        <div><div class="lv-sum-l">Scored so far</div><div class="lv-sum-v">${soFar.sum}</div>
          <div class="lv-prog" data-tip="${tipBox("Starter games played", [["Played", `${doneGames} of ${allGames}`]])}"><i style="transform:scaleX(${(doneGames / allGames).toFixed(3)})"></i></div></div>
        <div><div class="lv-sum-l">Heading for</div><div class="lv-sum-v">${finish.sum}<small class="${diff >= 0 ? "pos-text" : "neg-text"}">${diff >= 0 ? "+" : "−"}${Math.abs(diff)}</small></div></div>
        <div data-tip="${tipBox("Projected", [["Your team", String(proj)]], "Each player's projection frozen when his first game of the round started, so live scores are compared with what we expected before he played.")}"><div class="lv-sum-l">Projected</div><div class="lv-sum-v" style="color:var(--text-secondary)">${proj}</div></div>
      </div>
      ${h2hStrip}
      <div class="lv-sec lv-sec-cols"><span class="lv-sec-title">Starters <b>${ev.starters.length}</b></span><span class="lv-sec-g">Games</span><span class="lv-sec-now">${(liveNow || squad.some((p) => st[p.id].now)) ? "This game" : ""}</span><span class="lv-sec-t">Total</span></div>
      ${order(ev.starters).map((p) => row(p, false)).join("")}
      ${ev.bench.length ? `<div class="lv-sec bench">Bench <b>${ev.bench.length}</b><span>don't count this round</span></div>${order(ev.bench).map((p) => row(p, true)).join("")}` : ""}
    </section>`;
  }

  const DAY_HUES = ["91, 134, 240", "95, 195, 154", "217, 178, 106", "149, 228, 236", "232, 115, 90"];
  function renderStrip(perEvent, squadIds) {
    if (!live.games.length) return "";
    const days = [];
    live.games.forEach((g) => {
      const d = dayFmt(g.ms);
      let day = days.find((x) => x.d === d);
      if (!day) { day = { d, games: [] }; days.push(day); }
      day.games.push(g);
    });
    const card = (g) => {
      const rows = perEvent[g.eventId] || [];
      const mine = Object.values(window.SCHOOPS.getState().computedById).filter((p) => squadIds[p.id] && (p.team === g.home || p.team === g.away)).length;
      const hs = g.homeScore, as = g.awayScore, hasScore = g.state !== "pre" && hs !== null;
      const team = (code, logo, score, other) => `<div class="lv-g-team ${g.state === "post" && score < other ? "lose" : ""}">
        ${logo ? `<img src="${esc(logo)}" alt="" loading="lazy" />` : ""}<span>${esc(code)}</span>${hasScore ? `<span class="sc">${score}</span>` : ""}</div>`;
      return `<button type="button" class="lv-game ${live.selected === g.key ? "sel" : ""}" data-lv-game="${esc(g.key)}" aria-pressed="${live.selected === g.key}" ${rows.length ? "" : ""}>
        <div class="lv-g-status">${gameStatus(g)}${mine ? `<span class="mine">${mine} yours</span>` : ""}</div>
        ${team(g.away, g.awayLogo, as, hs)}${team(g.home, g.homeLogo, hs, as)}
      </button>`;
    };
    // Each day's games sit in their own outlined box, a different colour per day (owner, 1 Dec)
    return `<div class="lv-strip-wrap"><div class="lv-strip" id="lvStrip">${days.map((day, k) => `<div class="lv-day" style="--day:${DAY_HUES[k % DAY_HUES.length]}"><div class="lv-day-label">${esc(day.d)}<span>${day.games.length} game${day.games.length === 1 ? "" : "s"}</span></div><div class="lv-day-games">${day.games.map(card).join("")}</div></div>`).join("")}</div></div>`;
  }

  // Small round photo: SuperCoach player's photo if we know him, else ESPN's headshot, else initials
  function face(r, size) {
    if (r && r.p) return window.SCHOOPS.renderAvatar(r.p, size);
    const id = r && r.id;
    const init = esc(String((r && r.name) || "?").split(" ").map((w) => w[0]).slice(0, 2).join(""));
    const img = id ? `<img src="https://a.espncdn.com/i/headshots/nba/players/full/${esc(id)}.png" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='inline'" />` : "";
    return `<span class="sc-avatar" style="width:${size}px;height:${size}px">${img}<span class="sc-avatar-init" style="${id ? "display:none" : ""}">${init}</span></span>`;
  }

  function renderGame(state, perEvent) {
    const g = live.games.find((x) => x.key === live.selected);
    if (!g) return "";
    ensurePlays(g);
    const rows = perEvent[g.eventId] || [];
    const sum = (code) => rows.filter((r) => r.team === code).reduce((s2, r) => s2 + r.sc, 0);
    const side = (code, logo, score, right) => {
      const img = logo ? `<img src="${esc(logo)}" alt="" />` : "";
      const big = g.state === "pre" || score === null ? esc(code) : score;
      const sub = g.state === "pre" ? "" : `${esc(code)} ${sum(code)} SC`;
      return `<div class="lv-gv-team ${right ? "r" : ""}">${right ? "" : img}<div><b>${big}</b><br><span>${sub}</span></div>${right ? img : ""}</div>`;
    };
    const mid = g.state === "pre" ? `${esc(dayFmt(g.ms))}<br>${esc(timeFmt(g.ms))}` : gameStatus(g);
    const head = `<div class="lv-gv-score">${side(g.away, g.awayLogo, g.awayScore, false)}<div class="lv-gv-mid">${mid}</div>${side(g.home, g.homeLogo, g.homeScore, true)}</div>`;

    if (g.state === "pre" || !rows.length) {
      // Before tip-off: each team's SuperCoach players with their projection per game
      const ppgOf = (p) => (p.expPpg !== null && p.expPpg !== undefined) ? Number(p.expPpg) : (p.proj / Math.max(1, p.expGames || p.games));
      const col = (code) => {
        const sc = Object.values(state.computedById).filter((p) => p.team === code && !p.isInactive && (p.expPpg || p.proj || 0) > 0)
          .sort((a, b) => ppgOf(b) - ppgOf(a)).slice(0, 12);
        const items = sc.map((p) => {
          const per = Math.round(ppgOf(p));
          const yours = p.inSquad ? `<span class="lv-sq">YOURS</span>` : "";
          return `<button type="button" class="lv-prow ${p.inSquad ? "mine" : ""}" data-lv-player="${esc(p.id)}">${window.SCHOOPS.renderAvatar(p, 22)}<span class="nm"><span>${esc(p.name)}</span>${yours}</span><span class="v" style="color:var(--text-secondary);font-weight:500">${per}</span></button>`;
        }).join("");
        return `<div><div class="lv-gv-h"><span>${esc(code)}</span><span>proj / game</span></div>${items || `<div class="lv-pre">No players listed.</div>`}</div>`;
      };
      return `<section class="lv-card lv-gc" aria-label="Game centre">${head}<div class="lv-gv-cols lv-pre-cols">${col(g.away)}${col(g.home)}</div></section>`;
    }

    // Box score: one table per team, SC first, then the stats that make it up
    const table = (code, logo) => {
      // During play, the five on the floor are marked (not at breaks, when nobody is "on")
      const showCourt = g.state === "in" && !atBreak(g);
      const list = [...rows.filter((r) => r.team === code)].sort((a, b) => (a.dnp - b.dnp) || (b.sc - a.sc));
      const tr = (r) => {
        const mine = r.p && r.p.inSquad;
        const oc = showCourt && r.onCourt && !r.dnp;
        const attrs = r.p ? `data-lv-player="${esc(r.p.id)}" tabindex="0" role="button"` : "";
        const who = `<td class="pl">${face(r, 22)}<span class="nm">${esc(r.name)}</span>${oc ? `<span class="lv-oc-dot" title="On the court now" aria-label="On the court now"></span>` : ""}${mine ? `<span class="lv-sq">YOURS</span>` : ""}</td>`;
        if (r.dnp) return `<tr class="dnp" ${attrs}>${who}<td class="scv">–</td><td colspan="9" class="why">${notPlayedText(r, g.state)}</td></tr>`;
        return `<tr class="${mine ? "mine" : ""} ${oc ? "oc" : ""}" ${attrs}>${who}<td class="scv ${r.sc < 0 ? "neg" : ""}">${r.sc}</td><td>${r.min}</td><td>${r.pts}</td><td>${r.reb}</td><td>${r.ast}</td><td>${r.stl}</td><td>${r.blk}</td><td>${r.to}</td><td class="sh">${esc(r.fg || "")}</td><td class="sh">${esc(r.ft || "")}</td></tr>`;
      };
      const img = logo ? `<img src="${esc(logo)}" alt="" />` : "";
      return `<div class="lv-box">
        <div class="lv-box-h">${img}<span>${esc(code)}</span><span class="dim-text">${sum(code)} SC</span></div>
        <div class="lv-box-scroll"><table class="lv-bt">
          <thead><tr><th class="pl">Player</th><th class="scv">SC</th><th>MIN</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>BLK</th><th>TO</th><th class="sh">FG</th><th class="sh">FT</th></tr></thead>
          <tbody>${list.map(tr).join("")}</tbody></table></div></div>`;
    };

    const gcTab = live.gcTab === "feed" ? "feed" : "box";
    return `<section class="lv-card lv-gc" data-gc-tab="${gcTab}" aria-label="Game centre">${head}
      <div class="lv-gc-tabs" role="tablist" aria-label="Game centre view">
        <button type="button" role="tab" aria-selected="${gcTab === "box"}" class="${gcTab === "box" ? "on" : ""}" data-lv-gctab="box">Box score</button>
        <button type="button" role="tab" aria-selected="${gcTab === "feed"}" class="${gcTab === "feed" ? "on" : ""}" data-lv-gctab="feed">SC feed</button>
      </div>
      <div class="lv-gc-body">
        <div class="lv-boxes">${table(g.away, g.awayLogo)}${table(g.home, g.homeLogo)}</div>
        ${renderFeed(state, g, rows)}
      </div></section>`;
  }

  // SuperCoach feed: every play that scored or cost SC points, by quarter, newest first
  function renderFeed(state, g, rows) {
    const plays = live.plays[g.eventId];
    const byId = {};
    rows.forEach((r) => { byId[r.id] = r; });
    const qLabel = (q) => (q > 4 ? (q === 5 ? "OT" : `OT${q - 4}`) : `Q${q}`);
    const headHtml = (qs, cur, liveQ) => {
      const isAll = cur === "all";
      const tabs = `<button type="button" class="${isAll ? "on" : ""}" data-lv-q="all" aria-pressed="${isAll}">All</button>`
        + qs.map((q) => `<button type="button" class="${q === cur ? "on" : ""}" data-lv-q="${q}" aria-pressed="${q === cur}">${q === liveQ ? `<i class="lv-qdot" aria-label="live"></i>` : ""}${qLabel(q)}</button>`).join("");
      return `<div class="lv-feed-head">
        <div><div class="lv-card-title">SC feed</div><div class="lv-card-sub">Every play that moved a SuperCoach score</div></div>
        <div class="lv-feed-ctrls">
          <div class="lv-seg" role="group" aria-label="Quarter">${tabs}</div>
          <button type="button" class="lv-chip ${live.feedMine ? "on" : ""}" data-lv-mine aria-pressed="${live.feedMine}">My players</button>
        </div></div>`;
    };
    if (plays === undefined || live.playsPending[g.eventId]) return `<div class="lv-feed">${headHtml([1, 2, 3, 4], null)}<div class="lv-pre">Loading plays…</div></div>`;
    if (!plays || !plays.length) return `<div class="lv-feed">${headHtml([1, 2, 3, 4], null)}<div class="lv-pre">No play-by-play for this game yet.</div></div>`;
    const maxQ = Math.max(4, ...plays.map((p) => p.q));
    const qs = Array.from({ length: maxQ }, (_, i) => i + 1);
    const latest = Math.max(...plays.map((p) => p.q));
    // Following (nothing picked) shows the quarter being played and moves on with the game
    const cur = live.feedQ === "all" ? "all" : (live.feedQ && live.feedQ <= maxQ ? live.feedQ : latest);
    const liveQ = g.state === "in" ? latest : null;
    const mine = (id) => byId[id] && byId[id].p && byId[id].p.inSquad;
    let list = cur === "all" ? plays.slice() : plays.filter((p) => p.q === cur);
    if (live.feedMine) list = list.filter((p) => p.ev.some((e) => mine(e.id)));
    list = [...list].sort((a, b) => b.seq - a.seq);
    const chip = (e) => {
      const r = byId[e.id];
      const nm = r ? shortName(r.name) : "";
      return `<span class="lv-ev ${e.v > 0 ? "pos" : "neg"} ${mine(e.id) ? "mine" : ""}">${e.v > 0 ? "+" : "−"}${Math.abs(e.v)}<small>${esc(nm)}</small></span>`;
    };
    const item = (p) => {
      const main = byId[p.ev[0].id] || { id: p.ev[0].id, name: "" };
      const isMine = p.ev.some((e) => mine(e.id));
      const attrs = main.p ? `data-lv-player="${esc(main.p.id)}"` : "";
      return `<li class="lv-play ${isMine ? "mine" : ""} ${mine(main.id) ? "main-mine" : ""}" ${attrs}><span class="lv-play-t">${esc(p.clock)}</span>${face(main, 26)}<span class="lv-play-txt">${esc(p.text)}</span><span class="lv-play-ev">${p.ev.map(chip).join("")}</span></li>`;
    };
    const where = cur === "all" ? "this game" : "this quarter";
    const empty = live.feedMine ? `None of your players scored in ${where}.` : `No scoring plays in ${where} yet.`;
    // All quarters: newest first with a heading where each quarter starts
    let body = "", lastQ = null;
    list.forEach((p) => {
      if (cur === "all" && p.q !== lastQ) { body += `<li class="lv-qhead">${qLabel(p.q)}${p.q === liveQ ? ` <span class="lv-qlive">live</span>` : ""}</li>`; lastQ = p.q; }
      body += item(p);
    });
    const follow = live.feedQ === null && g.state === "in" ? `<div class="lv-follow"><i></i>Following the game: moves to the next quarter by itself</div>` : "";
    return `<div class="lv-feed">${headHtml(qs, cur, liveQ)}${follow}${list.length ? `<ol class="lv-plays">${body}</ol>` : `<div class="lv-pre">${empty}</div>`}</div>`;
  }

  function renderTop(state, perPlayer) {
    const list = Object.entries(perPlayer).map(([id, e]) => ({ p: state.computedById[id], e })).filter((x) => x.p && x.e.played)
      .sort((a, b) => b.e.sc - a.e.sc).slice(0, 10);
    return `<section class="lv-card lv-top" aria-label="Top scorers">
      <div class="lv-card-head"><div><div class="lv-card-title">Top scorers this round</div><div class="lv-card-sub">Live round totals</div></div></div>
      ${list.length ? list.map((x, i) => `<button type="button" class="lv-prow ${x.p.inSquad ? "mine" : ""}" data-lv-player="${esc(x.p.id)}" data-tip="${tipBox(x.p.name, [["Round score", String(x.e.sc)], ["Games played", String(x.e.played)], ["Score", x.e.official ? "SuperCoach official" : "live"]])}">
          <span class="lv-rank">${i + 1}</span>${window.SCHOOPS.renderAvatar(x.p, 26)}
          <span class="nm"><span>${esc(x.p.name)}</span>${x.p.inSquad ? `<span class="lv-sq">YOURS</span>` : ""}</span>
          <span><span class="min">${x.e.played}g</span><span class="v">${x.e.sc}</span></span></button>`).join("")
        : `<div class="lv-pre">No games played yet this round.</div>`}
    </section>`;
  }

  // A finished game's box score comes from the cache, so fetch its plays the first time it's opened
  async function ensurePlays(g) {
    if (!g || !g.eventId || g.state === "pre" || live.plays[g.eventId] || live.playsPending[g.eventId]) return;
    live.playsPending[g.eventId] = true;
    try {
      const summary = await getJson(`${ESPN}/summary?event=${g.eventId}`);
      live.plays[g.eventId] = parsePlays(summary);
      const rows = parseSummary(summary);
      if (rows.length) live.box[g.eventId] = rows;
    } catch (err) { live.plays[g.eventId] = null; }
    live.playsPending[g.eventId] = false;
    if (isOpen()) render();
  }

  function pickDefaultGame() {
    if (live.selected && live.games.some((g) => g.key === live.selected)) return;
    const liveG = live.games.find((g) => g.state === "in");
    const done = live.games.filter((g) => g.state === "post");
    const next = live.games.find((g) => g.state === "pre");
    const g = liveG || done[done.length - 1] || next;
    live.selected = g ? g.key : null;
  }

  function render() {
    const root = document.getElementById("liveViewRoot");
    if (!root || !window.SCHOOPS) return;
    const state = window.SCHOOPS.getState();
    if (!isOpen()) { root.style.display = "none"; live.wasOpen = false; return; }
    root.style.display = "block";
    syncHeader(state);
    if (!live.started) { start(); }
    else if (!live.wasOpen) schedule(); // just opened: start the 30-second box-score polling if games are live
    live.wasOpen = true;
    if (!live.games.length) {
      root.innerHTML = `<div class="lv">${live.error ? `<div class="lv-err">${esc(live.error)}</div>` : ""}
        <div class="lv-card"><div class="lv-empty">${live.loading || !live.lastFetch ? "Loading this round's games…" : "No fixture list for this round yet. It arrives with the next data refresh."}</div></div></div>`;
      return;
    }
    pickDefaultGame();
    const { perPlayer, perEvent } = compute(state);
    const stripEl = document.getElementById("lvStrip");
    const scrollX = stripEl ? stripEl.scrollLeft : null;
    const ago = live.lastFetch ? Math.max(0, Math.round((Date.now() - live.lastFetch) / 1000)) : null;
    root.innerHTML = `<div class="lv">
      ${live.error ? `<div class="lv-err">${esc(live.error)}</div>` : ""}
      ${renderStrip(perEvent, state.squadIds || {})}
      <div class="lv-grid">
        ${renderMyTeam(state, perPlayer)}
        ${renderGame(state, perEvent)}
        ${renderTop(state, perPlayer)}
      </div>
      <div class="lv-foot">
        <p>Live scores are worked out from ESPN box scores with SuperCoach's scoring formula, so during a game they can be a point or two off SuperCoach's. Once SuperCoach publishes a finished game, its official score replaces ours.</p>
        <span style="display:inline-flex;align-items:center;gap:10px">${ago !== null ? `<span id="lvAgo">Updated ${ago < 60 ? `${ago}s` : `${Math.round(ago / 60)}m`} ago</span>` : ""}<button type="button" class="lv-btn" data-lv-refresh>Refresh</button></span>
      </div>
    </div>`;
    const strip = document.getElementById("lvStrip");
    if (strip) {
      if (scrollX !== null) strip.scrollLeft = scrollX;
      else {
        // First paint: bring the selected game into view
        const sel = strip.querySelector(".lv-game.sel");
        if (sel) strip.scrollLeft = Math.max(0, sel.offsetLeft - strip.offsetLeft - sel.offsetWidth - 20);
      }
    }
  }

  function syncHeader(state) {
    const crumb = document.getElementById("vhCrumb");
    const count = document.getElementById("vhCount");
    if (crumb) crumb.textContent = "Live";
    const n = live.games.filter((g) => g.state === "in").length;
    if (count) count.textContent = `Round ${live.round || state.liveRound || state.round}${n ? ` ${n} live` : ""}`;
    const mkt = document.getElementById("marketHeaderControls");
    const mod = document.getElementById("moduleHeaderActions");
    if (mkt) mkt.style.display = "none";
    if (mod) mod.style.display = "none";
  }

  function updateNav() {
    const n = live.games.filter((g) => g.state === "in").length;
    const btn = document.querySelector('.sb-item[data-nav="live"]');
    if (btn) btn.classList.toggle("has-live", n > 0);
    const cnt = document.getElementById("sbLiveCount");
    if (cnt) cnt.textContent = n ? `${n} live` : "";
    if (isOpen()) syncHeader(window.SCHOOPS.getState());
  }

  const isOpen = () => window.SCHOOPS && window.SCHOOPS.getState().activeNav === "live";

  // Public: a player's live round (null until this round's games are loaded or if his team has none)
  window.SchoopsLive = {
    ready: () => live.games.length > 0 && !!live.lastFetch, // scoreboard AND box scores loaded
    // Each of a player's games this round: [{eventId, state, detail, sc, dnp, reason, vs}]
    games(id) {
      const state = window.SCHOOPS.getState();
      const p = state.computedById[id];
      if (!p || !live.games.length) return [];
      const { perPlayer } = compute(state);
      const e = perPlayer[id] || { lines: [] };
      return teamGames(p.team).map((g) => {
        const l = e.lines.find((x) => x.game.key === g.key);
        const home = g.home === p.team;
        return { key: g.key, eventId: g.eventId || g.key, ms: g.ms, state: g.state, detail: g.detail, sc: l && !l.row.dnp ? l.row.sc : 0,
          dnp: !!(l && l.row.dnp) || (g.state === "post" && !l), played: !!(l && !l.row.dnp), reason: l ? l.row.reason : "", vs: home ? g.away : g.home, home,
          us: home ? g.homeScore : g.awayScore, them: home ? g.awayScore : g.homeScore, min: l && !l.row.dnp ? l.row.min : 0 };
      });
    },
    round: () => live.round,
    // Shared status pieces (My Squad cards and H2H use the same look as Live): "Q4 6:12" / "Q1 0:06" from ESPN's status
    // text, the On court / Bench chip with the clock inside, and the game-pip class
    shortClock,
    statusChip,
    pipCls,
    // Any game of this round being played right now (phone tab bar shows a red dot on Live)
    anyLive: () => live.games.some((g) => g.state === "in"),
    // Your team live, same rules as the Live page: best 9 of 10 starters + captain x2 (VC if the captain plays 0).
    // null until this round's games are loaded or if you have no squad.
    team() {
      const state = window.SCHOOPS.getState();
      if (!live.games.length) return null;
      const squad = Object.values(state.computedById || {}).filter((p) => p.inSquad);
      const { perPlayer } = compute(state);
      const lu = squad.length ? lineup(state, squad, perPlayer) : null;
      if (!lu) return null;
      const { ev } = lu;
      const players = {};
      [...ev.starters, ...ev.bench].forEach((p) => {
        const s = playerStatus(p, perPlayer);
        players[p.id] = { sc: s.sc, finish: s.finish, official: s.official, played: s.played, total: s.total, left: s.left,
          now: s.now ? s.now.detail : null, nowLine: s.nowLine && !s.nowLine.row.dnp ? statLine(s.nowLine.row) : null, pips: s.pips,
          onCourt: s.onCourt, onBench: s.onBench, gameSc: s.gameSc, liveOut: s.liveOut, absentReason: s.absentReason,
          shortClock: s.now ? shortClock(s.now.detail) : null,
          priceChange: s.roundFinish ? s.roundFinish.priceChange : null };
      });
      let cap = ev.captain;
      const c = cap && players[cap.id];
      const capOutAll = cap && /^(out|susp)/i.test(String(cap.injuryStatus || "")) && Number(cap.expGames ?? 1) === 0;
      if (c && c.played === 0 && !c.now && (c.left === 0 || capOutAll) && ev.viceCaptain) cap = ev.viceCaptain;
      const total = (key) => {
        const vals = ev.starters.map((p) => ({ id: p.id, v: players[p.id][key] }));
        let drop = null;
        if (vals.length === 10) drop = vals.filter((x) => !cap || x.id !== cap.id).sort((a, b) => a.v - b.v)[0];
        const sum = vals.reduce((s, x) => s + (drop && x.id === drop.id ? 0 : x.v), 0) + (cap ? players[cap.id][key] : 0);
        return { sum: Math.round(sum), drop: drop ? drop.id : null };
      };
      const soFar = total("sc"), finish = total("finish");
      const doneGames = ev.starters.reduce((s, p) => s + (players[p.id].total - players[p.id].left - (players[p.id].now ? 1 : 0)), 0);
      const allGames = ev.starters.reduce((s, p) => s + players[p.id].total, 0);
      return { soFar: soFar.sum, finish: finish.sum, drop: finish.drop, capId: cap ? cap.id : null, players, starterIds: ev.starters.map((p) => p.id), subs: lu.subs || [],
        doneGames, allGames, onCourt: ev.starters.filter((p) => players[p.id].onCourt).length, playing: ev.starters.filter((p) => players[p.id].now).length, started: doneGames > 0 || ev.starters.some((p) => players[p.id].now) };
    },
    // Open the Live page on one game (from the player profile)
    openGame(key) {
      live.selected = key;
      live.feedQ = null;
      window.SCHOOPS.setActiveNav("live");
      setTimeout(() => { const el = document.querySelector(".lv-gc"); if (el) el.scrollIntoView({ block: "start", behavior: "smooth" }); }, 80);
    },
    // Raw live status for every player in one pass (used by Market computeRow before computedById is built;
    // cached per ESPN fetch so sorting/filtering Market doesn't re-index all 644 players on every click)
    rawStatus(players) {
      const state = window.SCHOOPS.getState();
      if (!live.games.length) return null;
      const list = Array.isArray(players) ? players : Object.values(state.computedById || {});
      const key = `${live.lastFetch}|${live.games.length}|${list.length}|${state.scUpdated || ""}|${state.scoresUpdated || ""}`;
      if (live._rawCache && live._rawCache.key === key) return live._rawCache.out;
      const { perPlayer } = compute(state, list);
      const out = {};
      list.forEach((p) => { if (p) out[p.id] = rawPlayerStatus(p, perPlayer); });
      live._rawCache = { key, out };
      return out;
    },
    // Many players at once (Rivals table): one pass over the box scores instead of one per player
    players(ids) {
      const state = window.SCHOOPS.getState();
      if (!live.games.length) return null;
      const { perPlayer } = compute(state);
      const out = {};
      (ids || []).forEach((id) => {
        const p = state.computedById[id];
        if (!p) return;
        const s = playerStatus(p, perPlayer);
        out[id] = { sc: s.sc, finish: s.finish, played: s.played, total: s.total, left: s.left, now: !!s.now,
          inGame: !!(s.nowLine && !s.nowLine.row.dnp), onCourt: s.onCourt, onBench: s.onBench,
          liveOut: s.liveOut, absentReason: s.absentReason, gameSc: s.gameSc, roundFinish: s.roundFinish,
          clock: s.now ? s.now.detail : null, shortClock: s.now ? shortClock(s.now.detail) : null };
      });
      return out;
    },
    player(id) {
      const state = window.SCHOOPS.getState();
      const p = state.computedById[id];
      if (!p || !live.games.length) return null;
      const { perPlayer } = compute(state);
      const s = playerStatus(p, perPlayer);
      if (!s.total) return null;
      return { sc: s.sc, official: s.official, played: s.played, total: s.total, left: s.left, finish: s.finish,
        roundFinish: s.roundFinish,
        now: s.now ? s.now.detail : null, nowLine: s.nowLine && !s.nowLine.row.dnp ? statLine(s.nowLine.row) : null,
        done: s.total - s.left - (s.now ? 1 : 0), onCourt: s.onCourt, onBench: s.onBench, gameSc: s.gameSc,
        // this game's numbers, for the player profile's stat strip
        nowRow: s.nowLine && !s.nowLine.row.dnp ? (({ min, pts, reb, ast, stl, blk, to }) => ({ min, pts, reb, ast, stl, blk, to }))(s.nowLine.row) : null };
    }
  };

  function start() {
    live.started = true;
    refreshAll(false);
  }

  function init() {
    if (!window.SCHOOPS) return;
    injectStyles();
    live.cache = store.load();
    const tl = document.getElementById("tradeLabViewRoot");
    const root = document.createElement("div");
    root.id = "liveViewRoot";
    root.className = "view-body";
    root.style.display = "none";
    if (tl) tl.insertAdjacentElement("afterend", root);
    if (typeof TAB_GUIDES !== "undefined") {
      TAB_GUIDES.live = {
        title: "How Live works",
        bullets: [
          "Scores update every 30 seconds during NBA games using live box scores.",
          "<strong>My team</strong> totals your best 9 of 10 starters, with your captain doubled.",
          "<strong>Heading for</strong> adds what a player has already scored to what he's expected to score in the rest of his games this round.",
          "Click any game at the top to open both box scores and the play-by-play feed. Use <strong>My players</strong> to filter the feed to your squad.",
          "Hover the little game squares next to a player to see his remaining games this week."
        ]
      };
    }
    root.addEventListener("click", (e) => {
      const g = e.target.closest("[data-lv-game]");
      if (g) { live.selected = g.dataset.lvGame; live.feedQ = null; render(); return; }
      const gct = e.target.closest("[data-lv-gctab]");
      if (gct) { live.gcTab = gct.dataset.lvGctab === "feed" ? "feed" : "box"; render(); return; }
      if (e.target.closest("[data-lv-refresh]")) { refreshAll(false); return; }
      const q = e.target.closest("[data-lv-q]");
      if (q) {
        const v = q.dataset.lvQ === "all" ? "all" : Number(q.dataset.lvQ);
        const g2 = live.games.find((x) => x.key === live.selected);
        const pl = g2 && live.plays[g2.eventId];
        const liveQ = g2 && g2.state === "in" && pl && pl.length ? Math.max(...pl.map((p) => p.q)) : null;
        live.feedQ = v === liveQ ? null : v;
        render(); return;
      }
      if (e.target.closest("[data-lv-mine]")) { live.feedMine = !live.feedMine; render(); return; }
      if (e.target.closest('[data-lv-go="court"]')) { window.SCHOOPS.setActiveNav("court"); return; }
      if (e.target.closest('[data-lv-go="h2h"]')) { if (window.SchoopsRivals) window.SchoopsRivals.setView("h2h"); else window.SCHOOPS.setActiveNav("versus"); return; }
      if (e.target.closest("[data-lv-h2h-cycle]")) {
        if (window.SchoopsH2H && window.SchoopsH2H.cyclePin) {
          window.SchoopsH2H.cyclePin(1);
          const sw = root.querySelector("[data-lv-h2h-cycle]");
          if (sw) sw.focus();
        }
        return;
      }
      const p = e.target.closest("[data-lv-player]");
      if (p) window.SCHOOPS.openInspector(p.dataset.lvPlayer);
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden && live.started) refreshAll(false); else schedule(); });
    // Keep "Updated Ns ago" honest without re-rendering everything
    setInterval(() => {
      const el = document.getElementById("lvAgo");
      if (el && live.lastFetch) { const s = Math.round((Date.now() - live.lastFetch) / 1000); el.textContent = `Updated ${s < 60 ? `${s}s` : `${Math.round(s / 60)}m`} ago`; }
    }, 5000);
    window.SCHOOPS.onRender(render);
    // Check the scoreboard in the background too, so the sidebar shows a live dot when games are on
    setTimeout(() => { if (!live.started) start(); }, 1500);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
