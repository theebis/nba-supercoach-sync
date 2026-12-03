/* SCHOOPS: phone layer (screens up to 760px wide). The desktop site is untouched.
   - Bottom tab bar: Market · My Squad · Trades · Live · Versus; the side menu (views, settings, install, About) opens from ☰ top-left.
   - Market as player cards (photo, name, team · position · price, three numbers that line up like columns).
     Tap a column label to sort by it; "Sort" picks any other order. Tap a card for his profile.
   - Hover boxes never pop up from a tap (index.html skips them on touch screens).
   Reads the same state and rows as the desktop table (state.visibleRows), so filters, views and search all apply. */
(function () {
  const PHONE = "(max-width: 760px)";
  const isPhone = () => window.matchMedia(PHONE).matches;

  const ICONS = {
    market: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/></svg>`,
    court: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2.5"/><line x1="3" y1="12" x2="21" y2="12"/><circle cx="12" cy="12" r="3"/></svg>`,
    tradelab: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="m17 20 4-4-4-4"/><path d="M21 16H7"/></svg>`,
    live: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 12 7 12 10 5 14 19 17 12 21 12"/></svg>`,
    versus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5l7 7"/><path d="M4 5h4"/><path d="M4 5v4"/><path d="M20 5l-7 7"/><path d="M20 5h-4"/><path d="M20 5v4"/><path d="M8 19l4-4 4 4"/><line x1="12" y1="15" x2="12" y2="21"/></svg>`
  };
  const TABS = [
    { key: "market", label: "Market" },
    { key: "court", label: "My Squad" },
    { key: "tradelab", label: "Trades" },
    { key: "live", label: "Live" },
    { key: "versus", label: "Versus" } // Batch 3A: "More" (the side menu) moved to the ☰ button top-left
  ];

  // Three numbers per card. Cash mode: breakeven, projection, projected price change. Points mode: this round,
  // next three rounds, points per $1M. "Sort" adds price, ownership and points per game.
  const COLS = {
    cash: [
      { sort: "be", label: "BE" },
      { sort: "proj", label: "Proj" },
      { sort: "priceChange", label: "Chg" }
    ],
    points: [
      { sort: "proj", label: "Proj" },
      { sort: "pts3", label: "3 rds" },
      { sort: "ptsPerM", label: "/$1M" }
    ]
  };
  // Quick views as chips beside Sort (same views as the side menu)
  const CHIPS = [
    { view: "all", label: "All" },
    { view: "squad", label: "My players" },
    { view: "cows", label: "Cash cows" },
    { view: "bleeding", label: "Bleeding" },
    { view: "topscorers", label: "Top scorers" },
    { view: "fourgames", label: "4 games" },
    { view: "injured", label: "Injured" },
    { view: "watchlist", label: "Watchlist" }
  ];
  const MORE_SORTS = [
    { sort: "price", label: "Price" },
    { sort: "owned", label: "Ownership" },
    { sort: "ppgExp", label: "Points per game" },
    { sort: "name", label: "Name" }
  ];

  function css() {
    const s = document.createElement("style");
    s.textContent = `
      .m-tabs, .m-market { display: none; }
      @media ${PHONE} {
        /* Room for the iPhone status bar / safe area on top and the tab bar on the bottom */
        .app-shell { padding-top: env(safe-area-inset-top) !important; padding-bottom: calc(58px + env(safe-area-inset-bottom)) !important; }
        .sidebar { padding-top: calc(12px + env(safe-area-inset-top)) !important; }
        .view-header { padding-top: 12px !important; }
        /* The side menu (Settings, Install, Guide, About...) opens from ☰ top-left; the 5th tab is Versus */
        .mobile-menu-btn { display: inline-flex !important; width: 34px; height: 34px; flex-shrink: 0; margin-right: 2px; border-radius: 9px; }
        .mobile-menu-btn svg { width: 17px; height: 17px; }
        .m-tabs { display: grid; grid-template-columns: repeat(5, 1fr); position: fixed; left: 0; right: 0; bottom: 0; z-index: 80;
          height: calc(58px + env(safe-area-inset-bottom)); padding-bottom: env(safe-area-inset-bottom);
          background: rgba(var(--th-bar-rgb, 14, 14, 17), 0.88); backdrop-filter: blur(14px) saturate(1.4); -webkit-backdrop-filter: blur(14px) saturate(1.4);
          border-top: 1px solid var(--border-subtle); }
        .m-tab { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; border: none;
          background: transparent; color: var(--text-tertiary); font-family: var(--sans); font-size: 10.5px; font-weight: 550; cursor: pointer;
          -webkit-tap-highlight-color: transparent; transition: color 120ms ease; }
        .m-tab svg { width: 22px; height: 22px; transition: transform 160ms var(--ease-press, ease-out); }
        .m-tab:active svg { transform: scale(0.9); }
        .m-tab[aria-current="page"] { color: var(--text-primary); }
        .m-tab[aria-current="page"]::before { content: ""; position: absolute; top: 0; left: 30%; right: 30%; height: 2px; border-radius: 0 0 2px 2px; background: var(--accent); }
        .m-tab .m-dot { position: absolute; top: 9px; left: calc(50% + 8px); width: 7px; height: 7px; border-radius: 50%; background: var(--neg); box-shadow: 0 0 0 2px var(--th-well, #0e0e11); }
        .m-tab:focus-visible { outline: 2px solid var(--accent); outline-offset: -4px; border-radius: 10px; }

        /* Market: cards instead of the table */
        #marketTable, #showingCount { display: none !important; }
        .m-market { display: block; }
        .m-head { position: sticky; top: 0; z-index: 4; display: grid; grid-template-columns: minmax(0, 1fr) 46px 46px 66px; align-items: center;
          gap: 0 2px; padding: 0 12px 0 0; height: 42px; background: rgba(var(--th-bar-rgb, 12, 12, 14), 0.94); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
          border-bottom: 1px solid var(--border-subtle); }
        /* (2 Dec, Option B) quick views as chips in the same bar as Sort: one bar, scrolls sideways, columns stay put */
        .m-chips { display: flex; align-items: center; gap: 4px; min-width: 0; height: 42px; padding: 0 10px 0 8px; overflow-x: auto; scrollbar-width: none;
          -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 14px), transparent); mask-image: linear-gradient(90deg, #000 calc(100% - 14px), transparent); }
        .m-chips::-webkit-scrollbar { display: none; }
        .m-chip { flex-shrink: 0; height: 28px; padding: 0 8px; border-radius: 999px; border: 1px solid var(--border-subtle); background: transparent; color: var(--text-secondary);
          font-family: var(--sans); font-size: 11.5px; font-weight: 550; white-space: nowrap; cursor: pointer; -webkit-tap-highlight-color: transparent; transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease; }
        .m-chip:active { transform: scale(0.97); }
        .m-chip.on { background: var(--bg-active); color: var(--text-primary); border-color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.55); box-shadow: inset 0 -2px 0 var(--pos-bright); }
        .m-chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
        .m-sortsel { position: relative; flex-shrink: 0; display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 7px; border-radius: 999px;
          border: 1px solid var(--border-default); color: var(--text-secondary); font-size: 11.5px; font-weight: 550; }
        .m-sortsel b { color: var(--text-primary); font-weight: 600; }
        .m-sortsel svg { width: 11px; height: 11px; }
        .m-sortsel select { position: absolute; inset: 0; opacity: 0; font-size: 16px; }
        .m-col { height: 38px; border: none; background: transparent; color: var(--text-tertiary); font-family: var(--sans); font-size: 11.5px; font-weight: 600;
          text-align: right; padding: 0 2px; cursor: pointer; -webkit-tap-highlight-color: transparent; white-space: nowrap; }
        .m-col[aria-sort] { color: var(--text-primary); }
        .m-col .m-arrow { font-size: 9px; margin-left: 2px; color: var(--accent); }
        .m-card { width: 100%; display: grid; grid-template-columns: 40px minmax(0, 1fr) 46px 46px 66px; align-items: center; gap: 0 2px;
          padding: 9px 12px 9px 10px; border: none; border-bottom: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.04); background: transparent; color: var(--text-primary);
          text-align: left; font-family: var(--sans); cursor: pointer; -webkit-tap-highlight-color: transparent; transition: background-color 120ms ease; }
        .m-card:active { background: var(--bg-hover); }
        .m-card .sc-avatar { width: 40px !important; height: 40px !important; }
        .m-ava { position: relative; width: 40px; height: 40px; }
        .m-card.sq .m-ava::after { content: ""; position: absolute; inset: -2px; border-radius: 50%; border: 2px solid var(--accent); pointer-events: none; }
        .m-sq { position: absolute; right: -3px; bottom: -3px; padding: 0 3px; border-radius: 4px; background: var(--accent); color: #fff; font-size: 8.5px; font-weight: 700; line-height: 13px; }
        .m-who { min-width: 0; padding-left: 10px; }
        .m-name { display: flex; align-items: center; gap: 5px; font-size: 14.5px; font-weight: 550; line-height: 1.25; }
        .m-name > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .m-sub { margin-top: 2px; font-size: 11.5px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
        .m-sub .m-g4 { color: var(--pos-bright); font-weight: 600; }
        .m-tag { flex-shrink: 0; padding: 0 4px; border-radius: 4px; font-size: 9.5px; font-weight: 700; line-height: 15px; }
        .m-tag.out { background: var(--neg-bg); color: var(--th-neg-ink, #FCA5A5); }
        .m-tag.dtd { background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.12); color: var(--th-gold-ink, #e8c25a); }
        .m-tag.dnp { background: rgba(var(--th-ink, 255, 255, 255), 0.06); color: var(--text-tertiary); }
        .m-tag.surge { background: rgba(var(--th-mint-rgb, 52, 211, 153), 0.12); color: var(--pos-bright); }
        .m-num { text-align: right; font-family: var(--mono); font-size: 14px; font-weight: 500; color: var(--text-secondary); white-space: nowrap; line-height: 1.15; }
        .m-num.on { color: var(--text-primary); font-weight: 650; }
        /* Owner, 2 Dec: a rise is ALWAYS green and a fall ALWAYS red, sorted or not */
        .m-num.m-up, .m-num.m-up.on { color: var(--pos-bright); }
        .m-num.m-down, .m-num.m-down.on { color: var(--neg-soft); }
        .m-card .m-num:last-child { font-size: 13.5px; }
        .m-num small { display: block; font-size: 10.5px; font-weight: 500; }
        .m-card.dim { opacity: 0.55; }
        .m-more { display: block; width: calc(100% - 24px); margin: 12px; height: 42px; border-radius: 10px; border: 1px solid var(--border-default);
          background: transparent; color: var(--text-secondary); font-size: 13px; font-weight: 600; font-family: var(--sans); }
        .m-empty { padding: 40px 20px; text-align: center; color: var(--text-tertiary); font-size: 13px; }

        /* "Your round" shrinks to a compact summary: the tab bar replaces its buttons */
        .yr:not([hidden]) { gap: 8px !important; padding: 10px 12px !important; margin: 8px 10px 2px !important; border-radius: 12px !important; cursor: pointer; }
        .yr-go { display: none !important; }
        .yr-big { font-size: 22px !important; }
        .yr-v { font-size: 13.5px !important; }
        .yr-nums { gap: 8px !important; }
        /* The partly-filled import banner fits on one line */
        .imp-banner.partial .ghost-btn { display: none; }
        .imp-banner.partial { flex-wrap: nowrap !important; margin: 8px 10px 2px !important; }
        .imp-banner.partial .imp-copy { flex: 1 1 0 !important; }
        .imp-banner.partial .imp-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      }
      @media ${PHONE} {
        /* My Squad as a board (like a team sheet): two starters per position side by side across the full width, full
           names, the bench as its own section below (owner, 2 Dec: Option B) */
        .lc-svg { display: none; }
        .lc-grid { grid-template-columns: minmax(0, 1fr) !important; gap: 10px !important; padding: 8px !important; align-items: start; }
        .lc-bench-stack { display: grid !important; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 5px !important; }
        .lc-board-card, .lc-bench-panel { padding: 8px 6px 8px !important; background: rgba(var(--th-ink, 255, 255, 255), 0.015) !important; border-color: var(--border-subtle) !important; border-radius: 12px !important; }
        .lc-section-head { margin: 0 0 4px !important; justify-content: center !important; }
        .lc-section-hint { display: none !important; }
        .lc-section-title { font-size: 11.5px !important; background: transparent !important; }
        .lc-formation { gap: 2px !important; max-width: none !important; }
        .lc-pair-row { display: grid !important; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important; gap: 0 5px !important; }
        .lc-pair-row > .lc-pos-lbl, .lc-center-wrap .lc-pos-lbl { grid-column: 1 / -1; display: block !important; position: static !important; transform: none !important;
          margin: 5px 0 3px !important; text-align: center !important; font-size: 9.5px !important; letter-spacing: 0.06em; color: var(--text-tertiary); border: none !important; }
        .lc-center-row { display: grid !important; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 5px; }
        .lc-center-wrap { grid-column: 1 / -1; display: grid !important; grid-template-columns: minmax(0, 1fr); width: calc(50% - 2.5px) !important; min-width: 0 !important; margin: 0 auto; }
        .lc-tile { min-height: 0 !important; padding: 6px 7px 6px 9px !important; gap: 2px !important; box-shadow: none !important; border-radius: 8px !important; overflow: visible !important; }
        .lc-tile::before { border-radius: 8px 0 0 8px; }
        /* Card = name on line 1 (full width), status + score on line 2 */
        .lc-tile:not(.is-empty) { display: grid !important; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name name" "fin score"; align-items: end; column-gap: 4px; }
        .lc-tile .lc-top { display: contents !important; }
        .lc-tile .lc-pace { grid-column: 1 / -1; grid-row: 3; margin: 4px 0 1px; }
        .lc-tile .lc-id { grid-area: name; }
        .lc-tile .lc-score-col { grid-area: score; flex-direction: row !important; align-items: baseline !important; gap: 3px !important; }
        .lc-tile:not(.is-empty) .lc-foot { grid-area: fin; min-width: 0; }
        .lc-tile .sc-avatar { display: none !important; }
        .lc-tile .lc-id { gap: 0 !important; min-width: 0; }
        .lc-tile .lc-name { font-size: 13px !important; font-weight: 650 !important; }
        .lc-tile .lc-nm-full { display: inline; }
        .lc-tile .lc-nm-short { display: none; }
        .lc-tile .lc-sub { display: none !important; }
        .lc-tile .lc-name-col { padding: 0 !important; }
        .lc-tile .lc-score-col { gap: 6px !important; }
        .lc-tile .lc-pts { font-size: 15px !important; line-height: 1.15; }
        .lc-tile .lc-live-to { font-size: 10px !important; }
        /* "3G" is its own small tag, clearly apart from the score (owner, 2 Dec: "633G") */
        .lc-tile .lc-g { order: -1; align-self: center; font-family: var(--sans) !important; font-size: 10px !important; font-weight: 600; line-height: 15px;
          padding: 0 5px; border-radius: 4px; background: rgba(var(--th-ink, 255, 255, 255), 0.06); }
        .lc-tile .lc-g.g4 { background: var(--pos-bg); }
        .lc-tile .lc-g.g2 { background: var(--warn-bg); }
        .lc-tile .lc-foot { position: static !important; padding: 0 !important; border: none !important; margin: 0 !important; }
        .lc-tile .lc-acts, .lc-tile .lc-badges { display: none !important; }
        .lc-tile .lc-fin { font-size: 9.5px !important; }
        .lc-tile .lc-fin .lc-glock, .lc-tile .lc-fin-chg { display: none; }
        .lc-tile .lc-livepips i { width: 5px !important; height: 5px !important; }
        .lc-tile .lc-now { font-size: 9.5px !important; }
        .lc-drop-strip { display: none !important; }
        .lc-tile.is-cap::after, .lc-tile.is-vc::after { position: absolute; right: 6px; top: -6px; z-index: 2; padding: 0 4px; border-radius: 4px;
          font-size: 8.5px; font-weight: 800; line-height: 13px; box-shadow: 0 0 0 2px var(--th-well, #0e0e11); }
        .lc-tile.is-cap::after { content: "C"; background: var(--warn); color: var(--th-on-signal, #161004); }
        .lc-tile.is-vc::after { content: "VC"; background: var(--accent); color: #fff; }
        .lc-tile.is-empty { min-height: 44px !important; padding: 6px !important; }
        .lc-tile.is-empty .lc-sugg { display: none !important; }
        .lc-tile.is-empty .lc-empty-main { font-size: 11px; }
        .lc-bench-stack { gap: 5px !important; }
        .lc-bench-panel .lc-section-head { margin-bottom: 6px !important; }
        /* The hero numbers under the score: one line each, never running into the next column */
        .lc-hsub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; display: block; }
        /* (1 Dec phone pass) the hero numbers wrap two to a row instead of a hidden swipe row */
        .lc-hstats { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)); overflow: visible !important; row-gap: 10px !important; width: 100% !important; margin: 0 !important; padding: 2px 0 4px !important; }
        .lc-hstat { flex: none !important; min-width: 0; }
        .lc-hstats .lc-hstat:nth-child(odd) { padding-left: 0 !important; border-left: none !important; }
        .imp-pre { display: none; }

        /* Bottom sheet (player actions) */
        .m-sheet-bg { position: fixed; inset: 0; z-index: 96; background: rgba(0, 0, 0, calc(0.55 * var(--th-shadow, 1))); opacity: 0; transition: opacity 240ms ease; }
        .m-sheet { position: fixed; left: 0; right: 0; bottom: 0; z-index: 97; padding: 8px 14px calc(14px + env(safe-area-inset-bottom));
          border-radius: 16px 16px 0 0; background: var(--th-card, #17171b); border-top: 1px solid var(--border-default); box-shadow: 0 -12px 40px rgba(0, 0, 0, calc(0.5 * var(--th-shadow, 1)));
          transform: translateY(100%); transition: transform 300ms cubic-bezier(0.32, 0.72, 0, 1); }
        .m-sheet.open { transform: translateY(0); }
        .m-sheet-bg.open { opacity: 1; }
        .m-grab { width: 36px; height: 4px; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.18); margin: 0 auto 12px; }
        .m-sheet-head { display: flex; align-items: center; gap: 12px; padding: 0 2px 12px; border-bottom: 1px solid var(--border-subtle); margin-bottom: 8px; }
        .m-sheet-head .sc-avatar { width: 44px !important; height: 44px !important; }
        .m-sheet-name { font-size: 16px; font-weight: 650; }
        .m-sheet-sub { font-size: 12px; color: var(--text-tertiary); margin-top: 2px; }
        .m-sheet-note { font-size: 12px; color: var(--text-secondary); background: rgba(var(--th-ink, 255, 255, 255), 0.04); border-radius: 8px; padding: 8px 10px; margin: 4px 0 8px; }
        .m-act { width: 100%; display: flex; align-items: center; gap: 12px; height: 48px; padding: 0 6px; border: none; border-radius: 10px; background: transparent;
          color: var(--text-primary); font-family: var(--sans); font-size: 15px; font-weight: 550; text-align: left; cursor: pointer; -webkit-tap-highlight-color: transparent; }
        .m-act:active { background: var(--bg-hover); }
        .m-act[disabled] { color: var(--text-tertiary); }
        .m-act .m-act-ico { width: 30px; height: 30px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; background: rgba(var(--th-ink, 255, 255, 255), 0.06);
          font-size: 12px; font-weight: 800; flex-shrink: 0; }
        .m-act .m-act-ico svg { width: 15px; height: 15px; }
        .m-act.danger { color: var(--th-neg-ink, #FCA5A5); }
        .m-act small { margin-left: auto; font-size: 12px; color: var(--text-tertiary); font-weight: 500; }
      }
      @media ${PHONE} {
        /* Trade Advisor: compact suggestion cards (names on top, the three numbers + Add on one line) */
        .ta-title { display: none; }
        .ta-sug { grid-template-columns: auto auto minmax(0, 1fr) auto !important; grid-template-areas: "sw sw sw sw" "pts cash ch act" !important;
          gap: 8px 14px !important; padding: 11px 12px !important; align-items: center !important; }
        .ta-sug .ta-stat { padding: 0 !important; background: none !important; border-radius: 0 !important; gap: 1px !important; }
        .ta-sug .ta-l { display: none !important; }
        .ta-sug .ta-v { font-size: 16px !important; line-height: 1.1; }
        .ta-sug .ta-v.sm { font-size: 13.5px !important; }
        /* (the "pts" unit is in the markup since 1 Dec) */
        .ta-sug .ta-this { font-size: 10.5px !important; }
        .ta-sug .ta-chance { align-items: flex-start !important; min-width: 0 !important; }
        .ta-sug .ta-conf { white-space: normal !important; font-size: 11.5px !important; line-height: 1.25; }
        .ta-sug .ta-meter { width: 64px !important; }
        .ta-sug .ta-act { flex-direction: column !important; align-items: flex-end !important; }
        .ta-sug .ta-bank { display: none; }
        .ta-sug .ta-act .ta-add { height: 34px !important; padding: 0 13px !important; font-size: 13px !important; }
        .ta-sug .ta-sw-meta { font-size: 11px; }
        .ta-list { gap: 8px !important; }
        /* My Squad header buttons: smaller, so the squad starts higher up */
        #moduleHeaderActions .ghost-btn, #moduleHeaderActions .lc-import-btn { height: 32px; padding: 0 10px; font-size: 12.5px; }
      }
      @media ${PHONE} {
        /* "How it works": a full-width panel under the header, scrolls if long (it ran off the right edge on iPhones) */
        .guide-popover { position: fixed !important; left: 10px !important; right: 10px !important; top: calc(64px + env(safe-area-inset-top)) !important; width: auto !important; max-width: none !important;
          max-height: calc(100dvh - 150px); overflow-y: auto; overscroll-behavior: contain; transform-origin: top center !important; z-index: 95 !important; }
        /* Live alerts don't pop up over the page on phones: they wait in the bell (owner's call, 30 Nov) */
        .nt-toasts { display: none !important; }
      }
      .m-install { display: none; }
      @media ${PHONE} {
        .m-install { display: flex; align-items: center; gap: 10px; width: calc(100% - 16px); margin: 4px 8px 10px; padding: 10px 12px; border-radius: 10px;
          border: 1px solid rgba(var(--th-mint-rgb, 34, 197, 139), 0.35); background: var(--pos-bg); color: var(--pos-bright); font-family: var(--sans); font-size: 13px; font-weight: 600; text-align: left; cursor: pointer; }
        .m-install img { width: 28px; height: 28px; border-radius: 7px; }
        .m-install small { display: block; font-size: 11px; font-weight: 500; color: var(--text-secondary); margin-top: 1px; }
        .m-steps { margin: 4px 2px 6px; padding-left: 20px; font-size: 14px; line-height: 1.6; color: var(--text-secondary); }
        .m-steps b { color: var(--text-primary); }
      }
      @media (display-mode: standalone) { .m-install { display: none !important; } }
      @media ${PHONE} and (display-mode: standalone) {
        /* iOS Home Screen apps (status-bar-style="black" + iOS 26 status-bar blur) can report 0px for
           safe-area-inset-top while still overlapping the top ~14px of the header. max() adds clearance
           without double-padding devices that report a real inset. */
        .app-shell { padding-top: max(env(safe-area-inset-top), 16px) !important; }
        .sidebar { padding-top: calc(12px + max(env(safe-area-inset-top), 16px)) !important; }
        .inspector.open { padding-top: max(env(safe-area-inset-top), 16px) !important; }
        .guide-popover { top: calc(64px + max(env(safe-area-inset-top), 16px)) !important; }
        .nt-panel { top: calc(12px + max(env(safe-area-inset-top), 16px)) !important; }
      }
      @media ${PHONE} and (prefers-reduced-motion: reduce) { .m-tab svg, .m-sheet, .m-sheet-bg { transition: none; } }
    `;
    document.head.appendChild(s);
  }

  function tabBar() {
    const nav = document.createElement("nav");
    nav.className = "m-tabs";
    nav.setAttribute("aria-label", "Main");
    nav.innerHTML = TABS.map((t) => `<button type="button" class="m-tab" data-m-tab="${t.key}">${ICONS[t.key]}<span>${t.label}</span></button>`).join("");
    document.body.appendChild(nav);
    nav.addEventListener("click", (e) => {
      const b = e.target.closest("[data-m-tab]");
      if (!b) return;
      const k = b.dataset.mTab;
      const S = window.SCHOOPS;
      if (k === "market" && S.getState().activeNav === "market") {
        // Second tap on Market: back to the top of the list
        const body = document.getElementById("marketScrollBody");
        if (body) body.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      S.setActiveNav(k);
    });
    return nav;
  }

  function syncTabs(nav) {
    const S = window.SCHOOPS, st = S.getState();
    nav.querySelectorAll("[data-m-tab]").forEach((b) => {
      const on = b.dataset.mTab === st.activeNav;
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    // Red dot on Live while any game is on
    const liveBtn = nav.querySelector('[data-m-tab="live"]');
    const L = window.SchoopsLive;
    let liveNow = false;
    try { liveNow = !!(L && L.anyLive && L.anyLive()); } catch (err) { liveNow = false; }
    let dot = liveBtn.querySelector(".m-dot");
    if (liveNow && !dot) { dot = document.createElement("i"); dot.className = "m-dot"; dot.setAttribute("aria-label", "Games live now"); liveBtn.appendChild(dot); }
    if (!liveNow && dot) dot.remove();
  }

  function tagFor(p) {
    const off = String(p.injuryOfficial || "").toLowerCase();
    if (off === "available") return "";
    if (off === "out") return `<span class="m-tag out">OUT</span>`;
    if (off === "doubtful") return `<span class="m-tag out">DOUBT</span>`;
    if (off === "questionable") return `<span class="m-tag dtd">Q</span>`;
    if (off === "probable") return `<span class="m-tag dtd">PROB</span>`;
    const s = String(p.injuryStatus || "").toLowerCase();
    if (s) {
      if (s.startsWith("out")) return `<span class="m-tag out">OUT</span>`;
      if (s.includes("susp")) return `<span class="m-tag out">SUSP</span>`;
      if (s.includes("day")) return `<span class="m-tag dtd">DTD</span>`;
      return `<span class="m-tag out">INJ</span>`;
    }
    if (p.isLikelyDnp || p.isFringeDnp) return `<span class="m-tag dnp">DNP</span>`;
    if (p.cashPeak) return `<span class="m-tag dtd">PEAK</span>`;
    if (p.schedJump4) return `<span class="m-tag surge">→${p.gamesNext}G</span>`;
    return "";
  }

  function cell(p, sort, on) {
    const S = window.SCHOOPS;
    const cls = `m-num ${on ? "on" : ""}`;
    switch (sort) {
      case "be": {
        if (p.be === null || p.be === undefined) return `<span class="${cls}">—</span>`;
        const rf = p.roundFinish;
        const d = p.dist;
        if (rf && rf.atFloor && p.priceChange >= 0 && (d === null || d < 0)) {
          return `<span class="${cls}">${p.be}<small class="muted-text">at floor</small></span>`;
        }
        if (d === null || d === undefined) return `<span class="${cls}">${p.be}</span>`;
        return `<span class="${cls}">${p.be}<small class="${d >= 0 ? "pos-text" : "neg-text"}">${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d)}</small></span>`;
      }
      case "proj": return `<span class="${cls}">${p.proj}<small class="dim-text">${p.games}G</small></span>`;
      case "priceChange": return `<span class="${cls} ${p.priceChange > 0 ? "m-up" : p.priceChange < 0 ? "m-down" : ""}">${S.formatMoney(p.priceChange)}</span>`;
      case "pts3": return `<span class="${cls}">${p.pts3}</span>`;
      case "ptsPerM": return `<span class="${cls} ${p.ptsPerM >= 15 ? "pos-text" : ""}">${p.ptsPerM === null ? "—" : p.ptsPerM.toFixed(1)}</span>`;
      default: return `<span class="${cls}"></span>`;
    }
  }

  function renderMarket() {
    const S = window.SCHOOPS, st = S.getState();
    const body = document.getElementById("marketScrollBody");
    if (!body) return;
    let box = document.getElementById("mMarket");
    if (!box) {
      box = document.createElement("div");
      box.id = "mMarket";
      box.className = "m-market";
      body.insertBefore(box, body.firstChild);
    }
    const mode = st.marketMode === "points" ? "points" : "cash";
    const cols = COLS[mode];
    const rows = st.visibleRows || [];
    const sortLabel = (cols.find((c) => c.sort === st.sortKey) || MORE_SORTS.find((c) => c.sort === st.sortKey) || { label: "Sort" }).label;
    const opts = [...cols.map((c) => ({ ...c, label: { BE: "Breakeven", Proj: "Projection", Chg: "Price change", "3 rds": "Points, next 3 rounds", "/$1M": "Points per $1M" }[c.label] || c.label })), ...MORE_SORTS];
    const arrow = st.sortDir === "asc" ? "▲" : "▼";
    const view = st.activeView || "all";
    const head = `<div class="m-head">
        <div class="m-chips" role="group" aria-label="Sort and quick views">
          <label class="m-sortsel"><span>Sort</span> <b>${S.escapeHtml(sortLabel)}</b><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
            <select data-m-sort aria-label="Sort players by">${opts.map((o) => `<option value="${o.sort}" ${o.sort === st.sortKey ? "selected" : ""}>${o.label}</option>`).join("")}</select></label>
          ${CHIPS.map((c) => `<button type="button" class="m-chip ${c.view === view ? "on" : ""}" data-m-view="${c.view}" aria-pressed="${c.view === view}">${c.label}</button>`).join("")}
        </div>
        ${cols.map((c) => `<button type="button" class="m-col" data-m-col="${c.sort}" ${c.sort === st.sortKey ? `aria-sort="${st.sortDir === "asc" ? "ascending" : "descending"}"` : ""}>${c.label}${c.sort === st.sortKey ? `<span class="m-arrow">${arrow}</span>` : ""}</button>`).join("")}
      </div>`;
    const cards = rows.map((p) => {
      const dim = p.isRelevantOut || p.isFringeDnp || p.isZeroGames;
      const price = `$${(p.price / 1000000).toFixed(2)}M`;
      return `<button type="button" class="m-card ${p.inSquad ? "sq" : ""} ${dim ? "dim" : ""}" data-m-player="${S.escapeHtml(p.id)}">
        <span class="m-ava">${S.renderAvatar(p, 40)}${p.inSquad ? `<span class="m-sq">SQ</span>` : ""}</span>
        <span class="m-who"><span class="m-name"><span>${S.escapeHtml(p.name)}</span>${tagFor(p)}</span>
          <span class="m-sub">${S.escapeHtml(p.team)} · ${S.escapeHtml(p.pos)} · ${price}${p.games >= 4 ? ` · <span class="m-g4">4G</span>` : ""}</span></span>
        ${cols.map((c) => cell(p, c.sort, c.sort === st.sortKey)).join("")}
      </button>`;
    }).join("");
    const total = st.filteredCount || rows.length;
    const more = rows.length < total ? `<button type="button" class="m-more" data-m-showall>Show all ${total} players</button>` : "";
    box.innerHTML = head + (rows.length ? cards + more : `<div class="m-empty">No players match this view.</div>`);
  }

  function onClick(e) {
    if (!isPhone()) return;
    const S = window.SCHOOPS;
    const card = e.target.closest("[data-m-player]");
    if (card) { S.openInspector(card.dataset.mPlayer); return; }
    const chip = e.target.closest("[data-m-view]");
    if (chip) {
      const v = chip.dataset.mView;
      const scroller = chip.parentElement, keep = scroller ? scroller.scrollLeft : 0;
      S.setActiveNav("market", v);
      const again = document.querySelector("#mMarket .m-chips");
      if (again) again.scrollLeft = keep;
      return;
    }
    const col = e.target.closest("[data-m-col]");
    if (col) { setSort(col.dataset.mCol); return; }
    if (e.target.closest("[data-m-showall]")) { S.getState().showAll = true; S.render(); return; }
    // The compact round summary opens My Squad (its own buttons are hidden on phones)
    const yr = e.target.closest("#yourRound");
    if (yr && !e.target.closest("button")) S.setActiveNav("court");
  }

  function setSort(key, keepDir) {
    const S = window.SCHOOPS, st = S.getState();
    // sortKey is what the list is ordered by; sortCol is the highlighted column (same names for these columns)
    if (st.sortKey === key && !keepDir) st.sortDir = st.sortDir === "asc" ? "desc" : "asc";
    else { st.sortKey = key; st.sortCol = key; st.sortDir = key === "name" || key === "be" ? "asc" : "desc"; }
    S.render();
  }

  // ---------- My Squad: player action sheet ----------
  let passThrough = false;
  function closeSheet() {
    const sh = document.querySelector(".m-sheet"), bg = document.querySelector(".m-sheet-bg");
    if (!sh) return;
    sh.classList.remove("open"); bg.classList.remove("open");
    const done = () => { sh.remove(); bg.remove(); };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) done(); else setTimeout(done, 300);
  }
  function openSheet(tile) {
    const S = window.SCHOOPS, st = S.getState();
    const cap = tile.querySelector("[data-set-cap]"), vc = tile.querySelector("[data-set-vc]");
    const pin = tile.querySelector("[data-toggle-lock]"), info = tile.querySelector("[data-inspect-player]"), rem = tile.querySelector("[data-remove-squad]");
    const id = (info && info.dataset.inspectPlayer) || (rem && rem.dataset.removeSquad);
    const p = id && st.computedById[id];
    if (!p) return;
    const locked = S.roundLock && S.roundLock.isLocked(p) && st.round === st.liveRound;
    const isCap = st.court.captainId === id, isVc = st.court.viceCaptainId === id;
    const pinned = !!(st.court.lockedBenchIds || {})[id];
    const score = (tile.querySelector(".lc-pts") || {}).textContent || "";
    const ico = (t) => `<span class="m-act-ico">${t}</span>`;
    const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const acts = [];
    if (cap) acts.push(`<button type="button" class="m-act" data-m-act="cap" ${isCap ? "disabled" : ""}>${ico("C")}${isCap ? "Captain" : "Make captain"}${isCap ? "<small>now</small>" : ""}</button>`);
    if (vc) acts.push(`<button type="button" class="m-act" data-m-act="vc" ${isVc ? "disabled" : ""}>${ico("VC")}${isVc ? "Vice-captain" : "Make vice-captain"}${isVc ? "<small>now</small>" : ""}</button>`);
    acts.push(`<button type="button" class="m-act" data-m-act="move">${ico(svg('<path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="m17 20 4-4-4-4"/><path d="M21 16H7"/>'))}Move or swap<small>then tap where</small></button>`);
    if (pin) acts.push(`<button type="button" class="m-act" data-m-act="pin">${ico(svg('<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'))}${pinned ? "Unpin from the bench" : "Pin to the bench"}<small>${pinned ? "" : "Optimise won't start him"}</small></button>`);
    acts.push(`<button type="button" class="m-act" data-m-act="info">${ico(svg('<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'))}Player profile</button>`);
    if (rem) acts.push(`<button type="button" class="m-act danger" data-m-act="rem">${ico(svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'))}Remove from squad</button>`);
    const bg = document.createElement("div"); bg.className = "m-sheet-bg";
    const sh = document.createElement("div"); sh.className = "m-sheet"; sh.setAttribute("role", "dialog"); sh.setAttribute("aria-modal", "true"); sh.setAttribute("aria-label", `${p.name}: actions`);
    sh.innerHTML = `<div class="m-grab" aria-hidden="true"></div>
      <div class="m-sheet-head">${S.renderAvatar(p, 44)}<div style="min-width:0"><div class="m-sheet-name">${S.escapeHtml(p.name)}</div>
        <div class="m-sheet-sub">${S.escapeHtml(p.team)} · ${S.escapeHtml(p.pos)} · $${(p.price / 1e6).toFixed(2)}M${score ? ` · ${S.escapeHtml(score.trim())} pts` : ""}</div></div></div>
      ${locked ? `<div class="m-sheet-note">His first game this round has started, so SuperCoach has locked him. Changes here only update SCHOOPS (use them to match your real lineup).</div>` : ""}
      ${acts.join("")}`;
    document.body.appendChild(bg); document.body.appendChild(sh);
    requestAnimationFrame(() => { bg.classList.add("open"); sh.classList.add("open"); });
    const first = sh.querySelector(".m-act:not([disabled])"); if (first) first.focus({ preventScroll: true });
    bg.addEventListener("click", closeSheet);
    sh.addEventListener("click", (e) => {
      const b = e.target.closest("[data-m-act]");
      if (!b || b.disabled) return;
      const a = b.dataset.mAct;
      closeSheet();
      const fire = (el) => { if (el) { passThrough = true; el.click(); passThrough = false; } };
      if (a === "cap") fire(cap);
      else if (a === "vc") fire(vc);
      else if (a === "pin") fire(pin);
      else if (a === "info") fire(info);
      else if (a === "rem") fire(rem);
      else if (a === "move") fire(tile);
    });
  }
  // Tapping a player on My Squad (phones) opens his action sheet instead of selecting him straight away.
  // While a swap is in progress (a tile is selected), taps go through so you can pick where he goes.
  function onSquadTap(e) {
    if (!isPhone() || passThrough) return;
    const tile = e.target.closest("#courtViewRoot .lc-tile[data-slot-key]:not(.is-empty)");
    if (!tile || document.querySelector("#courtViewRoot .lc-tile.selected")) return;
    e.preventDefault();
    e.stopPropagation();
    openSheet(tile);
  }

  // ---------- Install the app (home-screen icon) ----------
  let installEvt = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });
  function installButton() {
    const side = document.getElementById("sidebar");
    if (!side || document.querySelector(".m-install")) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "m-install";
    b.innerHTML = `<img src="icons/icon-192.png" alt=""><span>Install SCHOOPS<small>Home-screen icon, opens instantly, works on bad signal</small></span>`;
    const top = side.querySelector(".sb-top");
    if (top && top.nextSibling) side.insertBefore(b, top.nextSibling); else side.prepend(b);
    b.addEventListener("click", async () => {
      if (installEvt) { installEvt.prompt(); try { await installEvt.userChoice; } catch (err) {} installEvt = null; return; }
      // iPhone/iPad (and browsers without an install prompt): show the steps
      const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const bg = document.createElement("div"); bg.className = "m-sheet-bg";
      const sh = document.createElement("div"); sh.className = "m-sheet"; sh.setAttribute("role", "dialog"); sh.setAttribute("aria-modal", "true"); sh.setAttribute("aria-label", "Install SCHOOPS");
      sh.innerHTML = `<div class="m-grab" aria-hidden="true"></div>
        <div class="m-sheet-head"><img src="icons/icon-192.png" alt="" style="width:44px;height:44px;border-radius:11px"><div><div class="m-sheet-name">Install SCHOOPS</div>
          <div class="m-sheet-sub">Free · no app store · nothing to sign up for</div></div></div>
        <ol class="m-steps">${isIos
          ? `<li>Tap <b>Share</b> (the square with an arrow) at the bottom of Safari</li><li>Scroll down and tap <b>Add to Home Screen</b></li><li>Tap <b>Add</b></li>`
          : `<li>Open your browser's <b>menu</b> (⋮)</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b></li>`}</ol>
        <button type="button" class="m-act" data-m-close>Got it</button>`;
      document.body.appendChild(bg); document.body.appendChild(sh);
      requestAnimationFrame(() => { bg.classList.add("open"); sh.classList.add("open"); });
      const close = () => closeSheet();
      bg.addEventListener("click", close);
      sh.querySelector("[data-m-close]").addEventListener("click", close);
    });
  }

  function init() {
    const S = window.SCHOOPS;
    if (!S || !S.onRenderListeners) return;
    css();
    const nav = tabBar();
    installButton();
    document.addEventListener("click", onClick);
    document.addEventListener("click", onSquadTap, true);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
    document.addEventListener("change", (e) => { if (e.target.matches("[data-m-sort]")) setSort(e.target.value, true); });
    const update = () => {
      syncTabs(nav);
      if (isPhone() && S.getState().activeNav === "market") renderMarket();
    };
    S.onRenderListeners.push(update);
    document.addEventListener("schoops:live", () => syncTabs(nav));
    window.matchMedia(PHONE).addEventListener("change", () => S.render());
    update();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
