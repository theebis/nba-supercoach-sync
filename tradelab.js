/* SCHOOPS: Trade Lab
 * Loaded by index.html via <script src="tradelab.js?v=N"></script>
 *
 * Layout: trades on the left (OUT card -> IN card, with budget- and position-aware suggestions),
 * one sticky "Plan impact" summary on the right, and a plan comparison table that only appears once
 * there are two or more plans. Scores use window.SCHOOPS_SOLVER (court.js): exact best 9 of 10 + 2x captain.
 * Saved state shape (state.tradeLab) is unchanged: { bankM, activePlanId, plans: [{ id, name, trades: [{ outId, inId }] }] }.
 */
(function () {
  "use strict";

  const MAX_TRADES = 4;

  const tlUi = {
    openPicker: null,      // { idx, side: "out" | "in" }
    query: "",
    sortIn: "proj",        // "proj" | "cash" for IN suggestions
    anyPos: false,         // IN suggestions: any position instead of matching the OUT player
    confirmApply: false,
    confirmTimer: null
  };

  const ICON_ARROW = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>`;
  const ICON_PLUS = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
  const ICON_X = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
  const ICON_COPY = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

  function injectStyles() {
    if (document.getElementById("schoops-tradelab-styles")) return;
    const style = document.createElement("style");
    style.id = "schoops-tradelab-styles";
    style.textContent = `
      .tl-wrap { display: flex; flex-direction: column; min-height: 100%; }

      /* Plan tabs */
      .tl-plans {
        display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
        padding: 8px 18px; border-bottom: 1px solid var(--border-subtle);
      }
      .tl-plan-tab {
        display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px;
        border-radius: 6px; border: 1px solid transparent; background: transparent;
        color: var(--text-secondary); font-size: 13px; font-weight: 500; cursor: pointer;
        transition: background-color 120ms ease, color 120ms ease;
      }
      .tl-plan-tab.active { background: var(--bg-active); color: var(--text-primary); border-color: var(--border-default); }
      .tl-plan-tab .tl-plan-n { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); }
      .tl-plan-del { display: inline-flex; padding: 2px; border-radius: 4px; color: var(--text-tertiary); }
      .tl-plan-new { color: var(--text-tertiary); }
      @media (hover: hover) {
        .tl-plan-tab:hover { background: var(--bg-hover); color: var(--text-primary); }
        .tl-plan-del:hover { color: var(--neg-soft); background: var(--neg-bg); }
      }

      .tl-layout {
        display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 18px; padding: 18px; align-items: start;
      }
      @media (max-width: 1100px) { .tl-layout { grid-template-columns: 1fr; } }

      .tl-section-title { font-size: 12.5px; font-weight: 600; color: var(--text-secondary); margin-bottom: 10px; display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .tl-section-title span { font-weight: 400; color: var(--text-tertiary); font-size: 11.5px; }

      /* One trade = OUT card -> IN card */
      .tl-trades { display: flex; flex-direction: column; gap: 10px; }
      .tl-trade {
        position: relative; display: grid; grid-template-columns: 26px minmax(0, 1fr) 28px minmax(0, 1fr) 28px;
        align-items: center; gap: 10px; padding: 12px; border-radius: 10px;
        background: var(--th-well, #0D0D10); border: 1px solid var(--border-subtle);
      }
      .tl-num { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); text-align: center; }
      .tl-arrow { color: var(--text-tertiary); display: flex; justify-content: center; pointer-events: none; }
      .tl-trade-rm { width: 28px; height: 28px; border-radius: 6px; border: none; background: transparent; color: var(--text-tertiary); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
      @media (hover: hover) { .tl-trade-rm:hover { background: var(--neg-bg); color: var(--neg-soft); } }

      .tl-slot { position: relative; min-width: 0; }
      .tl-slot-btn {
        width: 100%; min-height: 58px; display: flex; align-items: center; gap: 10px; padding: 8px 10px;
        border-radius: 8px; text-align: left; cursor: pointer; color: var(--text-primary);
        background: var(--th-card, #141418); border: 1px solid var(--border-default);
        transition: border-color 120ms ease, background-color 120ms ease, transform 160ms var(--ease-out);
      }
      .tl-slot-btn:active { transform: scale(0.99); }
      .tl-slot-btn.empty { border-style: dashed; background: transparent; color: var(--text-secondary); justify-content: center; font-size: 13px; }
      .tl-slot-btn.out-side { }
      .tl-slot-btn.in-side { }
      .tl-slot-btn.empty.out-side, .tl-slot-btn.empty.in-side { box-shadow: none; }
      @media (hover: hover) { .tl-slot-btn:hover { border-color: var(--border-strong); background: var(--th-card, #18181D); } }
      .tl-slot-tag { font-size: 10.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
      .tl-slot-tag.out { color: var(--neg-soft); }
      .tl-slot-tag.in { color: var(--pos-bright); }
      .tl-p-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
      .tl-p-name { font-size: 13.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .tl-p-sub { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .tl-p-right { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; font-family: var(--mono); font-size: 11px; color: var(--text-secondary); flex-shrink: 0; }
      .tl-p-right strong { font-size: 13px; color: var(--text-primary); }

      .tl-trade-deltas { grid-column: 2 / 5; display: flex; flex-wrap: wrap; gap: 6px; }
      .tl-chip { font-family: var(--mono); font-size: 11px; padding: 2px 8px; border-radius: 99px; background: rgba(var(--th-ink, 255, 255, 255), 0.04); color: var(--text-secondary); }
      .tl-chip.pos { background: var(--pos-bg); color: var(--pos-bright); }
      .tl-chip.neg { background: var(--neg-bg); color: var(--neg-soft); }

      .tl-add-trade {
        height: 44px; border-radius: 10px; border: 1px dashed var(--border-default); background: transparent;
        color: var(--text-secondary); font-size: 13px; font-weight: 500; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center; gap: 8px;
        transition: border-color 120ms ease, color 120ms ease;
      }
      @media (hover: hover) { .tl-add-trade:hover { border-color: var(--border-strong); color: var(--text-primary); } }

      /* Player picker popover (OUT: your squad, IN: suggestions + search) */
      .tl-pop {
        position: absolute; top: calc(100% + 6px); left: 0; right: 0; z-index: 40; min-width: 300px;
        background: var(--bg-elevated); border-radius: 10px; box-shadow: var(--shadow-popover); overflow: hidden;
        transform-origin: top center; animation: tlPopIn 160ms var(--ease-out) both;
      }
      .tl-slot.in .tl-pop { left: auto; }
      @keyframes tlPopIn { from { opacity: 0; transform: translateY(-4px) scale(0.98); } }
      .tl-pop-bar { padding: 8px; border-bottom: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 8px; }
      .tl-pop-input {
        width: 100%; height: 32px; padding: 0 10px; border-radius: 6px; outline: none;
        background: var(--bg-input); border: 1px solid var(--border-default); color: var(--text-primary); font-size: 13px;
      }
      .tl-pop-input:focus { border-color: var(--border-strong); }
      .tl-pop-opts { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; font-size: 11.5px; color: var(--text-tertiary); }
      .tl-pop-list { max-height: 320px; overflow-y: auto; padding: 4px; overscroll-behavior: contain; }
      .tl-pop-label { padding: 6px 8px 4px; font-size: 11px; color: var(--text-tertiary); }
      .tl-opt {
        width: 100%; display: flex; align-items: center; gap: 9px; padding: 7px 8px; border: none; border-radius: 6px;
        background: transparent; color: var(--text-primary); text-align: left; cursor: pointer;
      }
      .tl-opt:disabled { opacity: 0.4; cursor: not-allowed; }
      @media (hover: hover) { .tl-opt:not(:disabled):hover { background: var(--bg-active); } }
      .tl-opt .tl-p-name { font-size: 13px; }
      .tl-tag-over { font-family: var(--mono); font-size: 10px; color: var(--neg-soft); }
      .tl-empty-note { padding: 16px; text-align: center; color: var(--text-tertiary); font-size: 12px; }

      /* Plan impact summary */
      .tl-summary {
        position: sticky; top: 12px; background: var(--th-well, #0D0D10); border: 1px solid var(--border-subtle); border-radius: 12px; padding: 16px;
        display: flex; flex-direction: column; gap: 14px;
      }
      .tl-bank { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
      .tl-bank label { font-size: 12px; color: var(--text-secondary); }
      .tl-bank-in { display: inline-flex; align-items: center; height: 32px; border-radius: 6px; background: var(--bg-input); border: 1px solid var(--border-default); padding: 0 8px; gap: 2px; }
      .tl-bank-in:focus-within { border-color: var(--border-strong); }
      .tl-bank-in span { font-family: var(--mono); font-size: 12px; color: var(--text-tertiary); }
      .tl-bank-in input { width: 64px; background: transparent; border: none; outline: none; color: var(--text-primary); font-family: var(--mono); font-size: 13px; text-align: right; }
      .tl-metric { display: flex; flex-direction: column; gap: 3px; padding-top: 12px; border-top: 1px solid var(--border-subtle); }
      .tl-metric-lbl { font-size: 11.5px; color: var(--text-tertiary); }
      .tl-metric-row { display: flex; align-items: baseline; gap: 8px; font-family: var(--mono); font-variant-numeric: tabular-nums; }
      .tl-metric-from { font-size: 13px; color: var(--text-tertiary); }
      .tl-metric-to { font-size: 22px; font-weight: 700; color: var(--text-primary); letter-spacing: -0.01em; }
      .tl-metric-delta { font-size: 12.5px; font-weight: 600; }
      .tl-metric-note { font-size: 11.5px; color: var(--text-tertiary); }
      .tl-cap-bad { color: var(--neg-soft); }
      .tl-actions { display: flex; flex-direction: column; gap: 8px; }
      .tl-apply {
        height: 40px; border-radius: 8px; border: 1px solid var(--th-pos-ink, #4ADEA8); background: var(--pos); color: var(--th-on-signal, #04140D);
        font-size: 14px; font-weight: 700; cursor: pointer; transition: transform 160ms var(--ease-out), filter 150ms ease;
      }
      .tl-apply:active { transform: scale(0.98); }
      .tl-apply.confirm { background: var(--warn); border-color: var(--warn-bright); color: var(--th-on-signal, #161004); }
      .tl-apply:disabled { background: rgba(var(--th-ink, 255, 255, 255), 0.05); border-color: var(--border-default); color: var(--text-tertiary); cursor: not-allowed; }
      @media (hover: hover) { .tl-apply:not(:disabled):hover { filter: brightness(1.07); } }
      .tl-secondary { display: flex; gap: 8px; }
      .tl-secondary .ghost-btn { flex: 1; justify-content: center; }

      /* Plan comparison (2+ plans) */
      .tl-compare { margin: 0 18px 18px; border: 1px solid var(--border-subtle); border-radius: 10px; overflow-x: auto; background: var(--th-well, #0D0D10); }
      .tl-compare-head { padding: 12px 14px; font-size: 12.5px; font-weight: 600; color: var(--text-secondary); border-bottom: 1px solid var(--border-subtle); }
      .tl-cmp { width: 100%; border-collapse: collapse; font-size: 12.5px; }
      .tl-cmp th { text-align: left; font-weight: 500; font-size: 11.5px; color: var(--text-tertiary); padding: 8px 14px; border-bottom: 1px solid var(--border-subtle); white-space: nowrap; }
      .tl-cmp td { padding: 10px 14px; border-bottom: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.04); white-space: nowrap; }
      .tl-cmp .num { text-align: right; font-family: var(--mono); font-variant-numeric: tabular-nums; }
      .tl-cmp tr.active-plan td { background: rgba(var(--th-ink, 255, 255, 255), 0.03); }
      .tl-cmp tbody tr[data-select-plan] { cursor: pointer; }
      @media (hover: hover) { .tl-cmp tbody tr[data-select-plan]:hover td { background: var(--bg-hover); } }
      .tl-best { margin-left: 6px; font-size: 9.5px; font-weight: 700; padding: 1px 5px; border-radius: 3px; background: var(--pos-bg); color: var(--pos-bright); }

      /* Trade advisor */
      .tl-adv { margin: 18px 18px 0; border: 1px solid rgba(var(--th-indigo-rgb, 110, 123, 242), 0.28); border-radius: 12px;
        background: linear-gradient(180deg, rgba(var(--th-indigo-rgb, 110, 123, 242), 0.07), rgba(var(--th-indigo-rgb, 110, 123, 242), 0.015)); }
      .tl-adv-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px 20px; flex-wrap: wrap; padding: 14px 16px 10px; }
      .tl-adv-title { font-size: 14px; font-weight: 600; }
      .tl-adv-sub { font-size: 12px; color: var(--text-secondary); margin-top: 2px; }
      .tl-adv-ctrls { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
      .tl-adv-lbl { font-size: 11.5px; color: var(--text-tertiary); margin-right: 2px; }
      .tl-lock { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 14px 18px 0; padding: 10px 14px; border-radius: 10px;
        border: 1px solid var(--border-subtle); background: var(--bg-elevated); font-size: 13px; color: var(--text-secondary); }
      .tl-lock strong { color: var(--text-primary); font-size: 15px; }
      .tl-lock-pill { padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; background: var(--bg-active); color: var(--text-secondary); }
      .tl-lock.open { border-color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.3); background: linear-gradient(180deg in oklab, rgba(var(--th-mint-rgb, 52, 211, 153), 0.08), rgba(var(--th-mint-rgb, 52, 211, 153), 0.02)), var(--bg-elevated); }
      .tl-lock.open .tl-lock-pill { background: var(--pos-bg); color: var(--pos-bright); }
      .tl-lock-txt { min-width: 0; text-wrap: pretty; }
      @media (max-width: 760px) { .tl-lock { margin: 10px 10px 0; } }
      .tl-adv-list { transition: opacity 160ms ease; }
      .tl-adv-list.is-stale { opacity: 0.55; }
      /* ===== Trade Advisor (list + plan scoreboard; phones: cards + plan tray) ===== */
      .ta { max-width: 1900px; padding: 20px 22px 32px; display: flex; flex-direction: column; gap: 14px; min-width: 0; }
      .ta-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px 20px; flex-wrap: wrap; }
      .ta-title { margin: 0; font-size: 21px; font-weight: 650; letter-spacing: -0.015em; color: var(--text-primary); }
      .ta-sub { margin-top: 4px; font-size: 13px; color: var(--text-secondary); max-width: 72ch; text-wrap: pretty; }
      .ta-lock { display: inline-flex; align-items: center; gap: 7px; height: 32px; padding: 0 13px; border-radius: 999px; background: var(--bg-active); color: var(--text-secondary); font-size: 12px; font-weight: 600; white-space: nowrap; cursor: default; }
      .ta-lock i { width: 7px; height: 7px; border-radius: 50%; background: var(--text-tertiary); }
      .ta-lock b { color: var(--text-primary); }
      .ta-lock.open { background: var(--pos-bg); color: var(--pos-bright); }
      .ta-lock.open i { background: var(--pos-bright); }
      .ta-lock.open b { color: var(--pos-bright); }
      /* Locked mid-round: amber, "plan now" (Batch 3A) */
      .ta-lock.locked { background: var(--warn-bg); color: var(--warn-bright); }
      .ta-lock.locked i { background: var(--warn-bright); }
      .ta-lock.locked b { color: var(--warn-bright); }
      .ta-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-radius: 10px; background: var(--warn-bg); border: 1px solid rgba(var(--th-gold-rgb, 255, 196, 0), 0.28); color: var(--warn-bright); font-size: 12.5px; line-height: 1.45; }
      .ta-banner b { color: var(--text-primary); font-weight: 600; }
      .ta-banner .ghost-btn { flex-shrink: 0; }
      /* Why: the basketball reason, from data/player_signals.json */
      .ta-why { display: flex; gap: 8px; align-items: baseline; font-size: 12px; line-height: 1.45; color: var(--text-secondary); text-wrap: pretty; }
      .ta-why-l { flex-shrink: 0; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-tertiary); }
      .ta-why b { color: var(--text-primary); font-weight: 600; }
      .ta-alts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11.5px; color: var(--text-tertiary); }
      .ta-alt { height: 24px; padding: 0 9px; border-radius: 999px; border: 1px solid var(--border-default); background: transparent; color: var(--text-secondary); font: 500 11.5px var(--sans); cursor: pointer; white-space: nowrap; transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease, transform 160ms var(--ease-press); }
      .ta-alt:active { transform: scale(0.97); }
      .ta-alt-v { margin-left: 3px; font-family: var(--mono); font-size: 11px; color: var(--pos-bright); }
      .ta-alt.done { border-color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.4); color: var(--pos-bright); }
      @media (hover: hover) { .ta-alt:hover { color: var(--text-primary); border-color: var(--border-strong); background: var(--bg-hover); } }
      .ta-alt:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .ta-ctrls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .ta-seg { display: inline-grid; grid-auto-flow: column; align-items: center; gap: 2px; padding: 3px; border-radius: 9px; background: var(--bg-input); border: 1px solid var(--border-subtle); }
      .ta-seg button { height: 30px; padding: 0 13px; border: none; border-radius: 6px; background: transparent; color: var(--text-tertiary); font-size: 12.5px; font-weight: 600; cursor: pointer; transition: color 120ms ease, background-color 120ms ease; }
      .ta-seg button.on { background: var(--bg-active); color: var(--text-primary); }
      @media (hover: hover) { .ta-seg button:not(.on):hover { color: var(--text-secondary); } }
      .ta-seg button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .ta-seg.sm button { min-width: 32px; padding: 0 9px; }
      .ta-seg-l { padding: 0 6px 0 8px; font-size: 11.5px; color: var(--text-tertiary); }
      .ta-bud { display: flex; align-items: center; gap: 8px 14px; flex-wrap: wrap; margin: -6px 0 16px; font-size: 12px; color: var(--text-tertiary); }
      .ta-bud label { display: inline-flex; align-items: center; gap: 6px; }
      .ta-bud input { width: 46px; height: 30px; padding: 0 6px; border-radius: 7px; border: 1px solid var(--border-subtle); background: var(--bg-input); color: var(--text-primary); font: inherit; font-variant-numeric: tabular-nums; text-align: center; }
      .ta-bud input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .ta-bud-note { color: var(--text-tertiary); flex: 1 1 260px; min-width: 0; text-wrap: pretty; }
      .ta-bud-note.tight { color: var(--th-gold-ink, #f5b14c); }
      .ta-bud-warn { color: var(--th-gold-ink, #f5b14c); }
      .ta-flash { font-size: 12.5px; color: var(--pos-bright); }

      /* Sell first / Hot buys */
      .ta-pri { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
      .ta-pri-col { border-radius: 14px; border: 1px solid var(--border-subtle); background: var(--th-card, #111115); overflow: hidden; min-width: 0; }
      .ta-pri-col.out { box-shadow: inset 0 2px 0 rgba(var(--th-red-rgb, 248, 113, 113), 0.55); }
      .ta-pri-col.in { box-shadow: inset 0 2px 0 rgba(var(--th-mint-rgb, 52, 211, 153), 0.55); }
      .ta-pri-h { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 12px 14px 8px; font-size: 13.5px; font-weight: 650; }
      .ta-pri-sub { font-size: 11px; font-weight: 400; color: var(--text-tertiary); }
      .ta-pri-row { width: 100%; display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 9px 14px; border: none;
        border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.04); background: transparent; color: var(--text-primary); text-align: left; cursor: pointer; transition: background-color 100ms ease; }
      @media (hover: hover) { .ta-pri-row:hover { background: var(--bg-hover); } .ta-pri-row:hover .ta-pri-go { color: var(--text-primary); } }
      .ta-pri-row.on { background: var(--accent-soft); }
      .ta-pri-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
      .ta-pri-txt { display: flex; flex-direction: column; min-width: 0; }
      .ta-pri-name { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ta-pri-why { font-size: 11.5px; color: var(--text-secondary); margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ta-pri-tag { margin-left: 4px; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; vertical-align: 1px; }
      .ta-pri-tag.out { background: rgba(var(--th-ink, 255, 255, 255), 0.06); color: var(--text-secondary); }
      .ta-pri-tag.t-injured { background: var(--neg-bg); color: var(--neg-soft); }
      .ta-pri-tag.t-daytoday { background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.12); color: var(--th-gold-ink, #e8c25a); }
      .ta-pri-tag.t-pricefalling { background: var(--neg-bg); color: var(--neg-soft); }
      .ta-pri-tag.in { background: var(--pos-bg); color: var(--pos-bright); }
      .ta-pri-go { font-size: 11.5px; color: var(--text-tertiary); white-space: nowrap; transition: color 120ms ease; }
      .ta-pri-row.on .ta-pri-go { color: var(--th-accent-ink, #C7CCFF); font-weight: 600; }
      .ta-pri-empty { padding: 12px 14px 14px; font-size: 12.5px; color: var(--text-tertiary); }
      /* Keep an eye on: day-to-day players, same rows as Sell first under their own amber heading */
      .ta-pri-h-watch { margin-top: 6px; padding-top: 12px; border-top: 1px solid var(--border-subtle); }
      .ta-pri-h-watch > span:first-child { color: var(--th-gold-ink, #e8c25a); }
      .ta-pri-tag.t-watch { background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.12); color: var(--th-gold-ink, #e8c25a); }
      .ta-focus { height: 32px; padding: 0 12px; border-radius: 999px; border: 1px solid rgba(var(--th-indigo-rgb, 110, 123, 242), 0.5); background: var(--accent-soft); color: var(--th-accent-ink, #C7CCFF); font-size: 12.5px; font-weight: 600; cursor: pointer; }
      .ta-focus span { margin-left: 4px; }
      .ta-this { font-family: var(--mono); font-size: 10.5px; color: var(--text-tertiary); white-space: nowrap; }
      /* owner, 2 Dec: the price change under the points was hard to see */
      .ta-this[class*="ta-money-"] { font-size: 12.5px; font-weight: 600; }
      .ta-money-up { color: var(--pos-bright); } .ta-money-down { color: var(--neg-soft); }
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
      @media (max-width: 1000px) { .ta-pri { grid-template-columns: minmax(0, 1fr); } .ta-pri-go { display: none; } }
      .ta-grid { display: grid; grid-template-columns: minmax(0, 1fr) 400px; gap: 18px; align-items: start; }
      .ta-list { border: 1px solid var(--border-subtle); border-radius: 14px; background: var(--th-card, #111115); overflow: hidden; transition: opacity 160ms ease; min-width: 0; }
      .ta-list.is-stale { opacity: 0.55; }
      .ta-list-h, .ta-sug { display: grid; grid-template-columns: minmax(0, 1fr) 96px 150px 120px; gap: 14px; align-items: center; padding: 0 16px; }
      .ta-v small { font-size: 0.6em; font-weight: 500; color: var(--text-tertiary); }
      .ta-more-btn { height: 24px; padding: 0 6px; border: none; background: none; color: var(--text-tertiary); font: 500 11.5px var(--sans); cursor: pointer; border-radius: 6px; }
      @media (hover: hover) { .ta-more-btn:hover { color: var(--text-primary); background: var(--bg-hover); } }
      .ta-more { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border-radius: 8px; background: rgba(var(--th-ink, 255, 255, 255), 0.025); font-size: 12px; color: var(--text-secondary); }
      .ta-more-row b { color: var(--text-primary); font-weight: 600; }
      .ta-showmore { width: 100%; height: 40px; border: none; border-top: 1px solid var(--border-subtle); background: transparent; color: var(--text-secondary); font: 500 12.5px var(--sans); cursor: pointer; }
      @media (hover: hover) { .ta-showmore:hover { color: var(--text-primary); background: var(--bg-hover); } }
      .ta-pri-fold { margin: 0; }
      .ta-pri-fold > summary { list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--border-subtle); background: var(--th-card, #111115); cursor: pointer; font-size: 12.5px; color: var(--text-secondary); }
      .ta-pri-fold > summary::-webkit-details-marker { display: none; }
      .ta-pri-fold[open] > summary { margin-bottom: 10px; }
      .ta-pri-sum b { color: var(--text-primary); font-weight: 600; }
      .ta-pri-chev { width: 8px; height: 8px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(45deg); transition: transform 160ms ease; margin-right: 2px; }
      .ta-pri-fold[open] .ta-pri-chev { transform: rotate(-135deg); }
      @media (hover: hover) { .ta-pri-fold > summary:hover { color: var(--text-primary); border-color: var(--border-default); } }
      .ta-list-h { height: 34px; font-size: 11px; color: var(--text-tertiary); background: var(--th-well, #0d0d11); border-bottom: 1px solid var(--border-subtle); }
      .ta-list-h > span:nth-child(2), .ta-list-h > span:nth-child(3) { text-align: right; }
      .ta-sug { padding-top: 12px; padding-bottom: 12px; border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.05); transition: background-color 120ms ease; }
      .ta-list-h + .ta-sug { border-top: none; }
      .ta-sug.inplan { background: linear-gradient(90deg in oklab, rgba(var(--th-mint-rgb, 52, 211, 153), 0.08), transparent 55%); }
      .ta-swaps { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
      .ta-watchnote { margin-top: -2px; font-size: 11.5px; color: var(--th-gold-ink, #f5b14c); text-wrap: pretty; }
      .ta-watchnote::before { content: "⚠ "; }
      .ta-fund { margin-top: -2px; font-size: 11.5px; color: var(--accent); text-wrap: pretty; }
      .ta-fund::before { content: "↳ "; color: var(--text-tertiary); }
      .ta-swing { margin-top: -2px; font-size: 11.5px; color: var(--text-secondary); text-wrap: pretty; }
      .ta-swing::before { content: "⇄ "; color: var(--accent); }
      .ta-swing b { color: var(--text-primary); font-weight: 600; }
      .ta-sw { display: flex; align-items: center; gap: 10px; min-width: 0; }
      .ta-faces { display: inline-flex; flex-shrink: 0; }
      .ta-faces .sc-avatar + .sc-avatar { margin-left: -10px; box-shadow: 0 0 0 2px var(--th-card, #111115); }
      .ta-sw-txt { display: flex; flex-direction: column; min-width: 0; flex: 1; }
      .ta-sw-names { display: flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 600; min-width: 0; }
      .ta-out { color: var(--neg-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
      .ta-in { color: var(--pos-bright); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
      .ta-arrow { color: var(--text-tertiary); flex-shrink: 0; }
      .ta-pname { padding: 0; border: 0; background: none; font: inherit; cursor: pointer; text-decoration: underline; text-decoration-color: transparent; text-underline-offset: 3px; transition: text-decoration-color 120ms ease; }
      .ta-pname:hover { text-decoration-color: currentColor; }
      .ta-pname:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 3px; }
      .ta-sw-meta { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
      .ta-stat { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; min-width: 0; }
      .ta-chance { align-items: flex-start; cursor: default; }
      .ta-l { display: none; font-size: 10.5px; color: var(--text-tertiary); }
      .ta-v { font-family: var(--mono); font-size: 17px; font-weight: 700; letter-spacing: -0.02em; white-space: nowrap; }
      .ta-v.sm { font-size: 13.5px; }
      .ta-conf { font-size: 11px; font-weight: 600; white-space: nowrap; }
      .ta-hold { margin: 0 0 10px; padding: 10px 12px; border-radius: 10px; background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.08); border: 1px solid rgba(var(--th-gold-rgb, 255, 196, 0), 0.28); color: var(--th-gold-ink, #e8c25a); font-size: 12.5px; line-height: 1.5; }
      .ta-hold b { color: var(--th-gold-ink, #f5d77e); }
      .ta-conf.strong { color: var(--pos-bright); } .ta-conf.lean { color: var(--th-gold-ink, #e8c25a); } .ta-conf.flip { color: var(--text-tertiary); }
      .ta-meter { width: 100%; max-width: 120px; height: 4px; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.07); overflow: hidden; }
      .ta-meter i { display: block; height: 100%; border-radius: 2px; transform-origin: left; background: var(--text-tertiary); }
      .ta-meter.strong i { background: var(--pos-bright); } .ta-meter.lean i { background: var(--th-gold-ink, #e8c25a); }
      .ta-act { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
      .ta-bank { font-size: 10.5px; color: var(--text-tertiary); font-family: var(--mono); white-space: nowrap; }
      .ta-add { height: 32px; padding: 0 14px; border-radius: 8px; border: 1px solid rgba(var(--th-indigo-rgb, 110, 123, 242), 0.5); background: var(--accent-soft); color: var(--th-accent-ink, #C7CCFF); font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap;
        transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease, transform 160ms var(--ease-press); }
      .ta-add:active { transform: scale(0.97); }
      @media (hover: hover) { .ta-add:hover { background: var(--accent); color: #fff; border-color: transparent; } .ta-add.done:hover { background: var(--neg-bg); color: var(--neg-soft); } }
      .ta-add.done { border-color: transparent; background: var(--pos-bg); color: var(--pos-bright); }
      .ta-add:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .ta-add.sm { height: 26px; width: 26px; padding: 0; font-size: 14px; flex-shrink: 0; }
      .ta-empty { padding: 18px 16px; font-size: 13px; color: var(--text-tertiary); }
      .ta-foot { padding: 10px 16px 12px; font-size: 11.5px; line-height: 1.5; color: var(--text-tertiary); border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.05); }

      .ta-plan { position: sticky; top: 14px; border-radius: 14px; background: var(--th-card, #15151b); box-shadow: 0 0 0 1px rgba(var(--th-indigo-rgb, 110, 123, 242), 0.35), 0 16px 40px rgba(0, 0, 0, calc(0.35 * var(--th-shadow, 1))); min-width: 0; }
      .ta-plan-h { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 16px 10px; }
      .ta-plan-title { font-size: 14.5px; font-weight: 650; }
      .ta-tabs { display: flex; align-items: center; gap: 4px; }
      .ta-tab { height: 26px; min-width: 26px; padding: 0 9px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; border-radius: 7px; border: 1px solid var(--border-subtle);
        background: transparent; color: var(--text-tertiary); font-size: 12px; font-weight: 600; cursor: pointer; }
      .ta-tab.on { background: var(--bg-active); color: var(--text-primary); border-color: var(--border-default); }
      .ta-tab.new { padding: 0; width: 26px; }
      .ta-tab svg { width: 11px; height: 11px; }
      .ta-tab-x { display: inline-flex; opacity: 0.5; } .ta-tab-x svg { width: 9px; height: 9px; }
      .ta-tab:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .ta-score { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: var(--border-subtle); border-top: 1px solid var(--border-subtle); border-bottom: 1px solid var(--border-subtle); }
      .ta-score > div { background: var(--th-card, #15151b); padding: 10px 16px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .ta-score .ta-l { display: block; }
      .ta-big { font-family: var(--mono); font-size: 26px; font-weight: 700; letter-spacing: -0.02em; color: var(--text-primary); }
      .ta-note { font-size: 11px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ta-trades { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; }
      .ta-plan .tl-trade { grid-template-columns: minmax(0, 1fr) 26px; gap: 6px; padding: 8px; border-radius: 10px; }
      .ta-plan .tl-num, .ta-plan .tl-arrow { display: none; }
      .ta-plan .tl-slot.out { grid-column: 1; grid-row: 1; }
      .ta-plan .tl-slot.in { grid-column: 1; grid-row: 2; }
      .ta-plan .tl-trade-rm { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
      .ta-plan .tl-trade-deltas { grid-column: 1 / -1; }
      .ta-plan .tl-slot-btn { min-height: 38px; padding: 3px 8px; }
      /* Plan panel (owner, 2 Dec: line up with the list): the red / green edge says Out / In, so the word goes */
      .ta-plan .tl-slot-btn:not(.empty) .tl-slot-tag { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
      .ta-plan .tl-slot-btn .sc-avatar { width: 28px !important; height: 28px !important; }
      .ta-plan .tl-p-main { gap: 0; }
      .ta-plan .tl-p-right { gap: 0; }
      .ta-plan .tl-trade { gap: 4px 6px; padding: 6px; }
      .ta-plan .tl-trade-deltas { gap: 4px; flex-wrap: nowrap; overflow: hidden; }
      .ta-plan .tl-chip { white-space: nowrap; }
      .ta-money { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; padding: 10px 16px 6px; border-top: 1px solid var(--border-subtle); font-size: 12px; color: var(--text-secondary); }
      .ta-money label { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
      .ta-money input[type="number"] { width: 42px; height: 30px; padding: 0 4px; border-radius: 7px; border: 1px solid var(--border-subtle); background: var(--bg-input); color: var(--text-primary); font: inherit; font-variant-numeric: tabular-nums; text-align: center; }
      .ta-money input[type="number"]:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .ta-mline { display: flex; justify-content: space-between; gap: 4px 10px; flex-wrap: wrap; padding: 0 16px 10px; font-size: 11.5px; color: var(--text-tertiary); }
      .ta-mline b { font-family: var(--mono); color: var(--text-primary); font-weight: 600; }
      .ta-mline .ta-tv { padding: 0; display: inline; font-size: inherit; }
      .ta-mnote { margin: -4px 16px 10px; font-size: 11.5px; color: var(--text-tertiary); text-wrap: pretty; }
      .ta-mnote.tight, .ta-mnote .ta-bud-warn { color: var(--th-gold-ink, #f5b14c); }
      .ta-plan-f .ta-fbtn { flex: 0 0 auto; height: 40px; }
      .ta-fbtn svg { width: 13px; height: 13px; }
      .ta-plan .tl-p-right span:nth-child(2) { display: none; }
      .ta-own { height: 38px; border-radius: 10px; border: 1px dashed var(--border-default); background: transparent; color: var(--text-secondary); font-size: 12.5px; font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; transition: color 120ms ease, border-color 120ms ease; }
      @media (hover: hover) { .ta-own:hover { color: var(--text-primary); border-color: var(--border-strong); } }
      .ta-own svg { width: 12px; height: 12px; }
      .ta-tv { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; padding: 0 16px 12px; font-size: 12px; color: var(--text-tertiary); }
      .ta-tv b { color: var(--text-primary); font-weight: 600; font-variant-numeric: tabular-nums; }
      .ta-tv-move { flex-basis: 100%; font-size: 11.5px; }
      .ta-bankrow { display: flex; align-items: center; gap: 10px; padding: 10px 16px; border-top: 1px solid var(--border-subtle); font-size: 12.5px; color: var(--text-secondary); }
      .ta-left { margin-left: auto; font-size: 12px; white-space: nowrap; }
      .ta-left b { font-family: var(--mono); }
      .ta-warn { margin: 0 16px 10px; padding: 8px 10px; border-radius: 8px; background: var(--neg-bg); font-size: 12px; }
      .ta-plan-f { display: flex; align-items: center; gap: 6px; padding: 10px 12px 12px; border-top: 1px solid var(--border-subtle); }
      .ta-plan-f .tl-apply { flex: 1 1 auto; width: auto; min-width: 0; }
      .ta-sec { display: flex; gap: 8px; } .ta-sec .ghost-btn { flex: 1; justify-content: center; }
      .ta + .tl-compare, .ta .tl-compare { margin: 4px 0 0; }
      .ta-tray { display: none; }

      /* Mid-size screens (e.g. 1440): names on top, numbers on a line underneath, button on the right */
      @media (min-width: 1001px) and (max-width: 1700px) {
        .ta-list-h { display: none; }
        .ta-sug { grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "sw sw act" "pts ch act"; gap: 8px 22px; }
        .ta-swaps { grid-area: sw; } .ta-pts { grid-area: pts; } .ta-chance { grid-area: ch; } .ta-act { grid-area: act; }
        .ta-cash { grid-area: cash; }
        .ta-stat { flex-direction: row; align-items: baseline; gap: 6px; }
        .ta-chance { align-items: center; }
        .ta-l { display: inline; }
        .ta-v { font-size: 15px; } .ta-v.sm { font-size: 13px; }
        .ta-meter { width: 80px; }
      }
      /* Phones: the three settings rows fold into one line with "Change" (owner's list, 5 Dec 2026) */
      .ta-ctl-sum { display: none; }
      @media (max-width: 760px) {
        .ta-ctl-sum { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 7px 7px 14px; border: 1px solid var(--border-subtle);
          border-radius: 12px; background: var(--bg-input); font-size: 13px; font-weight: 600; color: var(--text-primary); }
        .ta-ctl-sum .ghost-btn { height: 30px; padding: 0 12px; font-size: 12.5px; flex-shrink: 0; }
        #taCtrls:not(.open) { display: none !important; }
      }
      /* Phones and narrow screens: suggestion cards, plan below, tray along the bottom */
      @media (max-width: 1000px) {
        .ta { padding: 12px 12px 90px; gap: 12px; }
        .ta-title { font-size: 19px; }
        .ta-sub { display: none; }
        .ta-top { align-items: center; }
        .ta-lock { height: 28px; font-size: 11px; padding: 0 10px; }
        .ta-lock-x { display: none; }
        .ta-banner { flex-direction: column; align-items: stretch; }
        .ta-pri-fold > summary { height: 34px; font-size: 12px; }
        .ta-ctrls { flex-wrap: wrap; gap: 8px; }
        .ta-ctrls::-webkit-scrollbar { display: none; }
        .ta-seg { flex-shrink: 0; }
        .ta-seg button { height: 32px; padding: 0 11px; }
        .ta-grid { grid-template-columns: minmax(0, 1fr); }
        .ta-list { border: none; background: transparent; overflow: visible; display: flex; flex-direction: column; gap: 10px; }
        .ta-list-h { display: none; }
        .ta-sug { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-areas: "sw sw" "pts ch" "act act"; gap: 12px 10px; padding: 14px;
          border: 1px solid var(--border-subtle); border-radius: 14px; background: var(--th-card, #121216); }
        .ta-list-h + .ta-sug, .ta-sug { border-top: 1px solid var(--border-subtle); }
        .ta-sug.inplan { border-color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.4); box-shadow: none; background: linear-gradient(180deg in oklab, rgba(var(--th-mint-rgb, 52, 211, 153), 0.07), transparent 60%), var(--th-card, #121216); }
        .ta-swaps { grid-area: sw; }
        .ta-pts { grid-area: pts; }
        .ta-stat { align-items: flex-start; padding: 8px 10px; border-radius: 9px; background: var(--th-card, #18181e); }
        .ta-l { display: block; }
        .ta-chance { grid-area: ch; }
        .ta-v { font-size: 18px; } .ta-v.sm { font-size: 15px; }
        .ta-act { grid-area: act; flex-direction: row; align-items: center; justify-content: space-between; }
        .ta-act .ta-add { height: 40px; padding: 0 18px; font-size: 13.5px; }
        .ta-plan { position: static; }
        .ta-tray { position: sticky; bottom: 10px; z-index: 5; display: flex; align-items: center; gap: 10px; padding: 10px 10px 10px 14px; border-radius: 14px;
          background: rgba(var(--th-raise-rgb, 28, 28, 36), 0.94); box-shadow: 0 0 0 1px rgba(var(--th-ink, 255, 255, 255), 0.08), 0 16px 36px rgba(0, 0, 0, calc(0.55 * var(--th-shadow, 1))); }
        .ta-tray-faces { display: inline-flex; flex-shrink: 0; }
        .ta-tray-faces .sc-avatar + .sc-avatar { margin-left: -8px; box-shadow: 0 0 0 2px var(--th-raise, #1c1c24); }
        .ta-tray-txt { display: flex; flex-direction: column; min-width: 0; flex: 1; font-size: 12px; color: var(--text-secondary); }
        .ta-tray-txt b { font-size: 13px; color: var(--text-primary); }
        .ta-tray-txt > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-family: var(--mono); font-size: 11.5px; }
        .ta-tray-btn { height: 38px; padding: 0 16px; border-radius: 9px; border: none; background: var(--accent); color: #fff; font-size: 13px; font-weight: 600; cursor: pointer; flex-shrink: 0; }
      }

      /* Suggestions: cards in a responsive grid */
      .tl-adv-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 420px), 1fr)); gap: 10px; padding: 4px 14px 14px; }
      .tl-adv-list > .tl-adv-empty { grid-column: 1 / -1; }
      .tl-sug { display: flex; flex-direction: column; border: 1px solid var(--border-subtle); border-radius: 10px; background: var(--th-card, #111115); min-width: 0; }
      .tl-sug-top { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; padding: 11px 12px 9px; font-family: var(--mono); font-size: 12px; }
      .tl-sug-rank { width: 20px; height: 20px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; background: var(--bg-active); color: var(--text-tertiary); font-size: 11px; }
      .tl-sug-pts { font-size: 20px; font-weight: 700; letter-spacing: -0.02em; }
      .tl-sug-pts small { font-size: 11px; font-weight: 500; margin-left: 3px; }
      .tl-sug-cash { font-weight: 600; }
      .tl-sug-bank { margin-left: auto; font-size: 11px; }
      .tl-sug-swaps { display: flex; flex-direction: column; border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.05); }
      .tl-sw { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "who add" "meta add"; column-gap: 10px; row-gap: 1px; align-items: center; padding: 8px 12px; }
      .tl-sw + .tl-sw { border-top: 1px dashed rgba(var(--th-ink, 255, 255, 255), 0.06); }
      .tl-sw-who { grid-area: who; display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 13px; font-weight: 500; }
      .tl-sw-out { color: var(--neg-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .tl-sw-in { color: var(--pos-bright); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .tl-sw-arrow { color: var(--text-tertiary); flex-shrink: 0; }
      .tl-sw-meta { grid-area: meta; font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .tl-sw-add { grid-area: add; height: 28px; padding: 0 11px; border-radius: 7px; border: 1px solid var(--border-default); background: transparent; color: var(--text-secondary);
        font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap; transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease, transform 160ms var(--ease-press); }
      .tl-sw-add:active { transform: scale(0.97); }
      @media (hover: hover) { .tl-sw-add:not(:disabled):hover { color: var(--text-primary); border-color: var(--border-strong); background: var(--bg-hover); } }
      .tl-sw-add.done { border-color: transparent; color: var(--pos-bright); cursor: default; }
      .tl-sw-add:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .tl-sug-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: auto; padding: 10px 12px 12px; border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.05); }
      .tl-sug-actions .primary-btn:disabled { opacity: 0.6; cursor: default; }
      .tl-adv-flash { margin: 0 14px 8px; padding: 8px 12px; border-radius: 8px; background: var(--pos-bg); color: var(--pos-bright); font-size: 12.5px; }
      .tl-adv-conf { font-family: var(--sans); font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 99px; }
      .tl-adv-conf.strong { background: var(--pos-bg); color: var(--pos-bright); }
      .tl-adv-conf.lean { background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.1); color: var(--th-gold-ink, #e8c25a); }
      .tl-adv-conf.flip { background: rgba(var(--th-ink, 255, 255, 255), 0.06); color: var(--text-tertiary); }
      .tl-adv-empty { padding: 14px 8px 16px; font-size: 12.5px; color: var(--text-tertiary); }
      .tl-adv-foot { padding: 8px 16px 12px; font-size: 11.5px; color: var(--text-tertiary); border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.05); }

      @media (max-width: 760px) {
        .tl-adv { margin: 10px 10px 0; }
        .tl-plans { padding: 8px 12px; }
        .tl-layout { padding: 10px; gap: 12px; }
        .tl-trade { grid-template-columns: minmax(0, 1fr) 28px; gap: 8px; padding: 10px; }
        .tl-num { display: none; }
        .tl-trade .tl-slot.out { grid-column: 1; grid-row: 1; }
        .tl-trade .tl-trade-rm { grid-column: 2; grid-row: 1; }
        .tl-trade .tl-arrow { grid-column: 1; grid-row: 2; }
        .tl-trade .tl-arrow svg { transform: rotate(90deg); }
        .tl-trade .tl-slot.in { grid-column: 1; grid-row: 3; }
        .tl-trade-deltas { grid-column: 1 / 3; grid-row: 4; }
        /* Phone: the picker becomes a bottom sheet */
        .tl-pop {
          position: fixed; left: 8px; right: 8px; bottom: 8px; top: auto; min-width: 0; z-index: 150;
          max-height: 72dvh; display: flex; flex-direction: column; transform-origin: bottom center;
          animation: tlSheetIn 220ms var(--ease-out) both;
          box-shadow: var(--shadow-popover), 0 0 0 100vmax rgba(0, 0, 0, calc(0.55 * var(--th-shadow, 1)));
        }
        .tl-slot.in .tl-pop { left: 8px; }
        .tl-pop-list { max-height: none; flex: 1; min-height: 0; }
        @keyframes tlSheetIn { from { opacity: 0; transform: translateY(24px); } }
        .tl-pop-input, .tl-bank-in input { font-size: 16px; }
        .tl-compare { margin: 0 10px 10px; }
      }
    `;
    document.head.appendChild(style);
  }

  // ---------- state + evaluation ----------

  function ensureTradeState(state) {
    if (!state.tradeLab || !Array.isArray(state.tradeLab.plans) || !state.tradeLab.plans.length) {
      state.tradeLab = { bankM: 0, activePlanId: "A", plans: [{ id: "A", name: "Plan A", trades: [{ outId: "", inId: "" }] }] };
    }
    if (!state.tradeLab.plans.some((p) => p.id === state.tradeLab.activePlanId)) {
      state.tradeLab.activePlanId = state.tradeLab.plans[0].id;
    }
    state.tradeLab.plans.forEach((p) => { if (!Array.isArray(p.trades) || !p.trades.length) p.trades = [{ outId: "", inId: "" }]; });
  }

  const positionsOf = (p) => String(p.pos || "").split("/").map((s) => s.trim()).filter(Boolean);
  const sharesPosition = (a, b) => positionsOf(a).some((x) => positionsOf(b).includes(x));
  // SuperCoach's real rule: a trade is legal when the whole squad can still fill every slot, sliding dual-position
  // players with the trade screen's S button (court.js isLegalSquad). The quick position-overlap test is only the
  // fallback if the solver isn't loaded.
  const posKey = (p) => positionsOf(p).slice().sort().join("/");
  function legalSquad(players) {
    const S = window.SCHOOPS_SOLVER;
    return S && S.isLegalSquad ? S.isLegalSquad(players) : true;
  }
  // Legality of "squad minus outs plus ins" depends only on WHO leaves and the POSITIONS that arrive: memoise on that
  function legalityChecker(squad) {
    const memo = new Map();
    return (outs, ins) => {
      const key = `${outs.map((p) => p.id).sort().join(",")}>${ins.map(posKey).sort().join(",")}`;
      let ok = memo.get(key);
      if (ok === undefined) {
        const outIds = new Set(outs.map((p) => p.id));
        ok = window.SCHOOPS_SOLVER && window.SCHOOPS_SOLVER.isLegalSquad
          ? legalSquad(squad.filter((p) => !outIds.has(p.id)).concat(ins))
          : outs.length === 1 && ins.length === 1 && sharesPosition(outs[0], ins[0]);
        memo.set(key, ok);
      }
      return ok;
    };
  }
  // Out right now: the site-wide rule (index.html SCHOOPS.isOutNow), so the advisor never suggests buying someone the
  // rest of the site shows as out. The official NBA report wins: "Available"/"Probable" = playing even while ESPN still
  // says Out; an official single-game "Out" (no ESPN entry) = out, so he's not a 1-round buy either. Same rule inline
  // for the moment before index.html has defined it.
  const isOut = (p) => {
    const S = window.SCHOOPS;
    if (S && typeof S.isOutNow === "function") return S.isOutNow(p);
    const off = String(p.injuryOfficial || "").trim().toLowerCase();
    if (off) return off === "out";
    return /^(out|susp)/i.test(String(p.injuryStatus || ""));
  };

  function evaluateSquadMetrics(players, lockedBenchIds) {
    const byId = {};
    players.forEach((p) => { byId[p.id] = p; });
    let optScore = 0, starterGames = 0, captainName = "–";
    if (window.SCHOOPS_SOLVER && players.length) {
      const solved = window.SCHOOPS_SOLVER.solveOptimalLineup(players, lockedBenchIds || {});
      if (solved) {
        const res = window.SCHOOPS_SOLVER.evaluateLineup(solved.slots, byId, solved.captainId, solved.viceCaptainId);
        optScore = res.totalProj;
        starterGames = res.starterGames;
        captainName = res.captain ? res.captain.name : "–";
      }
    } else {
      optScore = Math.round(players.reduce((s, p) => s + (p.proj || 0), 0));
    }
    const cashGen = players.reduce((s, p) => s + (pc(p) || 0), 0);
    const exactCashGen = players.reduce((s, p) => s + (exactPc(p) || 0), 0);
    const threeRdGames = players.reduce((s, p) => s + (p.games || 0) + (p.gamesNext || 0) + (p.gamesAfter || 0), 0);
    return { optScore, starterGames, captainName, cashGen, exactCashGen, threeRdGames };
  }

  function evaluatePlan(plan, baselineSquad, baseline, state) {
    const byId = state.computedById;
    const bankDollars = Math.round((Number(state.tradeLab.bankM) || 0) * 1000000);
    const validPairs = plan.trades.filter((t) => t.outId && t.inId && byId[t.outId] && byId[t.inId]);
    const outIds = new Set(validPairs.map((t) => t.outId));
    const cashOut = validPairs.reduce((s, t) => s + byId[t.outId].price, 0);
    const cashIn = validPairs.reduce((s, t) => s + byId[t.inId].price, 0);
    const remainingBank = bankDollars + cashOut - cashIn;

    const sim = baselineSquad.filter((p) => !outIds.has(p.id));
    const simIds = new Set(sim.map((p) => p.id));
    validPairs.forEach((t) => { if (!simIds.has(t.inId)) { sim.push(byId[t.inId]); simIds.add(t.inId); } });
    const post = evaluateSquadMetrics(sim, state.court.lockedBenchIds);
    const isLegalSlots = legalSquad(sim);
    // SuperCoach's Team Value = player prices only (no bank): trades shift money between the two.
    // Display uses the exact price formula (exactCashGen) so Team Value and plan cash match Market & My Squad.
    const teamValueAfter = sim.reduce((t, p) => t + (p.price || 0), 0) + post.exactCashGen;

    return {
      plan, validPairs, validCount: validPairs.length, remainingBank, isLegalCap: remainingBank >= 0, isLegalSlots,
      toBank: cashOut - cashIn, teamValueAfter,
      optScore: post.optScore, ptsDelta: post.optScore - baseline.optScore,
      cashGen: post.exactCashGen, cashGenDelta: post.exactCashGen - baseline.exactCashGen,
      // What the plan is expected to really deliver: the same honesty corrections as the suggestion cards, so a
      // card's "+17 this rd" shows as +17 here too (1 Dec 2026; raw projection kept in the hover)
      ptsExp: Math.round((post.optScore - baseline.optScore) * (honesty.shrink || 1)),
      cashExp: Math.round((post.exactCashGen - baseline.exactCashGen) * (honesty.cashShrink || 1)),
      gamesDelta: post.threeRdGames - baseline.threeRdGames, captainName: post.captainName
    };
  }

  // Money available for trade idx: bank + everything sold in this plan - everything bought in the OTHER trades
  function budgetFor(plan, idx, state) {
    const byId = state.computedById;
    let money = Math.round((Number(state.tradeLab.bankM) || 0) * 1000000);
    plan.trades.forEach((t, i) => {
      if (t.outId && byId[t.outId]) money += byId[t.outId].price;
      if (i !== idx && t.inId && byId[t.inId]) money -= byId[t.inId].price;
    });
    return money;
  }

  // ---------- trade advisor ----------
  // Ranks this round's trades for your squad. Scores use the exact best-9-of-10 + 2x captain solver.
  // "Chance it helps" = P(the trade beats holding on your goal: points, price rise, or both), from how far
  // projections typically miss (likely ranges).
  const CASH_PER_POINT = 50000; // Balanced goal: $50K of projected price rise counts as 1 point
  // "This round | Next 3 rounds" switch, "Next 3 rounds" first (owner, 4 Dec 2026). Judged on real 3-round results:
  // asking every week, 3-round advice beat this-round advice on 4 rebuilt past seasons (points +56, balanced +96 over
  // 6 weeks, 32 start weeks; scripts/history/horizon_rolling.mjs) and on the real Rounds 2-4 (3 trades: points +60,
  // balanced +60 over 3 rounds). ?threerounds=0 starts on "This round".
  const THREE_ON = true;
  const START_H = /[?&]threerounds=0/.test(location.search) ? 1 : 3;
  // Price change the advisor RANKS on: the old model's estimate (better trade picks in the lab for now; see
  // pricing.js projectPriceLegacy). Displayed dollar figures everywhere use SuperCoach's exact formula (`exactPc`).
  // Lab switches (Batch 2 Stage 2A, 2 Dec 2026), so scripts/advisor_lab.mjs --query can A/B them on the same code:
  //   ?advprice=exact|legacy  the price model trades are RANKED on (ADV_PRICE below is what ships)
  //   ?simgames=1|0           "chance it helps" draws how many games each player plays (SIM_GAMES below ships)
  const qs = (k) => { const m = new RegExp(`[?&]${k}=([^&]*)`).exec(location.search); return m ? m[1] : null; };
  const ADV_PRICE = qs("advprice") || "legacy";
  const SIM_GAMES = qs("simgames") !== null ? qs("simgames") === "1" : false;
  const exactPc = (p) => (p ? (p.priceChange ?? 0) : 0);
  const pc = ADV_PRICE === "exact" ? exactPc : (p) => (p ? (p.priceChangeAdv ?? p.priceChange ?? 0) : 0);
  // Price rise over the next two rounds on the same model as pc()
  const cA = (h) => (ADV_PRICE === "exact" ? (h.cashAheadExact ?? h.cashAhead) : h.cashAhead);
  const advisor = { edge: false, goal: "balanced", n: 1, horizon: START_H, showAll: false, open: new Set(), focusOut: null, focusIn: null, results: null, key: "", busy: false, flash: "", flashTimer: null };
  const TOP_IDEAS = 4; // owner, 2 Dec: 4 ideas (was 3), so the list sits level with "Your plan"

  // ---------- basketball reasons (data/player_signals.json, built by scripts/player_signals.py) ----------
  // Each player: [{k, t, n, w, d}] = kind, plain sentence (every number in it is from the data), numbers, weight,
  // direction (+1 = reason to buy, -1 = reason to sell). Display only: never changes which trades are ranked where.
  const signals = { data: null, loading: false };
  function loadSignals() {
    if (signals.data || signals.loading) return;
    signals.loading = true;
    const url = new URL("data/player_signals.json", location.href).href;
    fetch(`${url}?t=${Math.floor(Date.now() / 600000)}`).then((r) => (r.ok ? r.json() : null)).then((j) => {
      signals.data = j && j.players ? j.players : {};
      renderTradeLab();
    }).catch(() => { signals.data = {}; });
  }
  const surnameOf = (name) => {
    const parts = String(name || "").split(/\s+/).filter((w) => !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w));
    return parts.length ? parts[parts.length - 1] : String(name || "");
  };
  // Strongest reason in one direction, only about the round being traded for (a breakeven or 4-game note about a
  // round that's already locked doesn't help this decision)
  function topSignal(p, dir, round) {
    const list = (signals.data && signals.data[p.id]) || [];
    return list.filter((s) => s.d === dir && (s.n && s.n.round !== undefined ? s.n.round === round : true))
      .sort((a, b) => b.w - a.w)[0] || null;
  }
  function whyHtml(r, state) {
    const { escapeHtml } = window.SCHOOPS;
    const w = window.SCHOOPS.tradeWindow ? window.SCHOOPS.tradeWindow() : null;
    const round = w ? (w.openTeams > 0 ? w.liveRound : w.round) : state.round;
    const lines = r.trades.slice(0, 2).map(({ o, i }) => {
      const so = topSignal(o, -1, round), si = topSignal(i, 1, round);
      // Timing cues: selling a cash cow at his peak, buying ahead of a 2G -> 4G jump (the jump only matters to the
      // 3-round view, or when there's no basketball news to show instead)
      const peak = cashCowPeak(o, state), jump = scheduleJump(i);
      const bits = [];
      const oTxt = [so && so.t, peak && peakText(peak)].filter(Boolean).join(" ");
      const iTxt = [si && si.t, jump && (advisor.horizon === 3 || !si) && jumpText(jump)].filter(Boolean).join(" ");
      if (oTxt) bits.push(`<b>${escapeHtml(surnameOf(o.name))}</b> ${escapeHtml(oTxt)}`);
      if (iTxt) bits.push(`<b>${escapeHtml(surnameOf(i.name))}</b> ${escapeHtml(iTxt)}`);
      if (!bits.length) {
        // No basketball news either way: the projections are the reason
        const po = Math.round(o.proj || 0), pi = Math.round(i.proj || 0);
        if (pi > po) bits.push(`<b>${escapeHtml(surnameOf(i.name))}</b> projected ${pi} vs ${po} for ${escapeHtml(surnameOf(o.name))}`);
        else return "";
      }
      return bits.join("; ");
    }).filter(Boolean);
    return lines.length ? `<div class="ta-why"><span class="ta-why-l">Why</span><span>${lines.join("<br>")}</span></div>` : "";
  }

  function sigmaOf(p) {
    if (window.SCHOOPS.projSigma) return window.SCHOOPS.projSigma(p);
    if (p.projIsOurs && p.projLo !== null && p.projHi !== null) return Math.max(4, (p.projHi - p.projLo) / 2.563); // middle-80% range
    return Math.max(6, (p.proj || 0) * 0.22);
  }
  function normCdf(z) {
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const d = 0.3989423 * Math.exp((-z * z) / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }
  // Honest "chance it helps" (this round): simulate the whole team many times. Each player's round score is drawn
  // from his likely range; both lineups are set from projections (as you would set them), then the real rule is
  // applied to the drawn scores: best 9 of 10 starters + captain x2. Players you keep get the same draw on both
  // sides, so only the trade makes the difference. (The old version only counted the two traded players' ranges,
  // so it ignored lineup and captain swings and came out overconfident: said 89%, helped 67% in Round 6.)
  function lineupOf(players, state) {
    const solver = window.SCHOOPS_SOLVER;
    const sol = solver && solver.solveOptimalLineup(players, (state.court && state.court.lockedBenchIds) || {});
    if (!sol) return null;
    return { starters: solver.STARTER_SLOTS.map((x) => sol.slots[x.key]).filter(Boolean), cap: sol.captainId };
  }
  function teamScore(lu, draw) {
    const v = lu.starters.map((id) => draw[id] || 0);
    const nonCap = lu.starters.filter((id) => id !== lu.cap).map((id) => draw[id] || 0);
    const drop = lu.starters.length === 10 && nonCap.length ? Math.min(...nonCap) : 0;
    return v.reduce((t, x) => t + x, 0) - drop + (draw[lu.cap] || 0);
  }
  // Price change per extra point he scores this round: SuperCoach's formula moves price by $653,444/42 a point times
  // the round's scale, unless his price can't move (no games expected, under 3 season games, at the floor). Measured
  // on the same expected-price formula as his shown price change (exactPc: expectedPrice over the games he's expected
  // to play, `priceGames` on the row), so a player ruled out or likely DNP has no slope and a doubtful one a smaller one.
  function cashSlope(p) {
    const P = window.SchoopsPricing;
    if (!P || !P.cashSlope || !p || p.isInactive) return 0;
    const rf = p.roundFinish;
    if (P.cashSlopeMid && rf && rf.source !== "legacy" && Array.isArray(rf.odds)) {
      return P.cashSlopeMid(p, { pts: rf.ptsBase, gp: rf.gpBase, odds: rf.odds, ppg: rf.ppg });
    }
    const g = Number(p.games) || 0;
    const eg = p.priceGames ?? p.expGames ?? g;
    return P.cashSlope(p, p.proj || 0, eg, g);
  }
  // Goal value of a points + cash difference, in points (the lab judges advice the same way: $50K = 1 pt on balanced)
  const rawGoal = (goal, dPts, dCash) => (goal === "points" ? dPts : goal === "cash" ? dCash / CASH_PER_POINT : dPts + dCash / CASH_PER_POINT);
  // "Chance it helps" is about the goal you picked: more points, more price rise, or both ($50K = 1 pt). Before 2 Dec
  // 2026 it was always the chance of more points, even on "Most cash" (Gemini audit). Each draw's price change for the
  // traded players = his expected change (exact formula) + cashSlope x (drawn score - projection): the same draw
  // drives both points and cash, so a cold week costs both.
  function simChance(before, after, state, n = 400, goal = advisor.goal) {
    const A = lineupOf(before, state), B = lineupOf(after, state);
    if (!A || !B) return null;
    const ps = new Map();
    before.concat(after).forEach((p) => ps.set(p.id, p));
    const beforeIds = new Set(before.map((p) => p.id)), afterIds = new Set(after.map((p) => p.id));
    // Only the traded players' cash differs between the two squads
    const cashSide = [];
    ps.forEach((p, id) => {
      const side = afterIds.has(id) && !beforeIds.has(id) ? 1 : beforeIds.has(id) && !afterIds.has(id) ? -1 : 0;
      if (side) cashSide.push({ id, side, p, base: exactPc(p), slope: goal === "points" ? 0 : cashSlope(p), m: p.proj || 0 });
    });
    // SIM_GAMES: each draw first draws how many of his g games he plays (binomial, chance expected games / g each),
    // then his per-game average; 0 games = 0 points AND no price change, and the price change is SuperCoach's exact
    // formula for that score over that many games. The per-game spread is set so his round total keeps the same
    // calibrated spread as before (sigma^2 = Var(games) x ppg^2 + (Var(games) + eg^2) x sdAvg^2), so the chance only
    // changes where games and cash move together.
    const P = window.SchoopsPricing;
    const gInfo = new Map();
    if (SIM_GAMES) ps.forEach((p, id) => {
      const m = p.proj || 0, g = Math.round(Number(p.games) || 0);
      const eg = Math.min(g, Number(p.projIsOurs ? (p.expGames ?? g) : (p.priceGames ?? g)) || 0);
      if (m <= 0 || g <= 0 || eg <= 0) return gInfo.set(id, null);
      const a = eg / g, ppg = m / eg, vk = g * a * (1 - a), sig = sigmaOf(p);
      const sdAvg = Math.sqrt(Math.max(0, (sig * sig - vk * ppg * ppg) / (vk + eg * eg)));
      gInfo.set(id, { g, a, ppg, sdAvg });
    });
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, rnd()))) * Math.cos(2 * Math.PI * rnd());
    let wins = 0, sum = 0, sq = 0, gWins = 0, gSum = 0, gSq = 0;
    // Antithetic pairs: every draw z is followed by its mirror -z (half the noise for the same number of draws)
    let zs = null, us = null;
    const kOf = {};
    for (let k = 0; k < n; k++) {
      const draw = {};
      const mirror = k % 2 === 1;
      if (!mirror) { zs = new Map(); us = new Map(); }
      ps.forEach((p, id) => {
        const m = p.proj || 0;
        if (!mirror) zs.set(id, gauss());
        const z = mirror ? -zs.get(id) : zs.get(id);
        if (SIM_GAMES) {
          const gi = gInfo.get(id);
          if (!gi) { draw[id] = 0; kOf[id] = 0; return; }
          if (!mirror) us.set(id, Array.from({ length: gi.g }, rnd));
          const u = us.get(id);
          let played = 0;
          for (let j = 0; j < gi.g; j++) if ((mirror ? 1 - u[j] : u[j]) < gi.a) played++;
          kOf[id] = played;
          draw[id] = played ? Math.max(-5, played * (gi.ppg + gi.sdAvg * z)) : 0;
          return;
        }
        let v = m <= 0 ? 0 : Math.max(-5, m + sigmaOf(p) * z);
        // On the injury report: he misses his next game with chance q. Pair the miss draw antithetically, and for a
        // 1-game week a missed game scores 0 cleanly (no Gaussian noise clipped at -5).
        const q = injuryRisk(p);
        if (q && m > 0) {
          if (!mirror) us.set(id, rnd());
          const missed = (mirror ? 1 - us.get(id) : us.get(id)) < q;
          if ((Number(p.games) || 0) <= 1) {
            const playMean = q < 0.999 ? m / (1 - q) : (p.expPpg || m);
            v = missed ? 0 : Math.max(-5, playMean + sigmaOf(p) * z);
          } else {
            const g = p.expPpg || m / Math.max(1, p.expGames || p.games || 1);
            v = Math.max(-5, v + (missed ? -(1 - q) * g : q * g));
          }
        }
        draw[id] = v;
      });
      const d = teamScore(B, draw) - teamScore(A, draw);
      sum += d; sq += d * d;
      wins += d > 0 ? 1 : d === 0 ? 0.5 : 0;
      let dCash = 0;
      if (SIM_GAMES) {
        // exact price change for the games he played and what he scored in them (0 games: no change)
        if (goal !== "points") cashSide.forEach((c) => { const g = kOf[c.id] || 0; dCash += c.side * (g && P ? P.projectPrice(c.p, draw[c.id] || 0, g) - c.p.price : 0); });
      } else cashSide.forEach((c) => { dCash += c.side * (c.base + c.slope * ((draw[c.id] || 0) - (c.m > 0 ? c.m : 0))); });
      const v = rawGoal(goal, d, dCash);
      gSum += v; gSq += v * v;
      gWins += v > 1e-9 ? 1 : v > -1e-9 ? 0.5 : 0;
    }
    const mean = sum / n, gMean = gSum / n;
    // p = chance on your goal; pPts = chance of more points (the same as p on "Most points")
    return { p: gWins / n, pPts: wins / n, mean, sd: Math.sqrt(Math.max(0, sq / n - mean * mean)),
      gMean, gSd: Math.sqrt(Math.max(0, gSq / n - gMean * gMean)) };
  }

  // Honesty corrections learned from replays of past advice (scripts/fit_advisor.py -> model/advisor_params.json):
  // shrink / cashShrink = how much of the predicted points / cash past advice really delivered;
  // temperature widens "chance it helps"
  let honesty = { shrink: 1, cashShrink: 1, temperature: 1 };
  fetch(`model/advisor_params.json?cb=${Date.now()}`).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (j && j.shrink > 0 && j.temperature > 0) { honesty = { cashShrink: 1, ...j }; advisor.key = ""; if (window.SCHOOPS) window.SCHOOPS.render(); }
  }).catch(() => {});
  function normInv(p) {
    let lo = -8, hi = 8;
    const q = Math.min(Math.max(p, 1e-6), 1 - 1e-6);
    for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (normCdf(mid) < q) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  const honestChance = (p, t = honesty.temperature || 1) => normCdf(normInv(p) / t);
  // This round's chance (simChance) gets a sharper temperature than the replay-fitted one. The replays (30 squads' top
  // pick, 450 suggestions) fitted 1.35; the advisor lab (27,600 questions on real Rounds 2-6 + 4,344 on rebuilt
  // 2024-25/2025-26 seasons, 3 Dec 2026) says 1.35 leaves this-round chances 3-5 pts timid ("said 76%, helped 81%"),
  // and 1.2 is the most honest without tipping any band overconfident by more than ~1 pt: this-round ECE 1.6 -> 1.2
  // (real), 7.0 -> 5.0 (past seasons). The 3-round chance stays on the replay temperature (it's already honest; no
  // wider/sharper setting helped both). Only the number shown changes: picks don't read it, and the "Holding looks
  // just as good" banner keeps its old trigger (pHold below). min(): never wider than what the replays fit.
  const ROUND_CHANCE_TEMP = 1.2;
  const roundChanceTemp = () => Math.min(honesty.temperature || 1, ROUND_CHANCE_TEMP);

  // Ranks on what trades really delivered: "balanced" weighs points and cash by how much of each past advice
  // actually earned (cash predictions ran ~2.4x high in Round 6, so cash-heavy trades were overrated)
  const goalValue = (dPts, dCash) => {
    const pts = dPts * (honesty.shrink || 1), cash = (dCash * (honesty.cashShrink || 1)) / CASH_PER_POINT;
    return advisor.goal === "points" ? pts : advisor.goal === "cash" ? cash : pts + cash;
  };

  // ---------- trade budget: trades and boosts left for the season ----------
  // SuperCoach NBA (owner, 1 Dec 2026): 23 rounds, up to 3 trades a round, a boost = 4 trades that round (5 a season;
  // an activated but unused boost comes back). With more trades left than you can ever use (rounds left x 3 + boosts),
  // trades are free: use them whenever they help. With fewer, each trade has to earn its place: a hurdle per trade
  // that grows with how tight the budget is (3 rounds left and 6 trades = very conservative).
  const SEASON_ROUNDS = 23, TRADES_PER_ROUND = 3;
  function tradeBudget(state) {
    const tl = state.tradeLab || {};
    const left = Number.isFinite(Number(tl.tradesLeft)) && tl.tradesLeft !== "" && tl.tradesLeft !== null ? Number(tl.tradesLeft) : null;
    const boosts = Number.isFinite(Number(tl.boostsLeft)) && tl.boostsLeft !== "" && tl.boostsLeft !== null ? Number(tl.boostsLeft) : 0;
    const w = window.SCHOOPS.tradeWindow ? window.SCHOOPS.tradeWindow() : null;
    const windows = Math.max(1, SEASON_ROUNDS - Number(state.round || 1) + (w && !w.open && !(w.openTeams > 0) ? 0 : 1));
    const capacity = windows * TRADES_PER_ROUND + Math.min(boosts, windows);
    if (left === null) return { set: false, windows, capacity, hurdle: 0, scarcity: 0 };
    const scarcity = left >= capacity ? 0 : Math.max(0, 1 - left / capacity);
    // In the advisor's own units (points, or points + $50K of price rise): about what a decent trade adds
    const hurdle = scarcity * (advisor.horizon === 3 ? 30 : 12);
    return { set: true, left, boosts, windows, capacity, scarcity, hurdle, perRound: left / windows };
  }
  const hurdleFor = (k) => tradeBudget(window.SCHOOPS.getState()).hurdle * k;

  // Same squad, same answer: the advisor scores many overlapping squads, so remember each one
  let metricsMemo = { key: "", map: new Map() };
  function memoMetrics(players, state) {
    const ctx = [state.projSource, state.round, state.computeGen || 0, JSON.stringify(state.court.lockedBenchIds || {})].join("|");
    if (metricsMemo.key !== ctx) metricsMemo = { key: ctx, map: new Map() };
    const k = players.map((p) => p.id).sort().join(",");
    let m = metricsMemo.map.get(k);
    if (!m) { m = evaluateSquadMetrics(players, state.court.lockedBenchIds); metricsMemo.map.set(k, m); }
    return m;
  }

  // The next two rounds, scored like this one: best 9 of 10 + captain x2 on each round's projected points
  // (h.r1 / h.r2), so a player who'd sit on the bench adds nothing. Before 1 Dec 2026 future rounds just added the
  // traded players' own points, so bench-for-bench swaps looked like big 3-round gains (Gemini audit).
  let aheadMemo = { key: "", map: new Map() };
  function aheadScore(players, state) {
    const ctx = [state.projSource, state.round, state.computeGen || 0, JSON.stringify(state.court.lockedBenchIds || {})].join("|");
    if (aheadMemo.key !== ctx) aheadMemo = { key: ctx, map: new Map() };
    const k = players.map((p) => p.id).sort().join(",");
    let v = aheadMemo.map.get(k);
    if (v === undefined) {
      v = 0;
      [["r1", "gamesNext"], ["r2", "gamesAfter"]].forEach(([r, g], k) => {
        const future = players.map((p) => { const h = horizon(p, state); return { ...p, proj: Math.round(h[r] || 0), games: p[g] ?? p.games }; });
        v += evaluateSquadMetrics(future, state.court.lockedBenchIds).optScore * AHEAD_W[k]; // weighted per round
      });
      aheadMemo.map.set(k, v);
    }
    return v;
  }

  // ---------- looking ahead: the next 3 rounds ----------
  // Points expected this round and the next two (per-game projection x games x injury availability).
  // Shared with the Market's Points mode: horizonOf() in index.html.
  const horizon = (p) => window.SCHOOPS.horizon(p);
  // Future rounds aren't solver-exact (lineups change), so count them a little below face value.
  // Lab switch (test 4, 4 Dec 2026): ?aheadw=W1,W2 weighs next round and the round after separately (projections fade
  // further out). Default = the shipped 0.85 for both.
  const AHEAD_W = (() => { const q = qs("aheadw"); const w = q ? q.split(",").map(Number) : []; return w.length === 2 && w.every((x) => x >= 0 && x <= 1.5) ? w : [0.85, 0.85]; })();
  const aheadPts = (h) => (h.r1 || 0) * AHEAD_W[0] + (h.r2 || 0) * AHEAD_W[1];

  // A player coming IN who's on the injury report (not Out: those are never suggested). NBA tags are about his NEXT
  // game, and this round's projection already counts the game he's likely to miss (Caleb Martin, doubtful: 12, not
  // ~50). On top of that he pays a small "headache tax" on what he's expected to bring over the horizon, points AND
  // price rise (a doubtful cash cow's rise is delayed too): doubtful 8%, questionable 4%, other day-to-day 3%,
  // probable 1%. A doubtful 12-point player sinks; a day-to-day star still ranks, flagged "Keep an eye on".
  // (Owner, 1 Dec: rank by value, don't ban. "Chance it helps" adds the missed-game risk in simChance.)
  // Questionable miss rate split by missed-game streak (7,462-decision official NBA study, matching projection_model.py)
  function questionableMiss(p) {
    const ms = p && p.missedStreak !== null && p.missedStreak !== undefined ? Number(p.missedStreak) : null;
    if (ms === null || Number.isNaN(ms)) return 0.45;
    if (ms <= 0) return 0.50;
    if (ms <= 4) return 0.37;
    return 0.26;
  }
  function injuryTag(p) {
    const st = String(p.injuryStatus || "").toLowerCase();
    const off = String(p.injuryOfficial || "").toLowerCase();
    // Official NBA 15-min report takes priority when present for his next game (aligned with projection_model.py)
    if (off === "available") return st ? { miss: 0.02, tax: 0 } : null;
    if (off === "probable") return { miss: 0.05, tax: 0.01 };
    if (off === "questionable") return { miss: questionableMiss(p), tax: 0.04 };
    if (off === "doubtful") return { miss: 0.98, tax: 0.08 };
    if (off === "out") return { miss: 1.0, tax: 0.08 };
    if (st.startsWith("out") || st.startsWith("susp")) return null;
    if (!st) return null;
    // Honors scraper's injury_note_status (aligned with projection_model.py: INJURY_MISS + DTD_MISS=0.62)
    if (p.injuryNote === "clear") return null;
    if (p.injuryNote === "probable") return { miss: 0.05, tax: 0.01 };
    if (p.injuryNote === "questionable") return { miss: questionableMiss(p), tax: 0.04 };
    if (p.injuryNote === "out") return { miss: 1.0, tax: 0.08 };
    if (p.injuryNote === "doubtful") return { miss: 0.98, tax: 0.08 };
    if (p.injuryNote === "left_game") return { miss: 0.62, tax: 0.05 };
    if (p.injuryNote === "past") return { miss: 0.62, tax: 0.04 };
    const d = `${st} ${String(p.injuryDetail || "").toLowerCase()}`;
    // Fallback text match for older snapshots without structured injury_note_status.
    // "Not expected to play" is checked before "expected to play".
    return /doubtful|not expected to play|won't play|will not play|ruled out/.test(d) ? { miss: 0.98, tax: 0.08 }
      : /questionable|game-time/.test(d) ? { miss: questionableMiss(p), tax: 0.04 }
      : /probable|expected to play/.test(d) ? { miss: 0.05, tax: 0.01 } : { miss: 0.62, tax: 0.04 };
  }
  const injuryRisk = (p) => (injuryTag(p) ? injuryTag(p).miss : 0);
  function riskCost(p, state) {
    const t = injuryTag(p);
    if (!t) return 0;
    // The tag is about his NEXT game, so the headache tax is on this round's points and price rise only (it used to
    // run over all 3 rounds: Gemini audit)
    return goalValue(t.tax * Math.max(0, p.proj || 0), t.tax * Math.max(0, pc(p) || 0));
  }
  // SuperCoach's rolling lockout (owner, 5 Dec 2026): once a team has tipped off this round, its players can't be
  // traded out OR in until the round ends. Before the round's first game nobody is locked, so this changes nothing then.
  // Once EVERY team has tipped off (no trades possible until the round ends), the advice is for the next round's
  // window, as before, so the lock doesn't apply (5 Dec: Round 7, two weeks long, showed no advice at all).
  const lockWin = { w: null, at: 0 };
  const lockedNow = (p) => {
    const S = window.SCHOOPS;
    if (S.getState().isHistorical || !S.roundLock) return false;
    const now = Date.now();
    if (!lockWin.at || now - lockWin.at > 5000) { lockWin.w = S.tradeWindow ? S.tradeWindow() : null; lockWin.at = now; }
    const w = lockWin.w;
    if (w && !w.open && !w.openTeams) return false;
    return !!S.roundLock.isLocked(p);
  };
  function bestSingles(state, squad, bank, used, limit = 60) {
    const base = memoMetrics(squad, state);
    const pool = Object.values(state.computedById).filter((p) => !p.inSquad && !used.has(p.id) && !p.isInactive
      && !p.isLikelyDnp && !p.isFringeDnp && p.games > 0 && !isOut(p) && !lockedNow(p) && !squad.some((s) => s.id === p.id));
    const pairs = [];
    const ahead = advisor.horizon === 3;
    const legal = legalityChecker(squad);
    squad.forEach((o) => {
      if (used.has(o.id) || lockedNow(o)) return;
      if (advisor.focusOut && o.id !== advisor.focusOut && !used.size) return;
      const ho = horizon(o, state);
      pool.forEach((i) => {
        if (i.price > bank + o.price || !legal([o], [i])) return;
        if (advisor.focusIn && i.id !== advisor.focusIn && !used.size) return;
        const hi = horizon(i, state);
        const pts = (i.proj - o.proj) + (ahead ? aheadPts(hi) - aheadPts(ho) : 0);
        const cash = (pc(i) - pc(o)) + (ahead ? cA(hi) - cA(ho) : 0);
        pairs.push({ o, i, proxy: goalValue(pts, cash) - riskCost(i, state) + riskCost(o, state) });
      });
    });
    pairs.sort((a, b) => b.proxy - a.proxy);
    return pairs.slice(0, limit).map(({ o, i }) => {
      const sim = squad.filter((p) => p.id !== o.id).concat([i]);
      const m = memoMetrics(sim, state);
      const dPts = m.optScore - base.optScore;
      const dCash = m.cashGen - base.cashGen;
      const hi = horizon(i, state), ho = horizon(o, state);
      const dAhead = advisor.horizon === 3 ? Math.round(aheadScore(sim, state) - aheadScore(squad, state)) : 0;
      const dCashAhead = Math.round((cA(hi) - cA(ho)) / 10000) * 10000;
      const dPts3 = dPts + dAhead, dCash3 = dCash + dCashAhead;
      const sd = Math.hypot(sigmaOf(i), sigmaOf(o));
      const useAhead = advisor.horizon === 3;
      return { trades: [{ o, i }], dPts, dCash, dPts3, dCash3, sd, sd3: sd * 1.7, bankAfter: bank + o.price - i.price,
        value: (useAhead ? goalValue(dPts3, dCash3) : goalValue(dPts, dCash)) - riskCost(i, state) + riskCost(o, state) - hurdleFor(1) };
    }).sort((a, b) => b.value - a.value);
  }

  // Exact score of a whole set of trades at once (lineup solver on the final squad), for combinations that
  // only make sense together
  function evalCombo(state, squad, trades, bank) {
    const base = memoMetrics(squad, state);
    const outIds = new Set(trades.map((t) => t.o.id));
    const m = memoMetrics(squad.filter((p) => !outIds.has(p.id)).concat(trades.map((t) => t.i)), state);
    const dPts = m.optScore - base.optScore, dCash = m.cashGen - base.cashGen;
    const after = squad.filter((p) => !outIds.has(p.id)).concat(trades.map((t) => t.i));
    const ahead = advisor.horizon === 3 ? (aheadScore(after, state) - aheadScore(squad, state)) : 0;
    let cashAhead = 0, var2 = 0;
    trades.forEach(({ o, i }) => {
      const hi = horizon(i, state), ho = horizon(o, state);
      cashAhead += cA(hi) - cA(ho);
      var2 += sigmaOf(i) ** 2 + sigmaOf(o) ** 2;
    });
    const dPts3 = dPts + Math.round(ahead), dCash3 = dCash + Math.round(cashAhead / 10000) * 10000;
    const sd = Math.sqrt(var2);
    return { trades, dPts, dCash, dPts3, dCash3, sd, sd3: sd * 1.7, bankAfter: bank + trades.reduce((t, x) => t + x.o.price - x.i.price, 0),
      value: (advisor.horizon === 3 ? goalValue(dPts3, dCash3) : goalValue(dPts, dCash)) - trades.reduce((t, x) => t + riskCost(x.i, state) - riskCost(x.o, state), 0) - hurdleFor(trades.length) };
  }

  // Deals that only work together: a premium you can't afford with a straight swap, paid for by a second trade
  // that frees the money (a player out for a cheaper one, ideally a cash cow). Building trades one at a time
  // never finds these (owner, 30 Nov: "downgrade to afford Cooper Flagg"). Positions must still match per trade.
  function fundedPairs(state, squad, bank) {
    const ahead = advisor.horizon === 3;
    const pool = Object.values(state.computedById).filter((p) => !p.inSquad && !p.isInactive && !p.isLikelyDnp && !p.isFringeDnp
      && p.games > 0 && !isOut(p) && !lockedNow(p) && !squad.some((s) => s.id === p.id));
    const S = new Map();
    pool.concat(squad).forEach((p) => {
      const h = horizon(p, state);
      S.set(p.id, { pts: (p.proj || 0) + (ahead ? aheadPts(h) : 0), cash: (pc(p) || 0) + (ahead ? cA(h) : 0) });
    });
    const val = (p) => goalValue(S.get(p.id).pts, S.get(p.id).cash);
    const proxy = (o, i) => goalValue(S.get(i.id).pts - S.get(o.id).pts, S.get(i.id).cash - S.get(o.id).cash) - riskCost(i, state) + riskCost(o, state);
    // "Find who to sell" on a Hot buy (focusIn): how to afford HIM; "Find replacements" (focusOut): fund from that sale
    const targetScore = (p) => advisor.goal === "cash" ? S.get(p.id).cash : (advisor.goal === "balanced" ? val(p) : S.get(p.id).pts);
    const premiums = advisor.focusIn ? pool.filter((p) => p.id === advisor.focusIn) : [...pool].sort((a, b) => targetScore(b) - targetScore(a)).slice(0, 15);
    // Every candidate downgrade, best first (not just the top 150: in "Most points" mode those are nearly all
    // mid-pricers and premiums, so the cheap players that free the money were never tried)
    const cheap = [...pool].sort((a, b) => val(b) - val(a));
    const legal = legalityChecker(squad);
    const cands = [];
    premiums.forEach((P) => {
      squad.forEach((O) => {
        if (lockedNow(O)) return;
        const gap = P.price - O.price - bank;
        if (gap <= 0 || gap > 20e6) return; // affordable straight up (the normal search has it), or out of reach
        squad.forEach((O2) => {
          if (O2.id === O.id || lockedNow(O2)) return;
          // "Find replacements" for a player: he can be the one sold for the premium OR the one downgraded
          if (advisor.focusOut && O.id !== advisor.focusOut && O2.id !== advisor.focusOut) return;
          let n = 0;
          for (const C of cheap) {
            if (C.id === P.id || C.price > O2.price - gap) continue;
            // legality BEFORE counting, so two unusable picks can't end the search early
            if (!legal([O, O2], [P, C])) continue;
            // Downgrade first, then the upgrade it pays for: the order SuperCoach's trade screen needs (owner, 2 Dec)
            cands.push({ trades: [{ o: O2, i: C }, { o: O, i: P }], proxy: proxy(O, P) + proxy(O2, C) });
            if (++n >= 2) break;
          }
        });
      });
    });
    cands.sort((a, b) => b.proxy - a.proxy);
    const out = [];
    const seen = new Set();
    for (const c of cands.slice(0, 40)) {
      const key = `${c.trades.map((t) => t.o.id).sort()}>${c.trades.map((t) => t.i.id).sort()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const r = evalCombo(state, squad, c.trades, bank);
      if (r.bankAfter < 0 || r.value <= 0) continue;
      r.funded = { premium: c.trades[1].i, out: c.trades[0].o, cheap: c.trades[0].i };
      out.push(r);
    }
    return out.sort((a, b) => b.value - a.value).slice(0, 6);
  }

  async function runAdvisor(state, squad) {
    const bank = Math.round((Number(state.tradeLab.bankM) || 0) * 1e6);
    const singles = bestSingles(state, squad, bank, new Set(), advisor.n >= 3 ? 36 : 60);
    let results;
    if (advisor.n === 1) {
      // Variety: at most two ideas per player going out, so one obvious sell doesn't fill the list.
      // Never suggest negative-value trades in the general list (focused player lookups still show the best option).
      const perOut = {};
      const focused = !!(advisor.focusOut || advisor.focusIn);
      results = singles.filter((r) => focused ? !(tradeBudget(state).hurdle > 0 && r.value <= 0) : r.value > 0).filter((r) => {
        const id = r.trades[0].o.id;
        perOut[id] = (perOut[id] || 0) + 1;
        return focused || perOut[id] <= 2;
      }).slice(0, 10);
    } else {
      // 2-4 trades: start from each of the best positive singles, then keep adding the best follow-up
      // with the updated squad and bank (each step scored with the exact lineup solver)
      const starts = singles.filter((r) => r.value > 0).slice(0, advisor.n >= 3 ? 5 : 8);
      const follow = advisor.n >= 3 ? 8 : 12;
      const seen = new Set();
      results = [];
      for (const first of starts) {
        await new Promise((r) => setTimeout(r, 0)); // keep the page responsive between chains
        let combo = first;
        let squadNow = squad.filter((p) => p.id !== first.trades[0].o.id).concat([first.trades[0].i]);
        const used = new Set([first.trades[0].o.id, first.trades[0].i.id]);
        for (let k = 1; k < advisor.n; k++) {
          const next = bestSingles(state, squadNow, combo.bankAfter, used, follow)[0];
          if (!next || next.value <= 0) break;
          const t = next.trades[0];
          combo = {
            trades: combo.trades.concat([t]),
            dPts: combo.dPts + next.dPts, dCash: combo.dCash + next.dCash,
            dPts3: combo.dPts3 + next.dPts3, dCash3: combo.dCash3 + next.dCash3,
            sd: Math.hypot(combo.sd, next.sd), sd3: Math.hypot(combo.sd3, next.sd3), bankAfter: next.bankAfter, value: combo.value + next.value
          };
          squadNow = squadNow.filter((p) => p.id !== t.o.id).concat([t.i]);
          used.add(t.o.id); used.add(t.i.id);
        }
        // Same players out and in = the same move, however they're paired (owner, 30 Nov: options 1 and 2 were
        // Boozer->Carter + Hendricks->Bassey and Boozer->Bassey + Hendricks->Carter)
        const key = `${combo.trades.map(({ o }) => o.id).sort().join(",")}>${combo.trades.map(({ i }) => i.id).sort().join(",")}`;
        if (!seen.has(key)) { seen.add(key); results.push(combo); }
      }
      // Bank-funded deals (premium + the downgrade that pays for it), topped up to n trades with the best follow-ups
      // (window.__schoopsNoFunded: switched off, only for scripts/advisor_backtest.mjs comparisons)
      if (!window.__schoopsNoFunded) {
        await new Promise((r) => setTimeout(r, 0));
        for (const f of fundedPairs(state, squad, bank)) {
          let combo = f;
          let squadNow = squad.filter((p) => !f.trades.some((t) => t.o.id === p.id)).concat(f.trades.map((t) => t.i));
          const used = new Set(f.trades.flatMap((t) => [t.o.id, t.i.id]));
          for (let k = 2; k < advisor.n; k++) {
            const next = bestSingles(state, squadNow, combo.bankAfter, used, follow)[0];
            if (!next || next.value <= 0) break;
            const t = next.trades[0];
            const ext = evalCombo(state, squad, combo.trades.concat([t]), bank);
            if (ext.value <= combo.value) break;
            ext.funded = f.funded;
            combo = ext;
            squadNow = squadNow.filter((p) => p.id !== t.o.id).concat([t.i]);
            used.add(t.o.id); used.add(t.i.id);
          }
          const key = `${combo.trades.map(({ o }) => o.id).sort().join(",")}>${combo.trades.map(({ i }) => i.id).sort().join(",")}`;
          if (!seen.has(key)) { seen.add(key); results.push(combo); }
        }
      }
      results.sort((a, b) => b.value - a.value);
      results = results.slice(0, 8);
    }
    results.forEach((r) => {
      const after = squad.filter((p) => !r.trades.some((t) => t.o.id === p.id)).concat(r.trades.map((t) => t.i));
      // Exact-formula cash delta (display: matches Market, My Squad and Your plan; and the chance below). Ranking
      // still used pc().
      const dCashExactRaw = r.trades.reduce((t, { o, i }) => t + exactPc(i) - exactPc(o), 0);
      const dCash3ExactRaw = dCashExactRaw + Math.round(r.trades.reduce((t, { o, i }) => {
        const hi = horizon(i, state), ho = horizon(o, state);
        return t + ((hi.cashAheadExact ?? hi.cashAhead) - (ho.cashAheadExact ?? ho.cashAhead));
      }, 0) / 10000) * 10000;
      const goal = advisor.goal;
      // A point of score moves the goal by this much (cash: a point is ~$15.8K of price = 0.32 goal pts)
      const perPt = goal === "points" ? 1 : (goal === "cash" ? 0 : 1) + (window.SchoopsPricing ? (window.SchoopsPricing.BASE_MAGIC / window.SchoopsPricing.SMOOTHING_GAMES) * window.SchoopsPricing.BASE_SCALE : 15758) / CASH_PER_POINT;
      const sim = simChance(squad, after, state, 400, goal);
      // this round, on your goal
      r.p1 = sim ? sim.p : normCdf(rawGoal(goal, r.dPts, dCashExactRaw) / Math.max(1e-6, r.sd * perPt));
      r.p1Pts = sim ? sim.pPts : normCdf(r.dPts / r.sd);
      r.sdTeam = sim ? Math.max(1, sim.sd) : r.sd;
      // Spread of the goal itself (goal points: cash goal = price rise / $50K), for the tooltip's "typical swing"
      r.sdGoal = sim ? sim.gSd : r.sd * perPt;
      r.dCashExactRaw = dCashExactRaw;
      if (advisor.horizon === 3) {
        // the next two rounds: player-specific cash slope so floor/frozen players don't inherit global $15.8K/pt variance
        const ahead = rawGoal(goal, r.dPts3 - r.dPts, dCash3ExactRaw - dCashExactRaw);
        const now = sim ? sim.gMean : rawGoal(goal, r.dPts, dCashExactRaw);
        const sdNow = sim ? Math.max(0.05, sim.gSd) : r.sd * perPt;
        const tradeVar = r.trades.reduce((sum, { o, i }) => {
          const wOf = (p) => goal === "points" ? 1 : (goal === "cash" ? 0 : 1) + cashSlope(p) / CASH_PER_POINT;
          const so = sigmaOf(o) * wOf(o), si = sigmaOf(i) * wOf(i);
          return sum + so * so + si * si;
        }, 0);
        const sdAhead = Math.sqrt(Math.max(1e-6, tradeVar)) * 1.6;
        r.pBetter = normCdf((now + ahead) / Math.max(1e-6, Math.hypot(sdNow, sdAhead)));
      } else r.pBetter = r.p1;
      // Apply what replays of past advice taught us (raw numbers kept for the tooltip).
      r.p1Raw = r.p1; r.pBetterRaw = r.pBetter; r.dPtsRaw = r.dPts; r.dPts3Raw = r.dPts3; r.dCashRaw = r.dCash;
      r.pHold = honestChance(r.pBetter); // the banner's trigger, unchanged by the this-round calibration
      r.p1 = honestChance(r.p1, roundChanceTemp());
      r.pBetter = advisor.horizon === 3 ? honestChance(r.pBetter) : r.p1;
      r.dPts = Math.round(r.dPts * honesty.shrink);
      r.dPts3 = Math.round(r.dPts3 * honesty.shrink);
      r.dCash = Math.round(r.dCash * honesty.cashShrink);
      r.dCash3 = Math.round(r.dCash3 * honesty.cashShrink);
      r.dCashDisp = Math.round(dCashExactRaw * honesty.cashShrink);
      r.dCash3Disp = Math.round(dCash3ExactRaw * honesty.cashShrink);
    });
    return results;
  }

  // Used by scripts/advisor_backtest.mjs: run the advisor on the current squad with given settings and return
  // plain suggestions, so its advice can be replayed on old data and scored against what really happened.
  window.SchoopsAdvisor = {
    // planner.js: "Add these to my plan"
    addSwaps(swaps) { addSwapsToPlan(swaps); window.SCHOOPS.getState().tradeLab.view = "trades"; save(); },
    toggleSwaps(swaps) { toggleSwaps(swaps); }, // edge.js "Beat my opponent" cards
    focusOut(id) {
      const state = window.SCHOOPS.getState();
      ensureTradeState(state);
      advisor.focusOut = id ? String(id) : null;
      advisor.focusIn = null;
      advisor.key = "";
      advisor.results = null;
      state.tradeLab.view = "trades";
      save();
      window.SCHOOPS.setActiveNav("tradelab");
      renderTradeLab();
    },
    async run({ n = 1, goal = "balanced", horizon = 3 } = {}) {
      const state = window.SCHOOPS.getState();
      ensureTradeState(state);
      const squad = window.SCHOOPS.getSquadPlayers();
      const saved = { n: advisor.n, goal: advisor.goal, horizon: advisor.horizon, focusOut: advisor.focusOut, focusIn: advisor.focusIn };
      Object.assign(advisor, { n, goal, horizon, focusOut: null, focusIn: null });
      try {
        const res = await runAdvisor(state, squad);
        return res.map((r) => ({
          trades: r.trades.map(({ o, i }) => ({ outId: o.id, inId: i.id, out: o.name, in: i.name })),
          dPts: r.dPts, dCash: r.dCash, dPts3: r.dPts3, dCash3: r.dCash3, dCashDisp: r.dCashDisp, dCash3Disp: r.dCash3Disp, value: r.value, pBetter: r.pBetter, p1: r.p1,
          // before the honesty corrections (what scripts/fit_advisor.py learns from)
          dPtsRaw: r.dPtsRaw, p1Raw: r.p1Raw, dCashRaw: r.dCashRaw,
          p1Pts: r.p1Pts, // chance of more points this round (p1 / pBetter are on the chosen goal)
          hold: holdAdvice(r) // the "Holding looks just as good" banner
        }));
      } finally {
        Object.assign(advisor, saved);
      }
    }
  };

  // Put suggested swaps into the plan you're working on (replacing a swap for the same player going out)
  // Add these swaps to the current plan, or take them out again if they're all already in it
  function toggleSwaps(swaps) {
    const state = window.SCHOOPS.getState();
    ensureTradeState(state);
    const plan = state.tradeLab.plans.find((p) => p.id === state.tradeLab.activePlanId) || state.tradeLab.plans[0];
    const allIn = swaps.every(({ outId, inId }) => plan.trades.some((t) => t.outId === outId && t.inId === inId));
    if (!allIn) { addSwapsToPlan(swaps); return; }
    plan.trades = plan.trades.filter((t) => !swaps.some((x) => x.outId === t.outId && x.inId === t.inId));
    if (!plan.trades.length) plan.trades.push({ outId: "", inId: "" });
    advisor.flash = `Removed from ${plan.name}.`;
    clearTimeout(advisor.flashTimer);
    advisor.flashTimer = setTimeout(() => { advisor.flash = ""; renderTradeLab(); }, 2500);
    save();
  }

  function addSwapsToPlan(swaps) {
    const state = window.SCHOOPS.getState();
    ensureTradeState(state);
    const plan = state.tradeLab.plans.find((p) => p.id === state.tradeLab.activePlanId) || state.tradeLab.plans[0];
    let added = 0, full = false;
    swaps.forEach(({ outId, inId }) => {
      if (plan.trades.some((t) => t.outId === outId && t.inId === inId)) return;
      if (plan.trades.some((t) => t.inId === inId)) return;
      const same = plan.trades.find((t) => t.outId === outId);
      const empty = plan.trades.find((t) => !t.outId && !t.inId);
      if (same) { same.inId = inId; added++; }
      else if (empty) { empty.outId = outId; empty.inId = inId; added++; }
      else if (plan.trades.length < MAX_TRADES) { plan.trades.push({ outId, inId }); added++; }
      else full = true;
    });
    advisor.flash = full
      ? `${plan.name} already has ${MAX_TRADES} trades. Remove one to add more.`
      : added ? `Added ${added} swap${added === 1 ? "" : "s"} to ${plan.name}.` : `Already in ${plan.name}.`;
    clearTimeout(advisor.flashTimer);
    advisor.flashTimer = setTimeout(() => { advisor.flash = ""; renderTradeLab(); }, 3500);
    save();
  }

  function advisorKey(state, squad) {
    return [state.projSource, state.tradeLab.bankM, state.tradeLab.tradesLeft, state.tradeLab.boostsLeft, squad.map((p) => p.id).sort().join(","), advisor.goal, advisor.n, advisor.horizon, advisor.focusOut, advisor.focusIn, state.round, state.computeGen || 0, JSON.stringify((state.court && state.court.lockedBenchIds) || {})].join("|");
  }

  // Trades and boosts left (typed in by the user, remembered): tells the advisor how picky to be
  function renderBudget(state, compact) {
    const { escapeHtml } = window.SCHOOPS;
    const b = tradeBudget(state);
    const tl = state.tradeLab || {};
    const note = !b.set ? "Add your trades left so the advice fits your season"
      : b.scarcity === 0 ? `Plenty: up to ${b.capacity} usable in ${b.windows} rounds. Use them when they help.`
      : `Tight: ${b.left} for ${b.windows} rounds (${b.perRound.toFixed(1)} a round). A trade has to add about ${Math.round(b.hurdle)} pts${advisor.goal === "points" ? "" : ` (or ${window.SCHOOPS.formatMoney(Math.round(b.hurdle * 50) * 1000).replace("+", "")} of price rise)`} to be worth using.`;
    const needBoost = advisor.n === 4 ? `<span class="ta-bud-warn">4 trades needs a boost${b.set && !b.boosts ? " (none left)" : ""}</span>` : "";
    const tip = `<div class="tip-h">Your trade budget</div><div class="tip-dim">SuperCoach NBA: 23 rounds, up to 3 trades a round, or 4 with a boost. ${b.windows} trade windows left including this one. When you have more trades than you can use, the advisor suggests every trade that helps; when trades are tight, each one has to beat a bar that rises the tighter it gets.</div>`;
    if (compact) {
      // Plenty = nothing to say (it's in the hover); tight / not set = one short line
      const short = !b.set ? "Add trades left so the advice fits your season." : b.scarcity === 0 ? "" : note;
      return { fields: `<label data-tip="${escapeHtml(tip + `<div class="tip-dim" style="margin-top:6px">${escapeHtml(note)}</div>`)}">Trades left <input type="number" min="0" max="99" inputmode="numeric" id="taTradesLeft" value="${tl.tradesLeft ?? ""}" placeholder="?" aria-label="Trades left this season" /></label>
        <label>Boosts <input type="number" min="0" max="5" inputmode="numeric" id="taBoostsLeft" value="${tl.boostsLeft ?? ""}" placeholder="?" aria-label="Boosts left this season" /></label>`,
        note: short || needBoost ? `<div class="ta-mnote ${b.scarcity > 0 ? "tight" : ""}">${escapeHtml(short)}${needBoost}</div>` : "" };
    }
    return `<div class="ta-bud" data-tip="${escapeHtml(tip)}">
      <label>Trades left <input type="number" min="0" max="99" inputmode="numeric" id="taTradesLeft" value="${tl.tradesLeft ?? ""}" placeholder="?" aria-label="Trades left this season" /></label>
      <label>Boosts <input type="number" min="0" max="5" inputmode="numeric" id="taBoostsLeft" value="${tl.boostsLeft ?? ""}" placeholder="?" aria-label="Boosts left this season" /></label>
      <span class="ta-bud-note ${b.scarcity > 0 ? "tight" : ""}">${escapeHtml(note)}</span>${needBoost}
    </div>`;
  }

  // Trade window banner: open (counting down to lockout) or closed (when it reopens)
  function renderLockout() {
    const S = window.SCHOOPS;
    if (!S.tradeWindow) return "";
    const w = S.tradeWindow();
    if (!w.lockMs) return "";
    const when = (ms) => new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    if (w.open) {
      return `<div class="tl-lock open" role="status">
        <span class="tl-lock-pill">Trades open</span>
        <span class="tl-lock-txt">Round ${w.round} locks in <strong class="mono" data-countdown="${w.lockMs}">${S.formatCountdown(w.lockMs)}</strong> <span class="dim-text"> ${when(w.lockMs)}</span></span>
      </div>`;
    }
    if (w.openTeams > 0) {
      const tm = w.openTeams === 1 ? "team" : "teams";
      return `<div class="tl-lock open" role="status">
        <span class="tl-lock-pill">Trades open for ${w.openTeams} ${tm}</span>
        <span class="tl-lock-txt">Round ${w.liveRound} has started. Players on teams that have played are locked; ${w.openTeams === 1 ? "the 1 team" : `the ${w.openTeams} teams`} still to play can be traded until their first tip-off (next in <strong class="mono" data-countdown="${w.nextTipMs}">${S.formatCountdown(w.nextTipMs)}</strong>).</span>
      </div>`;
    }
    return `<div class="tl-lock" role="status">
      <span class="tl-lock-pill">Trades closed</span>
      <span class="tl-lock-txt">Trading reopens after this round ends${w.roundEndMs ? ` (around ${when(w.roundEndMs)})` : ""}. Round ${w.round} locks in <strong class="mono" data-countdown="${w.lockMs}">${S.formatCountdown(w.lockMs)}</strong> <span class="dim-text"> ${when(w.lockMs)}</span></span>
    </div>`;
  }

  // Starts the advisor (in the background) whenever its inputs change
  function ensureAdvisor(state, squad) {
    const key = advisorKey(state, squad);
    if (advisor.key === key || advisor.busy) return;
    advisor.busy = true;
    advisor.key = key;
    advisor.open.clear();
    setTimeout(async () => {
      let res;
      try { res = await runAdvisor(window.SCHOOPS.getState(), window.SCHOOPS.getSquadPlayers()); }
      catch (err) { res = []; console.error("Trade advisor:", err); }
      advisor.busy = false;
      // Settings changed while we were working: run again for the new ones
      const nowKey = advisorKey(window.SCHOOPS.getState(), window.SCHOOPS.getSquadPlayers());
      if (nowKey === key) advisor.results = res;
      else advisor.key = "";
      renderTradeLab();
    }, 30);
  }

  const confOf = (p) => (p >= 0.75 ? ["strong", "Strong"] : p >= 0.6 ? ["lean", "Lean"] : p >= 0.45 ? ["flip", "Coin flip"] : ["flip", "Unlikely"]);

  // How to make a trade legal on SuperCoach's trade screen when the player coming in doesn't fit the empty slot:
  // which dual-position players to press S on, in order (court.js planSwings, from your My Squad board).
  function swingNoteHtml(trades, state) {
    const S = window.SCHOOPS_SOLVER;
    if (!S || !S.planSwings || !trades.length) return "";
    const { escapeHtml } = window.SCHOOPS;
    const steps = S.planSwings((state.court && state.court.slots) || {}, window.SCHOOPS.getSquadPlayers(), trades);
    if (!steps) return "";
    return steps.filter((st) => st.moves.length).map((st) => {
      const chain = st.moves.map((m, k) => `${k ? "then " : ""}<b>${escapeHtml(m.name)}</b> (${escapeHtml(m.from)} → ${escapeHtml(m.to)})`).join(", ");
      const opens = st.moves[st.moves.length - 1].from;
      const tip = `<div class="tip-h">Making room on SuperCoach</div><div class="tip-dim">With ${trades.length > 1 ? "all your trades" : escapeHtml(st.o.name)} out, press S on each player in order: he slides into the empty spot and leaves his own (${escapeHtml(opens)}) for ${escapeHtml(st.i.name)}. Worked out from your My Squad board: set it up like your SuperCoach field (who sits in which spot) and these steps match exactly. If it's set differently, slide whichever dual-position player frees that spot.</div>`;
      return `<div class="ta-swing" data-tip="${escapeHtml(tip)}">For ${escapeHtml(st.i.name)}: press S on ${chain}</div>`;
    }).join("");
  }

  // Suggestions: a scannable list on computers, cards on phones (same markup, CSS decides)
  // "Holding looks just as good": for points / balanced, the best trade's chance of scoring more is under 60%. For the
  // cash goal that chance (about points) said "hold" on 56% of cash advice that then made money 95% of the time
  // (advisor lab, Rounds 2-6, 1 Dec 2026), so cash advice holds only when it adds under $50K.
  function holdAdvice(r) {
    if (advisor.goal === "cash") return (advisor.horizon === 3 ? r.dCash3 : r.dCash) < 50000;
    // On the chance before the this-round calibration (3 Dec 2026), so the banner shows for exactly the same trades
    return (r.pHold ?? r.pBetter) < 0.6;
  }

  // "Chance it helps" tooltip, in the units of the goal it's about (2 Dec 2026: Most cash showed points, e.g. "-64 pts"
  // under "96% chance it helps", which read as a contradiction). Points: points. Cash: expected price rise + cash
  // swing. Balanced: both, swing in goal points ($50K = 1 pt). Expected numbers are this round's, after the honesty
  // corrections; "if every projection were right" is the raw solver / exact-formula number.
  function chanceTip(r, label, pct) {
    const { formatMoney } = window.SCHOOPS;
    const goal = advisor.goal;
    const sgn = (v) => (v > 0 ? "+" : "");
    const cls = (v) => (v >= 0 ? "tip-pos" : "tip-neg");
    const row = (k, v, c = "") => `<div class="tip-row"><span>${k}</span><b${c ? ` class="${c}"` : ""}>${v}</b></div>`;
    const cash = r.dCashDisp ?? r.dCash ?? 0, cashRaw = r.dCashExactRaw;
    const showRaw = (goal !== "cash" && honesty.shrink < 1 && r.dPtsRaw !== undefined) || (goal !== "points" && (honesty.cashShrink || 1) !== 1 && cashRaw !== undefined);
    let rows = "", raw = "";
    if (goal !== "cash") rows += row("Expected gain this round", `${sgn(r.dPts)}${r.dPts} pts`, cls(r.dPts));
    if (goal !== "points") rows += row("Expected price rise", formatMoney(cash), cls(cash));
    if (showRaw) {
      const parts = [];
      if (goal !== "cash" && r.dPtsRaw !== undefined) parts.push(`${sgn(r.dPtsRaw)}${r.dPtsRaw} pts`);
      if (goal !== "points" && cashRaw !== undefined) parts.push(formatMoney(Math.round(cashRaw)));
      raw = `<div class="tip-dim">If every projection were right: ${parts.join(" ")}</div>`;
    }
    // Batch 3A (owner, 2 Dec): no ± "typical swing" row: the % already says how sure it is
    rows += raw;
    const helps = goal === "points" ? "more points" : goal === "cash" ? "more price rise" : "more points + price rise ($50K = 1 pt)";
    return `<div class="tip-h">${label}: ${pct}% chance it helps</div>${rows}<div class="tip-dim" style="margin-top:4px">${advisor.horizon === 3 ? "Over this round and the next two." : "This round."} Helps = ${helps} than keeping your team. From simulating your whole team hundreds of times (every player's likely range, best 9 + captain each time), so lineup and captain swings count. Strong is 75%+, Lean 60%+.</div>`;
  }

  function renderSuggestions(state, plan) {
    const { escapeHtml, formatMoney, renderAvatar } = window.SCHOOPS;
    const money = (v) => `$${(v / 1e6).toFixed(2)}M`;
    const inPlan = (o, i) => plan.trades.some((t) => t.outId === o.id && t.inId === i.id);
    if (!advisor.results) return `<div class="ta-empty">Checking every trade for your squad…</div>`;
    if (!advisor.results.length) return `<div class="ta-empty">No affordable trades improve your squad on this goal. Try another goal, or add bank.</div>`;
    // Hold: when even the best idea isn't clearly better than keeping your team, say so (the trade is still listed)
    const best = advisor.results[0];
    const hold = best && holdAdvice(best) ? `<div class="ta-hold" role="status"><b>Holding looks just as good.</b> ${advisor.goal === "cash"
      ? `No trade makes much money${advisor.horizon === 3 ? " over the next 3 rounds" : " this round"}: the best idea below adds about ${money(Math.max(0, advisor.horizon === 3 ? (best.dCash3Disp ?? best.dCash3) : (best.dCashDisp ?? best.dCash)))}.`
      : `No trade clearly beats keeping your team${advisor.horizon === 3 ? " over the next 3 rounds" : " this round"}: the best idea below has a ${Math.round((best.pHold ?? best.pBetter) * 100)}% chance of helping.`} Saving the trade is a fine choice.</div>` : "";
    // Diversified top 4 (Batch 3A): #1 is always the advisor's #1. Later cards skip a player you'd already be selling
    // in a card above; those trades become "Also good for X: → Y" buttons on that card. Display only: the ranking
    // (and the lab's test of it) is untouched. "Show more" and a focused player list keep the plain ranked order.
    const plain = advisor.showAll || advisor.focusOut || advisor.focusIn;
    let picks;
    if (plain) picks = advisor.results.map((r, idx) => ({ r, idx, alts: [] }));
    else {
      picks = [];
      const soldBy = new Map(); // out id -> card that sells him
      advisor.results.forEach((r, idx) => {
        if (picks.length >= TOP_IDEAS && idx > 40) return;
        const outs = r.trades.map(({ o }) => o.id);
        const home = idx ? outs.map((id) => soldBy.get(id)).find(Boolean) : null;
        if (home) {
          if (r.trades.length === 1 && home.r.trades.length === 1 && home.alts.length < 2) home.alts.push({ r, idx });
          return;
        }
        if (picks.length >= TOP_IDEAS) return;
        const card = { r, idx, alts: [] };
        picks.push(card);
        outs.forEach((id) => soldBy.set(id, card));
      });
    }
    const shown = advisor.showAll || plain ? picks.slice(0, advisor.showAll ? picks.length : TOP_IDEAS) : picks;
    const more = advisor.results.length - shown.length - shown.reduce((s, c) => s + c.alts.length, 0);
    const goalVal = (r) => {
      const three = advisor.horizon === 3;
      const P = three ? r.dPts3 : r.dPts, C = three ? (r.dCash3Disp ?? r.dCash3) : (r.dCashDisp ?? r.dCash);
      return advisor.goal === "cash" ? formatMoney(C) : `${P > 0 ? "+" : ""}${P} pts`;
    };
    const altsHtml = (card) => {
      if (!card.alts.length) return "";
      const o = card.r.trades[0].o;
      return `<div class="ta-alts"><span class="ta-alts-l">Also good for ${escapeHtml(surnameOf(o.name))}:</span>${card.alts.map(({ r: a, idx: ai }) => {
        const i = a.trades[0].i;
        const done = inPlan(a.trades[0].o, i);
        return `<button type="button" class="ta-alt ${done ? "done" : ""}" data-adv-addall="${ai}" title="${done ? "In your plan. Click to take it out." : `Add ${escapeHtml(o.name)} → ${escapeHtml(i.name)} to ${escapeHtml(plan.name)}`}">→ ${escapeHtml(i.name)} <span class="ta-alt-v">${done ? "✓" : goalVal(a)}</span></button>`;
      }).join("")}</div>`;
    };
    return hold + shown.map((card) => {
      const r = card.r, idx = card.idx;
      const [cls, label] = confOf(r.pBetter);
      const pct = Math.min(99, Math.round(r.pBetter * 100)); // never claim certainty
      const tip = chanceTip(r, label, pct);
      const multi = r.trades.length > 1;
      const allIn = r.trades.every(({ o, i }) => inPlan(o, i));
      const swaps = r.trades.map(({ o, i }, k) => {
        const done = inPlan(o, i);
        return `<div class="ta-sw">
          <span class="ta-faces">${renderAvatar(o, 32)}${renderAvatar(i, 32)}</span>
          <span class="ta-sw-txt">
            <span class="ta-sw-names"><button type="button" class="ta-out ta-pname" data-ta-profile="${escapeHtml(o.id)}" title="Open ${escapeHtml(o.name)}'s profile">${escapeHtml(o.name)}</button><span class="ta-arrow" aria-hidden="true">→</span><button type="button" class="ta-in ta-pname" data-ta-profile="${escapeHtml(i.id)}" title="Open ${escapeHtml(i.name)}'s profile">${escapeHtml(i.name)}</button></span>
            <span class="ta-sw-meta">${escapeHtml(i.team)} ${i.games ?? 0} game${i.games === 1 ? "" : "s"}</span>
          </span>
          ${multi ? `<button type="button" class="ta-add sm ${done ? "done" : ""}" data-adv-swap="${idx}:${k}" aria-label="${done ? `Remove ${escapeHtml(o.name)} to ${escapeHtml(i.name)} from ${escapeHtml(plan.name)}` : `Add ${escapeHtml(o.name)} to ${escapeHtml(i.name)} to ${escapeHtml(plan.name)}`}">${done ? "✓" : "+"}</button>` : ""}
        </div>`;
      }).join("");
      return `<article class="ta-sug ${allIn ? "inplan" : ""}">
        <div class="ta-swaps">${swaps}${r.trades.filter(({ i }) => injuryRisk(i)).map(({ i }) => `<div class="ta-watchnote">Keep an eye on ${escapeHtml(i.name)}: ${escapeHtml((/doubtful/i.test(i.injuryDetail || "") ? "doubtful" : /questionable/i.test(i.injuryDetail || "") ? "questionable" : String(i.injuryStatus).toLowerCase()) + (i.injury && / /.test(i.injury) ? ` (${i.injury.split(" ").pop().trim().toLowerCase()})` : ""))}</div>`).join("")}${r.funded ? `<div class="ta-fund">Downgrades ${escapeHtml(r.funded.out.name)} to ${escapeHtml(r.funded.cheap.name)} to afford ${escapeHtml(r.funded.premium.name)}</div>` : ""}${whyHtml(r, state)}${altsHtml(card)}</div>
        ${(() => {
          // One number: the expected gain for your goal (owner, 1 Dec: less clutter); the rest is under Details
          const three = advisor.horizon === 3;
          const P = three ? r.dPts3 : r.dPts, C = three ? (r.dCash3Disp ?? r.dCash3) : (r.dCashDisp ?? r.dCash);
          const cls = (v) => (v > 0 ? "pos-text" : v < 0 ? "neg-text" : "muted-text");
          const cashTip = advisor.goal === "cash"
            ? "Expected price change using SuperCoach's exact formula (scaled by past replay accuracy). Order also weights 4-game breakout upside."
            : "Expected price change (team value) using SuperCoach's exact formula";
          const main = advisor.goal === "cash"
            ? `<span class="ta-v ${cls(C)}" title="${cashTip}">${formatMoney(C)}</span><span class="ta-this">${P > 0 ? "+" : ""}${P} pts</span>`
            : `<span class="ta-v ${cls(P)}">${P > 0 ? "+" : ""}${P}<small> pts</small></span>${advisor.goal === "balanced" ? `<span class="ta-this ta-money-${C > 0 ? "up" : C < 0 ? "down" : "flat"}" title="${cashTip}">${formatMoney(C)}</span>` : ""}`;
          return `<div class="ta-stat ta-pts"><span class="ta-l">Expected${three ? " (3 rds)" : ""}</span>${main}</div>`;
        })()}
        <div class="ta-stat ta-chance" data-tip="${escapeHtml(tip)}"><span class="ta-l">Chance it helps</span><span class="ta-conf ${cls}">${label} ${pct}%</span><span class="ta-meter ${cls}"><i style="transform:scaleX(${(pct / 100).toFixed(2)})"></i></span></div>
        <div class="ta-act">
          <button type="button" class="ta-add ${allIn ? "done" : ""}" data-adv-addall="${idx}" ${allIn ? `data-tip="${escapeHtml(`<div>Click to take ${multi ? "these" : "it"} out of ${escapeHtml(plan.name)}.</div>`)}"` : ""}>${allIn ? `✓ In ${escapeHtml(plan.name)}` : `+ Add${multi ? ` all ${r.trades.length}` : ""}`}</button>
          <button type="button" class="ta-more-btn" data-adv-more="${idx}" aria-expanded="${advisor.open.has(idx)}">${advisor.open.has(idx) ? "Hide details" : "Details"}</button>
        </div>
        ${advisor.open.has(idx) ? `<div class="ta-more">
          ${r.trades.map(({ o, i }) => `<div class="ta-more-row"><b>${escapeHtml(i.name)}</b> ${escapeHtml(i.team)} ${escapeHtml(i.pos)} ${money(i.price)} ${i.games ?? 0} game${i.games === 1 ? "" : "s"} projected ${i.proj} (${escapeHtml(o.name)} ${o.proj})</div>`).join("")}
          <div class="ta-more-row">Price change ${formatMoney(advisor.horizon === 3 ? (r.dCash3Disp ?? r.dCash3) : (r.dCashDisp ?? r.dCash))}${advisor.horizon === 3 ? ` (${formatMoney(r.dCashDisp ?? r.dCash)} this round)` : ""} bank after ${money(r.bankAfter)}</div>
          ${swingNoteHtml(r.trades, state)}
        </div>` : ""}
      </article>`;
    }).join("") + (!advisor.showAll && more > 0 ? `<button type="button" class="ta-showmore" data-adv-showall>Show ${more} more idea${more === 1 ? "" : "s"}</button>`
      : advisor.showAll && advisor.results.length > TOP_IDEAS ? `<button type="button" class="ta-showmore" data-adv-showall>Show the top ${TOP_IDEAS} only</button>` : "");
  }

  // ---------- priorities: who to sell first, who's hot to buy ----------
  // Injuries first (how long he's out), then price falling, then form dropping. Buys: healthy, rising, in form, games ahead.
  function lastFormPpg(p) {
    const t = (p.formHistory || []).filter((r) => r[2] > 0);
    if (!t.length) return null;
    const last = t[t.length - 1];
    return last[1] / last[2];
  }
  // ---------- coaching cues (display only: no ranking reads these; shared with Market & Mobile via SCHOOPS) ----------
  const CASH_COW_LOW = 5000000, CASH_COW_GAIN = 700000;
  function nextRoundRise(p, state) {
    const S = window.SCHOOPS;
    if (S && typeof S.nextRoundRise === "function") return S.nextRoundRise(p, state);
    const P = window.SchoopsPricing;
    if (!P || !P.expectedPrice || !p || p.isInactive || p.isLikelyDnp || p.isFringeDnp) return null;
    const g = Number(p.gamesNext);
    if (!(g > 0)) return null;
    const magic = state.magicNumber || P.DEFAULT_MAGIC_NUMBER;
    const g0 = Number(p.games) || 0, played0 = p.expGames ?? g0, pts0 = p.proj || 0;
    const played0Int = Math.max(0, Math.round(played0));
    const next = p.newPrice ?? (p.price + (exactPc(p) || 0));
    let season = P.seasonGamesBefore ? P.seasonGamesBefore(p) : null;
    if (season !== null) season += played0Int;
    const hist = (Array.isArray(p.formHistory) ? p.formHistory.map((h) => h.slice()) : []).concat([[Number(state.round), pts0, played0Int, next]]);
    const a = S.availIn ? S.availIn(p, 1) : 0.9;
    const ppg = p.expPpg || (g0 ? pts0 / Math.max(1, p.expGames || g0) : 0);
    const implied = p.price / magic;
    const played = g * a, pts = Math.max(0, implied + (ppg - implied) * 0.75) * played;
    const after = P.expectedPrice({ price: next, r_minus_1: pts0, prevGames: played0Int, seasonGames: season, formHistory: hist }, pts, played, g, magic);
    return after - next;
  }
  function cashCowPeak(p, state) {
    const S = window.SCHOOPS;
    if (S && typeof S.cashCowPeak === "function") return S.cashCowPeak(p, state);
    if (!p || p.isInactive || isOut(p) || !((p.expGames ?? p.games) > 0)) return null;
    const prices = (p.formHistory || []).map((r) => Number(r[3])).filter((x) => x > 0).concat([p.price]);
    const low = Math.min(...prices);
    if (!(low <= CASH_COW_LOW) || p.price - low < CASH_COW_GAIN) return null;
    const now = exactPc(p) || 0;
    if (now < 0 || now > 150000) return null;
    const next = nextRoundRise(p, state);
    if (next === null || next >= 50000) return null;
    return { low, up: p.price - low, now, next };
  }
  const scheduleJump = (p) => {
    const S = window.SCHOOPS;
    if (S && typeof S.scheduleJump === "function") return S.scheduleJump(p);
    return (!p || p.isInactive || p.isFringeDnp || isOut(p)) ? null
      : ((Number(p.games) || 0) <= 2 && (Number(p.gamesNext) || 0) >= 4 ? { from: Number(p.games) || 0, to: Number(p.gamesNext) } : null);
  };
  const jumpText = (j) => `${j.from}G → ${j.to}G jump next round`;
  const peakText = (c) => {
    const { formatMoney } = window.SCHOOPS;
    return `rise running out (${formatMoney(c.now)} this round, ${formatMoney(c.next)} next): cash out near peak`;
  };

  function sellPriorities(squad, state) {
    const { formatMoney } = window.SCHOOPS;
    // The league's top 12 projected scorers this round (captain-calibre): a small price dip or one quiet round is no
    // reason to sell one (owner + a second opinion, 30 Nov: "Sell Jokic: -$350K" could trap newer players into wasting trades)
    const elite = new Set(Object.values(state.computedById || {}).filter((p) => !p.isInactive).sort((a, b) => (b.proj || 0) - (a.proj || 0)).slice(0, 12).map((p) => p.id));
    const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    return squad.map((p) => {
      const h = horizon(p, state);
      const st = String(p.injuryStatus || "").toLowerCase();
      const form = lastFormPpg(p);
      let score = 0, tag = "", why = "";
      // Day-to-day, or out but back within this round: usually a game or two at most. Not a sell, just watch it.
      if ((st && !st.startsWith("out")) || (st.startsWith("out") && h.roundsOut === 0 && h.ret)) {
        const out = st.startsWith("out");
        const status = out ? "Back soon" : st.charAt(0).toUpperCase() + st.slice(1);
        const games = p.expGames !== null && p.expGames !== undefined ? `likely ${p.expGames} of ${p.games} games` : `${p.games} games`;
        const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
        return { p, score: 0, watch: true, tag: status,
          why: out ? `Out, back about ${fmtDate(h.ret)}: ${games} projected ${p.proj}` : `${cap(games)} this round projected ${p.proj}` };
      }
      let peak = null;
      if (st.startsWith("out")) {
        score = 1000 + h.roundsOut * 100;
        tag = "Injured";
        why = h.ret ? `Out until about ${fmtDate(h.ret)}: ${h.roundsOut >= 3 ? "3+ rounds" : `${h.roundsOut} round${h.roundsOut === 1 ? "" : "s"}`} of 0 points and a frozen price`
          : "Out, no return date yet: 0 points and a frozen price";
      } else if ((exactPc(p) || 0) <= -150000 && (!elite.has(p.id) || -(exactPc(p) || 0) >= p.price * 0.05)) {
        score = 400 + -exactPc(p) / 10000;
        tag = "Price falling";
        why = `Projected ${formatMoney(exactPc(p))} this round: needs ${p.be} but projected ${p.proj}`;
      } else if ((peak = cashCowPeak(p, state))) {
        // Below a falling price (that's already selling), above a quiet round: a timing call, not an emergency
        score = 250 + peak.up / 100000;
        tag = "Peak";
        why = `Cash out near peak: ${formatMoney(peak.now)} this round, ${formatMoney(peak.next)} next up ${formatMoney(peak.up).replace("+", "")}`;
      } else if (form !== null && h.ppg > 0 && form < h.ppg * (elite.has(p.id) ? 0.5 : 0.75)) {
        score = 100 + (h.ppg - form);
        tag = "Form down";
        why = `${Math.round(form)} a game last round vs about ${Math.round(h.ppg)} usually`;
      }
      return { p, score, tag, why };
    });
  }
  const sellList = (rows) => rows.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);
  const watchList = (rows) => rows.filter((x) => x.watch);
  function buyPriorities(state) {
    const { formatMoney } = window.SCHOOPS;
    return Object.values(state.computedById).filter((p) => !p.inSquad && !p.isInactive && !p.isLikelyDnp && !p.isFringeDnp && !p.injuryStatus && p.games > 0)
      .map((p) => {
        const h = horizon(p, state);
        const form = lastFormPpg(p);
        const g3 = (p.games || 0) + (p.gamesNext ?? 3) + (p.gamesAfter ?? 3);
        const surplus = (p.proj + h.ahead) - (p.price / 712000) * g3 * 0.95; // scoring above what his price implies
        const score = surplus + (exactPc(p) || 0) / 40000 + (form !== null && h.ppg ? (form - h.ppg) : 0);
        const bits = [];
        if ((exactPc(p) || 0) >= 200000) bits.push(`${formatMoney(exactPc(p))} rise this round`);
        if (form !== null && h.ppg && form >= h.ppg * 1.15) bits.push(`${Math.round(form)} a game last round`);
        const jump = scheduleJump(p);
        if (jump) bits.unshift(jumpText(jump)); // the clearest timing cue goes first
        else if ((p.gamesNext ?? 0) >= 4) bits.push(`4 games next round`);
        else if (p.games >= 4) bits.push(`4 games this round`);
        if (!bits.length) bits.push(`projected ${p.proj} at ${(p.price / 1e6).toFixed(2)}M`);
        return { p, score, tag: "Hot", why: bits.slice(0, 2).join(" ") };
      }).sort((a, b) => b.score - a.score).slice(0, 5);
  }
  function renderPriorities(state, squad) {
    const { escapeHtml, renderAvatar } = window.SCHOOPS;
    const rows = sellPriorities(squad, state);
    const sells = sellList(rows);
    const watch = watchList(rows);
    const buys = buyPriorities(state);
    const row = (x, side) => {
      const on = side === "out" ? advisor.focusOut === x.p.id : advisor.focusIn === x.p.id;
      return `<button type="button" class="ta-pri-row ${on ? "on" : ""}" data-ta-focus="${side}:${escapeHtml(x.p.id)}" aria-pressed="${on}">
        ${renderAvatar(x.p, 30)}
        <span class="ta-pri-txt"><span class="ta-pri-name">${escapeHtml(x.p.name)} <span class="ta-pri-tag ${side} t-${x.tag.toLowerCase().replace(/[^a-z]/g, "")}">${escapeHtml(x.tag)}</span></span>
        <span class="ta-pri-why">${escapeHtml(x.why)}</span></span>
        <span class="ta-pri-go">${on ? "Showing" : side === "out" ? "Find replacements" : "Find who to sell"}</span>
      </button>`;
    };
    // Collapsed by default so Suggested trades and Your plan appear immediately above the fold; tap to expand Sell first / Hot buys
    const phone = window.matchMedia && window.matchMedia("(max-width: 760px)").matches;
    let open = false;
    try { const v = localStorage.getItem(phone ? "schoops_ta_pri_m2" : "schoops_ta_pri"); if (v !== null) open = v === "1"; } catch (e) {}
    return `<details class="ta-pri-fold" ${open ? "open" : ""} data-ta-prifold>
      <summary><span class="ta-pri-sum">Sell first <b>${sells.length}</b> Hot buys <b>${buys.length}</b>${watch.length ? ` Keep an eye on <b>${watch.length}</b>` : ""}</span><span class="ta-pri-chev" aria-hidden="true"></span></summary>
      <div class="ta-pri">
      <section class="ta-pri-col out" aria-label="Sell first">
        <div class="ta-pri-h"><span>Sell first</span><span class="ta-pri-sub">long injuries, then price and form</span></div>
        ${sells.length ? sells.map((x) => row(x, "out")).join("") : `<div class="ta-pri-empty">Nobody in your squad is injured long-term, falling hard or out of form. Nice.</div>`}
        ${watch.length ? `<div class="ta-pri-h ta-pri-h-watch"><span>Keep an eye on</span><span class="ta-pri-sub">no need to sell, check news before lockout</span></div>
        ${watch.map((x) => `<button type="button" class="ta-pri-row watch" data-ta-profile="${escapeHtml(x.p.id)}">
          ${renderAvatar(x.p, 30)}
          <span class="ta-pri-txt"><span class="ta-pri-name">${escapeHtml(x.p.name)} <span class="ta-pri-tag t-watch">${escapeHtml(x.tag)}</span></span>
          <span class="ta-pri-why">${escapeHtml(x.why)}</span></span>
          <span class="ta-pri-go">See news</span>
        </button>`).join("")}` : ""}
      </section>
      <section class="ta-pri-col in" aria-label="Hot buys">
        <div class="ta-pri-h"><span>Hot buys</span><span class="ta-pri-sub">healthy, rising, in form</span></div>
        ${buys.map((x) => row(x, "in")).join("")}
      </section>
    </div></details>`;
  }

  // Trade window as a compact pill (details in its hover box)
  function renderLockPill() {
    const S = window.SCHOOPS;
    if (!S.tradeWindow) return "";
    const w = S.tradeWindow();
    if (!w.lockMs) return "";
    const when = (ms) => new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    const tip = w.open
      ? `<div class="tip-h">Trades are open</div><div>Round ${w.round} locks at the first tip-off: ${when(w.lockMs)}.</div>`
      : `<div class="tip-h">Round ${w.round - 1} is locked</div><div>Trades reopen after this round ends${w.roundEndMs ? ` (around ${when(w.roundEndMs)})` : ""}. Plan your Round ${w.round} trades now: they're checked against Round ${w.round}'s games. Round ${w.round} locks ${when(w.lockMs)}.</div>`;
    if (w.open) return `<span class="ta-lock open" data-tip="${S.escapeHtml(tip)}"><i></i>Trades open locks in <b class="mono" data-countdown="${w.lockMs}">${S.formatCountdown(w.lockMs)}</b></span>`;
    // Mid-round with teams still to play: trades are open for their players (owner, 5 Dec 2026)
    if (w.openTeams > 0) {
      const tm = w.openTeams === 1 ? "team" : "teams";
      const tipMid = `<div class="tip-h">Round ${w.liveRound} has started</div><div>Players on teams that have played this round are locked: they can't be traded out or in. Players on ${w.openTeams === 1 ? "the 1 team that hasn't" : `the ${w.openTeams} teams that haven't`} played yet can still be traded, and they score for you this round. Each team locks at its first tip-off; the next is ${when(w.nextTipMs)}.</div>`;
      return `<span class="ta-lock open" data-tip="${S.escapeHtml(tipMid)}"><i></i>Open for ${w.openTeams} ${tm}<span class="ta-lock-x"> next lock in <b class="mono" data-countdown="${w.nextTipMs}">${S.formatCountdown(w.nextTipMs)}</b></span></span>`;
    }
    return `<span class="ta-lock locked" data-tip="${S.escapeHtml(tip)}"><i></i><span>Locked for Round ${w.round - 1}<span class="ta-lock-x"> plan now</span> next lockout <b class="mono" data-countdown="${w.lockMs}">${S.formatCountdown(w.lockMs)}</b></span></span>`;
  }

  // ---------- rendering ----------

  function playerSummary(p, side) {
    const { escapeHtml, renderAvatar, formatMoney } = window.SCHOOPS;
    return `
      ${renderAvatar(p, 34)}
      <span class="tl-p-main">
        <span class="tl-slot-tag ${side}">${side === "out" ? "Out" : "In"}</span>
        <span class="tl-p-name">${escapeHtml(p.name)}</span>
        <span class="tl-p-sub">${escapeHtml(p.team)} ${escapeHtml(p.pos)} $${(p.price / 1000000).toFixed(2)}M</span>
      </span>
      <span class="tl-p-right">
        <strong>${p.proj} pts</strong>
        <span>BE ${p.be === null ? "–" : p.be}</span>
        <span class="${exactPc(p) > 0 ? "pos-text" : exactPc(p) < 0 ? "neg-text" : ""}">${formatMoney(exactPc(p))}</span>
      </span>`;
  }

  function optionRow(p, attrs, extra) {
    const { escapeHtml, renderAvatar, formatMoney } = window.SCHOOPS;
    return `
      <button type="button" class="tl-opt" ${attrs}>
        ${renderAvatar(p, 26)}
        <span class="tl-p-main">
          <span class="tl-p-name">${escapeHtml(p.name)}${extra || ""}</span>
          <span class="tl-p-sub">${escapeHtml(p.team)} ${escapeHtml(p.pos)} $${(p.price / 1000000).toFixed(2)}M ${p.games}G</span>
        </span>
        <span class="tl-p-right">
          <strong>${p.proj}</strong>
          <span class="${exactPc(p) > 0 ? "pos-text" : exactPc(p) < 0 ? "neg-text" : ""}">${formatMoney(exactPc(p))}</span>
        </span>
      </button>`;
  }

  function renderOutPicker(plan, idx, squad) {
    const used = new Set(plan.trades.map((t, i) => (i !== idx ? t.outId : null)).filter(Boolean));
    // Worst value first: players about to lose the most money are the usual trade-out candidates
    const list = [...squad].sort((a, b) => exactPc(a) - exactPc(b));
    return `
      <div class="tl-pop" role="listbox" aria-label="Choose a player to trade out">
        <div class="tl-pop-label">Your squad biggest projected price drops first</div>
        <div class="tl-pop-list">
          ${list.map((p) => optionRow(p, `data-pick-out="${idx}" data-player-id="${window.SCHOOPS.escapeHtml(p.id)}" ${used.has(p.id) ? "disabled" : ""}`)).join("")}
        </div>
      </div>`;
  }

  function renderInPicker(plan, idx, state) {
    const { escapeHtml } = window.SCHOOPS;
    const byId = state.computedById;
    const out = plan.trades[idx].outId ? byId[plan.trades[idx].outId] : null;
    const budget = budgetFor(plan, idx, state);
    const taken = new Set(plan.trades.map((t, i) => (i !== idx ? t.inId : null)).filter(Boolean));
    const q = tlUi.query.trim().toLowerCase();

    let list = Object.values(byId).filter((p) => !p.inSquad && !taken.has(p.id));
    // Who fits: the squad after this plan's OTHER trades, minus this player out (S-button slides allowed).
    // If the starting squad itself isn't legal yet (e.g. partial squad with an overflow slot), fall back to position overlap.
    const squadNow = window.SCHOOPS.getSquadPlayers();
    const others = plan.trades.filter((t, i) => i !== idx && t.outId && t.inId && byId[t.outId] && byId[t.inId]);
    const legal = legalityChecker(squadNow);
    const baseLegal = legal([], []);
    const fits = (p) => (baseLegal
      ? legal(others.map((t) => byId[t.outId]).concat(out ? [out] : []), others.map((t) => byId[t.inId]).concat([p]))
      : (!out || sharesPosition(out, p)));
    if (q) {
      list = list.filter((p) => p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q));
      list.sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1) || b.proj - a.proj);
    } else {
      list = list.filter((p) => !p.isInactive && !p.isLikelyDnp && !p.isFringeDnp && !isOut(p) && p.games > 0);
      if (out && !tlUi.anyPos) list = list.filter(fits);
      list = list.filter((p) => p.price <= budget);
      list.sort(tlUi.sortIn === "cash" ? (a, b) => exactPc(b) - exactPc(a) : (a, b) => b.proj - a.proj);
    }
    list = list.slice(0, 25);

    const label = q
      ? `Search results`
      : `${tlUi.sortIn === "cash" ? "Biggest projected price rises" : "Highest projected scores"}${out && !tlUi.anyPos ? ` at ${escapeHtml(out.pos)}` : ""} you can afford ($${(budget / 1000000).toFixed(2)}M)`;

    return `
      <div class="tl-pop" role="listbox" aria-label="Choose a player to trade in">
        <div class="tl-pop-bar">
          <input type="text" class="tl-pop-input" data-in-search="${idx}" value="${escapeHtml(tlUi.query)}" placeholder="Search any player or team…" autocomplete="off" />
          <div class="tl-pop-opts">
            <button type="button" class="chip-btn ${tlUi.sortIn === "proj" ? "active" : ""}" data-in-sort="proj">Best score</button>
            <button type="button" class="chip-btn ${tlUi.sortIn === "cash" ? "active" : ""}" data-in-sort="cash">Best cash</button>
            ${out ? `<button type="button" class="chip-btn ${tlUi.anyPos ? "active" : ""}" data-in-anypos="1">Any position</button>` : ""}
          </div>
        </div>
        <div class="tl-pop-label">${label}</div>
        <div class="tl-pop-list">
          ${list.length ? list.map((p) => optionRow(p, `data-pick-in="${idx}" data-player-id="${escapeHtml(p.id)}"`,
              p.price > budget ? ` <span class="tl-tag-over">over budget</span>` : "")).join("")
            : `<div class="tl-empty-note">No one fits. Try "Any position", "Best cash" or search by name.</div>`}
        </div>
      </div>`;
  }

  function renderTrade(plan, idx, squad, state) {
    const { formatMoney } = window.SCHOOPS;
    const byId = state.computedById;
    const t = plan.trades[idx];
    const pOut = t.outId ? byId[t.outId] : null;
    const pIn = t.inId ? byId[t.inId] : null;
    const openOut = tlUi.openPicker && tlUi.openPicker.idx === idx && tlUi.openPicker.side === "out";
    const openIn = tlUi.openPicker && tlUi.openPicker.idx === idx && tlUi.openPicker.side === "in";

    let deltas = "";
    if (pOut && pIn) {
      const cash = pOut.price - pIn.price;
      const pts = Math.round(pIn.proj - pOut.proj);
      const gen = exactPc(pIn) - exactPc(pOut);
      const chip = (v, txt, tip) => `<span class="tl-chip ${v > 0 ? "pos" : v < 0 ? "neg" : ""}" title="${tip}">${txt}</span>`;
      deltas = `<div class="tl-trade-deltas">
        ${chip(pts, `${pts > 0 ? "+" : ""}${pts} pts`, "Projected points this round: player in minus player out")}
        ${chip(gen, `${formatMoney(gen)} price`, "Projected price change after this round: player in minus player out")}
        ${chip(cash, cash >= 0 ? `frees ${formatMoney(cash).replace("+", "")}` : `costs ${formatMoney(-cash).replace("+", "")}`, "Money this trade adds to (frees) or takes from (costs) your bank")}
      </div>`;
    }

    return `
      <div class="tl-trade">
        <span class="tl-num">${idx + 1}</span>
        <div class="tl-slot out">
          <button type="button" class="tl-slot-btn out-side ${pOut ? "" : "empty"}" data-open-picker="out" data-idx="${idx}" aria-expanded="${openOut}">
            ${pOut ? playerSummary(pOut, "out") : `<span class="tl-slot-tag out">Out</span>&nbsp; Choose who leaves`}
          </button>
          ${openOut ? renderOutPicker(plan, idx, squad) : ""}
        </div>
        <span class="tl-arrow" aria-hidden="true">${ICON_ARROW}</span>
        <div class="tl-slot in">
          <button type="button" class="tl-slot-btn in-side ${pIn ? "" : "empty"}" data-open-picker="in" data-idx="${idx}" aria-expanded="${openIn}">
            ${pIn ? playerSummary(pIn, "in") : `<span class="tl-slot-tag in">In</span>&nbsp; ${pOut ? "Choose a replacement" : "Choose who comes in"}`}
          </button>
          ${openIn ? renderInPicker(plan, idx, state) : ""}
        </div>
        <button type="button" class="tl-trade-rm" data-rem-trade="${idx}" title="Remove this trade" aria-label="Remove trade ${idx + 1}">${ICON_X}</button>
        ${deltas}
      </div>`;
  }

  function metricBlock(label, from, to, delta, deltaTxt, note) {
    const cls = delta > 0 ? "pos-text" : delta < 0 ? "neg-text" : "muted-text";
    return `
      <div class="tl-metric">
        <span class="tl-metric-lbl">${label}</span>
        <span class="tl-metric-row">
          ${from !== null ? `<span class="tl-metric-from">${from} →</span>` : ""}
          <span class="tl-metric-to">${to}</span>
          ${deltaTxt ? `<span class="tl-metric-delta ${cls}">${deltaTxt}</span>` : ""}
        </span>
        ${note ? `<span class="tl-metric-note">${note}</span>` : ""}
      </div>`;
  }

  function renderTradeLab() {
    const root = document.getElementById("tradeLabViewRoot");
    const headerActions = document.getElementById("moduleHeaderActions");
    if (!root || !window.SCHOOPS) return;
    const active = document.activeElement;
    const bankTyped = active && active.id === "tlBankInput" ? active.value : null;
    const scrollTop = root.scrollTop;
    renderTradeLabInner(root, headerActions);
    if (root.scrollTop !== scrollTop) root.scrollTop = scrollTop;
    if (bankTyped !== null) {
      const inp = root.querySelector("#tlBankInput");
      if (inp) { inp.value = bankTyped; inp.focus({ preventScroll: true }); }
    }
  }

  function renderTradeLabInner(root, headerActions) {
    const state = window.SCHOOPS.getState();
    if (state.activeNav !== "tradelab") return;

    ensureTradeState(state);
    const { escapeHtml, formatMoney } = window.SCHOOPS;
    const money = (v) => `$${(v / 1e6).toFixed(2)}M`;
    const squad = window.SCHOOPS.getSquadPlayers().sort((a, b) => b.price - a.price);
    if (headerActions) headerActions.innerHTML = "";

    if (!squad.length) {
      root.innerHTML = `
        <div class="lc-empty-page">
          <h3>Add your squad first</h3>
          <p style="margin-bottom:14px;">The Trade Advisor finds and tests trades against your real squad: score change, price changes and whether you can afford it.</p>
          <button type="button" class="primary-btn" data-go-court="1">Add players in My Squad</button>
        </div>`;
      return;
    }

    const baseline = evaluateSquadMetrics(squad, state.court.lockedBenchIds);
    const evals = state.tradeLab.plans.map((pl) => evaluatePlan(pl, squad, baseline, state));
    const ev = evals.find((e) => e.plan.id === state.tradeLab.activePlanId) || evals[0];
    const plan = ev.plan;

    const tabs = state.tradeLab.plans.map((pl) => {
      const n = evals.find((e) => e.plan.id === pl.id).validCount;
      return `
        <span class="tl-plan-tab ${pl.id === plan.id ? "active" : ""}" data-select-plan="${escapeHtml(pl.id)}" role="tab" tabindex="0" aria-selected="${pl.id === plan.id}">
          ${escapeHtml(pl.name)} <span class="tl-plan-n">${n}</span>
          ${state.tradeLab.plans.length > 1 ? `<span class="tl-plan-del" data-del-plan="${escapeHtml(pl.id)}" role="button" title="Delete ${escapeHtml(pl.name)}" aria-label="Delete ${escapeHtml(pl.name)}">${ICON_X}</span>` : ""}
        </span>`;
    }).join("");

    const bankM = Number(state.tradeLab.bankM) || 0;
    const bankNote = ev.isLegalCap
      ? `${formatMoney(ev.remainingBank).replace("+", "")} left after these trades`
      : `<span class="tl-cap-bad">You're ${formatMoney(-ev.remainingBank).replace("+", "")} short. Pick cheaper players or add bank.</span>`;

    const applyLabel = tlUi.confirmApply
      ? `Confirm: apply ${ev.validCount} trade${ev.validCount === 1 ? "" : "s"}`
      : `Apply to my squad`;
    const canApply = ev.validCount > 0 && ev.isLegalCap && ev.isLegalSlots;

    const compareHtml = evals.length > 1 ? (() => {
      const legal = evals.filter((e) => e.validCount && e.isLegalCap);
      const bestPts = legal.length ? Math.max(...legal.map((e) => e.optScore)) : null;
      const bestCash = legal.length ? Math.max(...legal.map((e) => e.cashGen)) : null;
      const sign = (v) => (v > 0 ? "+" : "");
      return `
        <div class="tl-compare">
          <div class="tl-compare-head">Compare plans</div>
          <table class="tl-cmp">
            <thead><tr><th>Plan</th><th class="num">Trades</th><th class="num">Round score</th><th class="num">vs now</th><th class="num">Price change</th><th class="num">Bank left</th><th class="num">Games (3 rds)</th></tr></thead>
            <tbody>
              <tr><td class="muted-text">Current squad</td><td class="num muted-text">0</td><td class="num">${baseline.optScore}</td><td class="num muted-text">–</td><td class="num">${formatMoney(baseline.exactCashGen)}</td><td class="num muted-text">$${bankM.toFixed(2)}M</td><td class="num muted-text">–</td></tr>
              ${evals.map((e) => `
                <tr class="${e.plan.id === plan.id ? "active-plan" : ""}" data-select-plan="${escapeHtml(e.plan.id)}">
                  <td><strong style="font-weight:600">${escapeHtml(e.plan.name)}</strong>${!e.isLegalCap ? ` <span class="tl-tag-over">over cap</span>` : ""}</td>
                  <td class="num">${e.validCount}</td>
                  <td class="num">${e.optScore}${e.validCount && e.isLegalCap && e.optScore === bestPts ? `<span class="tl-best">BEST</span>` : ""}</td>
                  <td class="num ${e.ptsExp > 0 ? "pos-text" : e.ptsExp < 0 ? "neg-text" : "muted-text"}" title="Expected gain after replay scaling (${sign(e.ptsDelta)}${e.ptsDelta} raw projection change)">${sign(e.ptsExp)}${e.ptsExp}</td>
                  <td class="num">${formatMoney(e.cashGen)}${e.validCount && e.isLegalCap && e.cashGen === bestCash ? `<span class="tl-best">BEST</span>` : ""}</td>
                  <td class="num ${e.isLegalCap ? "" : "neg-text"}">${formatMoney(e.remainingBank)}</td>
                  <td class="num ${e.gamesDelta > 0 ? "pos-text" : e.gamesDelta < 0 ? "neg-text" : "muted-text"}">${sign(e.gamesDelta)}${e.gamesDelta}</td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>`;
    })() : "";

    const chip = (attr, val, label, on) => `<button type="button" class="${on ? "on" : ""}" ${attr}="${val}" aria-pressed="${on}">${label}</button>`;
    // This round's trades | Season plan (planner.js: the next 4 trade windows, boosts, cash cow timing)
    // The season planner stays hidden until it passes its replay test (1 Dec: points helped 43-50%, promised far
    // more); ?planner=1 shows it for testing
    const plannerOn = !!window.SchoopsPlanner && /[?&]planner=1/.test(location.search);
    const view = state.tradeLab.view === "season" && plannerOn ? "season" : "trades";
    const viewSwitch = plannerOn ? `<div class="ta-view" role="group" aria-label="View">${chip("data-ta-view", "trades", "This round's trades", view === "trades")}${chip("data-ta-view", "season", "Season plan", view === "season")}</div>` : "";
    if (view === "season") {
      root.innerHTML = `
      <div class="ta">
        ${window.SchoopsSchedule ? window.SchoopsSchedule.switchHtml("tradelab") : ""}
        <div class="ta-top">
          <div>
            <h2 class="ta-title">Trade Advisor</h2>
            <div class="ta-sub">Your next trade windows planned together: which trades in which round, when to use a boost, when to sell your rising players. Uses your squad, bank and trades left.</div>
            ${viewSwitch}
          </div>
          ${renderLockPill()}
        </div>
        <div class="ta-ctrls">
          <div class="ta-seg" role="group" aria-label="Goal">
            ${chip("data-adv-goal", "points", "Most points", advisor.goal === "points")}
            ${chip("data-adv-goal", "balanced", "Balanced", advisor.goal === "balanced")}
            ${chip("data-adv-goal", "cash", "Most cash", advisor.goal === "cash")}
          </div>
          <span class="tl-bank-in" style="margin-left:4px"><span>Bank $</span><input type="text" id="tlBankInput" inputmode="decimal" autocomplete="off" aria-label="Your bank in millions of dollars" value="${Number(bankM.toFixed(3))}" /><span>M</span></span>
        </div>
        ${renderBudget(state)}
        ${window.SchoopsPlanner.html(state, squad, advisor.goal)}
      </div>`;
      return;
    }
    // "Beat my opponent" (edge.js): only offered when this round's H2H opponent is loaded
    const edgeAvail = !!(window.SchoopsEdge && window.SchoopsEdge.available());
    const edgeOn = edgeAvail && advisor.edge;
    if (!edgeOn) ensureAdvisor(state, squad);
    loadSignals();
    const sign = (v) => (v > 0 ? "+" : "");
    const SQUAD_N = 15;
    const emptySpots = Math.max(0, SQUAD_N - squad.length);
    const filled = plan.trades.filter((t) => t.outId && t.inId);
    const faces = filled.map((t) => state.computedById[t.inId]).filter(Boolean).slice(0, 4).map((p) => window.SCHOOPS.renderAvatar(p, 28)).join("");

    root.innerHTML = `
      <div class="ta">
        ${window.SchoopsSchedule ? window.SchoopsSchedule.switchHtml("tradelab") : ""}
        <div class="ta-top">
          <div>
            <h2 class="ta-title">Trade Advisor</h2>
            <div class="ta-sub">${edgeOn ? `The trades that most raise your chance to win this round's head-to-head, with the captain to pick for it. Add the ones you like; your plan adds them up and checks your bank.` : `The best trades for your squad ${advisor.horizon === 3 ? "over the next 3 rounds" : "for this round"}, using ${state.projSource === "sc" ? "SuperCoach's" : "SC Lab"} projections. Add the ones you like; your plan adds them up and checks your bank.`}</div>
            ${viewSwitch}
          </div>
          ${renderLockPill()}
        </div>
        <div class="ta-ctl-sum">
          <span>${edgeOn ? "Beat my opponent" : { points: "Most points", balanced: "Balanced", cash: "Most cash" }[advisor.goal] || "Balanced"} · ${edgeOn ? Math.min(2, advisor.n) : advisor.n} trade${(edgeOn ? Math.min(2, advisor.n) : advisor.n) === 1 ? "" : "s"}${THREE_ON && !edgeOn ? ` · ${advisor.horizon === 3 ? "next 3 rounds" : "this round"}` : ""}</span>
          <button type="button" class="ghost-btn" data-ta-ctrls aria-expanded="${!!advisor.ctrlOpen}" aria-controls="taCtrls">${advisor.ctrlOpen ? "Done" : "Change"}</button>
        </div>
        <div class="ta-ctrls${advisor.ctrlOpen ? " open" : ""}" id="taCtrls">
          <div class="ta-seg" role="group" aria-label="Goal">
            ${chip("data-adv-goal", "points", "Most points", !edgeOn && advisor.goal === "points")}
            ${chip("data-adv-goal", "balanced", "Balanced", !edgeOn && advisor.goal === "balanced")}
            ${chip("data-adv-goal", "cash", "Most cash", !edgeOn && advisor.goal === "cash")}
          </div>
          ${edgeAvail ? `<div class="ta-seg" role="group" aria-label="Head-to-head">${chip("data-adv-edge", "1", "Beat my opponent", edgeOn)}</div>` : ""}
          <div class="ta-seg sm" role="group" aria-label="Number of trades"><span class="ta-seg-l">Trades</span>${(edgeOn ? [1, 2] : [1, 2, 3, 4]).map((n) => chip("data-adv-n", String(n), String(n), (edgeOn ? Math.min(2, advisor.n) : advisor.n) === n)).join("")}</div>
          ${THREE_ON && !edgeOn ? `<div class="ta-seg" role="group" aria-label="Look ahead">${chip("data-adv-h", "1", "This round", advisor.horizon === 1)}${chip("data-adv-h", "3", "Next 3 rounds", advisor.horizon === 3)}</div>` : ""}
          ${advisor.focusOut || advisor.focusIn ? (() => { const fp = state.computedById[advisor.focusOut || advisor.focusIn]; return fp ? `<button type="button" class="ta-focus" data-ta-unfocus>${advisor.focusOut ? "Selling" : "Buying"} ${escapeHtml(fp.name)} <span aria-hidden="true">×</span><span class="sr-only">Show all trades</span></button>` : ""; })() : ""}
          ${advisor.flash ? `<span class="ta-flash" role="status">${escapeHtml(advisor.flash)}</span>` : ""}
        </div>
        ${emptySpots ? `<div class="ta-banner" role="status"><span><b>Your squad has ${emptySpots} empty spot${emptySpots === 1 ? "" : "s"}.</b> Trades here are checked against the ${squad.length} players you have, so fill ${emptySpots === 1 ? "it" : "them"} first for the best advice.</span><button type="button" class="ghost-btn" data-go-court="1">Fill in My Squad</button></div>` : ""}
        ${renderPriorities(state, squad)}
        <div class="ta-grid">
          <section class="ta-list ${advisor.busy && advisor.results ? "is-stale" : ""}" aria-label="Suggested trades" aria-busy="${advisor.busy ? "true" : "false"}">
            <div class="ta-list-h">${edgeOn ? `<span>Suggested trade</span><span>Win chance</span><span>Next 2 rounds</span><span></span>` : `<span>Suggested trade</span><span>Expected${advisor.horizon === 3 ? " 3 rds" : ""}</span><span>Chance it helps</span><span></span>`}</div>
            ${edgeOn ? window.SchoopsEdge.panelHtml({ n: Math.min(2, advisor.n), planName: plan.name, inPlan: (o, i) => plan.trades.some((t) => t.outId === o.id && t.inId === i.id) }) : renderSuggestions(state, plan)}
            ${edgeOn ? `<div class="ta-foot">Ranked by your chance to win this matchup, not by points: when you're ahead a safer swap can be worth more, and a player your opponent doesn't have counts for more than one you both have.</div>` : `<div class="ta-foot">"Chance it helps" allows for how far projections usually miss. Balanced counts $50K of price rise as 1 point. 3–4 trade ideas are built one swap at a time: strong, but not guaranteed to be the very best combination.</div>`}
          </section>

          <aside class="ta-plan" id="taPlan" aria-label="Your plan">
            <div class="ta-plan-h">
              <span class="ta-plan-title">Your plan</span>
              <div class="ta-tabs" role="tablist" aria-label="Plans">
                ${state.tradeLab.plans.map((pl) => `<span class="ta-tab ${pl.id === plan.id ? "on" : ""}" data-select-plan="${escapeHtml(pl.id)}" role="tab" tabindex="0" aria-selected="${pl.id === plan.id}">${escapeHtml(pl.name.replace("Plan ", ""))}${state.tradeLab.plans.length > 1 ? `<span class="ta-tab-x" data-del-plan="${escapeHtml(pl.id)}" role="button" aria-label="Delete ${escapeHtml(pl.name)}">${ICON_X}</span>` : ""}</span>`).join("")}
                <button type="button" class="ta-tab new" id="tlNewPlanBtn" aria-label="Start another plan to compare">${ICON_PLUS}</button>
              </div>
            </div>
            <div class="ta-score">
              <div data-tip="${escapeHtml(`<div class="tip-h">Expected gain this round</div><div class="tip-row"><span>Expected (what past advice really delivered)</span><b>${sign(ev.ptsExp)}${ev.ptsExp} pts ${formatMoney(ev.cashExp)}</b></div><div class="tip-row"><span>If every projection were right</span><b>${sign(ev.ptsDelta)}${ev.ptsDelta} pts ${formatMoney(ev.cashGenDelta)}</b></div><div class="tip-dim">Same basis as the suggestion cards. Projections run a little high on the trades that look best, so the expected numbers are scaled by what replays of past rounds actually delivered.</div>`)}">${ev.validCount
                ? `<span class="ta-l">Round ${state.round} points</span><span class="ta-big ${ev.ptsExp > 0 ? "pos-text" : ev.ptsExp < 0 ? "neg-text" : ""}">${sign(ev.ptsExp)}${ev.ptsExp}</span><span class="ta-note">${ev.optScore} total C ${escapeHtml(ev.captainName)}</span>`
                : `<span class="ta-l">Your team now</span><span class="ta-big">${baseline.optScore}</span><span class="ta-note">projected C ${escapeHtml(baseline.captainName)}</span>`}</div>
              <div>${ev.validCount
                ? `<span class="ta-l">Price change</span><span class="ta-big ${ev.cashExp > 0 ? "pos-text" : ev.cashExp < 0 ? "neg-text" : ""}">${formatMoney(ev.cashExp)}</span><span class="ta-note">squad ${formatMoney(ev.cashGen)} this round</span>`
                : `<span class="ta-l">Cash gen now</span><span class="ta-big ${baseline.exactCashGen > 0 ? "pos-text" : baseline.exactCashGen < 0 ? "neg-text" : ""}">${formatMoney(baseline.exactCashGen)}</span><span class="ta-note">your squad's price change</span>`}</div>
            </div>
            <div class="ta-trades">
              ${plan.trades.map((_, i) => renderTrade(plan, i, squad, state)).join("")}
              ${ev.validCount && ev.isLegalSlots ? swingNoteHtml(ev.validPairs.map((t) => ({ o: state.computedById[t.outId], i: state.computedById[t.inId] })), state) : ""}
              ${plan.trades.length < MAX_TRADES ? `<button type="button" class="ta-own" id="tlAddTradeBtn">${ICON_PLUS} Add a trade yourself</button>` : ""}
            </div>
            ${(() => { const bud = renderBudget(state, true); return `<div class="ta-money">
              <label class="ta-mbank" for="tlBankInput">Bank <span class="tl-bank-in"><span>$</span><input type="text" id="tlBankInput" inputmode="decimal" autocomplete="off" aria-label="Your bank in millions of dollars" value="${Number(bankM.toFixed(3))}" /><span>M</span></span></label>
              ${bud.fields}
            </div>
            <div class="ta-mline">
              <span>Left after <b class="${ev.isLegalCap ? "pos-text" : "neg-text"}">${formatMoney(ev.remainingBank).replace("+", "")}</b></span>
              <span class="ta-tv" data-tip="${escapeHtml(`<div class="tip-h">Team Value after this round</div><div class="tip-dim">What SuperCoach's Team Value should show once this round's prices change, with this plan. Team Value counts your players' prices only, not your bank, so ${ev.toBank ? `the ${money(Math.abs(ev.toBank))} these trades move ${ev.toBank > 0 ? "into" : "out of"} your bank changes it without changing your money.` : "trades that sell dearer players than they buy lower it without changing your money."}</div>`)}">Team Value after <b class="mono">${money(ev.teamValueAfter)}</b></span>
            </div>${bud.note}`; })()}
            ${!ev.isLegalCap ? `<div class="ta-warn">${bankNote}</div>` : ""}
            ${ev.validCount && !ev.isLegalSlots ? `<div class="ta-warn"><span class="tl-cap-bad">SuperCoach won't allow this squad: not every player can fill a position slot, even sliding dual-position players. Change a trade.</span></div>` : ""}
            <div class="ta-plan-f">
              <button type="button" class="tl-apply ${tlUi.confirmApply ? "confirm" : ""}" id="tlApplyPlanBtn" ${canApply ? "" : "disabled"}>${applyLabel}</button>
              <button type="button" class="ghost-btn ta-fbtn" id="tlClonePlanBtn" title="Copy this plan to compare it with another">${ICON_COPY}<span>Copy</span></button>
              <button type="button" class="ghost-btn ta-fbtn" id="tlClearPlanBtn" title="Empty this plan">Clear</button>
            </div>
          </aside>
        </div>
        ${compareHtml}

        <!-- Phones: the plan as a tray along the bottom; Review jumps to the full plan -->
        ${ev.validCount ? `<div class="ta-tray" aria-label="Plan summary">
          <span class="ta-tray-faces">${faces}</span>
          <span class="ta-tray-txt"><b>${escapeHtml(plan.name)} ${ev.validCount} trade${ev.validCount === 1 ? "" : "s"}</b><span><span class="${ev.ptsExp >= 0 ? "pos-text" : "neg-text"}">${sign(ev.ptsExp)}${ev.ptsExp} pts</span> ${formatMoney(ev.cashExp)} bank ${formatMoney(ev.remainingBank).replace("+", "")}</span></span>
          <button type="button" class="ta-tray-btn" data-ta-review>Review</button>
        </div>` : ""}
      </div>`;

    if (tlUi.openPicker && tlUi.openPicker.side === "in") {
      const inp = root.querySelector("[data-in-search]");
      if (inp && document.activeElement !== inp) {
        inp.focus();
        try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (err) {}
      }
    }
  }

  // ---------- actions ----------

  function closePicker() {
    tlUi.openPicker = null;
    tlUi.query = "";
  }

  function createNewPlan(cloneFrom) {
    const state = window.SCHOOPS.getState();
    ensureTradeState(state);
    const letter = String.fromCharCode(65 + state.tradeLab.plans.length);
    const id = `${letter}_${Date.now().toString(36).slice(-3)}`;
    state.tradeLab.plans.push({
      id,
      name: `Plan ${letter}`,
      trades: cloneFrom ? cloneFrom.trades.map((t) => ({ outId: t.outId, inId: t.inId })) : [{ outId: "", inId: "" }]
    });
    state.tradeLab.activePlanId = id;
    closePicker();
    save();
  }

  function getActivePlan(state) {
    ensureTradeState(state);
    return state.tradeLab.plans.find((p) => p.id === state.tradeLab.activePlanId) || state.tradeLab.plans[0];
  }

  // Full app render so the header and sidebar plan counts stay in sync (it re-runs renderTradeLab too)
  function save() {
    window.SCHOOPS.savePrefs();
    window.SCHOOPS.render();
  }

  function handleClick(e) {
    const state = window.SCHOOPS.getState();
    if (window.SchoopsPlanner && window.SchoopsPlanner.click(e)) return;
    const vBtn = e.target.closest("[data-ta-view]");
    if (vBtn) { state.tradeLab.view = vBtn.dataset.taView; save(); return; }
    if (e.target.closest("[data-go-court]")) { window.SCHOOPS.setActiveNav("court"); return; }
    const prof = e.target.closest("[data-ta-profile]");
    if (prof) { window.SCHOOPS.openInspector(prof.dataset.taProfile); return; }
    const plan = getActivePlan(state);

    const del = e.target.closest("[data-del-plan]");
    if (del) {
      e.stopPropagation();
      if (state.tradeLab.plans.length <= 1) return;
      state.tradeLab.plans = state.tradeLab.plans.filter((p) => p.id !== del.dataset.delPlan);
      if (!state.tradeLab.plans.some((p) => p.id === state.tradeLab.activePlanId)) state.tradeLab.activePlanId = state.tradeLab.plans[0].id;
      closePicker();
      save();
      return;
    }
    if (e.target.closest("#tlNewPlanBtn")) { createNewPlan(null); return; }
    const goalBtn = e.target.closest("[data-adv-goal]");
    if (goalBtn) { advisor.goal = goalBtn.dataset.advGoal; advisor.edge = false; renderTradeLab(); return; }
    if (e.target.closest("[data-adv-edge]")) { advisor.edge = true; renderTradeLab(); return; }
    const hBtn = e.target.closest("[data-adv-h]");
    if (hBtn) { advisor.horizon = Number(hBtn.dataset.advH); renderTradeLab(); return; }
    const fBtn = e.target.closest("[data-ta-focus]");
    if (fBtn) {
      const [side, id] = fBtn.dataset.taFocus.split(":");
      const already = side === "out" ? advisor.focusOut === id : advisor.focusIn === id;
      advisor.focusOut = null; advisor.focusIn = null;
      if (!already) { if (side === "out") advisor.focusOut = id; else advisor.focusIn = id; }
      renderTradeLab();
      const list = document.querySelector(".ta-list"); if (list && !already) list.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (e.target.closest("[data-ta-ctrls]")) { advisor.ctrlOpen = !advisor.ctrlOpen; renderTradeLab(); return; }
    if (e.target.closest("[data-ta-unfocus]")) { advisor.focusOut = null; advisor.focusIn = null; renderTradeLab(); return; }
    const moreBtn = e.target.closest("[data-adv-more]");
    if (moreBtn) { const k = Number(moreBtn.dataset.advMore); if (advisor.open.has(k)) advisor.open.delete(k); else advisor.open.add(k); renderTradeLab(); return; }
    if (e.target.closest("[data-adv-showall]")) { advisor.showAll = !advisor.showAll; advisor.open.clear(); renderTradeLab(); return; }
    const nBtn = e.target.closest("[data-adv-n]");
    if (nBtn) { advisor.n = Number(nBtn.dataset.advN); renderTradeLab(); return; }
    const swapBtn = e.target.closest("[data-adv-swap]");
    if (swapBtn && advisor.results) {
      const [ri, ti] = swapBtn.dataset.advSwap.split(":").map(Number);
      const t = advisor.results[ri] && advisor.results[ri].trades[ti];
      if (t) toggleSwaps([{ outId: t.o.id, inId: t.i.id }]);
      return;
    }
    const addAll = e.target.closest("[data-adv-addall]");
    if (addAll && advisor.results) {
      const r = advisor.results[Number(addAll.dataset.advAddall)];
      if (r) toggleSwaps(r.trades.map(({ o, i }) => ({ outId: o.id, inId: i.id })));
      return;
    }
    if (e.target.closest("[data-ta-review]")) { const pl = document.getElementById("taPlan"); if (pl) pl.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    const applyAdv = e.target.closest("[data-adv-apply]");
    if (applyAdv && advisor.results) {
      const r = advisor.results[Number(applyAdv.dataset.advApply)];
      if (r) createNewPlan({ trades: r.trades.map(({ o, i }) => ({ outId: o.id, inId: i.id })) });
      return;
    }
    const sel = e.target.closest("[data-select-plan]");
    if (sel) { state.tradeLab.activePlanId = sel.dataset.selectPlan; closePicker(); tlUi.confirmApply = false; save(); return; }

    const opener = e.target.closest("[data-open-picker]");
    if (opener) {
      const idx = Number(opener.dataset.idx);
      const side = opener.dataset.openPicker;
      const same = tlUi.openPicker && tlUi.openPicker.idx === idx && tlUi.openPicker.side === side;
      closePicker();
      if (!same) tlUi.openPicker = { idx, side };
      renderTradeLab();
      return;
    }

    const pickOut = e.target.closest("[data-pick-out]");
    if (pickOut) {
      const idx = Number(pickOut.dataset.pickOut);
      plan.trades[idx].outId = pickOut.dataset.playerId;
      // Straight on to choosing the replacement
      closePicker();
      if (!plan.trades[idx].inId) tlUi.openPicker = { idx, side: "in" };
      save();
      return;
    }
    const pickIn = e.target.closest("[data-pick-in]");
    if (pickIn) {
      plan.trades[Number(pickIn.dataset.pickIn)].inId = pickIn.dataset.playerId;
      closePicker();
      save();
      return;
    }
    const sortBtn = e.target.closest("[data-in-sort]");
    if (sortBtn) { tlUi.sortIn = sortBtn.dataset.inSort; renderTradeLab(); return; }
    if (e.target.closest("[data-in-anypos]")) { tlUi.anyPos = !tlUi.anyPos; renderTradeLab(); return; }

    const rem = e.target.closest("[data-rem-trade]");
    if (rem) {
      plan.trades.splice(Number(rem.dataset.remTrade), 1);
      if (!plan.trades.length) plan.trades.push({ outId: "", inId: "" });
      closePicker();
      save();
      return;
    }
    if (e.target.closest("#tlAddTradeBtn")) {
      if (plan.trades.length < MAX_TRADES) {
        plan.trades.push({ outId: "", inId: "" });
        closePicker();
        tlUi.openPicker = { idx: plan.trades.length - 1, side: "out" };
        save();
      }
      return;
    }
    if (e.target.closest("#tlClonePlanBtn")) { createNewPlan(plan); return; }
    if (e.target.closest("#tlClearPlanBtn")) { plan.trades = [{ outId: "", inId: "" }]; closePicker(); save(); return; }

    if (e.target.closest("#tlApplyPlanBtn")) {
      const pairs = plan.trades.filter((t) => t.outId && t.inId && state.computedById[t.outId] && state.computedById[t.inId]);
      if (!pairs.length) return;
      // Two-step confirm in place (no browser dialog): first click arms it for a few seconds
      if (!tlUi.confirmApply) {
        tlUi.confirmApply = true;
        clearTimeout(tlUi.confirmTimer);
        tlUi.confirmTimer = setTimeout(() => { tlUi.confirmApply = false; renderTradeLab(); }, 4000);
        renderTradeLab();
        return;
      }
      clearTimeout(tlUi.confirmTimer);
      tlUi.confirmApply = false;
      if (window.SchoopsHistory) window.SchoopsHistory.push(`Before applying ${plan.name} (${pairs.length} trade${pairs.length === 1 ? "" : "s"})`);
      let net = 0;
      pairs.forEach((t) => {
        net += state.computedById[t.outId].price - state.computedById[t.inId].price;
        delete state.squadIds[t.outId];
        state.squadIds[t.inId] = true;
      });
      state.tradeLab.bankM = Math.max(0, Number((((Number(state.tradeLab.bankM) || 0) * 1000000 + net) / 1000000).toFixed(3)));
      plan.trades = [{ outId: "", inId: "" }];
      window.SCHOOPS.savePrefs();
      window.SCHOOPS.setActiveNav("court");
      return;
    }

    // Click outside an open picker closes it
    if (tlUi.openPicker && !e.target.closest(".tl-pop")) { closePicker(); renderTradeLab(); }
  }

  let bankTimer = null;
  function commitBank(value) {
    clearTimeout(bankTimer);
    const state = window.SCHOOPS.getState();
    const v = Math.max(0, parseFloat(value) || 0);
    if (v === (Number(state.tradeLab.bankM) || 0)) return;
    state.tradeLab.bankM = v;
    save();
  }

  function handleChange(e) {
    if (e.target.id === "tlBankInput") commitBank(e.target.value);
    if (e.target.id === "taTradesLeft" || e.target.id === "taBoostsLeft") {
      const st = window.SCHOOPS.getState();
      const v = e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value) || 0));
      if (e.target.id === "taTradesLeft") st.tradeLab.tradesLeft = v; else st.tradeLab.boostsLeft = v;
      save();
    }
  }

  function handleInput(e) {
    if (e.target.id === "tlBankInput") {
      const v = e.target.value;
      clearTimeout(bankTimer);
      bankTimer = setTimeout(() => commitBank(v), 350);
      return;
    }
    if (e.target.matches("[data-in-search]")) {
      tlUi.query = e.target.value;
      renderTradeLab();
    }
  }

  function handleKey(e) {
    // Bank box: Up/Down step by $50K (Shift: $500K), Enter applies straight away
    if (e.target.id === "tlBankInput") {
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const step = (e.shiftKey ? 0.5 : 0.05) * (e.key === "ArrowUp" ? 1 : -1);
        const v = Math.max(0, Math.round(((parseFloat(e.target.value) || 0) + step) * 100) / 100);
        e.target.value = v.toFixed(2);
        clearTimeout(bankTimer);
        bankTimer = setTimeout(() => commitBank(e.target.value), 250);
      } else if (e.key === "Enter") {
        commitBank(e.target.value);
      }
      return;
    }
    if (e.key === "Escape" && tlUi.openPicker) { closePicker(); renderTradeLab(); }
    // Plan tabs are spans with role="tab": make Enter/Space work like a click
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-select-plan][role='tab']")) {
      e.preventDefault();
      e.target.click();
    }
  }

  function init() {
    if (!window.SCHOOPS) return;
    injectStyles();
    const root = document.getElementById("tradeLabViewRoot");
    if (root) {
      root.addEventListener("click", handleClick);
      root.addEventListener("toggle", (e) => {
        if (!(e.target.matches && e.target.matches("[data-ta-prifold]"))) return;
        const phone = window.matchMedia && window.matchMedia("(max-width: 760px)").matches;
        try { localStorage.setItem(phone ? "schoops_ta_pri_m2" : "schoops_ta_pri", e.target.open ? "1" : "0"); } catch (err) {}
      }, true);
      root.addEventListener("change", handleChange);
      root.addEventListener("input", handleInput);
      root.addEventListener("keydown", handleKey);
    }
    window.SCHOOPS.onRender(renderTradeLab);
    renderTradeLab();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
