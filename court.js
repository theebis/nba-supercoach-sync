/* SCHOOPS — Linear Edition v12: My Court, Direct Squad Editing & Smart Optimiser
 * Loaded by index.html via <script src="court.js?v=12"></script>
 * Exposes window.SCHOOPS_SOLVER for tradelab.js exact Best-9-of-10 + 2x C scoring.
 */
(function () {
  "use strict";

  const STARTER_SLOTS = [
    { key: "PG1", label: "PG", req: "PG" },
    { key: "PG2", label: "PG", req: "PG" },
    { key: "SG1", label: "SG", req: "SG" },
    { key: "SG2", label: "SG", req: "SG" },
    { key: "C1",  label: "C",  req: "C", single: true },
    { key: "SF1", label: "SF", req: "SF" },
    { key: "SF2", label: "SF", req: "SF" },
    { key: "PF1", label: "PF", req: "PF" },
    { key: "PF2", label: "PF", req: "PF" },
    { key: "FLX", label: "FLX", req: "ANY", single: true }
  ];

  const BENCH_SLOTS = [
    { key: "B_PG", label: "PG", req: "PG" },
    { key: "B_SG", label: "SG", req: "SG" },
    { key: "B_C",  label: "C",  req: "C" },
    { key: "B_SF", label: "SF", req: "SF" },
    { key: "B_PF", label: "PF", req: "PF" }
  ];

  const ALL_SLOTS = [...STARTER_SLOTS, ...BENCH_SLOTS];
  const SLOT_BY_KEY = {};
  ALL_SLOTS.forEach((s) => { SLOT_BY_KEY[s.key] = s; });

  const STARTER_KEYS = new Set(STARTER_SLOTS.map((s) => s.key));
  const SQUAD_SIZE = 15;
  const VALID_POS = new Set(["PG", "SG", "SF", "PF", "C"]);

  const ICON_LOCK_CLOSED = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
  const ICON_LOCK_OPEN = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`;
  const ICON_INFO = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`;
  const ICON_REMOVE = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
  const ICON_BOLT = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
  const ICON_CHECK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>`;
  const ICON_UPLOAD = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`;
  const ICON_PHONE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="11" y1="18" x2="13" y2="18"/></svg>`;
  const ICON_UNDO = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>`;
  const ICON_PLUS = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;

  const ui = {
    selectedSource: null,
    bannerMsg: null,      // { text, tone, undoPayload? }
    bannerTimer: null,
    movedIds: new Set(),
    movedTimer: null,
    pickerOpen: false,
    pickerTargetSlot: null, // optional slotKey when triggered from an empty slot
    pickerPosFilter: "ALL",
    pickerQuery: "",
    pickerFlash: null       // "Added X" confirmation while adding several players in a row
  };

  function injectStyles() {
    if (document.getElementById("schoops-court-styles")) return;
    const style = document.createElement("style");
    style.id = "schoops-court-styles";
    style.textContent = `
      @keyframes lcBannerIn {
        from { opacity: 0; transform: translateY(-2px); }
        to { opacity: 1; transform: translateY(0); }
      }

      @keyframes lcMovedRing {
        0% { box-shadow: 0 0 0 2px var(--pos-bright), 0 8px 24px rgba(var(--th-mint-rgb, 34, 197, 139), 0.22); }
        100% { box-shadow: 0 0 0 1px rgba(var(--th-ink, 255, 255, 255), 0.07), 0 3px 10px rgba(0, 0, 0, calc(0.28 * var(--th-shadow, 1))); }
      }

      /* Smart High-Visibility Optimise CTA */
      .opt-cta-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 32px;
        padding: 0 14px;
        border-radius: 6px;
        font-size: 12.5px;
        font-weight: 700;
        letter-spacing: 0.01em;
        cursor: pointer;
        white-space: nowrap;
        transition: filter var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-press);
      }

      .opt-cta-btn:active { transform: scale(0.97); }

      .opt-cta-btn.needs-opt {
        background: var(--pos);
        border: 1px solid var(--th-pos-ink, #4ADEA8);
        color: var(--th-on-signal, #051A11);
      }
      .opt-cta-btn.needs-opt:hover { filter: brightness(1.08); }

      .opt-cta-btn.apply-locks {
        background: var(--warn);
        border: 1px solid var(--warn-bright);
        color: var(--th-on-signal, #161004);
      }
      .opt-cta-btn.apply-locks:hover { filter: brightness(1.07); }

      .opt-cta-btn.is-optimal {
        background: var(--pos-bg);
        border: 1px solid rgba(var(--th-mint-rgb, 34, 197, 139), 0.36);
        color: var(--pos-bright);
        font-weight: 600;
      }
      .opt-cta-btn.is-optimal:hover {
        background: rgba(var(--th-mint-rgb, 34, 197, 139), 0.2);
        border-color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.55);
      }

      .lc-wrap {
        display: flex;
        flex-direction: column;
        min-height: 100%;
      }

      /* Telemetry Bar matching Market context-strip */
      .lc-strip {
        min-height: 38px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        flex-wrap: wrap;
        padding: 6px 18px;
        border-bottom: 1px solid var(--border-subtle);
        background: rgba(var(--th-ink, 255, 255, 255), 0.012);
        font-size: 12px;
      }

      .lc-metrics {
        display: flex;
        align-items: center;
        gap: 20px;
        flex-wrap: wrap;
      }

      .lc-m {
        display: inline-flex;
        align-items: baseline;
        gap: 6px;
        color: var(--text-tertiary);
      }

      .lc-m strong {
        font-family: var(--mono);
        font-weight: 600;
        color: var(--text-primary);
        font-size: 12.5px;
      }

      .lc-banner {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-family: var(--mono);
        font-size: 11.5px;
        padding: 4px 10px;
        border-radius: 6px;
        background: var(--bg-active);
        color: var(--text-primary);
        animation: lcBannerIn 150ms var(--ease-out) both;
      }

      .lc-banner.pos { background: var(--pos-bg); color: var(--pos-bright); }
      .lc-banner.warn { background: var(--warn-bg); color: var(--warn-bright); }
      .lc-banner.neg { background: var(--neg-bg); color: var(--neg-soft); }

      .lc-undo-btn {
        background: rgba(var(--th-ink, 255, 255, 255), 0.12);
        border: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.22);
        color: var(--text-primary);
        font-family: var(--sans);
        font-size: 11px;
        font-weight: 600;
        padding: 1px 8px;
        border-radius: 4px;
        cursor: pointer;
      }
      .lc-undo-btn { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px 0 8px; font-size: 12px;
        transition: background-color 120ms ease, transform 160ms var(--ease-press, ease-out); }
      .lc-undo-btn:active { transform: scale(0.96); }
      @media (hover: hover) { .lc-undo-btn:hover { background: rgba(var(--th-ink, 255, 255, 255), 0.2); } }
      .lc-undo-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

      /* Spacious Stretched 2-Column Layout */
      .lc-grid {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 384px;
        gap: 18px;
        padding: 18px;
        align-items: start;
      }

      body.density-compact .lc-grid {
        grid-template-columns: minmax(0, 1fr) 324px;
        gap: 14px;
        padding: 14px;
      }

      @media (max-width: 1140px) {
        .lc-grid { grid-template-columns: 1fr; }
      }

      .lc-board-card {
        background: var(--th-well, #0D0D10);
        border: 1px solid var(--border-subtle);
        border-radius: 10px;
        padding: 16px 20px 22px;
        position: relative;
        overflow: hidden;
      }

      .lc-section-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 16px;
        position: relative;
        z-index: 2;
      }

      .lc-section-title {
        font-size: 12.5px;
        font-weight: 600;
        color: var(--text-secondary);
      }

      .lc-section-hint {
        font-size: 11.5px;
        color: var(--text-tertiary);
      }

      /* Labels sit on a solid chip so the court lines don't strike through them */
      .lc-board-card .lc-section-title,
      .lc-board-card .lc-section-hint {
        background: var(--th-well, #0D0D10);
        padding: 1px 6px;
        border-radius: 4px;
      }
      .lc-board-card .lc-section-head { margin-left: -6px; margin-right: -6px; }
      @media (max-width: 760px) { .lc-board-card .lc-section-hint { display: none; } }

      .lc-svg {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
        opacity: 0.095;
        z-index: 0;
      }

      /* Generous Symmetrical Formation (Stretched cleanly to 820px max) */
      .lc-formation {
        position: relative;
        z-index: 1;
        max-width: 820px;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        gap: 13px;
      }

      body.density-compact .lc-formation {
        max-width: 630px;
        gap: 10px;
      }

      .lc-pair-row {
        display: grid;
        grid-template-columns: 32px minmax(0, 1fr) minmax(0, 1fr);
        align-items: center;
        gap: 13px;
      }

      .lc-center-row {
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .lc-center-wrap {
        width: calc(50% - 22px);
        min-width: 280px;
        position: relative;
      }

      .lc-pos-lbl {
        font-family: var(--mono);
        font-size: 11px;
        font-weight: 600;
        color: var(--text-tertiary);
        text-align: right;
      }

      .lc-center-wrap .lc-pos-lbl {
        position: absolute;
        right: calc(100% + 12px);
        top: 50%;
        transform: translateY(-50%);
      }

      @media (max-width: 720px) {
        .lc-pair-row { grid-template-columns: 1fr; gap: 8px; }
        .lc-pos-lbl { text-align: left; }
        .lc-center-wrap { width: 100%; min-width: 0; }
        .lc-center-wrap .lc-pos-lbl { position: static; transform: none; display: block; margin-bottom: 5px; }
      }

      .lc-bench-panel {
        background: var(--th-well, #0D0D10);
        border: 1px solid var(--border-subtle);
        border-radius: 10px;
        padding: 16px;
      }

      .lc-bench-stack {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      /* Scaled-Up Comfortable Linear Player Tile */
      .lc-tile {
        background: var(--th-card, #141418);
        border: 1px solid var(--border-subtle);
        border-radius: 8px;
        padding: 10px 13px 9px 14px;
        cursor: pointer;
        user-select: none;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 8px;
        min-height: 86px;
        position: relative;
        overflow: hidden;
        box-shadow: 0 3px 10px rgba(0, 0, 0, calc(0.28 * var(--th-shadow, 1)));
        transition: background-color 120ms var(--ease-out), border-color 120ms var(--ease-out), transform 110ms var(--ease-press), opacity 130ms var(--ease-out);
      }

      body.density-compact .lc-tile {
        padding: 8px 10px 7px 11px;
        min-height: 70px;
        gap: 6px;
      }

      .lc-tile::before {
        content: "";
        position: absolute;
        left: 0;
        top: 7px;
        bottom: 7px;
        width: 3px;
        border-radius: 2px;
        background: var(--team-accent, rgba(var(--th-ink, 255, 255, 255), 0.14));
      }

      .lc-tile:active { transform: scale(0.985); }

      @media (hover: hover) and (pointer: fine) {
        .lc-tile:hover {
          background: var(--th-raise, #1A1A20);
          border-color: var(--border-strong);
        }
      }

      .lc-tile.is-empty {
        background: rgba(var(--th-ink, 255, 255, 255), 0.016);
        border-style: dashed;
        border-color: var(--border-default);
        align-items: center;
        justify-content: center;
        color: var(--text-secondary);
        font-family: var(--mono);
        font-size: 11.5px;
        box-shadow: none;
      }
      .lc-tile.is-empty::before { display: none; }
      .lc-tile.is-empty:hover {
        border-color: var(--pos);
        color: var(--pos-bright);
        background: rgba(var(--th-mint-rgb, 34, 197, 139), 0.06);
      }

      .lc-tile.is-cap { border-color: rgba(var(--th-gold-rgb, 229, 160, 50), 0.55); }
      .lc-tile.is-vc { border-color: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.5); }
      .lc-tile.is-drop { opacity: 0.64; }
      .lc-tile.is-locked { border-color: rgba(var(--th-gold-rgb, 229, 160, 50), 0.42); }
      .lc-tile.selected { border-color: var(--text-primary); background: var(--th-raise, #202026); }
      .lc-tile.valid-target { border-color: var(--pos-bright); border-style: dashed; background: rgba(var(--th-mint-rgb, 34, 197, 139), 0.08); }
      .lc-tile.just-moved { animation: lcMovedRing 300ms var(--ease-out) both; }

      .lc-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }

      .lc-id {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }

      .lc-name-col { min-width: 0; display: flex; flex-direction: column; gap: 2px; overflow: hidden; }

      .lc-nm-short { display: none; }
      .lc-name {
        font-size: 14px;
        font-weight: 600;
        color: var(--text-primary);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        line-height: 1.25;
      }

      body.density-compact .lc-name { font-size: 12.5px; }

      .lc-sub {
        font-family: var(--mono);
        font-size: 11px;
        color: var(--text-tertiary);
        display: flex;
        align-items: center;
        gap: 5px;
        /* narrow tiles (profile open at 1440): clip the team · position · price line instead of running into the score */
        white-space: nowrap;
        overflow: hidden;
        min-width: 0;
      }

      body.density-compact .lc-sub { font-size: 10px; }

      .lc-score-col {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        flex-shrink: 0;
        gap: 2px;
      }

      .lc-pts {
        font-family: var(--mono);
        font-size: 17px;
        font-weight: 700;
        color: var(--text-primary);
        line-height: 1.1;
      }

      body.density-compact .lc-pts { font-size: 14px; }

      .lc-pts.cap { color: var(--warn-bright); }
      .lc-pts.struck { color: var(--text-tertiary); text-decoration: line-through; }

      .lc-g {
        font-family: var(--mono);
        font-size: 10.5px;
        font-weight: 600;
        color: var(--text-tertiary);
      }
      .lc-g.g4 { color: var(--pos-bright); }
      .lc-g.g2 { color: var(--warn-bright); }
      .lc-g.g0 { color: var(--neg-soft); }

      .lc-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding-top: 6px;
        border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.05);
        min-height: 24px;
      }

      .lc-badges {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }

      .lc-pill {
        font-family: var(--mono);
        font-size: 9.5px;
        font-weight: 700;
        padding: 1px 5px;
        border-radius: 3px;
      }
      .lc-pill.c { background: var(--warn); color: var(--th-on-signal, #0A0A0B); }
      .lc-pill.vc { background: var(--accent-soft); color: var(--th-accent-ink, #A5AEFF); }
      .lc-pill.drop { background: rgba(var(--th-ink, 255, 255, 255), 0.06); color: var(--text-tertiary); }

      .lc-acts {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        opacity: 0;
        transition: opacity 110ms var(--ease-out);
      }

      .lc-tile:hover .lc-acts,
      .lc-tile.selected .lc-acts,
      .lc-acts.always { opacity: 1; }

      .lc-act-btn {
        height: 22px;
        min-width: 22px;
        padding: 0 5px;
        border-radius: 4px;
        background: rgba(var(--th-ink, 255, 255, 255), 0.03);
        border: 1px solid var(--border-subtle);
        color: var(--text-secondary);
        font-family: var(--mono);
        font-size: 10px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 110ms var(--ease-out), color 110ms var(--ease-out), border-color 110ms var(--ease-out);
      }

      .lc-act-btn:hover { background: var(--bg-active); color: var(--text-primary); border-color: var(--border-strong); }
      .lc-act-btn.on-c { background: var(--warn); color: var(--th-on-signal, #0A0A0B); border-color: var(--warn); }
      .lc-act-btn.on-vc { background: var(--accent); color: #FFFFFF; border-color: var(--accent); }
      .lc-act-btn.on-lock { background: var(--warn-bg); color: var(--warn-bright); border-color: rgba(var(--th-gold-rgb, 229, 160, 50), 0.45); }
      .lc-act-btn.rem-btn:hover { background: var(--neg-bg); color: var(--neg-soft); border-color: rgba(var(--th-red-rgb, 239, 68, 68), 0.42); }

      .lc-fin {
        font-family: var(--mono);
        font-size: 11px;
        color: var(--text-tertiary);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      body.density-compact .lc-fin { font-size: 10px; }

      .lc-empty-page {
        padding: 60px 24px;
        text-align: center;
        color: var(--text-secondary);
        max-width: 440px;
        margin: 0 auto;
      }

      .lc-empty-page h3 {
        color: var(--text-primary);
        font-size: 15px;
        font-weight: 600;
        margin-bottom: 8px;
      }

      .lc-overflow {
        margin-top: 14px;
        padding-top: 12px;
        border-top: 1px dashed var(--border-default);
      }

      /* Direct Add-Player Modal inside My Court */
      .lc-picker-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(var(--th-scrim, 5, 5, 7), calc(0.72 * var(--th-scrim-k, 1)));


        display: flex;
        align-items: flex-start;
        justify-content: center;
        padding: min(12vh, 92px) 16px 24px;
        z-index: 145;
      }

      .lc-picker-dialog {
        width: 100%;
        max-width: 560px;
        background: var(--bg-elevated);
        border-radius: 10px;
        box-shadow: var(--shadow-popover);
        overflow: hidden;
        display: flex;
        flex-direction: column;
      }

      .lc-picker-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 15px;
        border-bottom: 1px solid var(--border-subtle);
      }

      .lc-picker-title {
        font-size: 13.5px;
        font-weight: 600;
        color: var(--text-primary);
      }

      .lc-picker-bar {
        padding: 10px 14px;
        border-bottom: 1px solid var(--border-subtle);
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .lc-picker-input {
        width: 100%;
        height: 34px;
        padding: 0 11px;
        background: var(--bg-input);
        border: 1px solid var(--border-default);
        border-radius: 6px;
        color: var(--text-primary);
        font-size: 13.5px;
        outline: none;
      }
      .lc-picker-input:focus { border-color: var(--border-strong); }

      .lc-picker-list {
        max-height: 360px;
        overflow-y: auto;
        padding: 6px;
        overscroll-behavior: contain;
      }

      .lc-picker-row {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 8px 10px;
        background: transparent;
        border: none;
        border-radius: 6px;
        color: var(--text-primary);
        cursor: pointer;
        text-align: left;
        transition: background-color 100ms var(--ease-out);
      }

      .lc-picker-row:hover { background: var(--bg-active); }

      .lc-picker-left {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }

      .lc-picker-right {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        font-family: var(--mono);
        font-size: 11.5px;
        color: var(--text-secondary);
        flex-shrink: 0;
      }

      @media (hover: none), (pointer: coarse) {
        .lc-acts { opacity: 0.94; }
        .lc-act-btn { height: 25px; min-width: 25px; }
      }

      @media (max-width: 768px) {
        .lc-picker-input { font-size: 16px; }
      }

      /* ---- Lineup hero bar: projected score + the Optimise call to action ---- */
      /* Projected / Live switch and the live look */
      /* Send to phone button: "Share" on phones, where the header is narrow */
      .lc-share-short { display: none; }
      @media (max-width: 760px) { #courtSendPhoneBtn .lc-share-long { display: none; } #courtSendPhoneBtn .lc-share-short { display: inline; } }
      .lc-mode { display: inline-grid; grid-auto-flow: column; gap: 2px; padding: 2px; margin-bottom: 8px; border-radius: 8px; background: var(--bg-input); border: 1px solid var(--border-subtle); width: max-content; }
      .lc-mode button { height: 26px; padding: 0 11px; display: inline-flex; align-items: center; gap: 6px; border: none; border-radius: 6px; background: transparent;
        color: var(--text-tertiary); font-size: 12px; font-weight: 600; cursor: pointer; transition: color 120ms ease, background-color 120ms ease; }
      .lc-mode button i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: 0.6; }
      .lc-mode button.on { background: var(--bg-active); color: var(--text-primary); }
      .lc-mode button.on.live { background: rgba(var(--th-red-rgb, 248, 113, 113), 0.16); color: var(--th-neg-ink, #FCA5A5); }
      .lc-mode button.on.live i { background: var(--neg); opacity: 1; }
      @media (hover: hover) { .lc-mode button:not(.on):hover { color: var(--text-secondary); } }
      .lc-mode button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .lc-hero-big.live { color: var(--th-strong-text, #fff); text-shadow: 0 0 24px rgba(var(--th-red-rgb, 248, 113, 113), 0.35); }
      .lc-wrap.is-live .lc-hero { background: linear-gradient(180deg in oklab, rgba(var(--th-red-rgb, 248, 113, 113), 0.09), rgba(var(--th-red-rgb, 248, 113, 113), 0)); border-bottom-color: rgba(var(--th-red-rgb, 248, 113, 113), 0.22); }
      .lc-hv-of { font-size: 13px; color: var(--text-tertiary); font-weight: 500; }
      .lc-hprog { display: block; width: 110px; height: 4px; margin-top: 0; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.08); overflow: hidden; }
      .lc-hprog i { display: block; height: 100%; background: var(--th-neg-ink, #FCA5A5); transform-origin: left; }
      .lc-pulse { display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 50%; background: var(--neg); vertical-align: 2px; }
      @media (prefers-reduced-motion: no-preference) { .lc-pulse { animation: none; /* SC Lab: no looping motion */ } }
      @keyframes lcPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
      .lc-pts.live { }
      .lc-pts.live.cap { color: var(--warn-bright); }
      .lc-livepips { display: inline-flex; gap: 3px; margin-right: 7px; vertical-align: 0; }
      /* "→ heading for" under the live score (owner, 3 Dec: readable at a glance): white on track, green ahead, red behind */
      .lc-live-to { font-family: var(--mono); font-size: 14px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.1; color: var(--text-primary); white-space: nowrap; }
      .lc-score-col .vsx { font-size: 9.5px; }
      .lc-fin-live { display: inline-flex; align-items: center; white-space: nowrap; }
      .lc-livepips i { width: 7px; height: 7px; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.12); }
      .lc-livepips i.done { background: var(--text-secondary); }
      /* the game on now follows his status (same as Live): green on the floor, light grey on the bench, red only when out */
      .lc-livepips i.now { background: var(--th-text-hi2, #C9CCD3); }
      .lc-livepips i.now.oc { background: var(--pos-bright); }
      .lc-livepips i.now.out { background: var(--neg-soft); }
      .lc-livepips i.dnp { background: transparent; box-shadow: inset 0 0 0 1px var(--text-tertiary); }
      .lc-fin-live { color: var(--text-tertiary); }
      .lc-fin-live b { color: var(--text-primary); font-weight: 600; }
      /* Status line: pips, then the shared chip from live.js (● On court | clock / ○ Bench | clock), or OUT + a quiet clock */
      .lc-fin-live .lc-livepips { margin-right: 8px; }
      .lc-fin-live .sc-chip { height: 19px; font-size: 11px; padding: 0 6px; }
      .lc-fin-live .sc-chip .ck { font-size: 11px; }
      .lc-fin-live .sc-outp { margin-right: 6px; }
      .lc-fin-live .sc-ock { font-size: 11px; }
      /* Card edge: green glow on the floor, calm neutral when in tonight's game on the bench, red only when he's out tonight */
      .lc-tile.is-oncourt { box-shadow: 0 0 0 1px rgba(var(--th-mint-rgb, 52, 211, 153), 0.6), 0 0 18px rgba(var(--th-mint-rgb, 52, 211, 153), 0.2); }
      .lc-tile.is-livebench { box-shadow: 0 0 0 1px rgba(var(--th-ink, 255, 255, 255), 0.16); }
      .lc-tile.is-liveout { box-shadow: 0 0 0 1px rgba(var(--th-red-rgb, 248, 113, 113), 0.55), 0 0 18px rgba(var(--th-red-rgb, 248, 113, 113), 0.18); }
      .lc-hstat-now .lc-pulse { background: var(--pos-bright); }
      .lc-import-btn { height: 32px; padding: 0 14px; display: inline-flex; align-items: center; gap: 7px; border-radius: 8px; border: none;
        background: var(--accent); color: #fff; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap;
        box-shadow: 0 1px 0 rgba(var(--th-ink, 255, 255, 255), 0.18) inset, 0 4px 12px rgba(var(--th-indigo-rgb, 110, 123, 242), 0.3);
        transition: background-color 120ms ease, transform 160ms var(--ease-press); }
      .lc-import-btn:active { transform: scale(0.97); }
      @media (hover: hover) { .lc-import-btn:hover { background: #7C88F5; } }
      .lc-import-btn:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
      .lc-import-btn.big { height: 42px; padding: 0 18px; font-size: 14px; }
      .lc-hero {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 14px 28px;
        padding: 16px 18px;
        border-bottom: 1px solid var(--border-subtle);
        background: linear-gradient(180deg, rgba(var(--th-ink, 255, 255, 255), 0.025), rgba(var(--th-ink, 255, 255, 255), 0));
      }
      .lc-hero-score { display: flex; flex-direction: column; gap: 2px; }
      .lc-hero-label { font-size: 11.5px; color: var(--text-tertiary); }
      .lc-hero-big {
        font-family: var(--mono);
        font-size: 34px;
        font-weight: 700;
        letter-spacing: -0.02em;
        line-height: 1.05;
        color: var(--text-primary);
        font-variant-numeric: tabular-nums;
      }
      .lc-hero-big small { font-size: 13px; font-weight: 500; color: var(--text-secondary); margin-left: 4px; letter-spacing: 0; }
      .lc-hero-meta { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; color: var(--text-tertiary); }
      .lc-hero-meta strong { color: var(--text-primary); font-weight: 600; }
      .lc-hstat { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 0 0 172px; padding-left: 22px; border-left: 1px solid var(--border-subtle); }
      .lc-hstat .lc-hsub { min-height: 15px; display: flex; align-items: center; gap: 4px; }
      .lc-hero-score { flex: 0 0 auto; min-width: 150px; }
      .lc-hv { font-size: 18px; font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; line-height: 23px; height: 23px; }
      .lc-hv.mono { font-family: var(--mono); letter-spacing: -0.01em; }
      .lc-hsub { font-size: 11px; color: var(--text-tertiary); white-space: nowrap; }
      .lc-hsub-v { color: var(--text-secondary); font-weight: 600; font-family: var(--mono); font-variant-numeric: tabular-nums; }
      .lc-hstat-cash .lc-hv { font-size: 22px; }
      .lc-hstat-cash.pos .lc-hv { color: var(--pos-bright); }
      .lc-hstat-cash.neg .lc-hv { color: var(--neg-soft); }
      .lc-hstat-head { cursor: help; }
      .hd-row { display: flex; justify-content: space-between; gap: 14px; line-height: 1.55; }
      .hd-row > span:last-child { font-variant-numeric: tabular-nums; font-weight: 600; }
      .lc-hero-squad { gap: 4px; }
      .lc-pips { display: flex; gap: 3px; }
      .lc-pip { width: 11px; height: 5px; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.1); }
      .lc-pip.on { background: var(--text-primary); }
      .lc-hero-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .lc-hist { position: relative; display: inline-flex; gap: 6px; }
      .lc-hist-btn { display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 11px; border-radius: 8px; border: 1px solid var(--border-default); background: rgba(var(--th-ink, 255, 255, 255), 0.03);
        color: var(--text-secondary); font: 600 12.5px var(--sans); cursor: pointer; transition: background-color 120ms ease, color 120ms ease, transform 120ms ease; }
      @media (hover: hover) { .lc-hist-btn:hover { color: var(--text-primary); background: rgba(var(--th-ink, 255, 255, 255), 0.06); } }
      .lc-hist-btn:active { transform: scale(0.97); }
      .lc-hist-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .lc-hist-btn svg { width: 14px; height: 14px; }
      .lc-hist-pop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 30; width: min(360px, 86vw); max-height: 340px; overflow: auto; padding: 6px; border-radius: 12px;
        background: var(--bg-elevated); border: 1px solid var(--border-default); box-shadow: 0 12px 32px rgba(0, 0, 0, calc(0.45 * var(--th-shadow, 1))); transform-origin: top right; animation: lcHistIn 140ms cubic-bezier(0.2, 0, 0, 1); }
      @keyframes lcHistIn { from { opacity: 0; transform: scale(0.97) translateY(-2px); } }
      .lc-hist-opt { width: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 8px 10px; border: none; border-radius: 8px; background: transparent; color: var(--text-primary);
        font: 500 12.5px var(--sans); text-align: left; cursor: pointer; text-wrap: pretty; }
      @media (hover: hover) { .lc-hist-opt:hover { background: var(--bg-hover); } }
      .lc-hist-opt small { font-size: 11px; color: var(--text-tertiary); }
      .lc-hist-opt.start span { color: var(--accent); }
      .lc-hist-note { padding: 6px 10px 4px; font-size: 11px; color: var(--text-tertiary); border-top: 1px solid var(--border-subtle); margin-top: 4px; }
      .lc-hero-msg { flex-basis: 100%; display: flex; }

      /* "Not counted" sits on the card's top edge as a tab, so it never changes the card's height */
      .lc-drop-strip { position: absolute; top: -9px; left: 12px; z-index: 2; height: 17px; padding: 0 8px; display: inline-flex; align-items: center;
        border-radius: 5px; border: 1px dashed rgba(var(--th-gold-rgb, 229, 160, 50), 0.5); background: var(--th-tint-gold, #1b1710); color: var(--warn-bright); font-size: 10.5px; font-weight: 600; cursor: help; white-space: nowrap; }
      .lc-tile.is-drop { opacity: 0.85; border-style: dashed; border-color: rgba(var(--th-gold-rgb, 229, 160, 50), 0.35); overflow: visible; }
      .lc-tile.is-drop::before { border-radius: 8px 0 0 8px; }
      .lc-opt-big {
        height: 40px;
        padding: 0 16px 0 14px;
        border-radius: 8px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 14px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
        transition: transform 160ms var(--ease-out), filter 150ms ease, background-color 150ms ease;
      }
      .lc-opt-big:active { transform: scale(0.97); }
      .lc-opt-big svg { width: 15px; height: 15px; }
      .lc-opt-big.needs {
        background: var(--pos);
        border: 1px solid var(--th-pos-ink, #4ADEA8);
        color: var(--th-on-signal, #04140D);
        box-shadow: 0 0 0 4px rgba(var(--th-mint-rgb, 34, 197, 139), 0.16), 0 10px 28px rgba(var(--th-mint-rgb, 34, 197, 139), 0.22);
      }
      .lc-opt-big.locks { background: var(--warn); border: 1px solid var(--warn-bright); color: var(--th-on-signal, #161004); }
      .lc-opt-big .gain {
        font-family: var(--mono);
        font-size: 12.5px;
        padding: 2px 7px;
        border-radius: 99px;
        background: rgba(0, 0, 0, calc(0.16 * var(--th-shadow, 1)));
      }
      .lc-opt-big.ok {
        background: var(--pos-bg);
        border: 1px solid rgba(var(--th-mint-rgb, 34, 197, 139), 0.36);
        color: var(--pos-bright);
        font-weight: 600;
        cursor: default;
      }
      /* Everyone has played: nothing can move until the next round */
      .lc-opt-big.ok.locked { background: rgba(var(--th-ink, 255, 255, 255), 0.04); border-color: var(--border-default); color: var(--text-secondary); cursor: help; }
      .lc-opt-big.locked svg { width: 13px; height: 13px; }
      /* "frozen" next to "Round N projected": the projection stopped moving at each player's tip-off */
      .lc-frozen-tag { display: inline-flex; align-items: center; gap: 3px; margin-left: 4px; padding: 0 5px; height: 15px; border-radius: 4px;
        background: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.14); color: var(--th-accent-ink, #A5AEFF); font-size: 9.5px; font-weight: 600; letter-spacing: 0.02em; text-transform: uppercase; vertical-align: 1px; }
      .lc-frozen-tag svg { width: 8px; height: 8px; }
      /* Locked by SuperCoach (first game started): a quiet tag in the card footer */
      .lc-glock { display: inline-block; margin-right: 6px; padding: 0 5px; border-radius: 4px; background: rgba(var(--th-ink, 255, 255, 255), 0.06);
        color: var(--text-secondary); font-family: var(--sans); font-size: 10px; font-weight: 600; cursor: help; }
      @media (hover: hover) {
        .lc-opt-big.needs:hover, .lc-opt-big.locks:hover { filter: brightness(1.07); }
      }

      /* Card actions are always visible (dimmed) so Remove / Captain are discoverable */
      .lc-acts { opacity: 0.55; }
      .lc-act-btn.rem-btn { color: var(--neg-soft); }

      /* Empty slot: clear add target + best available suggestion */
      .lc-tile.is-empty { gap: 6px; padding: 10px 12px; text-align: center; }
      .lc-empty-main { display: inline-flex; align-items: center; gap: 8px; font-family: var(--sans); font-size: 13px; font-weight: 500; }
      .lc-plus {
        width: 22px; height: 22px; border-radius: 50%;
        display: inline-flex; align-items: center; justify-content: center;
        border: 1px solid var(--border-strong); font-size: 14px; line-height: 1;
      }
      .lc-tile.is-empty:hover .lc-plus { border-color: var(--pos); }
      .lc-sugg { display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap; font-family: var(--sans); font-size: 11.5px; color: var(--text-tertiary); }
      .lc-sugg b { color: var(--text-secondary); font-weight: 500; }
      .lc-sugg-add {
        height: 24px; padding: 0 9px; border-radius: 5px; cursor: pointer;
        background: var(--pos-bg); border: 1px solid rgba(var(--th-mint-rgb, 34, 197, 139), 0.36); color: var(--pos-bright);
        font-size: 11.5px; font-weight: 600;
        transition: transform 160ms var(--ease-out), background-color 120ms ease;
      }
      .lc-sugg-add:active { transform: scale(0.96); }
      @media (hover: hover) { .lc-sugg-add:hover { background: rgba(var(--th-mint-rgb, 34, 197, 139), 0.24); } }

      .lc-picker-flash { font-size: 12px; color: var(--pos-bright); padding: 0 15px 10px; }
      .lc-picker-count { font-family: var(--mono); font-size: 11.5px; color: var(--text-tertiary); margin-left: 8px; font-weight: 500; }

      .lc-hstats { display: contents; }
      /* Phones: score + Optimise on one line, the five stats as one swipeable row */
      @media (max-width: 760px) {
        .lc-hero { padding: 12px 12px 10px; gap: 10px; flex-wrap: wrap; }
        .lc-hero-score { order: 1; min-width: 0; }
        .lc-mode { margin-bottom: 6px; }
        .lc-hero-big { font-size: 30px; }
        .lc-hero-actions { order: 2; margin-left: auto; align-self: flex-end; }
        .lc-hero-actions .lc-opt-big { height: 36px; padding: 0 12px; font-size: 12.5px; }
        .lc-hero-actions .lc-opt-big .gain { display: none; }
        .lc-hstats { order: 3; display: flex; width: calc(100% + 24px); margin: 0 -12px; padding: 2px 12px 4px; gap: 0; overflow-x: auto; scroll-snap-type: x proximity; scroll-padding: 0 12px; scrollbar-width: none; }
        .lc-hstats::-webkit-scrollbar { display: none; }
        .lc-hstat { flex: 0 0 138px; padding: 0 12px; scroll-snap-align: start; }
        .lc-hstats .lc-hstat:first-child { padding-left: 0; border-left: none; }
        .lc-hv { font-size: 15px; max-width: 100%; height: 20px; line-height: 20px; }
        .lc-hstat-cash .lc-hv { font-size: 17px; }
        .lc-hsub { font-size: 10.5px; }
        .lc-hero-msg { order: 4; }
        .lc-grid { padding: 10px; gap: 10px; }
      }

      /* ---- 2 Dec (owner, Option C): slim one-line KPI strip, fluid court, quiet card controls, dimmer bench ---- */
      .lc-msum { display: none; }
      .lc-tile.is-liveout { background: var(--th-tint-violet, #17151a); }
      .lc-tile.is-oncourt { background: var(--th-tint-green, #131a17); }
      @media (min-width: 761px) {
        .lc-hero { gap: 8px 20px; padding: 12px 18px; }
        .lc-hstats { display: flex; flex: 1 1 0; min-width: 0; align-items: stretch; }
        .lc-hstat { flex: 1 1 0; min-width: 0; max-width: 220px; padding: 0 14px 0 16px; gap: 2px; justify-content: center; }
        .lc-hv { font-size: 16px; height: 22px; line-height: 22px; }
        .lc-hstat-cash .lc-hv { font-size: 19px; }
        .lc-hsub { overflow: hidden; text-overflow: ellipsis; max-width: 100%; display: block; }
        .lc-hstat .lc-hsub { display: flex; }
        .lc-hero-score { min-width: 0; flex: 0 0 auto; }
        .lc-hero-big { font-size: 30px; }
        .lc-hero-actions { flex: 0 0 auto; margin-left: 4px; flex-wrap: nowrap; }
        .lc-hero-actions .lc-opt-big { height: 36px; font-size: 13px; }
        .lc-hist-btn { height: 30px; }
      }
      @media (min-width: 761px) and (max-width: 1360px) {
        .lc-hist-btn span { display: none; }
        #lcHistMore { display: none; }
        .lc-hero-actions .lc-opt-big .gain { display: none; }
      }
      /* Narrow page on a big screen (player profile open at 1440): the numbers get their own row instead of "+$1…" */
      @media (min-width: 761px) {
        .lc-wrap { container-type: inline-size; container-name: lcwrap; }
        @container lcwrap (max-width: 980px) {
          .lc-hero { flex-wrap: wrap; row-gap: 10px; }
          .lc-hstats { order: 3; flex: 1 1 100%; }
          .lc-hstats .lc-hstat:first-child { padding-left: 0; border-left: none; }
          .lc-hstat { max-width: none; }
          .lc-hero-actions { margin-left: auto; }
          .lc-wrap .lc-grid { grid-template-columns: minmax(0, 1fr); }
        }
      }
      /* Court grows with the screen (up to 1320px wide), bigger names and scores on wide screens */
      .lc-grid { grid-template-columns: minmax(0, 1fr) clamp(300px, 24vw, 440px); }
      .lc-formation { max-width: clamp(820px, 62vw, 1320px); }
      @media (min-width: 1800px) {
        .lc-formation { max-width: 1320px; gap: 16px; }
        .lc-pair-row { gap: 16px; grid-template-columns: 36px minmax(0, 1fr) minmax(0, 1fr); }
        .lc-center-wrap { min-width: 340px; }
        .lc-tile { min-height: 100px; padding: 12px 16px 11px 17px; }
        .lc-name { font-size: 16px; }
        .lc-sub { font-size: 12px; }
        .lc-pts { font-size: 21px; }
        .lc-g { font-size: 11.5px; }
        .lc-fin { font-size: 12px; }
        .lc-section-title { font-size: 13.5px; }
        .lc-section-hint { font-size: 12.5px; }
      }
      @media (max-width: 1140px) { .lc-grid { grid-template-columns: 1fr; } }
      /* Bench reads as the bench: dashed, a step dimmer than the court */
      .lc-bench-panel { background: transparent; border-style: dashed; border-color: var(--border-default); }
      .lc-bench-panel .lc-tile:not(.is-empty) { background: var(--th-card, #111114); box-shadow: none; }
      .lc-bench-panel > .lc-section-head .lc-section-title { color: var(--text-tertiary); }
      /* C / VC / pin / info / remove: shown on hover or keyboard focus (always on touch screens); a set C, VC or pin stays visible */
      @media (hover: hover) and (pointer: fine) {
        .lc-acts, .lc-acts.always { opacity: 1; }
        .lc-act-btn { opacity: 0; transition: opacity 120ms var(--ease-out), background-color 110ms var(--ease-out), color 110ms var(--ease-out), border-color 110ms var(--ease-out); }
        .lc-act-btn.on-c, .lc-act-btn.on-vc, .lc-act-btn.on-lock { opacity: 1; }
        .lc-tile:hover .lc-act-btn, .lc-tile:focus-within .lc-act-btn, .lc-tile.selected .lc-act-btn { opacity: 1; }
      }
      @media (prefers-reduced-motion: reduce) { .lc-act-btn { transition: none; } }

      /* Phones (Option B): one tappable summary line; the five numbers open under it */
      @media (max-width: 760px) {
        /* two cards share a row: the status chip keeps its dot (green = on court, hollow grey = bench) and the clock */
        .lc-fin-live .lc-livepips { margin-right: 5px; }
        .lc-fin-live .sc-chip { height: 16px; padding: 0 4px; gap: 4px; font-size: 9.5px; }
        .lc-fin-live .sc-chip .lb { display: none; }
        .lc-fin-live .sc-chip .ck { font-size: 9.5px; padding-left: 0; margin-left: 0; border-left: none; }
        .lc-fin-live .sc-chip .dot { width: 5px; height: 5px; }
        .lc-fin-live .sc-outp { height: 14px; font-size: 8.5px; padding: 0 3px; margin-right: 4px; }
        .lc-fin-live .sc-ock { font-size: 9.5px; }
        .lc-msum { order: 3; display: flex; align-items: center; gap: 8px; width: 100%; min-height: 40px; padding: 0 10px 0 12px; border-radius: 10px;
          border: 1px solid var(--border-subtle); background: rgba(var(--th-ink, 255, 255, 255), 0.03); color: var(--text-secondary); font: 500 13px var(--sans);
          text-align: left; cursor: pointer; -webkit-tap-highlight-color: transparent; transition: background-color 120ms ease; }
        .lc-msum:active { background: var(--bg-hover); }
        .lc-msum:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
        .lc-msum-txt { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12.5px; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
        .lc-msum-txt b { color: var(--text-primary); font-weight: 650; font-family: var(--sans); }
        .lc-msum-txt b.pos-text { color: var(--pos-bright); } .lc-msum-txt b.neg-text { color: var(--neg-soft); }
        .lc-msum-txt i { font-style: normal; color: var(--text-tertiary); margin: 0 3px; }
        /* the summary line carries the score on phones, so the big number and its label step aside */
        .lc-hero .lc-hero-score .lc-hero-label, .lc-hero .lc-hero-score .lc-hero-big { display: none; }
        .lc-hero .lc-hero-score .lc-mode { margin-bottom: 0; }
        .lc-hero-actions { align-self: center !important; }
        .lc-msum-chev { font-size: 20px; line-height: 1; color: var(--text-tertiary); transition: transform 180ms var(--ease-out); }
        .lc-wrap.msum-open .lc-msum-chev { transform: rotate(90deg); }
        .lc-wrap .lc-hstats { display: none !important; }
        .lc-wrap.msum-open .lc-hstats { display: grid !important; order: 4; }
        .lc-wrap .lc-hero-msg { order: 5; }
      }
    `;
    document.head.appendChild(style);
  }

  function renderCourtSvg() {
    return `
      <svg class="lc-svg" viewBox="0 0 900 540" preserveAspectRatio="none" aria-hidden="true">
        <rect x="20" y="18" width="860" height="504" rx="8" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>
        <line x1="450" y1="18" x2="450" y2="522" stroke="#FFFFFF" stroke-width="1.5"/>
        <circle cx="450" cy="270" r="72" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>
        <rect x="20" y="170" width="150" height="200" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>
        <circle cx="170" cy="270" r="58" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>
        <path d="M 20 68 L 106 68 A 226 226 0 0 1 106 472 L 20 472" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>
        <rect x="730" y="170" width="150" height="200" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>
        <circle cx="730" cy="270" r="58" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>
        <path d="M 880 68 L 794 68 A 226 226 0 0 0 794 472 L 880 472" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>
      </svg>
    `;
  }

  function getPositions(player) {
    const parts = String(player.pos || "")
      .toUpperCase()
      .split(/[\/,\s]+/)
      .filter((x) => VALID_POS.has(x));
    return parts.length ? parts : ["PG", "SG", "SF", "PF", "C"];
  }

  function canFillSlot(player, slotKey) {
    const def = SLOT_BY_KEY[slotKey];
    if (!def || !player) return false;
    if (def.req === "ANY") return true;
    return getPositions(player).includes(def.req);
  }

  function matchPlayersToSlots(players, slotDefs) {
    const nSlots = slotDefs.length;
    const adj = players.map((p) => {
      const edges = [];
      for (let j = 0; j < nSlots; j++) {
        if (slotDefs[j].req === "ANY" || getPositions(p).includes(slotDefs[j].req)) edges.push(j);
      }
      return edges;
    });

    const slotOwner = new Array(nSlots).fill(-1);
    function dfs(u, vis) {
      // A free slot he can take (in his order of preference) before bumping anyone along
      for (let i = 0; i < adj[u].length; i++) {
        const v = adj[u][i];
        if (!vis[v] && slotOwner[v] === -1) { vis[v] = true; slotOwner[v] = u; return true; }
      }
      for (let i = 0; i < adj[u].length; i++) {
        const v = adj[u][i];
        if (vis[v]) continue;
        vis[v] = true;
        if (slotOwner[v] === -1 || dfs(slotOwner[v], vis)) {
          slotOwner[v] = u;
          return true;
        }
      }
      return false;
    }

    // Arrange like a person would (and like SuperCoach boards usually are): players with fewer options placed first,
    // each tries his position slots before the flex. The matching is maximal either way; this only decides WHICH
    // slot each one sits in (1 Dec: the board had Jokic in flex and Wembanyama at C, so "press S" steps didn't
    // match the owner's SuperCoach field)
    adj.forEach((edges) => edges.sort((a, b) => (slotDefs[a].req === "ANY") - (slotDefs[b].req === "ANY") || a - b));
    const order = players.map((_, u) => u).sort((a, b) => adj[a].length - adj[b].length || a - b);
    let matched = 0;
    for (const u of order) {
      if (dfs(u, new Array(nSlots).fill(false))) matched++;
    }

    const assignment = {};
    const assignedIds = new Set();
    for (let j = 0; j < nSlots; j++) {
      if (slotOwner[j] !== -1) {
        const p = players[slotOwner[j]];
        assignment[slotDefs[j].key] = p.id;
        assignedIds.add(p.id);
      }
    }
    return { matched, assignment, assignedIds };
  }

  function evaluateLineup(slots, byId, captainId, viceCaptainId) {
    const starters = [];
    const bench = [];
    STARTER_SLOTS.forEach((s) => { const pid = slots[s.key]; if (pid && byId[pid]) starters.push(byId[pid]); });
    BENCH_SLOTS.forEach((s) => { const pid = slots[s.key]; if (pid && byId[pid]) bench.push(byId[pid]); });

    const starterIds = new Set(starters.map((p) => p.id));
    let cap = (captainId && starterIds.has(captainId)) ? byId[captainId] : null;
    if (!cap && starters.length) cap = [...starters].sort((a, b) => (b.proj - a.proj) || (b.games - a.games))[0];

    let vc = (viceCaptainId && starterIds.has(viceCaptainId) && (!cap || viceCaptainId !== cap.id)) ? byId[viceCaptainId] : null;
    if (!vc && starters.length > 1) {
      vc = [...starters].filter((p) => !cap || p.id !== cap.id).sort((a, b) => (b.proj - a.proj) || (b.games - a.games))[0];
    }

    const isZeroCap = !!(cap && ((Number(cap.games) || 0) === 0 || (typeof cap.expGames === "number" && cap.expGames <= 0)));
    const activeCap = (isZeroCap && vc) ? vc : cap;

    let droppedPlayer = null;
    let totalProj = starters.reduce((sum, p) => sum + (p.proj || 0), 0);
    if (starters.length === 10) {
      const nonCap = starters.filter((p) => !activeCap || p.id !== activeCap.id);
      nonCap.sort((a, b) => (a.proj - b.proj) || (a.games - b.games) || (a.price - b.price));
      droppedPlayer = nonCap[0] || null;
      if (droppedPlayer) totalProj -= (droppedPlayer.proj || 0);
    }
    if (activeCap) totalProj += (activeCap.proj || 0);

    return {
      starters,
      bench,
      captain: cap,
      viceCaptain: vc,
      droppedPlayer,
      totalProj: Math.round(totalProj),
      starterGames: starters.reduce((sum, p) => sum + (p.games || 0), 0),
      benchProj: Math.round(bench.reduce((sum, p) => sum + (p.proj || 0), 0))
    };
  }

  function solveOptimalLineup(squadPlayers, lockedBenchIds) {
    if (!squadPlayers.length) return null;
    const lockedSet = new Set(Object.keys(lockedBenchIds || {}).filter((id) => lockedBenchIds[id]));
    const unlocked = squadPlayers.filter((p) => !lockedSet.has(p.id));
    unlocked.sort((a, b) => (b.proj - a.proj) || (b.games - a.games) || (b.avg3 - a.avg3));

    let pool = unlocked;
    if (unlocked.length > 18) {
      const keep = new Set();
      ["PG", "SG", "SF", "PF", "C"].forEach((pos) => {
        unlocked.filter((p) => getPositions(p).includes(pos)).slice(0, 2).forEach((p) => keep.add(p.id));
      });
      unlocked.forEach((p) => { if (keep.size < 18) keep.add(p.id); });
      pool = unlocked.filter((p) => keep.has(p.id));
    }
    const pLen = pool.length;
    const k = Math.min(10, pLen);

    function scoreStarterSet(starters) {
      const projs = starters.map((p) => p.proj || 0).sort((a, b) => b - a);
      let main = 0;
      let dropScore = 0;
      if (projs.length === 10) {
        main = projs[0] * 2;
        for (let i = 1; i < 9; i++) main += projs[i];
        dropScore = projs[9];
      } else {
        if (projs.length > 0) main = projs[0] * 2;
        for (let i = 1; i < projs.length; i++) main += projs[i];
      }
      return [main, dropScore, starters.reduce((s, p) => s + (p.games || 0), 0)];
    }

    function isBetter(a, b) {
      if (!b) return true;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
      return false;
    }

    function runSearch(requireFullBench) {
      let bestScore = null;
      let bestResult = null;
      const chosen = [];

      function comb(startIdx) {
        const remNeeded = k - chosen.length;
        if (remNeeded === 0) {
          const candScore = scoreStarterSet(chosen);
          if (!isBetter(candScore, bestScore)) return;
          const stMatch = matchPlayersToSlots(chosen, STARTER_SLOTS);
          if (stMatch.matched < k) return;
          const chosenSet = new Set(chosen.map((p) => p.id));
          const benchCandidates = squadPlayers.filter((p) => !chosenSet.has(p.id));
          benchCandidates.sort((a, b) => ((lockedSet.has(a.id) ? 0 : 1) - (lockedSet.has(b.id) ? 0 : 1)) || (b.proj - a.proj));
          const bMatch = matchPlayersToSlots(benchCandidates.slice(0, 5), BENCH_SLOTS);
          if (requireFullBench && bMatch.matched < Math.min(5, benchCandidates.length)) return;
          bestScore = candScore;
          bestResult = { slots: { ...stMatch.assignment, ...bMatch.assignment }, starters: [...chosen] };
          return;
        }
        if (pLen - startIdx < remNeeded) return;
        if (bestScore) {
          const optScore = scoreStarterSet(chosen.concat(pool.slice(startIdx, startIdx + remNeeded)));
          if (optScore[0] < bestScore[0]) return;
        }
        for (let i = startIdx; i <= pLen - remNeeded; i++) {
          chosen.push(pool[i]);
          comb(i + 1);
          chosen.pop();
        }
      }

      comb(0);
      return bestResult;
    }

    let result = runSearch(true) || runSearch(false);
    if (!result) {
      const stMatch = matchPlayersToSlots(pool, STARTER_SLOTS);
      const rest = squadPlayers.filter((p) => !stMatch.assignedIds.has(p.id));
      const bMatch = matchPlayersToSlots(rest, BENCH_SLOTS);
      result = {
        slots: { ...stMatch.assignment, ...bMatch.assignment },
        starters: pool.filter((p) => stMatch.assignedIds.has(p.id))
      };
    }

    const sortedStarters = [...result.starters].sort((a, b) => (b.proj - a.proj) || (b.games - a.games));
    const capId = sortedStarters[0] ? sortedStarters[0].id : null;
    const byId = {};
    squadPlayers.forEach((p) => { byId[p.id] = p; });
    const slots = optimizeEmergencySlots(result.slots, byId, capId, null);
    return {
      slots,
      captainId: capId,
      viceCaptainId: sortedStarters[1] ? sortedStarters[1].id : null
    };
  }

  // Mid-round optimise, following SuperCoach's lockout: a player whose first game has started can't be moved,
  // made captain/VC, or lose the captaincy. Locked players keep their slots; only the unlocked ones are
  // rearranged around them. Returns null when nothing can move.
  function solveWithLocks(squadPlayers, lockedBenchIds, isLocked, cur) {
    const locked = new Set(squadPlayers.filter((p) => isLocked(p)).map((p) => p.id));
    if (!locked.size) return solveOptimalLineup(squadPlayers, lockedBenchIds);
    const byId = {};
    squadPlayers.forEach((p) => { byId[p.id] = p; });
    const fixedSlots = {};
    ALL_SLOTS.forEach((s) => { const pid = cur.slots[s.key]; if (pid && locked.has(pid) && byId[pid]) fixedSlots[s.key] = pid; });
    const placed = new Set(Object.values(fixedSlots));
    // Guard corrupted slot state: place any locked player absent from cur.slots into an open legal slot
    squadPlayers.filter((p) => locked.has(p.id) && !placed.has(p.id)).forEach((p) => {
      const openSlot = ALL_SLOTS.find((s) => !fixedSlots[s.key] && (s.req === "ANY" || getPositions(p).includes(s.req)));
      if (openSlot) { fixedSlots[openSlot.key] = p.id; placed.add(p.id); }
    });
    const free = squadPlayers.filter((p) => !placed.has(p.id) && !locked.has(p.id));
    if (!free.length) return null;
    const freeStarterSlots = STARTER_SLOTS.filter((s) => !fixedSlots[s.key]);
    const freeBenchSlots = BENCH_SLOTS.filter((s) => !fixedSlots[s.key]);
    const fixedStarters = STARTER_SLOTS.filter((s) => fixedSlots[s.key]).map((s) => byId[fixedSlots[s.key]]);
    const pinned = new Set(Object.keys(lockedBenchIds || {}).filter((id) => lockedBenchIds[id]));
    const capLocked = cur.captainId && locked.has(cur.captainId) && fixedStarters.some((p) => p.id === cur.captainId) ? cur.captainId : null;
    const vcLocked = cur.viceCaptainId && locked.has(cur.viceCaptainId) && fixedStarters.some((p) => p.id === cur.viceCaptainId) ? cur.viceCaptainId : null;

    const isZeroPlayer = (p) => !!p && ((Number(p.games) || 0) === 0 || (typeof p.expGames === "number" && p.expGames <= 0));
    const pickActiveCap = (starters) => {
      if (capLocked) {
        const c = starters.find((p) => p.id === capLocked);
        if (isZeroPlayer(c) && vcLocked) return { cap: c, active: starters.find((p) => p.id === vcLocked) || c };
        return { cap: c, active: c };
      }
      const openSt = starters.filter((p) => !locked.has(p.id)).sort((a, b) => (b.proj - a.proj) || (b.games - a.games));
      const straight = openSt[0] || null;
      const vcObj = vcLocked ? starters.find((p) => p.id === vcLocked) : null;
      const zeroC = vcObj ? openSt.find((p) => isZeroPlayer(p)) : null;
      if (zeroC && vcObj && (!straight || (vcObj.proj || 0) > (straight.proj || 0))) {
        return { cap: zeroC, active: vcObj };
      }
      return { cap: straight, active: straight };
    };
    const score = (starters) => {
      const { active } = pickActiveCap(starters);
      let total = starters.reduce((t, p) => t + (p.proj || 0), 0);
      let drop = 0;
      if (starters.length === 10) {
        const nonCap = starters.filter((p) => !active || p.id !== active.id).sort((a, b) => a.proj - b.proj);
        drop = nonCap[0] ? nonCap[0].proj : 0;
        total -= drop;
      }
      if (active) total += active.proj || 0;
      return [Math.round(total), drop, starters.reduce((t, p) => t + (p.games || 0), 0)];
    };
    const better = (a, b) => { if (!b) return true; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

    const cands = free.filter((p) => !pinned.has(p.id)).sort((a, b) => (b.proj - a.proj) || (b.games - a.games));
    const k = Math.min(freeStarterSlots.length, cands.length);
    let best = null, bestScore = null;
    const chosen = [];
    // First try to fill the bench too; if the leftover positions can't all fit, accept a part-filled bench
    const search = (fullBench) => (function comb(start) {
      if (chosen.length === k) {
        const sc = score(fixedStarters.concat(chosen));
        if (!better(sc, bestScore)) return;
        const st = matchPlayersToSlots(chosen, freeStarterSlots);
        if (st.matched < k) return;
        const ids = new Set(chosen.map((p) => p.id));
        const rest = free.filter((p) => !ids.has(p.id)).sort((a, b) => ((pinned.has(a.id) ? 0 : 1) - (pinned.has(b.id) ? 0 : 1)) || (b.proj - a.proj));
        const bm = matchPlayersToSlots(rest, freeBenchSlots);
        if (fullBench && bm.matched < Math.min(freeBenchSlots.length, rest.length)) return;
        bestScore = sc;
        best = { ...fixedSlots, ...st.assignment, ...bm.assignment };
        return;
      }
      for (let i = start; i <= cands.length - (k - chosen.length); i++) { chosen.push(cands[i]); comb(i + 1); chosen.pop(); }
    })(0);
    search(true);
    if (!best) search(false);
    if (!best) return null;
    const starters = STARTER_SLOTS.map((s) => byId[best[s.key]]).filter(Boolean);
    const starterIds = new Set(starters.map((p) => p.id));
    const open = starters.filter((p) => !locked.has(p.id)).sort((a, b) => (b.proj - a.proj) || (b.games - a.games));
    const picked = pickActiveCap(starters);
    const captainId = capLocked || (picked.cap ? picked.cap.id : (starterIds.has(cur.captainId) ? cur.captainId : (starters[0] && starters[0].id) || null));
    const allByProj = [...starters].filter((p) => p.id !== captainId).sort((a, b) => (b.proj - a.proj) || (b.games - a.games));
    const fallbackVc = (cur.viceCaptainId && cur.viceCaptainId !== captainId && starterIds.has(cur.viceCaptainId)) ? cur.viceCaptainId : (allByProj[0] && allByProj[0].id) || null;
    const viceCaptainId = (vcLocked && vcLocked !== captainId) ? vcLocked : ((open.find((p) => p.id !== captainId) || {}).id || fallbackVc);
    const slots = optimizeEmergencySlots(best, byId, captainId, locked);
    return { slots, captainId, viceCaptainId };
  }

  // ---------- emergencies ----------
  // SuperCoach (owner, 1 Dec 2026): a starter who plays 0 games in the round is replaced by the bench player in his
  // position, the "emergency" (a FLX starter by the bench player at one of his own positions). Only when the starter
  // can't play at all this round (out for every game left, or the round over for him without a game): a player out
  // for one day but back for later games stays. The captain isn't swapped (his vice-captain doubles instead).
  // zero(p) = true when p will play 0 games this round. Returns { slots, subs: [{ out, in, slot }] }.
  function applyEmergencies(slots, byId, zero, capId) {
    const out = { ...slots };
    const subs = [];
    STARTER_SLOTS.forEach((s) => {
      const id = out[s.key], p = id && byId[id];
      if (!p || id === capId || !zero(p)) return;
      let bestSub = null;
      for (const pos of (s.req === "ANY" ? getPositions(p) : [s.req])) {
        const bk = `B_${pos}`, bid = out[bk], b = bid && byId[bid];
        if (b && !zero(b) && !subs.some((x) => x.bench === bk)) {
          const val = typeof b.sc === "number" ? b.sc : (Number(b.proj) || 0);
          if (!bestSub || val > bestSub.val) bestSub = { bk, bid, b, val };
        }
      }
      if (bestSub) {
        out[s.key] = bestSub.bid; out[bestSub.bk] = id;
        subs.push({ out: p, in: bestSub.b, slot: s.key, bench: bestSub.bk });
      }
    });
    return { slots: out, subs };
  }

  // Emergency-aware slot placement (6 Dec 2026): keeps the exact same 10 starters and 5 bench players (and never moves
  // locked players), while arranging dual-position starters and bench players so Questionable / Doubtful starters have
  // the strongest legal emergency ready at their position (or via FLX).
  function zeroChance(p) {
    if (!p) return 1;
    const g = Number(p.games) || 0;
    if (g <= 0 || (Number(p.proj) || 0) <= 0) return 1;
    const eg = typeof p.expGames === "number" ? p.expGames : (typeof p.exp_games === "number" ? p.exp_games : g);
    const avail = Math.max(0, Math.min(1, eg / g));
    if (avail >= 0.999) return 0;
    return Math.pow(1 - avail, Math.min(2, g));
  }

  function emergencyCoverageValue(slots, byId, capId) {
    const usedBench = {};
    let total = 0;
    for (const s of STARTER_SLOTS) {
      const id = slots[s.key], p = id && byId[id];
      if (!p || id === capId) continue;
      const pz = zeroChance(p);
      if (pz <= 0.01) continue;
      const poses = s.req === "ANY" ? getPositions(p) : [s.req];
      let bestVal = 0, bestBk = null;
      for (const pos of poses) {
        const bk = `B_${pos}`, bid = slots[bk], b = bid && byId[bid];
        if (!b) continue;
        const availB = 1 - zeroChance(b);
        if (availB <= 0) continue;
        // Discount a bench slot already backing up another risky starter (one emergency can only cover one starter)
        const share = 1 - (usedBench[bk] || 0);
        const val = pz * Math.max(0, Number(b.proj) || 0) * availB * Math.max(0.1, share);
        if (val > bestVal) { bestVal = val; bestBk = bk; }
      }
      if (bestBk) {
        total += bestVal;
        usedBench[bestBk] = Math.min(0.9, (usedBench[bestBk] || 0) + pz);
      }
    }
    return total;
  }

  function optimizeEmergencySlots(slots, byId, capId, lockedSet) {
    if (!slots || !byId) return slots;
    const locked = lockedSet || new Set();
    const hasRisky = STARTER_SLOTS.some((s) => {
      const id = slots[s.key], p = id && byId[id];
      return p && id !== capId && zeroChance(p) > 0.01;
    });
    if (!hasRisky) return slots;

    // 1. Best legal arrangement of unlocked bench players across unlocked bench slots (<= 5! = 120 permutations)
    const freeBenchKeys = BENCH_SLOTS.filter((s) => !slots[s.key] || !locked.has(slots[s.key])).map((s) => s.key);
    const freeBenchPs = freeBenchKeys.map((k) => slots[k]).filter(Boolean).map((id) => byId[id]).filter(Boolean);

    function bestBenchFor(curSlots) {
      if (freeBenchPs.length < 2) return { slots: curSlots, val: emergencyCoverageValue(curSlots, byId, capId) };
      let bestSlots = curSlots;
      let bestVal = emergencyCoverageValue(curSlots, byId, capId);
      const cur = { ...curSlots };
      freeBenchKeys.forEach((k) => { delete cur[k]; });
      const used = new Set();
      (function dfs(idx) {
        if (idx === freeBenchPs.length) {
          const v = emergencyCoverageValue(cur, byId, capId);
          if (v > bestVal + 1e-6) { bestVal = v; bestSlots = { ...cur }; }
          return;
        }
        const p = freeBenchPs[idx];
        for (const k of freeBenchKeys) {
          if (used.has(k) || !canFillSlot(p, k)) continue;
          used.add(k); cur[k] = p.id;
          dfs(idx + 1);
          delete cur[k]; used.delete(k);
        }
      })(0);
      return { slots: bestSlots, val: bestVal };
    }

    // 2. Local search over legal 2-way swaps of unlocked starter slots (e.g. moving a risky SF/PF to PF or FLX)
    let best = bestBenchFor(slots);
    const freeStarterKeys = STARTER_SLOTS.filter((s) => !slots[s.key] || !locked.has(slots[s.key])).map((s) => s.key);
    for (let pass = 0; pass < 3; pass++) {
      let improved = false;
      for (let i = 0; i < freeStarterKeys.length; i++) {
        for (let j = i + 1; j < freeStarterKeys.length; j++) {
          const ka = freeStarterKeys[i], kb = freeStarterKeys[j];
          const pa = best.slots[ka] && byId[best.slots[ka]], pb = best.slots[kb] && byId[best.slots[kb]];
          if (!pa && !pb) continue;
          if (pa && !canFillSlot(pa, kb)) continue;
          if (pb && !canFillSlot(pb, ka)) continue;
          const trial = { ...best.slots };
          if (pb) trial[ka] = pb.id; else delete trial[ka];
          if (pa) trial[kb] = pa.id; else delete trial[kb];
          const res = bestBenchFor(trial);
          if (res.val > best.val + 1e-6) { best = res; improved = true; }
        }
      }
      if (!improved) break;
    }
    return best.slots;
  }

  // ---------- trade legality (SuperCoach's position rule) ----------
  // A squad is legal when every player can sit in his own slot: 10 starters (2 PG, 2 SG, 1 C, 2 SF, 2 PF, 1 flex) +
  // a 5-man bench (one per position). On SuperCoach's trade screen the "S" button slides a dual-position player into
  // the empty slot, so trading a PF/C out for a pure SG works when the squad can be re-arranged (owner checked on the
  // real trade screen, 1 Dec 2026: Towns out, S on Lendeborg, S on Coward, SG in). So legality = a full matching.
  function isLegalSquad(players) {
    return matchPlayersToSlots(players, ALL_SLOTS).matched === players.length;
  }

  // The S presses that make room for `inP` when `outId` leaves, starting from the board `slots` ({slotKey: id}):
  // shortest chain of players each sliding into the slot the previous one left, ending in a slot `inP` can fill.
  // Returns { moves: [{ id, name, from, to }], slot } (moves empty = he fits straight in), or null if there's no way.
  const slotLabel = (key) => (key.startsWith("B_") ? `bench ${SLOT_BY_KEY[key].label}` : SLOT_BY_KEY[key].label);
  function swingMoves(slots, squadPlayers, outId, inP) {
    const byId = {};
    squadPlayers.forEach((p) => { byId[p.id] = p; });
    // Start from your board as it is; only players not on it yet are placed (into the empty slots), so the advice
    // matches your lineup. Only if that's impossible is the whole squad re-arranged.
    let board = {};
    ALL_SLOTS.forEach((sl) => { const id = slots && slots[sl.key]; if (id && byId[id] && canFillSlot(byId[id], sl.key) && !Object.values(board).includes(id)) board[sl.key] = id; });
    const placed = new Set(Object.values(board));
    const rest = squadPlayers.filter((p) => !placed.has(p.id));
    if (rest.length) {
      const fill = matchPlayersToSlots(rest, ALL_SLOTS.filter((sl) => !board[sl.key]));
      board = fill.matched === rest.length ? { ...board, ...fill.assignment } : matchPlayersToSlots(squadPlayers, ALL_SLOTS).assignment;
    }
    const start = ALL_SLOTS.find((sl) => board[sl.key] === outId);
    if (!start) return null;
    if (canFillSlot(inP, start.key)) return { moves: [], slot: start.key, board };
    // Cheapest chain: a slide within the court or within the bench costs 1; moving between bench and court changes
    // who scores, so it costs 10 (used only when nothing else works)
    const isBench = (k) => k.startsWith("B_");
    const dist = { [start.key]: 0 }, prev = { [start.key]: null }, done = new Set();
    let goal = null;
    for (;;) {
      let v = null;
      Object.keys(dist).forEach((k) => { if (!done.has(k) && (v === null || dist[k] < dist[v])) v = k; });
      if (v === null) break;
      done.add(v);
      if (v !== start.key && canFillSlot(inP, v)) { goal = v; break; }
      for (const sl of ALL_SLOTS) {
        const id = board[sl.key];
        if (!id || id === outId || done.has(sl.key) || !canFillSlot(byId[id], v)) continue;
        const d = dist[v] + (isBench(sl.key) === isBench(v) ? 1 : 10);
        if (!(sl.key in dist) || d < dist[sl.key]) { dist[sl.key] = d; prev[sl.key] = { to: v, id }; }
      }
    }
    if (!goal) return null;
    const moves = [];
    for (let k = goal; prev[k]; k = prev[k].to) moves.unshift({ id: prev[k].id, name: byId[prev[k].id].name, from: slotLabel(k), to: slotLabel(prev[k].to), fromKey: k, toKey: prev[k].to });
    return { moves, slot: goal, board };
  }

  // A whole set of trades: everyone going out leaves first (that's how the trade screen works), then each player
  // coming in takes an empty slot, with the fewest S presses (court<->bench slides only when needed). Players being
  // traded out are never asked to slide. Tries the incoming players in every order and keeps the cheapest.
  function planSwings(slots, squadPlayers, trades) {
    const byId = {};
    squadPlayers.forEach((p) => { byId[p.id] = p; });
    const outIds = new Set(trades.map((t) => t.o.id));
    // Same board-building as swingMoves: your board as it is, missing players placed into empty slots
    let board = {};
    ALL_SLOTS.forEach((sl) => { const id = slots && slots[sl.key]; if (id && byId[id] && canFillSlot(byId[id], sl.key) && !Object.values(board).includes(id)) board[sl.key] = id; });
    const placed = new Set(Object.values(board));
    const rest = squadPlayers.filter((p) => !placed.has(p.id));
    if (rest.length) {
      const fill = matchPlayersToSlots(rest, ALL_SLOTS.filter((sl) => !board[sl.key]));
      board = fill.matched === rest.length ? { ...board, ...fill.assignment } : matchPlayersToSlots(squadPlayers, ALL_SLOTS).assignment;
    }
    const start = {};
    ALL_SLOTS.forEach((sl) => { if (board[sl.key] && !outIds.has(board[sl.key])) start[sl.key] = board[sl.key]; });
    const isBench = (k) => k.startsWith("B_");
    // One incoming player: cheapest chain from any empty slot to a slot he can fill
    function placeOne(bd, inP) {
      const empty = ALL_SLOTS.filter((sl) => !bd[sl.key]).map((sl) => sl.key);
      const dist = {}, prev = {}, done = new Set();
      empty.forEach((k) => { dist[k] = 0; prev[k] = null; });
      for (;;) {
        let v = null;
        Object.keys(dist).forEach((k) => { if (!done.has(k) && (v === null || dist[k] < dist[v])) v = k; });
        if (v === null) return null;
        done.add(v);
        if (bd[v] === undefined || prev[v]) {
          // v is empty (start) or was just vacated by a slide: can he sit here?
          if (canFillSlot(inP, v)) {
            const moves = [];
            for (let k = v; prev[k]; k = prev[k].to) moves.unshift({ id: prev[k].id, name: byId[prev[k].id].name, from: slotLabel(k), to: slotLabel(prev[k].to), fromKey: k, toKey: prev[k].to });
            const next = { ...bd };
            moves.forEach((m) => { delete next[m.fromKey]; });
            moves.forEach((m) => { next[m.toKey] = m.id; });
            next[v] = inP.id;
            return { moves, board: next, cost: dist[v] };
          }
        }
        for (const sl of ALL_SLOTS) {
          const id = bd[sl.key];
          if (!id || done.has(sl.key) || !canFillSlot(byId[id] || inP, v)) continue;
          const d = dist[v] + (isBench(sl.key) === isBench(v) ? 1 : 10);
          if (!(sl.key in dist) || d < dist[sl.key]) { dist[sl.key] = d; prev[sl.key] = { to: v, id }; }
        }
      }
    }
    const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms(a.slice(0, i).concat(a.slice(i + 1))).map((r) => [x, ...r])));
    let best = null;
    for (const order of perms(trades.slice())) {
      let bd = start, cost = 0;
      const steps = [];
      let ok = true;
      for (const t of order) {
        byId[t.i.id] = t.i;
        const r = placeOne(bd, t.i);
        if (!r) { ok = false; break; }
        bd = r.board; cost += r.cost;
        steps.push({ o: t.o, i: t.i, moves: r.moves });
      }
      if (ok && (!best || cost < best.cost)) best = { cost, steps };
    }
    return best ? best.steps : null;
  }

  // A lineup read from a screenshot: these players start, those sit on the bench. Slots by the natural arrangement;
  // null if they can't fill the court and bench (then the caller assumes the best lineup instead)
  function lineupFrom(players, benchIds) {
    const bench = new Set(benchIds || []);
    const st = players.filter((p) => !bench.has(p.id)), bn = players.filter((p) => bench.has(p.id));
    const a = matchPlayersToSlots(st, STARTER_SLOTS), b = matchPlayersToSlots(bn, BENCH_SLOTS);
    if (a.matched !== st.length || b.matched !== bn.length || st.length > STARTER_SLOTS.length) return null;
    return { ...a.assignment, ...b.assignment };
  }

  window.SCHOOPS_SOLVER = {
    lineupFrom,
    solveWithLocks,
    STARTER_SLOTS,
    BENCH_SLOTS,
    ALL_SLOTS,
    solveOptimalLineup,
    evaluateLineup,
    matchPlayersToSlots,
    isLegalSquad,
    applyEmergencies,
    optimizeEmergencySlots,
    emergencyCoverageValue,
    zeroChance,
    swingMoves,
    planSwings
  };

  function reconcileCourtState(state, squadPlayers) {
    const byId = {};
    squadPlayers.forEach((p) => { byId[p.id] = p; });
    const court = state.court;
    if (!court.slots) court.slots = {};
    if (!court.lockedBenchIds) court.lockedBenchIds = {};
    let changed = false;

    const seen = new Set();
    ALL_SLOTS.forEach((slot) => {
      const pid = court.slots[slot.key];
      if (!pid) return;
      const p = byId[pid];
      if (!p || seen.has(pid) || !canFillSlot(p, slot.key)) {
        delete court.slots[slot.key];
        changed = true;
      } else {
        seen.add(pid);
      }
    });

    Object.keys(court.lockedBenchIds).forEach((pid) => {
      if (!byId[pid]) { delete court.lockedBenchIds[pid]; changed = true; }
    });

    if (Object.keys(court.slots).length === 0 && squadPlayers.length > 0) {
      const solved = solveOptimalLineup(squadPlayers, court.lockedBenchIds);
      if (solved) {
        court.slots = solved.slots;
        court.captainId = solved.captainId;
        court.viceCaptainId = solved.viceCaptainId;
        changed = true;
      }
    } else {
      const unassigned = squadPlayers.filter((p) => !seen.has(p.id)).sort((a, b) => b.proj - a.proj);
      unassigned.forEach((p) => {
        const order = court.lockedBenchIds[p.id] ? [...BENCH_SLOTS, ...STARTER_SLOTS] : [...STARTER_SLOTS, ...BENCH_SLOTS];
        const open = order.find((s) => !court.slots[s.key] && canFillSlot(p, s.key));
        if (open) { court.slots[open.key] = p.id; seen.add(p.id); changed = true; }
      });
    }

    const starterIds = new Set(STARTER_SLOTS.map((s) => court.slots[s.key]).filter(Boolean));
    if (court.captainId && !starterIds.has(court.captainId)) { court.captainId = null; changed = true; }
    if (court.viceCaptainId && (!starterIds.has(court.viceCaptainId) || court.viceCaptainId === court.captainId)) {
      court.viceCaptainId = null; changed = true;
    }

    if (changed) window.SCHOOPS.savePrefs();
  }

  function setBanner(text, tone, undoPayload) {
    ui.bannerMsg = { text, tone: tone || "info", undoPayload: undoPayload || null };
    if (ui.bannerTimer) clearTimeout(ui.bannerTimer);
    // Messages with an Undo stay longer, so there's time to change your mind
    ui.bannerTimer = setTimeout(() => { ui.bannerMsg = null; renderCourt(); }, undoPayload ? 20000 : 7000);
  }

  function flashMoved(ids) {
    ui.movedIds = new Set(ids.filter(Boolean));
    if (ui.movedTimer) clearTimeout(ui.movedTimer);
    ui.movedTimer = setTimeout(() => { ui.movedIds = new Set(); }, 340);
  }

  function isValidSwap(source, targetSlotKey, slots, byId) {
    if (!source) return false;
    if (source.type === "slot") {
      if (source.key === targetSlotKey) return false;
      const pA = slots[source.key] ? byId[slots[source.key]] : null;
      const pB = slots[targetSlotKey] ? byId[slots[targetSlotKey]] : null;
      if (!pA && !pB) return false;
      return (!pA || canFillSlot(pA, targetSlotKey)) && (!pB || canFillSlot(pB, source.key));
    }
    if (source.type === "overflow") {
      const pA = byId[source.playerId];
      return !!pA && canFillSlot(pA, targetSlotKey);
    }
    return false;
  }

  function openAddPlayerPicker(slotKey) {
    ui.pickerOpen = true;
    ui.pickerFlash = null;
    ui.pickerTargetSlot = slotKey || null;
    ui.pickerQuery = "";
    const def = slotKey ? SLOT_BY_KEY[slotKey] : null;
    ui.pickerPosFilter = (def && def.req !== "ANY") ? def.req : "ALL";
    renderCourt();
    setTimeout(() => {
      const inp = document.getElementById("lcPickerInput");
      if (inp) inp.focus();
    }, 10);
  }

  // Adds a player to the squad (optionally straight into a slot). Returns the player, or null if blocked.
  function addToSquad(pid, slotKey) {
    const state = window.SCHOOPS.getState();
    const p = state.computedById[pid];
    if (!p) return null;
    if (window.SCHOOPS.getSquadPlayers().length >= SQUAD_SIZE) {
      setBanner(`Squad is full (${SQUAD_SIZE}/${SQUAD_SIZE}). Remove someone first.`, "neg");
      renderCourt();
      return null;
    }
    state.squadIds[pid] = true;
    if (slotKey && canFillSlot(p, slotKey) && !state.court.slots[slotKey]) state.court.slots[slotKey] = pid;
    flashMoved([pid]);
    window.SCHOOPS.savePrefs();
    setBanner(`Added ${p.name} to your squad`, "pos");
    window.SCHOOPS.render();
    return p;
  }

  function closeAddPlayerPicker() {
    ui.pickerFlash = null;
    ui.pickerOpen = false;
    ui.pickerTargetSlot = null;
    ui.pickerQuery = "";
    renderCourt();
  }

  function renderAddPlayerModal(state) {
    if (!ui.pickerOpen) return "";
    const { escapeHtml, renderAvatar, formatMoney } = window.SCHOOPS;
    const targetDef = ui.pickerTargetSlot ? SLOT_BY_KEY[ui.pickerTargetSlot] : null;
    const title = targetDef
      ? `Add a ${targetDef.req === "ANY" ? "flex" : targetDef.label} player`
      : `Add players`;
    const squadCount = window.SCHOOPS.getSquadPlayers().length;

    const q = ui.pickerQuery.trim().toLowerCase();
    const posF = ui.pickerPosFilter;

    const candidates = Object.values(state.computedById)
      .filter((p) => !p.inSquad)
      .filter((p) => {
        if (posF !== "ALL") {
          const parts = getPositions(p);
          if (!parts.includes(posF)) return false;
        }
        if (q) return p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q);
        return !p.isFringeDnp;
      })
      .sort((a, b) => {
        if (q) {
          const as = a.name.toLowerCase().startsWith(q) ? 0 : 1;
          const bs = b.name.toLowerCase().startsWith(q) ? 0 : 1;
          if (as !== bs) return as - bs;
        }
        return (b.proj - a.proj) || (b.priceChange - a.priceChange);
      })
      .slice(0, 30);

    const posChips = ["ALL", "PG", "SG", "SF", "PF", "C"].map((pos) => `
      <button type="button" class="chip-btn ${posF === pos ? "active" : ""}" data-picker-pos="${pos}">${pos === "ALL" ? "All" : pos}</button>
    `).join("");

    return `
      <div class="lc-picker-backdrop" id="lcPickerBackdrop">
        <div class="lc-picker-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
          <div class="lc-picker-head">
            <span class="lc-picker-title">${escapeHtml(title)}<span class="lc-picker-count">${squadCount}/${SQUAD_SIZE} in squad</span></span>
            <button type="button" class="${ui.pickerFlash ? "primary-btn" : "insp-close"}" id="lcClosePickerBtn" aria-label="Close">${ui.pickerFlash ? "Done" : "✕"}</button>
          </div>
          ${ui.pickerFlash ? `<div class="lc-picker-flash" role="status">✓ ${escapeHtml(ui.pickerFlash)}. Pick another or press Done.</div>` : ""}
          <div class="lc-picker-bar">
            <input type="text" class="lc-picker-input" id="lcPickerInput" value="${escapeHtml(ui.pickerQuery)}" placeholder="Search player name or team..." autocomplete="off" />
            <div class="pill-row">${posChips}</div>
          </div>
          <div class="lc-picker-list">
            ${candidates.length ? candidates.map((p) => `
              <button type="button" class="lc-picker-row" data-add-squad-id="${escapeHtml(p.id)}">
                <span class="lc-picker-left">
                  ${renderAvatar(p, 30)}
                  <span style="min-width:0;">
                    <div style="font-size:13px; font-weight:600;">${escapeHtml(p.name)}</div>
                    <div class="mono muted-text" style="font-size:11px;">${escapeHtml(p.team)} ${escapeHtml(p.pos)} $${(p.price / 1000000).toFixed(2)}M</div>
                  </span>
                </span>
                <span class="lc-picker-right">
                  <span>${p.games}G</span>
                  <span>BE ${p.be === null ? "–" : p.be}</span>
                  <span class="${p.priceChange >= 0 ? "pos-text" : "neg-text"}">${formatMoney(p.priceChange)}</span>
                  <strong style="color:var(--text-primary); min-width:34px; text-align:right;">${p.proj}p</strong>
                </span>
              </button>
            `).join("") : `<div style="padding:24px; text-align:center; color:var(--text-tertiary);">No matching players available</div>`}
          </div>
        </div>
      </div>
    `;
  }

  // Projected / Live view. Remembered per browser; defaults to Live once your team's games have started.
  const MODE_KEY = "schoops_court_mode";

  // SuperCoach locks a player at his first tip-off of the round (index.html roundLock)
  function gameLocked(p) {
    const RL = window.SCHOOPS.roundLock;
    return !!(RL && RL.isLocked(p));
  }
  // Best lineup reachable right now: only players who haven't played yet can move
  function solveForNow(frozenSquad, state) {
    const c = state.court;
    return solveWithLocks(frozenSquad, c.lockedBenchIds, gameLocked, { slots: c.slots, captainId: c.captainId, viceCaptainId: c.viceCaptainId });
  }
  // Cash gen if every player finishes on his "heading for" score: exact mid-round expectedPriceMid from the shared
  // roundFinish helper (so Market, Profile, Live and My Squad cash gen never disagree).
  function liveCash(frozenSquad, liveTeam, state) {
    let total = 0;
    const rows = [];
    frozenSquad.forEach((p) => {
      const lp = liveTeam.players[p.id];
      const cur = state.computedById[p.id] || p;
      let chg = p.priceChange || 0;
      if (lp && lp.priceChange !== null && lp.priceChange !== undefined) {
        chg = p.isInactive ? 0 : lp.priceChange;
      } else if (cur && cur.roundFinish) {
        chg = p.isInactive ? 0 : cur.roundFinish.priceChange;
      }
      total += chg;
      rows.push({ p, chg, was: p.priceChange || 0 });
    });
    rows.sort((a, b) => Math.abs(b.chg - b.was) - Math.abs(a.chg - a.was));
    return { total, movers: rows.slice(0, 3).filter((r) => r.chg !== r.was) };
  }
  // Your squad's cash gen this round, the same number My Squad shows: once the live round has started, where the
  // live scores are heading (liveCash); before that, the projections frozen at tip-off. Used by Season (Batch 3A).
  window.SchoopsSquadCash = function () {
    const state = window.SCHOOPS.getState();
    const squad = window.SCHOOPS.getSquadPlayers();
    if (!squad.length) return null;
    const RL = window.SCHOOPS.roundLock;
    const frozen = squad.map((p) => (RL ? RL.frozen(p) : p));
    const L = window.SchoopsLive;
    const team = state.round === state.liveRound && L && L.ready() ? L.team() : null;
    if (team && team.started) return { total: liveCash(frozen, team, state).total, live: true };
    return { total: frozen.reduce((s, p) => s + (p.priceChange || 0), 0), live: false };
  };
  // SuperCoach's "Team Value" counts player prices only (not the bank), so it moves by cash gen PLUS whatever
  // trades shift between players and the bank. Said plainly here because the two are easy to mix up.
  const teamValueNote = (after) => `<div class="tip-dim" style="margin-top:6px">SuperCoach's <b>Team Value</b> counts your players' prices only, not your bank. With no more trades it should be about <b>$${(after / 1e6).toFixed(2)}M</b> after this round. Trades move it too: swapping a $20M player for a $15M one puts $5M in your bank, so Team Value drops $5M while your money stays the same.</div>`;
  function cashTip(lc, projected, nLocked, teamAfter) {
    const { formatMoney, escapeHtml } = window.SCHOOPS;
    if (!lc) {
      return `<div class="tip-h">Projected cash gen</div><div class="tip-dim">How much your 15 players' prices are projected to change after this round.${nLocked ? ` Each player's projection is frozen at his first tip-off (${nLocked} so far), so this number stops moving once they've all played.` : ""}</div>${teamValueNote(teamAfter)}`;
    }
    const mv = lc.movers.map((r) => `<div>${escapeHtml(r.p.name)}: <span class="${r.chg >= r.was ? "tip-pos" : "tip-neg"}">${formatMoney(r.chg)}</span> <span class="tip-dim">(projected ${formatMoney(r.was)})</span></div>`).join("");
    return `<div class="tip-h">Cash gen, heading for</div>
      <div>Heading for <b>${formatMoney(lc.total)}</b> projected <b>${formatMoney(projected)}</b></div>
      ${mv ? `<div class="tip-dim" style="margin-top:6px">Biggest differences</div>${mv}` : ""}
      <div class="tip-dim" style="margin-top:6px">Price change if each player finishes on his "heading for" score: his live score so far plus his projection for the games he has left. Projected = frozen at each player's tip-off.</div>${teamValueNote(teamAfter)}`;
  }
  // "Heading for" hover (owner, 2 Dec): where the gap to the frozen projection comes from, player by player. Each
  // player's part = what he adds to the live total (heading-for score, x2 as captain, 0 if he's the starter not
  // counting) minus what he added to the projected total. The parts add up to the gap exactly.
  function headingTip(liveTeam, evalRes) {
    const { escapeHtml } = window.SCHOOPS;
    const st = window.SCHOOPS.getState();
    const projPart = {}, livePart = {}, notes = {};
    const projCap = evalRes.captain && evalRes.captain.id, projDrop = evalRes.droppedPlayer && evalRes.droppedPlayer.id;
    evalRes.starters.forEach((p) => { projPart[p.id] = p.id === projDrop ? 0 : (p.proj || 0) * (p.id === projCap ? 2 : 1); });
    (liveTeam.starterIds || []).forEach((id) => {
      const lp = liveTeam.players[id];
      livePart[id] = !lp || id === liveTeam.drop ? 0 : lp.finish * (id === liveTeam.capId ? 2 : 1);
    });
    const ids = [...new Set([...Object.keys(projPart), ...Object.keys(livePart)])];
    (liveTeam.subs || []).forEach((x) => { if (x && x.in) notes[x.in.id || x.in] = "emergency in"; if (x && x.out) notes[x.out.id || x.out] = "out, replaced"; });
    const rows = ids.map((id) => {
      const p = st.computedById[id];
      const d = (livePart[id] || 0) - (projPart[id] || 0);
      const lp = liveTeam.players[id];
      const tags = [];
      if (id === liveTeam.capId) tags.push("C ×2");
      if (id === liveTeam.drop) tags.push("not counting");
      if (notes[id]) tags.push(notes[id]);
      return { name: p ? p.name : id, d, heading: lp ? Math.round(lp.finish) : 0, proj: Math.round(projPart[id] || 0), tags };
    }).filter((r) => Math.round(r.d) !== 0).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    const total = liveTeam.finish - evalRes.totalProj;
    const line = (r) => `<div class="hd-row"><span>${escapeHtml(r.name)}${r.tags.length ? ` <span class="tip-dim">(${r.tags.join(", ")})</span>` : ""}</span><span class="${r.d >= 0 ? "tip-pos" : "tip-neg"}">${r.d >= 0 ? "+" : "−"}${Math.abs(Math.round(r.d))}</span></div>`;
    return `<div class="tip-h">Heading for ${liveTeam.finish} projected ${evalRes.totalProj} (${total >= 0 ? "+" : "−"}${Math.abs(total)})</div>
      ${rows.length ? `<div class="tip-dim" style="margin:4px 0 2px">Where the ${total >= 0 ? "+" : "−"}${Math.abs(total)} comes from</div>${rows.map(line).join("")}` : `<div class="tip-dim">Everyone is heading for exactly his projection so far.</div>`}
      <div class="tip-dim" style="margin-top:6px">Each player: his "heading for" score (live so far + projection for games left, ×2 for the captain) minus his projection frozen at tip-off. The lowest starter doesn't count.</div>`;
  }

  function courtMode() {
    const state = window.SCHOOPS.getState();
    const L = window.SchoopsLive;
    const team = state.round === state.liveRound && L && L.ready() ? L.team() : null;
    let pick = null;
    try { pick = localStorage.getItem(MODE_KEY); } catch (err) {}
    const mode = team ? (pick || (team.started ? "live" : "proj")) : "proj";
    return { mode, team, available: !!team };
  }

  // Live card footer: game pips + the shared status chip from live.js (same look as Live and H2H).
  // In his game now: ● On court | clock, ○ Bench | clock, or OUT + a quiet clock. Otherwise "2 to play" / "done".
  function liveFoot(lv, player) {
    const { escapeHtml } = window.SCHOOPS;
    const L = window.SchoopsLive || {};
    const pip = (c) => (L.pipCls ? L.pipCls(c, lv) : c);
    const pips = `<span class="lc-livepips" aria-label="${lv.total - lv.left} of ${lv.total} games">${lv.pips.map((c) => `<i class="${pip(c)}"></i>`).join("")}</span>`;
    const outNow = !!(lv.now && (lv.liveOut || (lv.gameSc === null && player && window.SCHOOPS.isOutNow && window.SCHOOPS.isOutNow(player))));
    let status;
    if (outNow) {
      const clk = lv.shortClock || lv.now;
      status = `<span class="sc-outp" title="${escapeHtml(lv.absentReason || (player && (player.injuryOfficialReason || player.injury)) || "Out tonight")}">OUT</span><span class="sc-ock" title="${escapeHtml(lv.now)}">${escapeHtml(clk)}</span>`;
    } else if (lv.now) {
      status = L.statusChip ? L.statusChip(lv, lv.now) : `<span>${escapeHtml(lv.now)}</span>`;
    } else status = `<span>${lv.left ? `${lv.left} to play` : "done"}</span>`;
    return `<div class="lc-fin lc-fin-live">${pips}${status}</div>`;
  }

  function renderTile(slotDef, player, ctx) {
    const { escapeHtml, formatMoney, getTeamColor, renderAvatar } = window.SCHOOPS;
    const isSel = ui.selectedSource && ui.selectedSource.type === "slot" && ui.selectedSource.key === slotDef.key;
    const isTarget = ui.selectedSource && isValidSwap(ui.selectedSource, slotDef.key, ctx.slots, ctx.byId);

    if (!player) {
      const cls = ["lc-tile", "is-empty"];
      if (isSel) cls.push("selected");
      if (isTarget) cls.push("valid-target");
      const label = slotDef.req === "ANY" ? "any position" : slotDef.label;
      const sugg = ctx.suggestFor ? ctx.suggestFor(slotDef) : null;
      return `
        <div class="${cls.join(" ")}" data-slot-key="${slotDef.key}" title="Click to choose a ${label} player">
          <span class="lc-empty-main"><span class="lc-plus" aria-hidden="true">+</span>Add ${escapeHtml(label)}</span>
          ${sugg ? `<span class="lc-sugg">Top pick <b>${escapeHtml(sugg.name)}</b> ${sugg.proj} pts $${(sugg.price / 1000000).toFixed(2)}M
            <button type="button" class="lc-sugg-add" data-quick-add="${escapeHtml(sugg.id)}" data-quick-slot="${slotDef.key}">Add</button></span>` : ""}
        </div>`;
    }

    const isStarter = STARTER_KEYS.has(slotDef.key);
    const isCap = isStarter && ctx.evalRes.captain && ctx.evalRes.captain.id === player.id;
    const isVc = isStarter && ctx.evalRes.viceCaptain && ctx.evalRes.viceCaptain.id === player.id;
    const lv = ctx.live ? ctx.live.players[player.id] : null;
    const isDrop = isStarter && (ctx.live ? ctx.live.drop === player.id : (ctx.evalRes.droppedPlayer && ctx.evalRes.droppedPlayer.id === player.id));
    const isLocked = !!ctx.lockedBenchIds[player.id];
    const accent = getTeamColor(player.team);
    const avSz = ctx.compact ? 32 : 40;

    const cls = ["lc-tile"];
    if (isCap) cls.push("is-cap");
    else if (isVc) cls.push("is-vc");
    if (isDrop) cls.push("is-drop");
    if (isLocked) cls.push("is-locked");
    if (isSel) cls.push("selected");
    if (isTarget) cls.push("valid-target");
    if (ui.movedIds.has(player.id)) cls.push("just-moved");
    if (lv && lv.onCourt) cls.push("is-oncourt");
    else if (lv && lv.now && lv.liveOut) cls.push("is-liveout");
    else if (lv && lv.now) cls.push("is-livebench");

    const gCls = player.games >= 4 ? "g4" : (player.games === 0 ? "g0" : (player.games <= 2 ? "g2" : ""));
    const displayPts = isCap ? Math.round(player.proj * 2) : Math.round(player.proj);

    // C / VC show as the highlighted buttons on the card; "not counted" gets its own labelled strip (below)
    const badges = [];

    return `
      <div class="${cls.join(" ")}" data-slot-key="${slotDef.key}" style="--team-accent:${accent};">
        ${isDrop ? `<div class="lc-drop-strip" title="Your lineup score counts your best 9 of 10 starters. This is the lowest projected starter, so his points don't count this round. If someone on your bench projects higher, Optimise will swap them in.">Not counted best 9 score</div>` : ""}
        <div class="lc-top">
          <div class="lc-id">
            ${renderAvatar(player, avSz)}
            <div class="lc-name-col">
              <div class="lc-name" title="${escapeHtml(player.name)}"><span class="lc-nm-full">${escapeHtml(player.name)}</span><span class="lc-nm-short">${escapeHtml(shortName(player.name))}</span>${isCap ? `<span class="lc-nm-role c">C</span>` : isVc ? `<span class="lc-nm-role vc">VC</span>` : ""}</div>
              <div class="lc-sub">
                <span>${escapeHtml(player.team)}</span>
                <span> </span>
                <span>${escapeHtml(player.pos)}</span>
                <span> </span>
                <span>$${(player.price / 1000000).toFixed(2)}M</span>
              </div>
            </div>
          </div>
          <div class="lc-score-col">
            ${lv ? `
            <span class="lc-pts live ${isCap ? "cap" : (isDrop ? "struck" : "")}">${isCap ? lv.sc * 2 : lv.sc}</span>
            <span class="lc-live-to ${(() => { const RL = window.SCHOOPS.roundLock; return window.SCHOOPS.vsCls(((RL ? RL.frozen(player) : player).proj || 0) * (isCap ? 2 : 1), isCap ? lv.finish * 2 : lv.finish, lv.played > 0 || !!lv.now); })()}" title="${escapeHtml((() => { const RL = window.SCHOOPS.roundLock; return window.SCHOOPS.vsTitle(((RL ? RL.frozen(player) : player).proj || 0) * (isCap ? 2 : 1), isCap ? lv.finish * 2 : lv.finish, lv.played > 0 || !!lv.now); })())}">→ ${isCap ? lv.finish * 2 : lv.finish}</span>
            ${(() => { const RL = window.SCHOOPS.roundLock; const fp = Math.round(((RL ? RL.frozen(player) : player).proj || 0) * (isCap ? 2 : 1)); const fin = isCap ? lv.finish * 2 : lv.finish; return fp || fin ? window.SCHOOPS.vsHtml(fp, fin, lv.played > 0 || !!lv.now) : ""; })()}`
            : `
            <span class="lc-pts ${isCap ? "cap" : (isDrop ? "struck" : "")}">${displayPts}</span>
            <span class="lc-g ${gCls}" title="${player.games} game${player.games === 1 ? "" : "s"} this round">${player.games}G</span>`}
          </div>
        </div>
        <div class="lc-foot">
          <div class="lc-badges">
            ${badges.join("")}
            <div class="lc-acts ${!isStarter || isLocked ? "always" : ""}">
              ${isStarter ? `
                <button type="button" class="lc-act-btn ${isCap ? "on-c" : ""}" data-set-cap="${escapeHtml(player.id)}" title="Set Captain (2×)">C</button>
                <button type="button" class="lc-act-btn ${isVc ? "on-vc" : ""}" data-set-vc="${escapeHtml(player.id)}" title="Set Vice-Captain">VC</button>
              ` : ""}
              <button type="button" class="lc-act-btn ${isLocked ? "on-lock" : ""}" data-toggle-lock="${escapeHtml(player.id)}" title="${isLocked ? "Unpin from the bench" : "Pin to the bench (Optimise won't start him)"}">${isLocked ? ICON_LOCK_CLOSED : ICON_LOCK_OPEN}</button>
              <button type="button" class="lc-act-btn" data-inspect-player="${escapeHtml(player.id)}" title="Open his profile">${ICON_INFO}</button>
              <button type="button" class="lc-act-btn rem-btn" data-remove-squad="${escapeHtml(player.id)}" data-remove-slot="${slotDef.key}" title="Remove from Squad">${ICON_REMOVE}</button>
            </div>
          </div>
          ${lv ? liveFoot(lv, player)
          : `<div class="lc-fin">${ctx.lockedIds && ctx.lockedIds.has(player.id) ? `<span class="lc-glock" data-tip="${escapeHtml(`<div class="tip-h">Locked by SuperCoach</div><div class="tip-dim">His first game of the round has started, so SuperCoach won't let you move him, captain him or trade him until the next round. Optimise leaves him where he is. His projection is frozen as it stood at tip-off.</div>`)}">Locked</span>` : ""}<span class="lc-fin-be">BE ${player.be === null ? "–" : player.be}</span><span class="lc-fin-chg"> <span class="${player.priceChange >= 0 ? "pos-text" : "neg-text"}">${formatMoney(player.priceChange)}</span></span></div>`}
        </div>
      </div>
    `;
  }

  // "Victor Wembanyama" -> "V. Wembanyama" (phone board, where two cards share a row)
  function shortName(name) {
    const w = String(name || "").trim().split(/\s+/);
    return w.length > 1 ? `${w[0][0]}. ${w.slice(1).join(" ")}` : String(name || "");
  }

  function renderOverflowTile(player, ctx) {
    const { escapeHtml, getTeamColor, renderAvatar } = window.SCHOOPS;
    const isSel = ui.selectedSource && ui.selectedSource.type === "overflow" && ui.selectedSource.playerId === player.id;
    const isLocked = !!ctx.lockedBenchIds[player.id];

    return `
      <div class="lc-tile ${isSel ? "selected" : ""}" data-overflow-id="${escapeHtml(player.id)}" style="--team-accent:${getTeamColor(player.team)};">
        <div class="lc-top">
          <div class="lc-id">
            ${renderAvatar(player, ctx.compact ? 30 : 36)}
            <div class="lc-name-col">
              <div class="lc-name">${escapeHtml(player.name)}</div>
              <div class="lc-sub">${escapeHtml(player.team)} ${escapeHtml(player.pos)}</div>
            </div>
          </div>
          <div class="lc-score-col">
            <span class="lc-pts">${Math.round(player.proj)}</span>
            <span class="lc-g">${player.games}G</span>
          </div>
        </div>
        <div class="lc-foot">
          <div class="lc-acts always">
            <button type="button" class="lc-act-btn ${isLocked ? "on-lock" : ""}" data-toggle-lock="${escapeHtml(player.id)}" title="Pin to Bench">${isLocked ? ICON_LOCK_CLOSED : ICON_LOCK_OPEN}</button>
            <button type="button" class="lc-act-btn" data-inspect-player="${escapeHtml(player.id)}" title="Inspect">${ICON_INFO}</button>
            <button type="button" class="lc-act-btn rem-btn" data-remove-squad="${escapeHtml(player.id)}" title="Remove from Squad">${ICON_REMOVE}</button>
          </div>
          <div class="lc-fin">$${(player.price / 1000000).toFixed(2)}M</div>
        </div>
      </div>
    `;
  }

  function renderCourt() {
    const root = document.getElementById("courtViewRoot");
    const headerActions = document.getElementById("moduleHeaderActions");
    if (!root || !window.SCHOOPS) return;

    const state = window.SCHOOPS.getState();
    if (state.activeNav !== "court" && state.activeNav !== "versus") return;

    // Versus (its own page since Batch 3A, same container): H2H Matchups | Tracked | Season. My Squad = your team only.
    const RV = window.SchoopsRivals;
    if (state.activeNav === "versus") {
      const v = RV && RV.view ? RV.view() : "h2h";
      if (v === "season" && window.SchoopsSeason) window.SchoopsSeason.render(root, headerActions);
      else if (v === "rivals" && RV) RV.render(root, headerActions);
      else if (window.SchoopsH2H) window.SchoopsH2H.render(root, headerActions);
      else if (RV) RV.render(root, headerActions);
      return;
    }

    const squadPlayers = window.SCHOOPS.getSquadPlayers();
    const lockCount = Object.keys(state.court.lockedBenchIds || {}).filter((k) => state.court.lockedBenchIds[k]).length;

    if (!squadPlayers.length) {
      if (headerActions) {
        headerActions.innerHTML = `
          <button type="button" class="ghost-btn" id="courtAddPlayerBtn">${ICON_PLUS}<span>Add players</span></button>
          <button type="button" class="lc-import-btn" id="courtImportBtn">${ICON_UPLOAD}<span>Import squad</span></button>
        `;
      }
      root.innerHTML = `
        <div class="lc-empty-page">
          <h3>Import your SuperCoach team</h3>
          <p style="margin-bottom:16px;">Take a screenshot of your team in the SuperCoach app, then choose it here (or paste the names). It takes about 30 seconds and stays on your device. Or add your 15 players one by one.</p>
          <div style="display:inline-flex; gap:8px; flex-wrap:wrap; justify-content:center;">
            <button type="button" class="lc-import-btn big" id="courtEmptyImportBtn">${ICON_UPLOAD}<span>Import my team</span></button>
            <button type="button" class="ghost-btn" id="courtEmptyAddBtn">${ICON_PLUS}<span>Add players</span></button>
          </div>
        </div>
        ${renderAddPlayerModal(state)}
      `;
      return;
    }

    reconcileCourtState(state, squadPlayers);

    // Projected numbers are frozen at each player's first tip-off (see roundLock in index.html)
    const RL = window.SCHOOPS.roundLock;
    const frozenSquad = squadPlayers.map((p) => RL.frozen(p));
    const byId = {};
    frozenSquad.forEach((p) => { byId[p.id] = p; });
    const slots = state.court.slots;
    const lockedBenchIds = state.court.lockedBenchIds;
    const evalRes = evaluateLineup(slots, byId, state.court.captainId, state.court.viceCaptainId);
    const lockedIds = new Set(frozenSquad.filter((p) => gameLocked(p)).map((p) => p.id));

    // Live Optimality Check for Smart Optimise CTA (only players who haven't played can move)
    const optimal = solveForNow(frozenSquad, state);
    let optGain = 0;
    let emGain = 0;
    let lockedOnStarter = false;
    STARTER_SLOTS.forEach((s) => {
      if (slots[s.key] && lockedBenchIds[slots[s.key]]) lockedOnStarter = true;
    });
    if (optimal) {
      const optEval = evaluateLineup(optimal.slots, byId, optimal.captainId, optimal.viceCaptainId);
      optGain = optEval.totalProj - evalRes.totalProj;
      emGain = emergencyCoverageValue(optimal.slots, byId, optimal.captainId) - emergencyCoverageValue(slots, byId, state.court.captainId);
    }
    const allLocked = lockedIds.size > 0 && frozenSquad.every((p) => lockedIds.has(p.id) || !p.games);

    const { escapeHtml } = window.SCHOOPS;
    const squadFull = squadPlayers.length >= SQUAD_SIZE;
    if (headerActions) {
      headerActions.innerHTML = `
        ${lockCount > 0 ? `<button type="button" class="ghost-btn" id="courtClearLocksBtn">Clear pins (${lockCount})</button>` : ""}
        <button type="button" class="ghost-btn" id="courtSendPhoneBtn" title="Open your squad on your phone: a QR code and link that carry your squad">${ICON_PHONE}<span class="lc-share-long">Send to phone</span><span class="lc-share-short">Share</span></button>
        <button type="button" class="ghost-btn" id="courtAddPlayerBtn" title="Add players to your squad one by one">${ICON_PLUS}<span>Add players</span></button>
        <button type="button" class="lc-import-btn ${squadFull ? "is-full" : ""}" id="courtImportBtn" title="Import your squad: a screenshot of your SuperCoach team, or a list of names">${ICON_UPLOAD}<span>Import squad</span></button>
      `;
    }

    // The Optimise call to action lives in the hero bar, big and green whenever points are being left out
    let optBtnHtml;
    if (allLocked) {
      optBtnHtml = `<span class="lc-opt-big ok locked" role="status" title="Every player in your squad has played a game this round, so SuperCoach has locked your lineup. Optimise comes back when the next round opens.">${ICON_LOCK_CLOSED}<span>Lineup locked</span></span>`;
    } else if (optGain > 0) {
      optBtnHtml = `<button type="button" class="lc-opt-big needs" id="courtOptimiseBtn" title="${lockedIds.size ? `Rearrange the ${frozenSquad.length - lockedIds.size} players who haven't played yet. Players whose first game has started are locked by SuperCoach and stay put.` : "Apply the best legal lineup: best 9 of 10 starters + 2× captain"}">${ICON_BOLT}<span>${lockedIds.size ? "✦ Optimise unlocked" : "✦ Optimise"}</span><span class="gain">+${optGain} pts</span></button>`;
    } else if (lockedOnStarter) {
      optBtnHtml = `<button type="button" class="lc-opt-big locks" id="courtOptimiseBtn" title="Move bench-locked players to the bench and re-optimise">${ICON_BOLT}<span>Apply bench locks</span></button>`;
    } else if (emGain >= 1) {
      optBtnHtml = `<button type="button" class="lc-opt-big needs" id="courtOptimiseBtn" title="Line up your bench emergencies to cover Questionable or Doubtful starters if they sit (+${Math.round(emGain)} expected pts)">${ICON_BOLT}<span>✦ Line up emergencies</span></button>`;
    } else {
      optBtnHtml = `<span class="lc-opt-big ok" role="status" title="No legal lineup scores more">${ICON_CHECK}<span>Lineup is optimal</span></span>`;
    }

    // Best available player per empty slot (not already suggested in another slot this render)
    const suggested = new Set();
    const pool = Object.values(state.computedById)
      .filter((p) => !p.inSquad && !p.isInactive && !p.isLikelyDnp && !p.isFringeDnp && p.games > 0
        && !(window.SCHOOPS && window.SCHOOPS.isOutNow ? window.SCHOOPS.isOutNow(p) : (p.injuryStatus && /^(out|susp)/i.test(String(p.injuryStatus)))))
      .sort((a, b) => b.proj - a.proj);
    const suggestFor = squadFull ? null : (slotDef) => {
      const pick = pool.find((p) => !suggested.has(p.id) && (slotDef.req === "ANY" || getPositions(p).includes(slotDef.req)));
      if (pick) suggested.add(pick.id);
      return pick || null;
    };

    const assignedSet = new Set(Object.values(slots));
    const overflow = squadPlayers.filter((p) => !assignedSet.has(p.id));
    const cm = courtMode();
    const liveTeam = cm.mode === "live" ? cm.team : null;
    const ctx = { slots, byId, lockedBenchIds, evalRes, compact: state.density === "compact", suggestFor, live: liveTeam, liveAvail: cm.available, lockedIds };
    const card = (key) => renderTile(SLOT_BY_KEY[key], slots[key] ? byId[slots[key]] : null, ctx);

    let msgHtml = "";
    if (ui.bannerMsg) {
      const undoHtml = ui.bannerMsg.undoPayload
        ? `<button type="button" class="lc-undo-btn" id="lcUndoRemoveBtn">${ICON_UNDO}<span>Undo</span></button>`
        : "";
      msgHtml = `<span class="lc-banner ${ui.bannerMsg.tone}" role="status"><span>${escapeHtml(ui.bannerMsg.text)}</span>${undoHtml}</span>`;
    } else if (ui.selectedSource) {
      msgHtml = `<span class="lc-banner">Now click a highlighted slot to swap Esc to cancel</span>`;
    }

    const squadValue = squadPlayers.reduce((s, p) => s + p.price, 0);
    const squadCash = frozenSquad.reduce((s, p) => s + (p.priceChange || 0), 0);

    // Phones (Option B, 2 Dec): one tappable line instead of five stat boxes; tap opens the full numbers
    const capWords = evalRes.captain ? evalRes.captain.name.split(" ").filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV)$/i.test(w)) : [];
    const capNow = capWords.length ? capWords[capWords.length - 1] : "no captain";
    const lcSum = liveTeam ? liveCash(frozenSquad, liveTeam, state) : null;
    const sumCash = lcSum ? lcSum.total : squadCash;
    const mSummary = `<button type="button" class="lc-msum" data-lc-msum aria-expanded="${!!ui.msumOpen}" aria-label="Show all the numbers for your round">
        <span class="lc-msum-txt">${liveTeam
          ? `<b class="mono">${liveTeam.soFar}</b> so far → <b class="mono">${liveTeam.finish}</b>`
          : `<b class="mono">${evalRes.totalProj}</b> projected`}<i> </i><b class="mono ${sumCash >= 0 ? "pos-text" : "neg-text"}">${window.SCHOOPS.formatMoney(sumCash)}</b><i> </i>${evalRes.captain ? `C ${escapeHtml(capNow)}` : escapeHtml(capNow)}<i> </i><b class="mono">$${(squadValue / 1e6).toFixed(2)}M</b></span>
        <span class="lc-msum-chev" aria-hidden="true">›</span></button>`;

    root.innerHTML = `
      <div class="lc-wrap ${liveTeam ? "is-live" : ""} ${ui.msumOpen ? "msum-open" : ""}">
        <div class="lc-hero">
          <div class="lc-hero-score">
            ${cm.available ? `<div class="lc-mode" role="group" aria-label="Show projected or live scores">
              <button type="button" class="${liveTeam ? "" : "on"}" data-court-mode="proj" aria-pressed="${!liveTeam}">Projected</button>
              <button type="button" class="${liveTeam ? "on live" : ""}" data-court-mode="live" aria-pressed="${!!liveTeam}"><i></i>Live</button>
            </div>` : ""}
            <span class="lc-hero-label" ${!liveTeam && lockedIds.size ? `data-tip="${escapeHtml(`<div class="tip-h">Projected, frozen at tip-off</div><div class="tip-dim">Each player's projection is frozen when his first game of the round starts (${lockedIds.size} of ${frozenSquad.length} so far), so this is what we expected before they played. The Live tab compares the real scores with it.</div>`)}"` : ""}>Round ${state.round} ${liveTeam ? "so far" : "projected"}${!liveTeam && lockedIds.size ? ` <span class="lc-frozen-tag">${ICON_LOCK_CLOSED}frozen</span>` : ""}</span>
            <span class="lc-hero-big ${liveTeam ? "live" : ""}">${(liveTeam ? liveTeam.soFar : evalRes.totalProj).toLocaleString()}<small>pts</small></span>
          </div>
          ${(() => {
            // Five fixed slots in both views: cash gen and squad stay put, the middle three swap meaning
            const slot = (label, value, sub, extra = "", attrs = "") => `<div class="lc-hstat ${extra}" ${attrs}><span class="lc-hero-label">${label}</span><span class="lc-hv">${value}</span><span class="lc-hsub">${sub}</span></div>`;
            const lc = liveTeam ? liveCash(frozenSquad, liveTeam, state) : null;
            const cashV = lc ? lc.total : squadCash;
            const cashSub = lc
              ? `<span class="${lc.total - squadCash >= 0 ? "pos-text" : "neg-text"}">${lc.total - squadCash >= 0 ? "+" : "−"}${window.SCHOOPS.formatMoney(Math.abs(lc.total - squadCash)).replace(/^[+-]/, "")}</span> vs ${window.SCHOOPS.formatMoney(squadCash)} proj`
              : `Value after <b class="lc-hsub-v">$${((squadValue + cashV) / 1e6).toFixed(2)}M</b>`;
            const cash = `<div class="lc-hstat lc-hstat-cash ${cashV > 0 ? "pos" : cashV < 0 ? "neg" : ""}" data-tip="${escapeHtml(cashTip(lc, squadCash, lockedIds.size, squadValue + cashV))}">
              <span class="lc-hero-label">${lc ? "Cash gen, heading for" : "Projected cash gen"}</span>
              <span class="lc-hv mono">${window.SCHOOPS.formatMoney(cashV)}</span>
              <span class="lc-hsub">${cashSub}</span></div>`;
            // Owner, 2 Dec: no 15-dash bar under Team Value; it sits on the same line as every other number
            const gaps = SQUAD_SIZE - squadPlayers.length;
            const squadSlot = `<div class="lc-hstat lc-hero-squad" data-tip="${escapeHtml(`<div class="tip-h">Team Value now</div>${teamValueNote(squadValue + cashV)}`)}">
              <span class="lc-hero-label">Team Value</span>
              <span class="lc-hv mono">$${(squadValue / 1000000).toFixed(2)}M</span>
              <span class="lc-hsub">${gaps > 0 ? `<span class="warn-text">${squadPlayers.length}/${SQUAD_SIZE} ${gaps} empty</span>` : `${SQUAD_SIZE}/${SQUAD_SIZE} players`}</span></div>`;
            let mid;
            if (liveTeam) {
              const d = liveTeam.finish - evalRes.totalProj;
              const doneFrac = liveTeam.allGames ? liveTeam.doneGames / liveTeam.allGames : 0;
              const playFrac = liveTeam.allGames ? Math.min(1 - doneFrac, (liveTeam.playing || 0) / liveTeam.allGames) : 0;
              const gamesVal = liveTeam.doneGames === 0 && liveTeam.playing > 0
                ? `<span class="mono">${liveTeam.playing}<small class="lc-hv-of">/${liveTeam.allGames} live</small></span>`
                : `<span class="mono">${liveTeam.doneGames}<small class="lc-hv-of">/${liveTeam.allGames}${liveTeam.playing ? ` + ${liveTeam.playing} live` : ""}</small></span>`;
              mid = slot("Heading for", `<span class="mono">${liveTeam.finish}</span>`, `<span class="${d >= 0 ? "pos-text" : "neg-text"}">${d >= 0 ? "+" : "−"}${Math.abs(d)}</span> vs ${evalRes.totalProj} proj`, "lc-hstat-head", `data-tip="${escapeHtml(headingTip(liveTeam, evalRes))}"`)
                + slot("Starter games", gamesVal, `<span class="lc-hprog"><i style="transform:scaleX(${doneFrac.toFixed(3)})"></i>${playFrac > 0 ? `<em style="left:${(doneFrac * 100).toFixed(1)}%;width:${(playFrac * 100).toFixed(1)}%"></em>` : ""}</span>`)
                + slot("On court now", `<span class="mono">${liveTeam.onCourt ? `<i class="lc-pulse"></i>` : ""}${liveTeam.onCourt}</span>`, liveTeam.onCourt ? `of your starters${liveTeam.playing > liveTeam.onCourt ? ` ${liveTeam.playing - liveTeam.onCourt} on the bench` : ""}` : (liveTeam.playing ? `${liveTeam.playing} playing, none on the floor` : "none right now"), "lc-hstat-now");
            } else {
              mid = slot("Captain", evalRes.captain ? `<span title="${escapeHtml(evalRes.captain.name)}">${escapeHtml(capNow)}</span>` : "–", evalRes.captain ? `proj ${Math.round(evalRes.captain.proj)} × 2 = ${Math.round(evalRes.captain.proj * 2)}` : "pick one with C")
                + slot("Starter games", `<span class="mono">${evalRes.starterGames}</span>`, "across your 10 starters")
                + slot("Not counted", evalRes.droppedPlayer ? escapeHtml(evalRes.droppedPlayer.name) : "–", evalRes.droppedPlayer ? `lowest starter proj ${Math.round(evalRes.droppedPlayer.proj)}` : "best 9 of 10 count");
            }
            return `<div class="lc-hstats">${cash + mid + squadSlot}</div>`;
          })()}
          ${mSummary}
          <div class="lc-hero-actions">${optBtnHtml}${(() => {
            const pts = restorePoints();
            if (!pts.length) return "";
            const last = pts[0];
            const when = (iso) => { if (!iso) return ""; const d = new Date(iso); return d.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }); };
            return `<span class="lc-hist">
              <button type="button" class="lc-hist-btn" id="lcHistUndo" title="${escapeHtml(`Go back to: ${last.label}${last.at ? ` (${when(last.at)})` : ""}`)}">${ICON_UNDO}<span>Undo</span></button>
              <button type="button" class="lc-hist-btn" id="lcHistMore" aria-expanded="${!!ui.histOpen}" aria-haspopup="true" title="All restore points">History</button>
              ${ui.histOpen ? `<div class="lc-hist-pop" role="menu">${pts.map((h, i) => `<button type="button" role="menuitem" class="lc-hist-opt ${h.start ? "start" : ""}" data-hist="${i}">
                <span>${escapeHtml(h.label)}</span><small>${h.at ? when(h.at) : ""}${h.ids ? ` ${h.ids.length} players` : ""}</small></button>`).join("")}
                <div class="lc-hist-note">Restoring saves your current team first, so you can always come back.</div></div>` : ""}
            </span>`;
          })()}</div>
          ${msgHtml ? `<div class="lc-hero-msg">${msgHtml}</div>` : ""}
        </div>

        <div class="lc-grid">
          <div class="lc-board-card">
            ${renderCourtSvg()}
            <div class="lc-section-head">
              <span class="lc-section-title">On-Court Starters (${evalRes.starters.length}/10)</span>
              <span class="lc-section-hint">Your best 9 of 10 starters score captain counts double</span>
            </div>
            <div class="lc-formation">
              <div class="lc-pair-row"><div class="lc-pos-lbl">Point guards</div>${card("PG1")}${card("PG2")}</div>
              <div class="lc-pair-row"><div class="lc-pos-lbl">Shooting guards</div>${card("SG1")}${card("SG2")}</div>
              <div class="lc-center-row"><div class="lc-center-wrap"><div class="lc-pos-lbl">Centre</div>${card("C1")}</div></div>
              <div class="lc-pair-row"><div class="lc-pos-lbl">Small forwards</div>${card("SF1")}${card("SF2")}</div>
              <div class="lc-pair-row"><div class="lc-pos-lbl">Power forwards</div>${card("PF1")}${card("PF2")}</div>
              <div class="lc-center-row"><div class="lc-center-wrap"><div class="lc-pos-lbl">Flex</div>${card("FLX")}</div></div>
            </div>
          </div>

          <div class="lc-side">
          <div class="lc-bench-panel">
            <div class="lc-section-head">
              <span class="lc-section-title">Bench (${evalRes.bench.length}/5)</span>
              <span class="lc-section-hint">Pin injured Click empty to add</span>
            </div>
            <div class="lc-bench-stack">
              ${BENCH_SLOTS.map((s) => renderTile(s, slots[s.key] ? byId[slots[s.key]] : null, ctx)).join("")}
            </div>
            ${overflow.length ? `
              <div class="lc-overflow">
                <div class="lc-section-title" style="margin-bottom:9px; color:var(--warn-bright);">Overflow (${overflow.length})</div>
                <div class="lc-bench-stack">${overflow.map((p) => renderOverflowTile(p, ctx)).join("")}</div>
              </div>
            ` : ""}
          </div>
          <div class="lc-brief-slot" id="lcBriefSlot"></div>
          </div>
        </div>
      </div>
      ${renderAddPlayerModal(state)}
    `;
    // Round briefing (briefing.js) sits under the bench on My Squad
    if (window.SchoopsBriefing) window.SchoopsBriefing.mount(document.getElementById("lcBriefSlot"));
  }

  function runOptimise() {
    const state = window.SCHOOPS.getState();
    const squadPlayers = window.SCHOOPS.getSquadPlayers();
    const byId = {};
    squadPlayers.forEach((p) => { byId[p.id] = p; });
    ui.selectedSource = null;

    const RL = window.SCHOOPS.roundLock;
    const frozenSquad = squadPlayers.map((p) => RL.frozen(p));
    frozenSquad.forEach((p) => { byId[p.id] = p; });
    const before = evaluateLineup(state.court.slots, byId, state.court.captainId, state.court.viceCaptainId);
    const emBefore = emergencyCoverageValue(state.court.slots, byId, state.court.captainId);
    const solved = solveForNow(frozenSquad, state);
    if (!solved) {
      setBanner(squadPlayers.length ? "Everyone who could move has already played, so SuperCoach has locked your lineup." : "Add players to Squad first.", "neg");
      renderCourt(); return;
    }

    pushRestore("Before Optimise");
    const prev = { ...state.court.slots };
    const undo = { type: "lineup", slots: prev, captainId: state.court.captainId, viceCaptainId: state.court.viceCaptainId };
    const moved = [];
    ALL_SLOTS.forEach((s) => { if (solved.slots[s.key] && solved.slots[s.key] !== prev[s.key]) moved.push(solved.slots[s.key]); });
    if (solved.captainId && solved.captainId !== state.court.captainId) moved.push(solved.captainId);

    state.court.slots = solved.slots;
    state.court.captainId = solved.captainId;
    state.court.viceCaptainId = solved.viceCaptainId;
    window.SCHOOPS.savePrefs();
    flashMoved(moved);

    const after = evaluateLineup(state.court.slots, byId, state.court.captainId, state.court.viceCaptainId);
    const diff = after.totalProj - before.totalProj;
    const emDiff = emergencyCoverageValue(state.court.slots, byId, state.court.captainId) - emBefore;
    const locks = Object.keys(state.court.lockedBenchIds).filter((k) => state.court.lockedBenchIds[k]).length;
    const suffix = locks ? ` ${locks} lock${locks > 1 ? "s" : ""}` : "";

    const nLocked = frozenSquad.filter((p) => gameLocked(p)).length;
    const lockNote = nLocked ? ` ${nLocked} locked player${nLocked > 1 ? "s" : ""} kept in place` : "";
    if (diff > 0) setBanner(`Optimised: +${diff} pts (${before.totalProj} → ${after.totalProj})${suffix}${lockNote}`, "pos", moved.length ? undo : null);
    else if (diff === 0 && emDiff >= 1 && moved.length) setBanner(`Bench emergencies lined up for injured starters (+${Math.round(emDiff)} exp pts)${suffix}${lockNote}`, "pos", undo);
    else if (diff === 0) setBanner(`Lineup already optimal (${after.totalProj} pts)${suffix}`, "pos");
    else setBanner(`Applied locks: ${after.totalProj} pts (${diff} vs unlocked)${suffix}`, "warn", moved.length ? undo : null);
    renderCourt();
  }


  // ---------- restore points: undo any big change, any time (owner, 1 Dec 2026) ----------
  // Before Optimise, applying trades, importing a screenshot or restoring, the whole squad (players, lineup, C/VC, pins,
  // bank) is saved here, so "Undo" is always there, not just for 20 seconds. Plus "start of this round": your team as
  // the Season tab saved it for last round = before this round's trades (e.g. to check trades again after projections
  // changed). This browser only (localStorage "schoops_squad_history_v1"), newest last, at most 30.
  const HIST_KEY = "schoops_squad_history_v1";
  let history = [];
  try { history = JSON.parse(localStorage.getItem(HIST_KEY) || "[]").filter((h) => h && Array.isArray(h.ids)); } catch (e) { history = []; }
  const saveHist = () => { try { localStorage.setItem(HIST_KEY, JSON.stringify(history.slice(-30))); } catch (e) {} };
  function snapshotNow(label) {
    const st = window.SCHOOPS.getState();
    const c = st.court || {};
    return { at: new Date().toISOString(), label, round: st.round, ids: Object.keys(st.squadIds || {}).filter((id) => st.squadIds[id]).sort(),
      slots: { ...(c.slots || {}) }, c: c.captainId || null, v: c.viceCaptainId || null, pins: { ...(c.lockedBenchIds || {}) },
      bankM: Number(st.tradeLab && st.tradeLab.bankM) || 0 };
  }
  const sameTeam = (a, b) => a && b && a.ids.join() === b.ids.join() && JSON.stringify(a.slots) === JSON.stringify(b.slots) && a.c === b.c && a.v === b.v && a.bankM === b.bankM;
  function pushRestore(label) {
    const snap = snapshotNow(label);
    if (!snap.ids.length) return;
    if (sameTeam(snap, history[history.length - 1])) return;
    history.push(snap);
    history = history.slice(-30);
    saveHist();
  }
  function applySnap(snap) {
    const st = window.SCHOOPS.getState();
    st.squadIds = {};
    snap.ids.forEach((id) => { if (st.computedById[id] || true) st.squadIds[id] = true; });
    st.court = { ...(st.court || {}), slots: { ...(snap.slots || {}) }, captainId: snap.c || null, viceCaptainId: snap.v || null, lockedBenchIds: { ...(snap.pins || {}) } };
    if (st.tradeLab && snap.bankM !== undefined && snap.bankM !== null) st.tradeLab.bankM = snap.bankM;
    window.SCHOOPS.savePrefs();
  }
  // This round's starting team, from the Season tab's saved squad for last round (+ the bank it rebuilt)
  function roundStartPoint() {
    const st = window.SCHOOPS.getState();
    const SS = window.SchoopsSeason;
    const d = SS && SS.data ? SS.data() : null;
    const r = Number(st.liveRound || st.round);
    const prev = d && d.rounds && d.rounds[r - 1];
    if (!prev || !Array.isArray(prev.ids) || prev.ids.length < 10) return null;
    const bank = SS.bankFor ? SS.bankFor(r - 1) : null;
    return { at: prev.at || null, label: `Start of Round ${r}: your Round ${r - 1} team, before this round's trades`, round: r, ids: prev.ids.map(String).sort(),
      slots: { ...(prev.slots || {}) }, c: prev.c || null, v: prev.v || null, pins: {}, bankM: bank !== null && bank !== undefined ? Math.round(bank / 1000) / 1000 : null, start: true };
  }
  function restorePoints() {
    const cur = snapshotNow("");
    const list = history.slice().reverse().filter((h) => !sameTeam(h, cur));
    const start = roundStartPoint();
    if (start && start.ids.join() !== cur.ids.join() && !list.some((h) => h.ids.join() === start.ids.join() && h.c === start.c)) list.push(start);
    return list;
  }
  function restore(snap) {
    pushRestore(`Before restoring "${snap.label}"`);
    applySnap(snap);
    setBanner(`Restored: ${snap.label}${snap.bankM === null ? " (bank unchanged: set it in the Trade Advisor)" : ""}`, "info");
    ui.histOpen = false;
    window.SCHOOPS.render();
  }
  function histClick(e) {
    if (e.target.closest("#lcHistUndo")) { const pts = restorePoints(); if (pts[0]) restore(pts[0]); return true; }
    if (e.target.closest("#lcHistMore")) { ui.histOpen = !ui.histOpen; renderCourt(); return true; }
    const ho = e.target.closest("[data-hist]");
    if (ho) { const pts = restorePoints(); const h = pts[Number(ho.dataset.hist)]; if (h) restore(h); return true; }
    if (ui.histOpen && !e.target.closest(".lc-hist-pop")) { ui.histOpen = false; renderCourt(); }
    return false;
  }
  window.SchoopsHistory = { push: pushRestore, list: restorePoints, restore };

  function handleActionClick(e) {
    if (e.target.closest("#courtOptimiseBtn")) { runOptimise(); return; }
    if (histClick(e)) return;
    if (e.target.closest("#courtAddPlayerBtn")) { openAddPlayerPicker(null); return; }
    if (e.target.closest("#courtSendPhoneBtn") && window.SchoopsShare) { window.SchoopsShare.open(); return; }
    if (e.target.closest("#courtImportBtn") && window.SchoopsImporter) { window.SchoopsImporter.open(); return; }
    if (e.target.closest("#courtClearLocksBtn")) {
      window.SCHOOPS.getState().court.lockedBenchIds = {};
      window.SCHOOPS.savePrefs();
      setBanner("Cleared bench pins", "info");
      renderCourt();
      return;
    }
  }

  function handleCourtClick(e) {
    if (e.target.closest("[data-lc-msum]")) { ui.msumOpen = !ui.msumOpen; renderCourt(); return; }
    const modeBtn = e.target.closest("[data-court-mode]");
    if (modeBtn) { try { localStorage.setItem(MODE_KEY, modeBtn.dataset.courtMode); } catch (err) {} renderCourt(); return; }
    const state = window.SCHOOPS.getState();

    // Picker modal interactions
    if (e.target.id === "lcPickerBackdrop" || e.target.closest("#lcClosePickerBtn")) {
      closeAddPlayerPicker();
      return;
    }

    const posChip = e.target.closest("[data-picker-pos]");
    if (posChip) {
      ui.pickerPosFilter = posChip.dataset.pickerPos;
      renderCourt();
      const inp = document.getElementById("lcPickerInput");
      if (inp) inp.focus();
      return;
    }

    if (e.target.closest("#courtOptimiseBtn")) { runOptimise(); return; }
    if (histClick(e)) return;

    // One-tap add from an empty slot's "Top pick" suggestion
    const quick = e.target.closest("[data-quick-add]");
    if (quick) {
      e.stopPropagation();
      addToSquad(quick.dataset.quickAdd, quick.dataset.quickSlot);
      return;
    }

    const addPick = e.target.closest("[data-add-squad-id]");
    if (addPick) {
      const targeted = !!ui.pickerTargetSlot;
      const added = addToSquad(addPick.dataset.addSquadId, ui.pickerTargetSlot);
      // Picking for a specific slot closes the picker; general "Add players" stays open for the next pick
      if (targeted || !added || window.SCHOOPS.getSquadPlayers().length >= SQUAD_SIZE) {
        ui.pickerOpen = false;
        ui.pickerTargetSlot = null;
      } else {
        ui.pickerFlash = `Added ${added.name}`;
      }
      ui.pickerQuery = "";
      window.SCHOOPS.render();
      if (ui.pickerOpen) setTimeout(() => { const inp = document.getElementById("lcPickerInput"); if (inp) inp.focus(); }, 10);
      return;
    }

    if (e.target.closest("#courtEmptyAddBtn")) { openAddPlayerPicker(null); return; }
    if (e.target.closest("#courtEmptyImportBtn") && window.SchoopsImporter) { window.SchoopsImporter.open(); return; }
    if (e.target.closest("[data-go-market]")) { window.SCHOOPS.setActiveNav("market", "all"); return; }

    // Undo Remove from Squad
    if (e.target.closest("#lcUndoRemoveBtn")) {
      const undo = ui.bannerMsg && ui.bannerMsg.undoPayload;
      if (undo && undo.type === "lineup") {
        const moved = Object.keys(undo.slots).filter((k) => undo.slots[k] !== state.court.slots[k]).map((k) => undo.slots[k]).filter(Boolean);
        state.court.slots = { ...undo.slots };
        state.court.captainId = undo.captainId;
        state.court.viceCaptainId = undo.viceCaptainId;
        flashMoved(moved);
        setBanner("Lineup put back the way it was.", "info");
        window.SCHOOPS.savePrefs();
        window.SCHOOPS.render();
        return;
      }
      if (undo && undo.playerId) {
        state.squadIds[undo.playerId] = true;
        if (undo.slotKey && !state.court.slots[undo.slotKey]) {
          state.court.slots[undo.slotKey] = undo.playerId;
        }
        if (undo.wasLocked) state.court.lockedBenchIds[undo.playerId] = true;
        flashMoved([undo.playerId]);
        ui.bannerMsg = null;
        window.SCHOOPS.savePrefs();
        window.SCHOOPS.render();
      }
      return;
    }

    // Remove player directly from Squad on My Court
    const remBtn = e.target.closest("[data-remove-squad]");
    if (remBtn) {
      e.stopPropagation();
      const pid = remBtn.dataset.removeSquad;
      const slotKey = remBtn.dataset.removeSlot || null;
      const p = state.computedById[pid];
      const wasLocked = !!state.court.lockedBenchIds[pid];
      delete state.squadIds[pid];
      if (slotKey && state.court.slots[slotKey] === pid) delete state.court.slots[slotKey];
      delete state.court.lockedBenchIds[pid];
      if (state.court.captainId === pid) state.court.captainId = null;
      if (state.court.viceCaptainId === pid) state.court.viceCaptainId = null;
      ui.selectedSource = null;
      window.SCHOOPS.savePrefs();
      setBanner(`Removed ${p ? p.name : "player"} from Squad`, "warn", { playerId: pid, slotKey, wasLocked });
      window.SCHOOPS.render();
      return;
    }

    const inspBtn = e.target.closest("[data-inspect-player]");
    if (inspBtn) {
      e.stopPropagation();
      window.SCHOOPS.openInspector(inspBtn.dataset.inspectPlayer);
      return;
    }

    const squadPlayers = window.SCHOOPS.getSquadPlayers();
    const byId = {};
    squadPlayers.forEach((p) => { byId[p.id] = p; });

    const capBtn = e.target.closest("[data-set-cap]");
    if (capBtn) {
      e.stopPropagation();
      const pid = capBtn.dataset.setCap;
      if (state.court.viceCaptainId === pid) state.court.viceCaptainId = state.court.captainId;
      state.court.captainId = pid;
      window.SCHOOPS.savePrefs();
      ui.selectedSource = null;
      renderCourt();
      return;
    }

    const vcBtn = e.target.closest("[data-set-vc]");
    if (vcBtn) {
      e.stopPropagation();
      const pid = vcBtn.dataset.setVc;
      if (state.court.captainId === pid) state.court.captainId = state.court.viceCaptainId;
      state.court.viceCaptainId = pid;
      window.SCHOOPS.savePrefs();
      ui.selectedSource = null;
      renderCourt();
      return;
    }

    const lockBtn = e.target.closest("[data-toggle-lock]");
    if (lockBtn) {
      e.stopPropagation();
      const pid = lockBtn.dataset.toggleLock;
      if (state.court.lockedBenchIds[pid]) {
        delete state.court.lockedBenchIds[pid];
        setBanner(`Unpinned ${byId[pid] ? byId[pid].name : "player"} from the bench`, "info");
      } else {
        state.court.lockedBenchIds[pid] = true;
        setBanner(`Pinned ${byId[pid] ? byId[pid].name : "player"} to the bench`, "warn");
      }
      window.SCHOOPS.savePrefs();
      renderCourt();
      return;
    }

    const ov = e.target.closest("[data-overflow-id]");
    if (ov) {
      const pid = ov.dataset.overflowId;
      ui.selectedSource = (ui.selectedSource && ui.selectedSource.type === "overflow" && ui.selectedSource.playerId === pid)
        ? null : { type: "overflow", playerId: pid };
      renderCourt();
      return;
    }

    const slotEl = e.target.closest("[data-slot-key]");
    if (!slotEl) return;
    const targetKey = slotEl.dataset.slotKey;
    const slots = state.court.slots;

    // Clicking an empty slot when not swapping -> open Add Player picker pre-filtered to that position!
    if (!ui.selectedSource) {
      if (!slots[targetKey]) {
        openAddPlayerPicker(targetKey);
        return;
      }
      ui.selectedSource = { type: "slot", key: targetKey };
      renderCourt();
      return;
    }

    if (ui.selectedSource.type === "slot" && ui.selectedSource.key === targetKey) {
      ui.selectedSource = null;
      renderCourt();
      return;
    }

    if (!isValidSwap(ui.selectedSource, targetKey, slots, byId)) {
      const srcId = ui.selectedSource.type === "slot" ? slots[ui.selectedSource.key] : ui.selectedSource.playerId;
      const pA = srcId ? byId[srcId] : null;
      setBanner(pA ? `${pA.name} (${pA.pos}) cannot play ${SLOT_BY_KEY[targetKey].label}` : "Invalid swap", "neg");
      ui.selectedSource = null;
      renderCourt();
      return;
    }

    const moved = [];
    if (ui.selectedSource.type === "slot") {
      const srcKey = ui.selectedSource.key;
      const tmp = slots[srcKey];
      if (slots[targetKey]) { slots[srcKey] = slots[targetKey]; moved.push(slots[srcKey]); }
      else delete slots[srcKey];
      if (tmp) { slots[targetKey] = tmp; moved.push(tmp); }
      else delete slots[targetKey];
    } else {
      slots[targetKey] = ui.selectedSource.playerId;
      moved.push(ui.selectedSource.playerId);
    }
    flashMoved(moved);

    const starterIds = new Set(STARTER_SLOTS.map((s) => slots[s.key]).filter(Boolean));
    if (state.court.captainId && !starterIds.has(state.court.captainId)) state.court.captainId = null;
    if (state.court.viceCaptainId && (!starterIds.has(state.court.viceCaptainId) || state.court.viceCaptainId === state.court.captainId)) {
      state.court.viceCaptainId = null;
    }

    window.SCHOOPS.savePrefs();
    ui.selectedSource = null;
    renderCourt();
  }

  function handleCourtInput(e) {
    if (e.target.id === "lcPickerInput") {
      ui.pickerQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderCourt();
      const inp = document.getElementById("lcPickerInput");
      if (inp) {
        inp.focus();
        try { inp.setSelectionRange(pos, pos); } catch (err) {}
      }
    }
  }

  function init() {
    if (!window.SCHOOPS) return;
    injectStyles();
    const root = document.getElementById("courtViewRoot");
    if (root) {
      root.addEventListener("click", handleCourtClick);
      root.addEventListener("input", handleCourtInput);
    }
    const hdr = document.getElementById("moduleHeaderActions");
    if (hdr) hdr.addEventListener("click", handleActionClick);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (ui.pickerOpen) { closeAddPlayerPicker(); return; }
        if (ui.selectedSource) { ui.selectedSource = null; renderCourt(); }
      }
    });
    window.SchoopsCourt = {
      canFillSlot,
      swapSlots(slotA, slotB, label) {
        const state = window.SCHOOPS.getState();
        const slots = state.court && state.court.slots;
        if (!slots || !slotA || !slotB || slotA === slotB) return false;
        const byId = state.computedById || {};
        if (!isValidSwap({ type: "slot", key: slotA }, slotB, slots, byId)) return false;
        pushRestore(label || "Before late-out swap");
        const idA = slots[slotA], idB = slots[slotB];
        if (idB) slots[slotA] = idB; else delete slots[slotA];
        if (idA) slots[slotB] = idA; else delete slots[slotB];
        flashMoved([idA, idB].filter(Boolean));
        window.SCHOOPS.savePrefs();
        window.SCHOOPS.render();
        return true;
      }
    };
    window.SCHOOPS.onRender(renderCourt);
    // New live scores: refresh My Squad (it may be showing live numbers, or the switch may now be available)
    document.addEventListener("schoops:live", () => { const n = window.SCHOOPS.getState().activeNav; if (n === "court" || n === "versus") renderCourt(); });
    renderCourt();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
