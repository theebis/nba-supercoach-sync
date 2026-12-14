// "This week" (side menu → This week, #week): one screen with what to do before the next lockout, in order.
// 1 your team (import), 2 captain, 3 the Trade Advisor's top idea, 4 this week's head-to-head; then your squad's
// week at a glance (4-game players, who's out, back-to-backs). Each step says whether it's done and links to the
// page that does it. Everything comes from what the other pages already work out; nothing new is stored.
(function () {
  "use strict";
  const S = () => window.SCHOOPS;
  const isOpen = () => S() && S().getState().activeNav === "week";
  const ui = { advKey: "", adv: null, busy: false };
  const esc = (s) => S().escapeHtml(String(s));

  function lockLine(state) {
    const w = S().tradeWindow ? S().tradeWindow() : null;
    if (!w) return { main: `Round ${state.round}`, sub: "" };
    const when = (ms) => new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    if (w.open) return { main: `Round ${w.round} locks in ${S().formatCountdown(w.lockMs)}`, sub: `First game ${when(w.lockMs)}. Trades and captain must be in before each player's first game.` };
    if (w.openTeams) return { main: `Round ${w.liveRound} is on: ${w.openTeams} team${w.openTeams === 1 ? "" : "s"} still to play`, sub: `You can still trade players on those teams (in and out) until each one tips off. Next lock ${w.nextTipMs ? `in ${S().formatCountdown(w.nextTipMs)}` : "soon"}.` };
    return { main: `Round ${w.liveRound} is locked`, sub: w.lockMs ? `Trades open again for Round ${w.round}; it locks in ${S().formatCountdown(w.lockMs)} (${when(w.lockMs)}).` : `Trades open again when Round ${w.round} starts.` };
  }

  // The Trade Advisor's top idea for the squad, worked out once per squad/bank/round
  function topIdea(state, squad) {
    const key = [state.round, squad.map((p) => p.id).sort().join(","), state.tradeLab && state.tradeLab.bankM].join("|");
    if (key !== ui.advKey && !ui.busy && window.SchoopsAdvisor && squad.length >= 10) {
      ui.busy = true; ui.advKey = key;
      window.SchoopsAdvisor.run({ n: 1, goal: "balanced", horizon: 3 }).then((r) => { ui.adv = (r && r[0]) || null; }).catch(() => { ui.adv = null; })
        .finally(() => { ui.busy = false; if (isOpen()) render(); });
    }
    return ui.busy ? "busy" : ui.adv;
  }

  function step(n, done, title, body, btn) {
    return `<div class="wk-step${done ? " done" : ""}">
      <span class="wk-num" aria-hidden="true">${done ? `<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>` : n}</span>
      <div class="wk-body"><div class="wk-t">${title}</div><div class="wk-d">${body}</div></div>
      ${btn || ""}
    </div>`;
  }

  function html() {
    const state = S().getState();
    const squad = S().getSquadPlayers();
    const lk = lockLine(state);
    const n = squad.length;
    // 1. Team
    const s1 = step(1, n >= 15, n >= 15 ? "Your team is in" : n ? `Your team: ${n} of 15 players` : "Bring in your team",
      n >= 15 ? "All 15 players. Re-import after you trade so every page stays right." : "A screenshot of your SuperCoach team fills all 15 in one go. It's read on this device, never uploaded.",
      `<button type="button" class="${n >= 15 ? "ghost-btn" : "primary-btn"}" data-wk="import">${n >= 15 ? "Re-import" : "Import my team"}</button>`);
    // 2. Captain
    const c = state.court && state.computedById[state.court.captainId];
    const v = state.court && state.computedById[state.court.viceCaptainId];
    const s2 = step(2, !!c, c ? `Captain ${esc(c.name)}${v ? `, VC ${esc(v.name)}` : ""}` : "Pick your captain",
      c ? "Doubles his score. Captain picks on the Market compare the top options for this round." : "Your captain's score counts twice. The Market's captain picks show the best options and their chance of the top score.",
      `<button type="button" class="ghost-btn" data-wk="captain">${c ? "Check picks" : "See picks"}</button>`, n);
    // 3. Best trade
    const idea = n >= 10 ? topIdea(state, squad) : null;
    let s3;
    if (n < 10) s3 = step(3, false, "Trades", "Once your team is in, the Trade Advisor ranks every trade you can afford.", `<button type="button" class="ghost-btn" data-wk="tradelab">Open</button>`);
    else if (idea === "busy") s3 = step(3, false, "Best trade", "Working it out…", "");
    else if (idea) {
      const t = idea.trades[0];
      s3 = step(3, false, `Best trade: ${esc(t.out)} → ${esc(t.in)}`,
        `${idea.dPts3 >= 0 ? "+" : ""}${Math.round(idea.dPts3)} pts over the next 3 rounds, ${S().formatMoney(idea.dCash3Disp ?? idea.dCash3)} in price. Balanced goal: the Trade Advisor has more ideas and other goals.`,
        `<button type="button" class="ghost-btn" data-wk="tradelab">See all</button>`);
    } else s3 = step(3, true, "No trade needed", "No affordable trade improves your team on the Balanced goal right now.", `<button type="button" class="ghost-btn" data-wk="tradelab">Open</button>`);
    // 4. Head-to-head
    const leagues = window.SchoopsH2H ? window.SchoopsH2H.leagues() : [];
    const withOpp = leagues.filter((l) => l.kind !== "watch" && l.opp && l.opp.ids && l.opp.ids.length);
    const pinnedId = window.SchoopsH2H && window.SchoopsH2H.pinnedId ? window.SchoopsH2H.pinnedId() : null;
    const leadLeague = (pinnedId && withOpp.find((l) => l.id === pinnedId)) || withOpp[0] || null;
    const edge = leadLeague && window.SchoopsEdge && n >= 10 ? window.SchoopsEdge.bestCaptain(leadLeague.id) : null;
    const s4 = step(4, !!leadLeague, leadLeague ? `Head-to-head: ${esc(leadLeague.oppName || "your opponent")}${edge && typeof edge.p === "number" ? `, ${Math.round(edge.p * 100)}% to win` : ""}` : "This week's opponent",
      withOpp.length ? "Your chance to win, the players who decide it, and trades that raise it (Trade Advisor → Beat my opponent)." : "In SuperCoach: open the matchup, tap the share button, Copy, then paste it here. It shows your chance to win and what decides it.",
      `<button type="button" class="ghost-btn" data-wk="h2h">${withOpp.length ? "Open" : "Add opponent"}</button>`);
    // Squad week
    let glance = "";
    if (n) {
      // the round your next decisions are for: this one until it's fully locked, then the next
      const w = S().tradeWindow ? S().tradeWindow() : null;
      const R = w && !w.open && !w.openTeams ? w.round : Number(state.round);
      const gamesIn = (p) => { const t = (state.teamScheduleMap || {})[p.team]; const g = t && t[String(R)]; return g === undefined || g === null ? p.games : Number(g); };
      const four = squad.filter((p) => gamesIn(p) >= 4);
      const two = squad.filter((p) => gamesIn(p) > 0 && gamesIn(p) <= 2);
      const out = squad.filter((p) => S().isOutNow && S().isOutNow(p));
      const listed = squad.filter((p) => !out.includes(p) && S().isInjuryListed && S().isInjuryListed(p));
      const names = (l) => l.slice(0, 4).map((p) => `<button type="button" class="wk-pl" data-wk-p="${esc(p.id)}">${esc(p.name.split(" ").slice(-1)[0])}</button>`).join(", ") + (l.length > 4 ? ` +${l.length - 4}` : "");
      const row = (k, l, cls) => `<div class="wk-g-row"><span class="wk-g-k">${k}</span><b class="${cls || ""}">${l.length}</b><span class="wk-g-n">${l.length ? names(l) : "–"}</span></div>`;
      glance = `<section class="wk-card">
        <div class="wk-h">Your squad in Round ${R}</div>
        ${row("4 games", four, "wk-acc")}${row("2 or fewer", two)}${row("Out", out, "wk-bad")}${row("Injury list", listed, "wk-warn")}
        <div class="wk-foot"><button type="button" class="wk-link" data-wk="schedule">Next 5 rounds on the Schedule →</button></div>
      </section>`;
    }
    return `<div class="wk">
      <section class="wk-card wk-lock"><div class="wk-lock-main">${esc(lk.main)}</div><div class="wk-lock-sub">${esc(lk.sub)}</div></section>
      <section class="wk-card"><div class="wk-h">Before the lockout</div>${s1}${s2}${s3}${s4}</section>
      ${glance}
    </div>`;
  }

  function css() {
    const st = document.createElement("style");
    st.id = "wkCss";
    st.textContent = `
      .wk { padding: 14px 18px 28px; display: grid; gap: 14px; max-width: 760px; }
      .wk-card { border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--th-panel, #0F0F12); overflow: hidden; }
      .wk-lock { padding: 14px 16px; }
      .wk-lock-main { font-size: 16px; font-weight: 600; color: var(--text-primary); }
      .wk-lock-sub { font-size: 12.5px; color: var(--text-tertiary); margin-top: 4px; line-height: 1.5; text-wrap: pretty; }
      .wk-h { font-size: 12px; font-weight: 600; color: var(--text-tertiary); padding: 11px 16px 9px; border-bottom: 1px solid var(--border-subtle); }
      .wk-step { display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--border-subtle); }
      .wk-step:last-child { border-bottom: 0; }
      .wk-num { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 600; color: var(--text-secondary); box-shadow: inset 0 0 0 1px var(--border-default); }
      .wk-step.done .wk-num { background: rgba(var(--th-mint-rgb, 52, 211, 153), 0.14); box-shadow: none; color: var(--pos-bright); }
      .wk-num svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
      .wk-t { font-size: 13.5px; font-weight: 600; color: var(--text-primary); }
      .wk-d { font-size: 12px; color: var(--text-tertiary); margin-top: 3px; line-height: 1.45; text-wrap: pretty; }
      .wk-step .ghost-btn, .wk-step .primary-btn { height: 32px; padding: 0 14px; font-size: 12.5px; white-space: nowrap; }
      .wk-g-row { display: grid; grid-template-columns: 96px 28px minmax(0, 1fr); gap: 10px; align-items: baseline; padding: 9px 16px; border-bottom: 1px solid var(--border-subtle); font-size: 12.5px; }
      .wk-g-k { color: var(--text-tertiary); }
      .wk-g-row b { font-variant-numeric: tabular-nums; color: var(--text-primary); }
      .wk-g-row b.wk-acc { color: var(--accent); } .wk-g-row b.wk-bad { color: var(--neg); } .wk-g-row b.wk-warn { color: var(--warn); }
      .wk-g-n { color: var(--text-secondary); min-width: 0; }
      .wk-pl { border: 0; background: none; padding: 0; font: inherit; color: inherit; cursor: pointer; }
      .wk-pl:hover { color: var(--text-primary); text-decoration: underline; text-underline-offset: 2px; }
      .wk-foot { padding: 10px 16px; }
      .wk-link { font-size: 12px; border: none; background: none; padding: 0; color: var(--text-secondary); cursor: pointer; text-decoration: underline; text-underline-position: from-font; }
      @media (max-width: 760px) {
        .wk { padding: 10px 10px 90px; }
        .wk-step { grid-template-columns: 26px minmax(0, 1fr); }
        .wk-step > button { grid-column: 2; justify-self: start; }
      }
    `;
    document.head.appendChild(st);
  }

  function syncHeader() {
    const crumb = document.getElementById("vhCrumb");
    const count = document.getElementById("vhCount");
    if (crumb) crumb.textContent = "This week";
    if (count) count.textContent = "";
    ["marketHeaderControls", "moduleHeaderActions"].forEach((id) => { const e = document.getElementById(id); if (e) e.style.display = "none"; });
  }

  function render() {
    const root = document.getElementById("weekViewRoot");
    if (!root || !S()) return;
    if (!isOpen()) { root.style.display = "none"; return; }
    root.style.display = "block";
    syncHeader();
    root.innerHTML = html();
  }

  function init() {
    if (!S()) return;
    css();
    const after = document.getElementById("scheduleViewRoot") || document.getElementById("liveViewRoot") || document.getElementById("tradeLabViewRoot");
    const root = document.createElement("div");
    root.id = "weekViewRoot";
    root.className = "view-body";
    root.style.display = "none";
    if (after) after.insertAdjacentElement("afterend", root);
    root.addEventListener("click", (e) => {
      const p = e.target.closest("[data-wk-p]");
      if (p) { S().openInspector(p.dataset.wkP); return; }
      const b = e.target.closest("[data-wk]");
      if (!b) return;
      const k = b.dataset.wk;
      if (k === "import") { if (window.SchoopsImporter) window.SchoopsImporter.open(); return; }
      if (k === "captain") { S().getState().activeView = "all"; S().setActiveNav("market"); return; }
      if (k === "h2h") { if (window.SchoopsRivals) window.SchoopsRivals.setView("h2h"); else S().setActiveNav("versus"); return; }
      S().setActiveNav(k);
    });
    S().onRender(render);
    render();
  }

  window.SchoopsWeek = { render };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
