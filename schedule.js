// Schedule page (side menu → Schedule, #schedule): games per round for your squad (or every team) over the
// next 5 rounds. 4-game rounds stand out, a dot marks a back-to-back (two nights in a row: teams often rest
// players), and a tap on any cell lists that round's dates and opponents. Phones show 4 rounds and swipe.
// Reads only what the page already has: state.fixtures (per round [{t, home, away}], saved by the scraper).
(function () {
  "use strict";
  const ROUNDS = 5;
  const KEY = "schoops_schedule_v1";
  const ui = { mode: "squad", open: null };
  try { const s = JSON.parse(localStorage.getItem(KEY) || "{}"); if (s.mode === "teams") ui.mode = "teams"; } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ mode: ui.mode })); } catch (e) {} };

  const S = () => window.SCHOOPS;
  const esc = (s) => (S() ? S().escapeHtml(String(s)) : String(s));
  const isOpen = () => S() && S().getState().activeNav === "schedule";
  const GAME_MS = 3 * 3600 * 1000; // a game counts as played 3 h after tip-off
  // the NBA's own date for a game: US Eastern (UTC-5 in season), so back-to-backs match what teams play
  const usDay = (t) => { const d = new Date(new Date(t).getTime() - 5 * 3600 * 1000); return Math.floor(d.getTime() / 86400000); };
  const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
  const spanFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
  const dFmt = new Intl.DateTimeFormat(undefined, { day: "numeric" });
  // "15–21 Dec", or "29 Dec–4 Jan" across a month
  const span = (a, b) => (a.getMonth() === b.getMonth() ? `${dFmt.format(a)}–${spanFmt.format(b)}` : `${spanFmt.format(a)}–${spanFmt.format(b)}`);

  // Rounds shown: the live round, then the next ones that have fixtures saved
  function rounds(state) {
    const fx = state.fixtures || {};
    const first = Number(state.liveRound || state.round);
    return Object.keys(fx).map(Number).filter((r) => r >= first && (fx[String(r)] || []).length).sort((a, b) => a - b).slice(0, ROUNDS);
  }

  // Per round, per team: its games in time order, with opponent, home/away, played and back-to-back flags
  function teamGames(state, rs) {
    const out = {};
    const now = Date.now();
    rs.forEach((r) => {
      const per = {};
      (state.fixtures[String(r)] || []).forEach((g) => {
        [[g.home, g.away, true], [g.away, g.home, false]].forEach(([team, opp, home]) => {
          (per[team] ||= []).push({ t: g.t, opp, home, played: new Date(g.t).getTime() + GAME_MS < now, day: usDay(g.t) });
        });
      });
      Object.values(per).forEach((list) => {
        list.sort((a, b) => new Date(a.t) - new Date(b.t));
        list.forEach((g, i) => { g.b2b = (i > 0 && g.day - list[i - 1].day === 1) || (i < list.length - 1 && list[i + 1].day - g.day === 1); });
      });
      out[r] = per;
    });
    return out;
  }

  function roundHead(state, r) {
    const list = (state.fixtures[String(r)] || []).map((g) => new Date(g.t)).sort((a, b) => a - b);
    const live = r === Number(state.liveRound || state.round);
    const sp = list.length ? span(list[0], list[list.length - 1]) : "";
    return `<div class="sch-rh${live ? " now" : ""}"><b>R${r}</b><span>${live ? "Now" : esc(sp)}</span></div>`;
  }

  function cell(games, r, key, live) {
    const list = games || [];
    const n = list.length;
    const left = list.filter((g) => !g.played).length;
    const b2b = list.some((g) => g.b2b);
    const open = ui.open && ui.open.key === key && ui.open.r === r;
    const cls = ["sch-c", n >= 4 ? "g4" : n <= 2 ? "g2" : "", n === 0 ? "g0" : "", open ? "open" : ""].filter(Boolean).join(" ");
    const title = `${n} game${n === 1 ? "" : "s"}${b2b ? ", with a back-to-back" : ""}. Tap for dates and opponents.`;
    return `<button type="button" class="${cls}" data-sch-cell="${esc(key)}" data-sch-r="${r}" aria-expanded="${open}" title="${esc(title)}">
      <span class="sch-n">${n}</span>${live && n ? `<span class="sch-left">${left ? `${left} left` : "done"}</span>` : ""}${b2b ? `<span class="sch-b2b" aria-label="back-to-back"></span>` : ""}</button>`;
  }

  function detail(games, r, state) {
    const list = games || [];
    if (!list.length) return `<div class="sch-det">No games in Round ${r}.</div>`;
    return `<div class="sch-det"><span class="sch-det-r">Round ${r}</span>${list.map((g) => `<span class="sch-g${g.played ? " done" : ""}${g.b2b ? " b2b" : ""}">${esc(dayFmt.format(new Date(g.t)))} <b>${g.home ? "v" : "@"} ${esc(g.opp)}</b></span>`).join("")}</div>`;
  }

  function html() {
    const state = S().getState();
    const rs = rounds(state);
    if (!rs.length) return `<div class="sch">${switchHtml("schedule")}<div class="sch-card sch-empty">No fixtures saved for the coming rounds yet. They arrive with the next data sync.</div></div>`;
    const tg = teamGames(state, rs);
    const liveR = Number(state.liveRound || state.round);
    const squad = (S().getSquadPlayers ? S().getSquadPlayers() : []).filter(Boolean);
    const mode = squad.length ? ui.mode : "teams";
    const total = (team) => rs.reduce((s, r) => s + ((tg[r][team] || []).filter((g) => !g.played).length), 0);
    const cols = `style="--sch-n:${rs.length}"`;
    let rows;
    if (mode === "squad") {
      const order = { PG: 0, SG: 1, SF: 2, PF: 3, C: 4 };
      const list = [...squad].sort((a, b) => total(b.team) - total(a.team) || (order[String(a.pos).split("/")[0]] ?? 9) - (order[String(b.pos).split("/")[0]] ?? 9) || b.price - a.price);
      rows = list.map((p) => {
        const key = `p${p.id}`;
        const open = ui.open && ui.open.key === key;
        return `<div class="sch-row" ${cols}>
          <button type="button" class="sch-who" data-sch-player="${esc(p.id)}">${S().renderAvatar ? S().renderAvatar(p, 26) : ""}<span class="sch-nm"><b>${esc(p.name)}</b><span>${esc(p.team)} · ${esc(p.pos)}</span></span></button>
          ${rs.map((r) => cell(tg[r][p.team], r, key, r === liveR)).join("")}
          <span class="sch-tot" title="Games left over these ${rs.length} rounds">${total(p.team)}</span>
        </div>${open ? detail(tg[ui.open.r][p.team], ui.open.r, state) : ""}`;
      }).join("");
      // squad total per round: how many games your 15 play (counting games still to come in this round)
      rows += `<div class="sch-row sch-sum" ${cols}><span class="sch-who"><span class="sch-nm"><b>Your squad</b><span>games left in each round</span></span></span>
        ${rs.map((r) => `<span class="sch-c sch-c-sum">${squad.reduce((s, p) => s + (tg[r][p.team] || []).filter((g) => !g.played).length, 0)}</span>`).join("")}
        <span class="sch-tot">${squad.reduce((s, p) => s + total(p.team), 0)}</span></div>`;
    } else {
      const mine = {};
      squad.forEach((p) => { mine[p.team] = (mine[p.team] || 0) + 1; });
      const teams = Object.keys(state.teamScheduleMap || {}).length ? Object.keys(state.teamScheduleMap) : [...new Set(rs.flatMap((r) => Object.keys(tg[r])))];
      rows = teams.sort((a, b) => total(b) - total(a) || a.localeCompare(b)).map((t) => {
        const key = `t${t}`;
        const open = ui.open && ui.open.key === key;
        const color = S().getTeamColor ? S().getTeamColor(t) : "var(--ink-3)";
        return `<div class="sch-row" ${cols}>
          <span class="sch-who"><span class="sch-team" style="--tc:${esc(color)}">${esc(t)}</span><span class="sch-nm"><b>${esc(t)}</b><span>${mine[t] ? `${mine[t]} of yours` : "&nbsp;"}</span></span></span>
          ${rs.map((r) => cell(tg[r][t], r, key, r === liveR)).join("")}
          <span class="sch-tot">${total(t)}</span>
        </div>${open ? detail(tg[ui.open.r][t], ui.open.r, state) : ""}`;
      }).join("");
    }
    const seg = `<div class="sch-seg" role="tablist">${[["squad", "My squad"], ["teams", "All teams"]].map(([k, l]) => `<button type="button" role="tab" aria-selected="${mode === k}" class="${mode === k ? "on" : ""}" data-sch-mode="${k}"${k === "squad" && !squad.length ? " disabled title=\"Add players to My Squad first\"" : ""}>${l}</button>`).join("")}</div>`;
    return `<div class="sch">
      ${switchHtml("schedule")}
      <div class="sch-card">
        <div class="sch-top">
          <div class="sch-sub">Games each round, next ${rs.length} rounds. <span class="sch-key g4">4 games</span><span class="sch-key g2">2 or fewer</span><span class="sch-key b2b"><span class="sch-b2b"></span>back-to-back</span> <span class="sch-why">(two nights in a row: teams sometimes rest players)</span></div>
          ${seg}
        </div>
        <div class="sch-scroll">
          <div class="sch-row sch-head" ${cols}><span class="sch-who"><span class="sch-nm"><b>${mode === "squad" ? "Player" : "Team"}</b></span></span>${rs.map((r) => roundHead(state, r)).join("")}<span class="sch-tot" title="Games left over these rounds">Left</span></div>
          ${rows}
        </div>
        <div class="sch-foot">Tap a number for dates and opponents. This round counts only games still to play in <b>Left</b>.</div>
      </div>
    </div>`;
  }

  // Advisor | Schedule switch (owner, 5 Dec: Schedule lives inside Trades, not as its own top tab). Shown at the top
  // of both pages; tradelab.js calls it too.
  function switchHtml(active) {
    return `<div class="tsw" role="tablist" aria-label="Trades">${[["tradelab", "Advisor"], ["schedule", "Schedule"]].map(([k, l]) =>
      `<button type="button" role="tab" aria-selected="${active === k}" class="${active === k ? "on" : ""}" data-tsw="${k}">${l}</button>`).join("")}</div>`;
  }

  function css() {
    if (document.getElementById("schCss")) return;
    const st = document.createElement("style");
    st.id = "schCss";
    st.textContent = `
      .sch { padding: 8px 0 28px; min-width: 0; max-width: 1180px; display: flex; flex-direction: column; gap: 12px; }
      .tsw { display: inline-flex; align-self: flex-start; gap: 2px; padding: 3px; border-radius: 10px; background: var(--bg-input, #0B0C0F); border: 1px solid var(--border-subtle); }
      .tsw button { border: 0; background: none; color: var(--text-secondary); font: 500 13px var(--ui, inherit); padding: 6px 14px; border-radius: 7px; cursor: pointer; min-height: 32px; transition: background-color .15s ease, color .15s ease; }
      .tsw button:hover { color: var(--text-primary); }
      .tsw button.on { background: var(--bg-elevated, #181A20); color: var(--text-primary); box-shadow: 0 1px 0 rgba(255,255,255,.04) inset, 0 1px 2px rgba(0,0,0,.3); }
      .tsw button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      @media (max-width: 760px) { .tsw { align-self: stretch; } .tsw button { flex: 1; min-height: 36px; } }
      .sch-card { border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--th-panel, #0F0F12); overflow: hidden; }
      .sch-empty { padding: 28px; color: var(--text-tertiary); font-size: 13px; }
      .sch-top { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 16px; border-bottom: 1px solid var(--border-subtle); }
      .sch-title { font-size: 15px; font-weight: 600; color: var(--text-primary); }
      .sch-sub { font-size: 12.5px; color: var(--text-secondary); line-height: 1.7; text-wrap: pretty; min-width: 0; }
      .sch-key { display: inline-flex; align-items: center; gap: 5px; margin-left: 12px; white-space: nowrap; }
      .sch-why { color: var(--text-tertiary); opacity: .8; }
      .sch-key.g4::before { content: ""; width: 10px; height: 10px; border-radius: 3px; background: var(--accent-soft, rgba(56,189,248,.18)); }
      .sch-key.g4 { color: var(--accent); }
      .sch-key.g2 { color: var(--text-tertiary); opacity: .8; }
      .sch-key .sch-b2b { position: static; }
      .sch-seg { display: inline-flex; padding: 2px; border-radius: 8px; background: var(--bg-input, rgba(255,255,255,.04)); border: 1px solid var(--border-subtle); flex-shrink: 0; }
      .sch-seg button { border: 0; background: transparent; color: var(--text-secondary); font: inherit; font-size: 12px; font-weight: 500; padding: 5px 11px; border-radius: 6px; cursor: pointer; transition: background-color .15s ease, color .15s ease; }
      .sch-seg button.on { background: var(--bg-active, rgba(255,255,255,.08)); color: var(--text-primary); }
      .sch-seg button:disabled { opacity: .45; cursor: default; }
      .sch-scroll { container-type: inline-size; overflow-x: auto; -webkit-overflow-scrolling: touch; scroll-snap-type: x proximity; overscroll-behavior-x: contain; }
      .sch-row { display: grid; grid-template-columns: minmax(170px, 1.4fr) repeat(var(--sch-n), minmax(78px, 1fr)) 56px; align-items: stretch; border-bottom: 1px solid var(--border-subtle); min-width: max-content; }
      .sch-row > * { scroll-snap-align: start; }
      .sch-head { position: sticky; top: 0; z-index: 2; background: var(--th-panel, #0F0F12); }
      .sch-head .sch-who b { font-size: 11px; color: var(--text-tertiary); font-weight: 500; }
      .sch-who { position: sticky; left: 0; z-index: 1; background: var(--th-panel, #0F0F12); display: flex; align-items: center; gap: 9px; padding: 7px 12px 7px 16px; min-width: 0; border: 0; color: inherit; font: inherit; text-align: left; cursor: default; }
      button.sch-who { cursor: pointer; }
      button.sch-who:hover .sch-nm b { text-decoration: underline; text-underline-offset: 2px; }
      .sch-nm { display: flex; flex-direction: column; min-width: 0; }
      .sch-nm b { font-size: 12.5px; font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .sch-nm span { font-size: 11px; color: var(--text-tertiary); white-space: nowrap; }
      .sch-team { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; font-size: 8.5px; font-weight: 700; color: #fff; background: var(--tc); flex-shrink: 0; letter-spacing: .02em; }
      .sch-rh { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 7px 4px; font-size: 11px; color: var(--text-tertiary); }
      .sch-rh b { font-size: 12px; color: var(--text-primary); font-weight: 600; }
      .sch-rh span { white-space: nowrap; }
      .sch-rh.now b { color: var(--accent); }
      .sch-c { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; margin: 4px 5px; border-radius: 8px; border: 0; background: transparent; color: var(--text-primary); font: inherit; cursor: pointer; min-height: 38px; transition: background-color .15s ease, box-shadow .15s ease; }
      .sch-c:hover { background: var(--bg-hover, rgba(255,255,255,.05)); }
      .sch-c:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .sch-c.open { box-shadow: inset 0 0 0 1px var(--border-strong, rgba(255,255,255,.3)); }
      .sch-n { font-family: var(--num, inherit); font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1; }
      .sch-left { font-size: 10px; color: var(--text-tertiary); }
      .sch-c.g4 { background: var(--accent-soft, rgba(56,189,248,.14)); }
      .sch-c.g4:hover { background: var(--accent-soft, rgba(56,189,248,.14)); filter: brightness(1.15); }
      .sch-c.g4 .sch-n { color: var(--accent); }
      .sch-c.g2 .sch-n { color: var(--text-tertiary); }
      .sch-c.g0 .sch-n { color: var(--text-tertiary); opacity: .6; }
      .sch-b2b { position: absolute; top: 5px; right: 6px; width: 6px; height: 6px; border-radius: 50%; background: var(--warn, #f5a524); }
      .sch-c-sum { cursor: default; font-family: var(--num, inherit); font-size: 13px; font-weight: 600; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
      .sch-c-sum:hover { background: transparent; }
      .sch-sum { background: var(--bg-elevated, transparent); }
      .sch-sum .sch-who { background: inherit; }
      .sch-tot { display: flex; align-items: center; justify-content: center; font-family: var(--num, inherit); font-size: 13px; font-weight: 600; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
      .sch-head .sch-tot { font-size: 11px; font-weight: 500; color: var(--text-tertiary); font-family: inherit; }
      .sch-det { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 9px 16px 11px; border-bottom: 1px solid var(--border-subtle); background: var(--bg-elevated, rgba(255,255,255,.02)); font-size: 12px; color: var(--text-tertiary); }
      .sch-det-r { font-weight: 600; color: var(--text-secondary); margin-right: 4px; }
      .sch-g { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 6px; border: 1px solid var(--border-subtle); color: var(--text-secondary); white-space: nowrap; }
      .sch-g b { color: var(--text-primary); font-weight: 600; }
      .sch-g.done { opacity: .5; }
      .sch-g.b2b::after { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--warn, #f5a524); }
      .sch-foot { padding: 10px 16px 12px; font-size: 11.5px; color: var(--text-tertiary); }
      @media (max-width: 760px) {
        .sch { padding: 10px 10px 90px; }
        .sch-top { flex-direction: column; align-items: flex-start; gap: 10px; padding: 12px 12px 10px; }
        .sch-key { margin-left: 0; margin-right: 10px; }
        .sch-sub > .sch-key:first-of-type { margin-left: 0; }
        /* 4 rounds on screen, swipe for the rest; the name column stays put */
        .sch-row { grid-template-columns: 104px repeat(var(--sch-n), calc((100cqw - 104px) / 4)) 48px; }
        .sch-c { margin: 4px 3px; }
        .sch-rh { font-size: 10px; padding: 7px 2px; }
        .sch-why { display: none; }
        .sch-who { padding: 6px 6px 6px 10px; gap: 7px; }
        .sch-who > :not(.sch-nm) { display: none; }
        .sch-rh span { white-space: normal; text-align: center; line-height: 1.25; }
        .sch-nm b { font-size: 12px; }
        .sch-det { padding: 9px 12px 11px; }
      }
      @media (prefers-reduced-motion: reduce) { .sch-c, .sch-seg button { transition: none; } }
    `;
    document.head.appendChild(st);
  }

  function syncHeader() {
    const crumb = document.getElementById("vhCrumb");
    const count = document.getElementById("vhCount");
    if (crumb) crumb.textContent = "Schedule";
    if (count) count.textContent = "";
    const mkt = document.getElementById("marketHeaderControls");
    const mod = document.getElementById("moduleHeaderActions");
    if (mkt) mkt.style.display = "none";
    if (mod) mod.style.display = "none";
  }

  function render() {
    const root = document.getElementById("scheduleViewRoot");
    if (!root || !S()) return;
    if (!isOpen()) { root.style.display = "none"; return; }
    root.style.display = "block";
    syncHeader();
    const sc = root.querySelector(".sch-scroll");
    const x = sc ? sc.scrollLeft : 0;
    root.innerHTML = html();
    const sc2 = root.querySelector(".sch-scroll");
    if (sc2 && x) sc2.scrollLeft = x;
  }

  function init() {
    if (!S()) return;
    css();
    const tl = document.getElementById("liveViewRoot") || document.getElementById("tradeLabViewRoot");
    const root = document.createElement("div");
    root.id = "scheduleViewRoot";
    root.className = "view-body";
    root.style.display = "none";
    document.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tsw]");
      if (b && S() && S().getState().activeNav !== b.dataset.tsw) S().setActiveNav(b.dataset.tsw);
    });
    if (tl) tl.insertAdjacentElement("afterend", root);
    root.addEventListener("click", (e) => {
      const m = e.target.closest("[data-sch-mode]");
      if (m && !m.disabled) { ui.mode = m.dataset.schMode; ui.open = null; save(); render(); return; }
      const c = e.target.closest("[data-sch-cell]");
      if (c) {
        const key = c.dataset.schCell, r = Number(c.dataset.schR);
        ui.open = ui.open && ui.open.key === key && ui.open.r === r ? null : { key, r };
        render(); return;
      }
      const p = e.target.closest("[data-sch-player]");
      if (p) S().openInspector(p.dataset.schPlayer);
    });
    S().onRender(render);
    render();
  }

  window.SchoopsSchedule = { render, switchHtml, rounds: () => (S() ? rounds(S().getState()) : []) };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
