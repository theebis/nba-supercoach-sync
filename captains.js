/* SCHOOPS: Captain picks (front page)
 * A strip above the Market table: the top 3 captain options for this round, which one to make
 * Captain (C) and Vice-Captain (VC), a one-line reason each, and each player's chance of being
 * the top scorer. "My team" uses your starters (or your squad if your court isn't set);
 * "Everyone" uses the whole league so it's useful before you've added a team.
 * Chances come from a simulation using each player's likely range (same spread the Trade Lab uses).
 */
(function () {
  "use strict";

  const HIDE_KEY_DESKTOP = "schoops_captains_hidden";
  const HIDE_KEY_PHONE = "schoops_captains_hidden_m2";
  const MODE_KEY = "schoops_captains_mode";
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (err) { return null; } },
    set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (err) {} }
  };
  const isPhone = () => window.matchMedia("(max-width: 760px)").matches;
  const hideKey = () => (isPhone() ? HIDE_KEY_PHONE : HIDE_KEY_DESKTOP);
  const isOut = (p) => (window.SCHOOPS && window.SCHOOPS.isOutNow ? window.SCHOOPS.isOutNow(p) : (!!p.injuryStatus && /^(out|susp)/i.test(String(p.injuryStatus))));

  let collapsed = store.get(hideKey()) === "1";
  let mode = store.get(MODE_KEY) || "team";
  let simCache = { key: "", chances: {} };
  const LOCK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;

  function injectStyles() {
    const style = document.createElement("style");
    style.textContent = `
      .cp { flex-shrink: 0; border-bottom: 1px solid var(--border-subtle); padding: 10px 18px 12px; background: rgba(var(--th-ink, 255, 255, 255), 0.008); }
      .cp.hide { display: none; }
      .cp-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; min-height: 26px; }
      .cp-title { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
      .cp-title b { font-size: 13px; font-weight: 600; color: var(--text-primary); white-space: nowrap; }
      .cp-title span { font-size: 11.5px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .cp-ctrls { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
      .cp-seg { display: inline-grid; grid-auto-flow: column; gap: 2px; padding: 2px; border-radius: 7px; background: var(--bg-input); border: 1px solid var(--border-subtle); }
      .cp-seg button { height: 22px; padding: 0 9px; border: none; border-radius: 5px; background: transparent; color: var(--text-tertiary);
        font-size: 11.5px; font-weight: 500; cursor: pointer; white-space: nowrap; transition: color 120ms ease, background-color 120ms ease; }
      .cp-seg button.on { background: var(--bg-active); color: var(--text-primary); }
      .cp-btn { height: 26px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--border-default); background: transparent; color: var(--text-secondary);
        font-size: 11.5px; font-weight: 500; cursor: pointer; white-space: nowrap; transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease, transform 160ms var(--ease-press); }
      .cp-btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
      .cp-btn.quiet { border-color: transparent; color: var(--text-tertiary); }
      .cp-btn:active { transform: scale(0.97); }
      .cp-btn:disabled { opacity: 0.5; cursor: default; transform: none; }
      @media (hover: hover) {
        .cp-btn:hover:not(:disabled) { color: var(--text-primary); background: var(--bg-hover); }
        .cp-btn.primary:hover:not(:disabled) { background: var(--th-accent-ink, #7F8BF5); color: #fff; }
        .cp-seg button:hover:not(.on) { color: var(--text-secondary); }
      }
      .cp-btn:focus-visible, .cp-seg button:focus-visible, .cp-card:focus-visible, .cp-line:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

      .cp-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
      .cp-card { position: relative; display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; gap: 10px; align-items: center;
        padding: 10px 12px 12px; border-radius: 10px; border: 1px solid var(--border-subtle); background: var(--bg-elevated);
        color: var(--text-primary); text-align: left; cursor: pointer; overflow: hidden; min-width: 0;
        transition: border-color 120ms ease, background-color 120ms ease, transform 160ms var(--ease-press); }
      .cp-card:active { transform: scale(0.985); }
      @media (hover: hover) { .cp-card:hover { border-color: var(--border-strong); } }
      .cp-card.c { border-color: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.42); background: linear-gradient(180deg in oklab, rgba(var(--th-indigo-rgb, 110, 123, 242), 0.10), rgba(var(--th-indigo-rgb, 110, 123, 242), 0.02)), var(--bg-elevated); }
      .cp-role { width: 26px; height: 22px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center;
        font-size: 11px; font-weight: 700; letter-spacing: 0.02em; background: var(--bg-active); color: var(--text-secondary); white-space: nowrap; }
      .cp-card.c .cp-role { background: var(--accent); color: #fff; }
      .cp-card.vc .cp-role { background: var(--accent-soft); color: var(--th-accent-ink, #A5AEFF); }
      .cp-mid { min-width: 0; }
      .cp-name { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; min-width: 0; }
      .cp-name > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .cp-lock { display: inline-flex; align-items: center; gap: 3px; flex-shrink: 0; padding: 1px 6px 1px 5px; border-radius: 4px; background: rgba(var(--th-ink, 255, 255, 255), 0.06); color: var(--text-tertiary); font-size: 10px; font-weight: 600; letter-spacing: 0.02em; text-transform: uppercase; }
      .cp-lock svg { width: 9px; height: 9px; }
      @media (max-width: 760px) { .cp-lock { padding: 2px 4px; } .cp-lock span { display: none; } }
      .cp-card.is-locked .cp-num b { color: var(--text-secondary); }
      .cp-why { font-size: 11.5px; line-height: 1.4; color: var(--text-secondary); margin-top: 2px; text-wrap: pretty;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .cp-num { text-align: right; font-family: var(--mono); white-space: nowrap; }
      .cp-num b { display: block; font-size: 15px; font-weight: 600; color: var(--text-primary); }
      .cp-num small { display: block; font-size: 10.5px; color: var(--text-tertiary); margin-top: 1px; }
      .cp-bar { position: absolute; left: 12px; right: 12px; bottom: 5px; height: 3px; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.06); overflow: hidden; }
      .cp-bar i { display: block; height: 100%; border-radius: 2px; background: var(--text-tertiary); transform-origin: left; }
      .cp-card.c .cp-bar i { background: var(--accent); }
      .cp-card.vc .cp-bar i { background: var(--th-accent-ink, #8F99F5); }
      .cp-empty { font-size: 12px; color: var(--text-tertiary); padding: 6px 0; }

      /* Collapsed: one line with the picks, tap to open */
      .cp.min { padding: 0 18px; }
      .cp-line { width: 100%; min-height: 38px; display: flex; align-items: center; gap: 10px; border: none; background: transparent; color: var(--text-secondary);
        font-size: 12px; text-align: left; cursor: pointer; padding: 6px 0; min-width: 0; }
      .cp-line b { color: var(--text-primary); font-weight: 600; }
      .cp-line .cp-l-txt { min-width: 0; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .cp-line .cp-l-more { color: var(--text-tertiary); flex-shrink: 0; }
      @media (hover: hover) { .cp-line:hover .cp-l-more { color: var(--text-primary); } }

      @media (prefers-reduced-motion: no-preference) {
        .cp-bar i { transition: transform 320ms var(--ease-out); }
      }
      @media (max-width: 760px) {
        .cp { padding: 8px 12px 10px; }
        .cp.min { padding: 0 12px; }
        .cp-title span { display: none; }
        .cp-grid { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scroll-padding: 0 12px; gap: 8px; margin: 0 -12px; padding: 0 12px 2px; scrollbar-width: none; }
        .cp-grid::-webkit-scrollbar { display: none; }
        .cp-card { flex: 0 0 84%; scroll-snap-align: start; }
      }
    `;
    document.head.appendChild(style);
  }

  // Small seeded random generator so the chances don't wobble between renders
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Spread of a projection: from the likely range when we have it, else ~22% of the projection
  function sigmaOf(p) {
    if (window.SCHOOPS.projSigma) return window.SCHOOPS.projSigma(p);
    if (p.projIsOurs && p.projLo !== null && p.projHi !== null) return Math.max(4, (p.projHi - p.projLo) / 2.563); // middle-80% range
    return Math.max(6, (p.proj || 0) * 0.22);
  }
  // Chance each player is the pool's top scorer this round
  function topScorerChances(pool, key) {
    if (simCache.key === key) return simCache.chances;
    const N = 6000;
    const rand = rng(1234567);
    const wins = new Array(pool.length).fill(0);
    const sd = pool.map(sigmaOf);
    for (let s = 0; s < N; s++) {
      let best = -Infinity, bi = 0;
      for (let i = 0; i < pool.length; i++) {
        // Box-Muller normal draw
        const u = Math.max(rand(), 1e-9), v = rand();
        const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
        const x = (pool[i].proj || 0) + z * sd[i];
        if (x > best) { best = x; bi = i; }
      }
      wins[bi]++;
    }
    const chances = {};
    pool.forEach((p, i) => { chances[p.id] = wins[i] / N; });
    simCache = { key, chances };
    return chances;
  }

  function recentPpg(p) {
    const t = (p.formHistory || []).slice(-3);
    let pts = 0, g = 0;
    t.forEach(([, s, gp]) => { if (gp > 0) { pts += s; g += gp; } });
    return g ? pts / g : null;
  }

  // Which players can be captained in this mode, and a label explaining where they came from
  function getPool(state, all, mode, view) {
    if (mode === "team") {
      const squad = all.filter((p) => p.inSquad);
      if (!squad.length) return { players: [], source: "none" };
      const solver = window.SCHOOPS_SOLVER;
      const slots = (state.court && state.court.slots) || {};
      const starters = solver ? solver.STARTER_SLOTS.map((s) => slots[s.key]).filter(Boolean).map((id) => state.computedById[id]).filter(Boolean).map(view) : [];
      if (starters.length >= 5) return { players: starters, source: "starters" };
      return { players: squad, source: "squad" };
    }
    return { players: all, source: "all" };
  }

  // One-line reason, written from what actually sets this player apart from the other options
  function reasonFor(p, rank, top, chance, capPick) {
    // Locked players: the same reasons, from his numbers as they stood at tip-off
    const bits = [];
    const games = p.games || 0;
    const fewestOther = Math.min(...top.filter((q) => q.id !== p.id).map((q) => q.games || 0));
    const ppg = recentPpg(p);
    const bestPpg = Math.max(...top.map((q) => recentPpg(q) || 0));
    if (p.injuryStatus && p.locked) bits.push(isOut(p) ? "Was listed out at tip-off" : "Was day-to-day at tip-off");
    else if (p.injuryStatus) bits.push(isOut(p) ? "Listed out: only if he's cleared" : "Day-to-day: check he's playing before lockout");
    else if (rank === "c") {
      const next = top.find((q) => q.id !== p.id);
      bits.push(next && p.proj - next.proj >= 5 ? `highest projection by ${p.proj - next.proj} pts` : "highest projection");
    }
    if (games > fewestOther && games >= 3) bits.push(`${games} games this round`);
    else if (games < 3 && games > 0) bits.push(`only ${games} game${games === 1 ? "" : "s"}`);
    if (ppg !== null && ppg >= bestPpg - 0.5 && bits.length < 2) bits.push(`best scorer a game lately (${Math.round(ppg)})`);
    else if (ppg !== null && bits.length < 2) bits.push(`${Math.round(ppg)} a game over 3 rounds`);
    if (bits.length < 2 && p.projIsOurs && p.ppgLo !== null && p.expPpg && (p.ppgHi - p.ppgLo) <= p.expPpg * 0.7) bits.push("very consistent");
    let s = bits.slice(0, 2).join(", ");
    if (rank === "vc" && capPick) {
      const backup = `Backup if ${capPick.name.split(" ").slice(-1)[0]} sits`;
      s = s ? `${backup}. ${s.charAt(0).toUpperCase()}${s.slice(1)}` : backup;
    }
    return s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}.` : `Projected ${p.proj}.`;
  }

  // "My team" needs a squad; until there is one, show Everyone (the saved choice is kept)
  function effectiveMode(state) {
    const hasSquad = Object.values(state.computedById || {}).some((p) => p.inSquad);
    return hasSquad ? mode : "all";
  }

  // ---------- lockout ----------
  // Once a player's first game of the round tips off he can't be made captain any more, so his odds are only
  // worth anything as they stood BEFORE that game. Locked players use the projection frozen at tip-off
  // (p.lock, saved by the data sync); later news or scores never move them.
  function firstTips(state) {
    const tips = {};
    ((state.fixtures || {})[String(state.round)] || []).forEach((g) => {
      const ms = Date.parse(g.t);
      if (Number.isNaN(ms)) return;
      [g.home, g.away].forEach((t) => { if (t && (!tips[t] || ms < tips[t])) tips[t] = ms; });
    });
    return tips;
  }
  function asAtLockout(p, state, tips) {
    const tip = tips[p.team];
    if (!tip || Date.now() < tip) return p;
    const L = p.lock;
    // No sync since his tip-off yet: today's numbers are still the pre-game ones
    if (!L) return { ...p, locked: true, lockTip: tip };
    const ours = state.projSource !== "sc" && L.proj !== null && L.proj !== undefined;
    return {
      ...p, locked: true, lockTip: tip,
      proj: ours ? L.proj : (L.sc_proj ?? p.proj),
      projIsOurs: ours && p.projIsOurs,
      projLo: ours ? (L.lo ?? null) : null, projHi: ours ? (L.hi ?? null) : null,
      ppgLo: L.ppg_lo ?? p.ppgLo, ppgHi: L.ppg_hi ?? p.ppgHi, expPpg: L.exp_ppg ?? p.expPpg,
      expGames: L.exp_games ?? p.expGames, injuryStatus: L.injury || null
    };
  }

  function pickCaptains(state, mode) {
    const tips = firstTips(state);
    const view = (p) => asAtLockout(p, state, tips);
    const all = Object.values(state.computedById || {}).map(view)
      .filter((p) => !p.isInactive && !p.isLikelyDnp && (p.proj || 0) > 0);
    const pool = getPool(state, all, mode, view);
    if (!pool.players.length) return { pool, top: [] };
    const ranked = [...pool.players].filter((p) => (p.proj || 0) > 0).sort((a, b) => (b.proj - a.proj) || (b.games - a.games));
    const simPool = ranked.slice(0, mode === "team" ? 15 : 25);
    const key = `${state.round}|${state.projSource}|${state.rangeLevel}|${mode}|${simPool.map((p) => `${p.id}:${p.proj}:${p.projLo ?? ""}:${p.projHi ?? ""}`).join(",")}`;
    const chances = topScorerChances(simPool, key);
    const top = ranked.slice(0, 3);
    // Captain: highest projection. Vice-captain: next best who isn't on the injury report (Available is healthy)
    const cap = top[0];
    const vc = ranked.slice(1).find((p) => !p.injuryStatus && !(p.injuryOfficial && p.injuryOfficial !== "Available")) || top[1];
    return { pool, top, cap, vc, chances };
  }

  function render() {
    const el = document.getElementById("captainPicks");
    if (!el || !window.SCHOOPS) return;
    const state = window.SCHOOPS.getState();
    const onMarket = state.activeNav === "market";
    el.classList.toggle("hide", !onMarket || !state.computedById || !Object.keys(state.computedById).length);
    if (!onMarket) return;
    const { escapeHtml, renderAvatar } = window.SCHOOPS;
    const hasSquad = Object.values(state.computedById).some((p) => p.inSquad);
    const mode = effectiveMode(state);
    // Open by default on both desktop and phones (owner, 3 Dec: captain picks are key info; users can still Hide)
    const isMin = collapsed === true;
    const res = pickCaptains(state, mode);
    const { top, cap, vc, chances, pool } = res;
    const pct = (p) => `${Math.round((chances[p.id] || 0) * 100)}%`;
    const roleOf = (p) => (cap && p.id === cap.id ? "c" : vc && p.id === vc.id ? "vc" : "");
    // Show C, VC, then the best other option, in that order
    const cards = cap ? [cap, vc, ...top.filter((p) => p.id !== cap.id && (!vc || p.id !== vc.id))].filter(Boolean).slice(0, 3) : [];
    const where = pool.source === "starters" ? "from your starting 10" : pool.source === "squad" ? "from your squad" : "from every player";

    el.classList.toggle("min", isMin);
    // Ledger on the plate: your squad's value and projected cash, and the league's top cash cow
    const fm = window.SCHOOPS.formatMoney;
    const all = Object.values(state.computedById);
    const mine = all.filter((p) => p.inSquad);
    const value = mine.reduce((s, p) => s + (p.price || 0), 0);
    const cash = mine.reduce((s, p) => s + (p.priceChange || 0), 0);
    const cow = all.filter((p) => !p.isInactive).sort((a, b) => b.priceChange - a.priceChange)[0];
    const modeSeg = hasSquad ? `<span class="lp-modes" role="group" aria-label="Pick from">
        <button type="button" class="lp-tb ${mode === "team" ? "on" : ""}" data-cp-mode="team" aria-pressed="${mode === "team"}">My team</button>
        <button type="button" class="lp-tb ${mode === "all" ? "on" : ""}" data-cp-mode="all" aria-pressed="${mode === "all"}">Everyone</button></span>` : "";
    if (isMin) {
      el.innerHTML = cap ? `
        <button type="button" class="lp-line" data-cp-toggle aria-expanded="false">
          <span class="lp-k">Round ${state.round}</span><span class="lp-line-t">Who to captain</span>
          <span class="lp-line-p">${escapeHtml(cap.name)} <b>${pct(cap)}</b>${vc ? `&emsp;Vice-captain ${escapeHtml(vc.name)}` : ""}</span>
          <span class="lp-tb">Show</span>
        </button>` : "";
      return;
    }

    // "Use C and VC" sets them in My Squad; only offered when the picks are your starters and differ from what's set
    const court = state.court || {};
    // Locked players can't be made C / VC any more, so don't offer to set them
    const canApply = mode === "team" && pool.source === "starters" && cap && !cap.locked && !(vc && vc.locked);
    const alreadySet = canApply && court.captainId === cap.id && (!vc || court.viceCaptainId === vc.id);
    const ROLE = { c: "Captain", vc: "Vice-captain" };

    el.innerHTML = `
      <div class="lp-col lp-lead">
        <div class="lp-k">Round ${state.round}<span class="lp-where">&ensp;${escapeHtml(where.replace(/^from /, "from "))}</span></div>
        <div class="lp-top">${modeSeg}
          ${canApply ? `<button type="button" class="lp-tb lp-apply" data-cp-apply ${alreadySet ? "disabled" : ""} title="Set these as Captain and Vice-captain in My Squad">${alreadySet ? "Set in My Squad" : "Use C and VC"}</button>` : ""}
          <button type="button" class="lp-tb lp-hide" data-cp-toggle aria-expanded="true" title="Shrink to one line">Hide</button></div>
        <div class="lp-t">Who to captain</div>
        <div class="lp-ledger">
          <div class="lp-lg"><span>Squad value</span><b>${mine.length ? `$${(value / 1e6).toFixed(2)}M` : "&ndash;"}</b></div>
          <div class="lp-lg"><span>Projected cash gen</span><b class="${cash > 0 ? "up" : cash < 0 ? "down" : ""}">${mine.length ? escapeHtml(fm(cash)) : "&ndash;"}</b></div>
          <div class="lp-lg"><span>Top cash cow</span><b>${cow ? `<span class="lp-cow" data-cp-player="${escapeHtml(cow.id)}" role="button" tabindex="0">${escapeHtml(cow.name)}</span>` : "&ndash;"}</b></div>
        </div>
      </div>
      ${cards.length ? cards.map((p) => {
        const role = roleOf(p);
        const chance = chances[p.id] || 0;
        const range = p.projIsOurs && p.ppgLo !== null ? `averages ${p.ppgLo}–${p.ppgHi} a game this round` : "SuperCoach projection";
        const why = reasonFor(p, role, top, chance, cap).replace(/\.$/, "");
        const tag = p.locked
          ? `<span class="lp-tag" title="His first game started ${escapeHtml(new Date(p.lockTip).toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" }))}, so he can't be made captain now. His odds are frozen as they stood before that game.">Locked</span>`
          : p.injuryStatus ? `<span class="lp-tag ${isOut(p) ? "out" : "dtd"}">${isOut(p) ? "Out" : "DTD"}</span>` : "";
        return `
        <button type="button" class="lp-col lp-spec ${role}" data-cp-player="${escapeHtml(p.id)}" title="${escapeHtml(`${p.name}: projected ${p.proj} (${range}), ${p.games} games. As captain: ${p.proj * 2}. Click for details.`)}">
          <span class="lp-k">${role ? ROLE[role] : "Third pick"}${tag}</span>
          <span class="lp-who">${renderAvatar(p, 40)}<span class="lp-id"><span class="lp-nm">${escapeHtml(p.name)}</span><span class="lp-meta">${escapeHtml(p.team)}&ensp;${escapeHtml(p.pos)}&ensp;${p.games} game${p.games === 1 ? "" : "s"}</span></span></span>
          <span class="lp-fig-row"><span class="lp-fig">${Math.round(chance * 100)}<small>%</small></span>
            <span class="lp-sub"><span class="lp-sub-long">Chance of the top score.<br>Projected <b>${p.proj}</b>, ${escapeHtml(why.charAt(0).toLowerCase() + why.slice(1))}.</span><span class="lp-sub-short">proj <b>${p.proj}</b></span></span></span>
        </button>`;
      }).join("") : `<div class="lp-col lp-empty">No projections yet for this round.</div>`}`;
    if (window.SCLabGrain) requestAnimationFrame(() => window.SCLabGrain.paintPlate(el));
  }

  function init() {
    if (!window.SCHOOPS) return;
    injectStyles();
    const host = document.getElementById("marketViewSection");
    const strip = host && host.querySelector(".context-strip");
    if (!host || !strip) return;
    const el = document.createElement("section");
    el.className = "cp lab-plate";
    el.id = "captainPicks";
    el.setAttribute("aria-label", "Captain picks");
    strip.insertAdjacentElement("afterend", el);
    el.addEventListener("click", (e) => {
      const state = window.SCHOOPS.getState();
      if (e.target.closest("[data-cp-toggle]")) {
        collapsed = !collapsed;
        store.set(hideKey(), collapsed ? "1" : "0");
        render();
        return;
      }
      const m = e.target.closest("[data-cp-mode]");
      if (m) { mode = m.dataset.cpMode; store.set(MODE_KEY, mode); render(); return; }
      if (e.target.closest("[data-cp-apply]")) {
        const { cap, vc } = pickCaptains(state, effectiveMode(state));
        if (cap) {
          state.court.captainId = cap.id;
          state.court.viceCaptainId = vc ? vc.id : null;
          window.SCHOOPS.savePrefs();
          render();
        }
        return;
      }
      const card = e.target.closest("[data-cp-player]");
      if (card) window.SCHOOPS.openInspector(card.dataset.cpPlayer);
    });
    window.SCHOOPS.onRender(render);
    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
