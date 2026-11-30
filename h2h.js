/* SCHOOPS: H2H Matchups (My Squad: "My team | H2H Matchups | Rivals | Season"), owner's spec 1 Dec 2026.
   SuperCoach leagues are head-to-head: each round you play one opponent in each league. Here you keep one matchup per
   league (default names "League 1", "Opponent 1"; both renamable), import this round's opponent from a screenshot
   (their lineup, captain and vice-captain as the screenshot shows them, never re-optimised), and see:
     - both teams, every player: projected before games; once games start, like the Live page (score so far,
       on court / on the bench / done / games left, out);
     - the chance you win (simulation of both teams, updating live; shared players score the same for both);
     - games left for each side, not counting players who are out (hover: who's out and how many games that costs);
     - who to watch (quietly, one line).
   Leagues fold open and shut; the first is open by default. Saved in this browser only (localStorage "schoops_h2h_v1").
   The maths is shared with Rivals (rivals.js: teamStats, winChance, deciders, playerOutlook). */
(function () {
  const KEY = "schoops_h2h_v1";
  let leagues = [];

  const S = () => window.SCHOOPS;
  const R = () => window.SchoopsRivals;
  const esc = (t) => S().escapeHtml(t);

  function load() {
    try { leagues = (JSON.parse(localStorage.getItem(KEY) || "{}").leagues || []).filter((l) => l && l.id); } catch (e) { leagues = []; }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ leagues })); } catch (e) {} }
  const uid = () => `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function addLeague() {
    const n = leagues.length + 1;
    const l = { id: uid(), name: `League ${n}`, open: true, opp: null, oppName: `Opponent ${n}` };
    leagues.push(l);
    save();
    return l;
  }

  // ---------- one player's line ----------
  const isOut = (p) => String(p.injuryStatus || "").toLowerCase().startsWith("out");
  function status(p, t) {
    const lp = t.live && t.live[p.id];
    const f = t.byId[p.id] || p;
    if (lp && lp.inGame) return lp.onCourt ? { cls: "on", txt: "On court" } : { cls: "inbench", txt: "Bench" };
    if (lp && lp.left === 0 && lp.played > 0 && !lp.now) return { cls: "done", txt: "Done" };
    if (isOut(S().getState().computedById[p.id] || f) && (f.proj || 0) <= 0) return { cls: "out", txt: "Out" };
    if (lp && lp.total) return { cls: "", txt: `${lp.left} left` };
    const g = Number(f.games) || 0;
    return { cls: "", txt: `${g} game${g === 1 ? "" : "s"}` };
  }
  function row(p, t, roles) {
    const f = t.byId[p.id] || p;
    const lp = t.started && t.live && t.live[p.id];
    const mult = roles.cap === p.id ? 2 : 1;
    const st = status(p, t);
    const score = lp ? `<b>${lp.sc * mult}</b><small>→ ${lp.finish * mult}</small>` : `<b>${Math.round((f.proj || 0) * mult)}</b><small>proj</small>`;
    return `<button type="button" class="hh-p ${roles.bench ? "bench" : ""} ${roles.drop ? "drop" : ""} ${roles.both ? "both" : ""}" data-hh-player="${esc(p.id)}">
      ${S().renderAvatar(p, 28)}
      <span class="hh-pn"><span>${esc(p.name)}${roles.cap === p.id ? ` <i class="hh-c">C</i>` : roles.vc === p.id ? ` <i class="hh-vc">VC</i>` : ""}</span>
        <small>${esc(p.team)} · <span class="hh-st ${st.cls}">${st.txt}</span>${roles.drop ? " · not counting" : ""}${roles.both ? " · you both have him" : ""}</small></span>
      <span class="hh-ps">${score}</span>
    </button>`;
  }

  // Games still to come for a side's starters, leaving out players who are out (and how many that costs)
  function gamesInfo(t) {
    const st = S().getState();
    let left = 0, lost = 0;
    const outs = [];
    t.ev.starters.forEach((p) => {
      const f = t.byId[p.id] || p;
      const cur = st.computedById[p.id] || f;
      const lp = t.live && t.live[p.id];
      const sched = lp ? lp.left + (lp.now && !lp.inGame ? 1 : 0) : Number(f.games) || 0;
      // Expected to play: his projection's expected games (injuries, return dates) as a share of his schedule
      const share = (f.games || 0) > 0 && f.expGames !== null && f.expGames !== undefined ? Math.min(1, f.expGames / f.games) : 1;
      const out = isOut(cur) && share < 0.999;
      const exp = out ? Math.round(sched * share * 10) / 10 : sched;
      left += exp;
      if (out && sched - exp > 0) { lost += sched - exp; outs.push({ p: cur, lose: sched - exp, ret: cur.injuryReturn }); }
    });
    return { left: Math.round(left * 10) / 10, lost: Math.round(lost * 10) / 10, outs };
  }
  const fmtG = (g) => (Number.isInteger(g) ? String(g) : g.toFixed(1));
  const fmtDate = (d) => { try { return new Date(`${d}T12:00:00+11:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }); } catch (e) { return d; } };
  function gamesHtml(t, label) {
    const gi = gamesInfo(t);
    const tip = gi.outs.length
      ? `<div class="tip-h">${esc(label)}: ${fmtG(gi.left)} games left</div>${gi.outs.map((o) => `<div class="tip-row"><span>${esc(o.p.name)} · out${o.ret ? `, back about ${esc(fmtDate(o.ret))}` : ""}</span><b>−${fmtG(o.lose)}</b></div>`).join("")}<div class="tip-dim" style="margin-top:4px">Starters' games still to play. Players who are out don't count (a return date counts the games after it).</div>`
      : `<div class="tip-h">${esc(label)}: ${fmtG(gi.left)} games left</div><div class="tip-dim">Starters' games still to play. Nobody in this lineup is out.</div>`;
    return `<span class="hh-games" data-tip="${esc(tip)}"><b>${fmtG(gi.left)}</b> <span class="hh-gw">games </span>left${gi.lost ? ` <span class="hh-lost">· ${gi.outs.length} out</span>` : ""}</span>`;
  }

  // ---------- a league ----------
  function leagueHtml(me, l, i) {
    const rv = R();
    const round = S().getState().round;
    const o = l.opp;
    const them = o && rv.teamStats(o.ids, { c: o.c, v: o.v, bench: o.bench });
    let sim = null, summary = "";
    if (me && them) {
      sim = rv.winChance(me, them);
      const started = me.started || them.started;
      const a = started ? me.finish : me.proj, b = started ? them.finish : them.proj;
      summary = `<span class="hh-sum"><span>${a}</span><span class="hh-sum-v">–</span><span>${b}</span><span class="hh-sum-p ${sim.p >= 0.6 ? "win" : sim.p <= 0.4 ? "lose" : "even"}">${Math.min(99, Math.max(1, Math.round(sim.p * 100)))}%</span></span>`;
    }
    const head = `<div class="hh-head">
      <button type="button" class="hh-fold" data-hh-fold="${esc(l.id)}" aria-expanded="${!!l.open}">
        <svg class="hh-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        <span class="hh-ln">${esc(l.name)}</span><span class="hh-vs">vs ${esc(o ? (l.oppName || "Opponent") : "no opponent yet")}</span>
      </button>${summary}</div>`;
    if (!l.open) return `<section class="hh-league closed">${head}</section>`;
    if (!me) return `<section class="hh-league">${head}<div class="hh-empty">Add your own squad in My team first.</div></section>`;
    const names = `<div class="hh-names">
      <label>League <input data-hh-lname="${esc(l.id)}" value="${esc(l.name)}" maxlength="24" /></label>
      <label>Opponent <input data-hh-oname="${esc(l.id)}" value="${esc(l.oppName || "")}" maxlength="24" /></label>
      <span class="hh-acts">
        <button type="button" class="lc-import-btn" data-hh-import="${esc(l.id)}">${o ? "New screenshot" : "Import opponent"}</button>
        ${o ? `<button type="button" class="ghost-btn" data-hh-lineup="${esc(l.id)}">Edit lineup</button>` : ""}
        ${leagues.length > 1 ? `<button type="button" class="ghost-btn hh-del" data-hh-del="${esc(l.id)}">Remove league</button>` : ""}
      </span></div>`;
    if (!them) {
      return `<section class="hh-league">${head}${names}<div class="hh-empty">
        <b>Import this round's opponent.</b> Once the round locks, open their team in the SuperCoach app or website, screenshot it and import it here. Their lineup, captain and bench are read from the screenshot.</div></section>`;
    }
    const started = me.started || them.started;
    const pct = Math.min(99, Math.max(1, Math.round(sim.p * 100))); // never claim certainty while games are left
    const gl = [gamesInfo(me), gamesInfo(them)];
    const over = started && gl[0].left === 0 && gl[1].left === 0;
    const tone = over ? (me.finish > them.finish ? "win" : me.finish < them.finish ? "lose" : "even") : pct >= 60 ? "win" : pct <= 40 ? "lose" : "even";
    const old = o.round && o.round !== round;
    const tip = `<div class="tip-h">Chance you win: ${pct}%</div><div class="tip-dim">Both teams simulated 2,000 times: every player's likely range (${started ? "his score so far plus the rest of his games" : "projected, frozen at his tip-off"}), each team's lineup as it is, best 9 of 10 + captain x2. A player you both have scores the same for both, so only the differences decide it.</div>`;
    const sideTop = (label, t, cls) => `<div class="hh-side ${cls}">
        <span class="hh-who">${esc(label)}</span>
        <span class="hh-score">${started ? `<b>${t.soFar}</b><small>→ ${t.finish}</small>` : `<b>${t.proj}</b><small>projected</small>`}</span>
        ${gamesHtml(t, label)}
      </div>`;
    // Every player, both sides: starters (the one not counting marked), then the bench
    const both = new Set(me.players.filter((p) => them.players.some((q) => q.id === p.id)).map((p) => p.id));
    const dropOf = (t) => {
      const vals = t.ev.starters.map((p) => ({ id: p.id, v: t.started && t.live && t.live[p.id] ? t.live[p.id].finish : (t.byId[p.id] || p).proj || 0 }));
      if (vals.length < 10) return null;
      const cap = t.captain && t.captain.id;
      return (vals.filter((x) => x.id !== cap).sort((a, b) => a.v - b.v)[0] || {}).id || null;
    };
    const col = (t, label, cls) => {
      const cap = t.captain && t.captain.id, vc = t.vice && t.vice.id, drop = dropOf(t);
      const order = (list) => list.slice().sort((a, b) => ((t.byId[b.id] || b).proj || 0) - ((t.byId[a.id] || a).proj || 0));
      const starters = order(t.ev.starters), bench = order(t.players.filter((p) => !t.starterIds.has(p.id)));
      return `<div class="hh-col ${cls}"><div class="hh-colh">${esc(label)}</div>
        ${starters.map((p) => row(p, t, { cap, vc, drop: p.id === drop, both: both.has(p.id) })).join("")}
        <div class="hh-benchh">Bench · doesn't count</div>
        ${bench.map((p) => row(p, t, { cap, vc, bench: true, both: both.has(p.id) })).join("")}
      </div>`;
    };
    const [dMe, dThem] = rv.deciders(sim);
    const watch = dMe.concat(dThem).sort((a, b) => b.w - a.w).slice(0, 5)
      .map((x) => `<button type="button" class="linklike" data-hh-player="${esc(x.p.id)}">${esc(x.p.name.split(" ").slice(-1)[0])}</button>${x.cap ? " (C)" : ""}`).join(", ");
    return `<section class="hh-league">${head}${names}
      ${old ? `<div class="hh-old" role="status">This is your Round ${o.round} opponent. Import this round's opponent to see Round ${round}.</div>` : ""}
      ${them.assumed ? `<div class="hh-old" role="status">${esc(l.oppName || "Their")} lineup is assumed (the screenshot didn't show their bench). <button type="button" class="linklike" data-hh-lineup="${esc(l.id)}">Set it</button></div>` : ""}
      <div class="hh-board">
        ${sideTop("You", me, "me")}
        <div class="hh-mid ${tone}" data-tip="${esc(tip)}">
          <span class="hh-pct">${over ? (tone === "win" ? "Won" : tone === "lose" ? "Lost" : "Draw") : `${pct}%`}</span>
          <span class="hh-pl">${over ? "final" : "chance you win"}</span>
          <span class="hh-bar" aria-hidden="true"><i style="transform:scaleX(${(pct / 100).toFixed(3)})"></i></span>
        </div>
        ${sideTop(l.oppName || "Opponent", them, "them")}
      </div>
      ${!over && watch ? `<div class="hh-watch">Players who decide it: ${watch}</div>` : ""}
      <div class="hh-capedit">
        <span>Their lineup can still change for players who haven't played yet:</span>
        <label>C <select data-hh-cap="${esc(l.id)}" aria-label="${esc(l.oppName || "Opponent")}'s captain">${them.ev.starters.map((p) => `<option value="${esc(p.id)}" ${them.captain && them.captain.id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
        <label>VC <select data-hh-vc="${esc(l.id)}" aria-label="${esc(l.oppName || "Opponent")}'s vice-captain">${them.ev.starters.map((p) => `<option value="${esc(p.id)}" ${them.vice && them.vice.id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
        <button type="button" class="linklike" data-hh-lineup="${esc(l.id)}">Edit starters / bench</button>
      </div>
      <div class="hh-sidesw" role="tablist" aria-label="Which team to show">
        <button type="button" role="tab" aria-selected="${l.side !== "them"}" class="${l.side !== "them" ? "on" : ""}" data-hh-side="${esc(l.id)}:me">Your team</button>
        <button type="button" role="tab" aria-selected="${l.side === "them"}" class="${l.side === "them" ? "on" : ""}" data-hh-side="${esc(l.id)}:them">${esc(l.oppName || "Opponent")}</button>
      </div>
      <div class="hh-cols" data-side="${l.side === "them" ? "them" : "me"}">${col(me, "Your team", "me")}${col(them, l.oppName || "Opponent", "them")}</div>
    </section>`;
  }

  function render(root, headerActions) {
    const rv = R();
    if (!rv) return;
    // First visit: one empty league, ready for an opponent. A rival marked "my opponent this round" before this tab
    // existed becomes League 1's opponent.
    if (!leagues.length) {
      const l = addLeague();
      const st = S().getState();
      const was = rv.list().find((r) => r.oppRound === st.round);
      if (was) { l.opp = { ids: was.ids, c: was.c, v: was.v, bench: was.bench || null, round: st.round }; l.oppName = was.name; if (was.league) l.name = was.league; save(); }
    }
    if (headerActions) headerActions.innerHTML = `<button type="button" class="lc-import-btn" data-hh-add>+ Add a league</button>`;
    const me = rv.mine();
    root.innerHTML = `${rv.switchHtml()}<div class="hh-wrap">${leagues.map((l, i) => leagueHtml(me, l, i)).join("")}
      <button type="button" class="hh-addl" data-hh-add>+ Add another league</button></div>`;
  }

  // ---------- events ----------
  const find = (id) => leagues.find((l) => l.id === id);
  function openImporter(l, lineupOnly) {
    const I = window.SchoopsImporter;
    if (!I || !l) return;
    const o = l.opp;
    const st = S().getState();
    const opts = lineupOnly && o ? { presetIds: o.ids, presetBench: o.bench || (() => { const t = R().teamStats(o.ids, { c: o.c, v: o.v }); return t ? t.players.filter((p) => !t.starterIds.has(p.id)).map((p) => p.id) : []; })() } : {};
    I.open({ target: "rival", title: lineupOnly ? `${l.oppName || "Opponent"}'s lineup` : `${l.name}: import ${l.oppName || "your opponent"}'s team`, saveLabel: lineupOnly ? "Save lineup" : "Save opponent", ...opts,
      onSave(ids, roles) {
        const prev = l.opp || {};
        l.opp = { ids: ids.slice(0, 15), c: (roles && roles.c) || (lineupOnly ? prev.c : null) || null, v: (roles && roles.v) || (lineupOnly ? prev.v : null) || null,
          bench: roles && Array.isArray(roles.bench) ? roles.bench : (lineupOnly ? prev.bench : null) || null, round: lineupOnly ? prev.round || st.round : st.round };
        l.open = true;
        save();
        R().setView("h2h");
        S().setActiveNav("court");
      } });
  }
  function onClick(e) {
    const t = e.target;
    if (!t.closest || !document.querySelector(".hh-wrap") && !t.closest("[data-hh-add]")) return;
    if (t.closest("[data-hh-add]")) { addLeague(); S().render(); return; }
    const fold = t.closest("[data-hh-fold]");
    if (fold) { const l = find(fold.dataset.hhFold); if (l) { l.open = !l.open; save(); S().render(); } return; }
    const imp = t.closest("[data-hh-import]");
    if (imp) { openImporter(find(imp.dataset.hhImport), false); return; }
    const lu = t.closest("[data-hh-lineup]");
    if (lu) { openImporter(find(lu.dataset.hhLineup), true); return; }
    const del = t.closest("[data-hh-del]");
    if (del) { const l = find(del.dataset.hhDel); if (l && window.confirm(`Remove ${l.name}? This can't be undone.`)) { leagues = leagues.filter((x) => x !== l); save(); S().render(); } return; }
    const sd = t.closest("[data-hh-side]");
    if (sd) { const [id, side] = sd.dataset.hhSide.split(":"); const l = find(id); if (l) { l.side = side; save(); S().render(); } return; }
    const pl = t.closest("[data-hh-player]");
    if (pl) { S().openInspector(pl.dataset.hhPlayer); }
  }
  function onChange(e) {
    const ln = e.target.closest && e.target.closest("[data-hh-lname]");
    if (ln) { const l = find(ln.dataset.hhLname); if (l) { l.name = ln.value.trim() || l.name; save(); S().render(); } return; }
    const cp = e.target.closest && e.target.closest("[data-hh-cap], [data-hh-vc]");
    if (cp) {
      const l = find(cp.dataset.hhCap || cp.dataset.hhVc);
      if (l && l.opp) {
        if (cp.dataset.hhCap) { l.opp.c = cp.value; if (l.opp.v === cp.value) l.opp.v = null; } else { l.opp.v = cp.value; if (l.opp.c === cp.value) l.opp.c = null; }
        save(); S().render();
      }
      return;
    }
    const on = e.target.closest && e.target.closest("[data-hh-oname]");
    if (on) { const l = find(on.dataset.hhOname); if (l) { l.oppName = on.value.trim() || l.oppName; save(); S().render(); } }
  }
  function onKey(e) {
    if (e.key === "Enter" && e.target.matches && e.target.matches("[data-hh-lname], [data-hh-oname]")) e.target.blur();
  }

  function css() {
    const s = document.createElement("style");
    s.textContent = `
      .hh-wrap { display: flex; flex-direction: column; gap: 12px; padding: 14px 18px 24px; }
      .hh-league { background: #0D0D10; border: 1px solid var(--border-subtle); border-radius: 12px; padding: 6px 16px 16px; min-width: 0; }
      .hh-league.closed { padding-bottom: 6px; }
      .hh-head { display: flex; align-items: center; gap: 10px; min-height: 44px; }
      .hh-fold { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 44px; padding: 0; border: none; background: none; color: var(--text-primary); font-family: var(--sans); text-align: left; cursor: pointer; }
      .hh-chev { flex-shrink: 0; color: var(--text-tertiary); transition: transform 160ms cubic-bezier(0.2, 0, 0, 1); }
      .hh-fold[aria-expanded="true"] .hh-chev { transform: rotate(90deg); }
      .hh-fold:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 6px; }
      .hh-ln { font-size: 15px; font-weight: 650; white-space: nowrap; }
      .hh-vs { font-size: 13px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .hh-sum { display: inline-flex; align-items: baseline; gap: 6px; font-family: var(--mono); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .hh-sum-v { color: var(--text-tertiary); }
      .hh-sum-p { margin-left: 6px; font-size: 12px; padding: 2px 7px; border-radius: 99px; background: rgba(255, 255, 255, 0.05); }
      .hh-sum-p.win, .hh-mid.win { color: var(--pos); } .hh-sum-p.lose, .hh-mid.lose { color: var(--neg-soft); } .hh-sum-p.even, .hh-mid.even { color: var(--warn-bright); }
      .hh-names { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin: 2px 0 12px; font-size: 12px; color: var(--text-tertiary); }
      .hh-names label { display: inline-flex; align-items: center; gap: 6px; }
      .hh-names input { width: 140px; height: 28px; padding: 0 8px; border-radius: 7px; border: 1px solid var(--border-subtle); background: var(--bg-input); color: var(--text-primary); font: 12.5px var(--sans); }
      .hh-names input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .hh-acts { margin-left: auto; display: inline-flex; gap: 6px; flex-wrap: wrap; }
      .hh-acts .ghost-btn, .hh-acts .lc-import-btn { height: 30px; font-size: 12px; }
      .hh-del:hover { color: var(--neg-soft); }
      .hh-empty { padding: 14px; border-radius: 10px; border: 1px dashed var(--border-default); font-size: 13px; line-height: 1.55; color: var(--text-secondary); text-wrap: pretty; }
      .hh-empty b { color: var(--text-primary); }
      .hh-old { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; background: rgba(255, 196, 0, 0.08); color: #e8c25a; font-size: 12px; line-height: 1.5; }
      .hh-board { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 14px; padding: 12px 4px; }
      .hh-side { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
      .hh-side.them { align-items: flex-end; text-align: right; }
      .hh-who { font-size: 13px; font-weight: 650; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .hh-side.me .hh-who { color: #A5AEFF; }
      .hh-score { display: flex; align-items: baseline; gap: 6px; font-family: var(--mono); }
      .hh-side.them .hh-score { flex-direction: row-reverse; }
      .hh-score b { font-size: 30px; line-height: 1.1; font-variant-numeric: tabular-nums; }
      .hh-score small { font-size: 12px; color: var(--text-tertiary); }
      .hh-games { font-size: 12.5px; color: var(--text-secondary); cursor: help; }
      .hh-games b { font-family: var(--mono); font-size: 14px; color: var(--text-primary); }
      .hh-lost { color: var(--neg-soft); }
      .hh-mid { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 116px; padding: 8px 12px; border-radius: 12px; background: rgba(255, 255, 255, 0.03); cursor: help; }
      .hh-pct { font-family: var(--mono); font-size: 28px; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; }
      .hh-pl { font-size: 10.5px; color: var(--text-tertiary); }
      .hh-bar { width: 90px; height: 4px; border-radius: 2px; background: rgba(255, 255, 255, 0.08); overflow: hidden; margin-top: 4px; }
      .hh-bar i { display: block; height: 100%; background: currentColor; transform-origin: left; transition: transform 300ms cubic-bezier(0.2, 0, 0, 1); }
      .hh-capedit { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin: 0 4px 12px; font-size: 12px; color: var(--text-tertiary); }
      .hh-capedit label { display: inline-flex; align-items: center; gap: 5px; color: var(--text-secondary); font-weight: 600; }
      .hh-capedit select { height: 28px; max-width: 170px; border-radius: 7px; background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border-default); font: 12.5px var(--sans); }
      .hh-watch { margin: 0 4px 10px; font-size: 12px; color: var(--text-tertiary); text-wrap: pretty; }
      .hh-watch .linklike { color: var(--text-secondary); }
      .hh-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
      .hh-colh { font-size: 11.5px; font-weight: 600; color: #A5AEFF; margin: 0 0 4px 4px; }
      .hh-col.them .hh-colh { color: var(--warn-bright); }
      .hh-benchh { margin: 8px 4px 2px; font-size: 11px; color: var(--text-tertiary); }
      .hh-p { width: 100%; display: flex; align-items: center; gap: 9px; padding: 5px 4px; border: none; border-top: 1px solid rgba(255, 255, 255, 0.04); background: transparent; color: var(--text-primary); text-align: left; font-family: var(--sans); cursor: pointer; border-radius: 6px; }
      @media (hover: hover) { .hh-p:hover { background: var(--bg-hover); } }
      .hh-p.bench, .hh-p.drop { opacity: 0.62; }
      .hh-pn { flex: 1; min-width: 0; display: flex; flex-direction: column; }
      .hh-pn > span { font-size: 13px; font-weight: 550; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .hh-pn small { font-size: 11px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .hh-st.on { color: var(--pos); font-weight: 600; } .hh-st.inbench { color: var(--warn-bright); } .hh-st.done { color: var(--text-secondary); } .hh-st.out { color: var(--neg-soft); font-weight: 600; }
      .hh-c, .hh-vc { font-style: normal; font-size: 9px; font-weight: 800; padding: 0 4px; border-radius: 4px; line-height: 14px; }
      .hh-c { background: var(--warn); color: #161004; } .hh-vc { background: var(--accent); color: #fff; }
      .hh-ps { font-family: var(--mono); text-align: right; display: flex; flex-direction: column; line-height: 1.1; flex-shrink: 0; }
      .hh-ps b { font-size: 14px; } .hh-ps small { font-size: 10px; color: var(--text-tertiary); }
      .hh-sidesw { display: none; }
      .hh-addl { align-self: flex-start; height: 34px; padding: 0 14px; border-radius: 9px; border: 1px dashed var(--border-default); background: transparent; color: var(--text-secondary); font: 600 12.5px var(--sans); cursor: pointer; }
      @media (hover: hover) { .hh-addl:hover { color: var(--text-primary); border-style: solid; } }
      @media (max-width: 760px) {
        .hh-wrap { padding: 10px; gap: 10px; }
        .hh-league { padding: 4px 12px 12px; }
        .hh-board { gap: 8px; padding: 8px 0; } .hh-score b { font-size: 22px; } .hh-mid { min-width: 84px; padding: 6px; } .hh-pct { font-size: 20px; } .hh-bar { width: 64px; }
        .hh-cols { grid-template-columns: 1fr; }
        .hh-cols[data-side="me"] .hh-col.them, .hh-cols[data-side="them"] .hh-col.me { display: none; }
        .hh-colh { display: none; }
        .hh-sidesw { display: flex; gap: 2px; margin: 0 0 8px; padding: 3px; border-radius: 10px; background: rgba(255, 255, 255, 0.04); border: 1px solid var(--border-subtle); }
        .hh-sidesw button { flex: 1; height: 32px; border: none; border-radius: 7px; background: transparent; color: var(--text-secondary); font: 600 13px var(--sans); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .hh-sidesw button.on { background: var(--bg-active); color: var(--text-primary); }
        .hh-names { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        .hh-names label { flex-direction: column; align-items: stretch; gap: 3px; font-size: 11px; }
        .hh-names input { width: 100%; }
        .hh-acts { grid-column: 1 / -1; margin-left: 0; }
        .hh-gw { display: none; }
        .hh-sum { font-size: 12.5px; }
      }`;
    document.head.appendChild(s);
  }

  function init() {
    if (!window.SCHOOPS) return;
    load();
    css();
    document.addEventListener("click", onClick);
    document.addEventListener("change", onChange);
    document.addEventListener("keydown", onKey);
    window.SchoopsH2H = { render, count: () => leagues.filter((l) => l.opp).length, leagues: () => leagues.slice() };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
