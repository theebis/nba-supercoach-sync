/* SCHOOPS: Rivals (inside My Squad: "My team | Rivals").
   Add friends' teams (screenshot or pasted names through the importer, or their "Share" link -> "Add as rival"),
   then a mini-league ranks you all on this round's score (live once games start, else projected, frozen at
   tip-off like My Squad), cash generation and squad value. Tap a rival for the head-to-head: scores, captains,
   the players only one of you has (they decide the matchup), and their players you don't own as ideas for your
   next trade window (you can only see a rival's real team after lockout, so they're for next week).
   Rivals v2 (1 Dec 2026): a rival's lineup is read from their screenshot (app board "Bench" column / website
   "non-scoring" group, fixable in the review and via "Edit lineup") and used as is, never re-optimised (owner: what
   they set is what counts; lineups lock at each player's first game). Leagues are head-to-head, so each rival can
   be marked as this round's opponent: the matchup card shows both scores, the chance you win (simulation of both
   teams, updating live from ESPN), how many games each side has left and the players who decide it.
   Without a bench in the screenshot we assume their best lineup by our projections; their captain can be set.
   Saved in this browser only (localStorage "schoops_rivals_v1"). */
(function () {
  const KEY = "schoops_rivals_v1";
  const VIEW_KEY = "schoops_court_view";
  let rivals = [];
  // Which Versus sub-tab is showing (Batch 3A: Versus is its own page; My Squad only shows your team)
  let view = "h2h";
  let openId = null;

  const S = () => window.SCHOOPS;
  const esc = (t) => S().escapeHtml(t);
  const money = (v) => S().formatMoney(v);

  // Allow-list (Batch 3A): anything from a link, a backup file or another device is rebuilt field by field, with
  // ids checked and numbers coerced, never spread in as it came
  const idOf = (x) => { const s = String(x ?? ""); return /^[A-Za-z0-9_-]{1,24}$/.test(s) ? s : null; };
  const idList = (a, max = 15) => (Array.isArray(a) ? [...new Set(a.map(idOf).filter(Boolean))].slice(0, max) : []);
  const numOf = (x, lim) => { const n = Number(x); return x !== null && x !== "" && Number.isFinite(n) && Math.abs(n) <= lim ? n : undefined; };
  const txtOf = (x, max) => (typeof x === "string" ? x.slice(0, max) : "");
  function cleanSquad(e) {
    if (!e || typeof e !== "object") return null;
    const ids = idList(e.ids);
    if (!ids.length) return null;
    const c = idOf(e.c), v = idOf(e.v);
    const bench = Array.isArray(e.bench) ? idList(e.bench, 6).filter((id) => ids.includes(id)) : null;
    const out = { ids, c: c && ids.includes(c) ? c : null, v: v && ids.includes(v) ? v : null, bench: bench && bench.length ? bench : null };
    const rd = numOf(e.round, 100); if (rd !== undefined) out.round = Math.round(rd);
    if (e.from !== undefined) { const f = numOf(e.from, 100); if (f !== undefined) out.from = Math.round(f); }
    return out;
  }
  function cleanRival(r) {
    const sq = cleanSquad(r);
    const id = idOf(r && r.id);
    if (!sq || !id) return null;
    const out = { id, name: txtOf(r.name, 30) || "Coach", ids: sq.ids, c: sq.c, v: sq.v, bench: sq.bench,
      added: typeof r.added === "string" && !Number.isNaN(Date.parse(r.added)) ? new Date(r.added).toISOString() : new Date().toISOString() };
    if (r.history && typeof r.history === "object") {
      out.history = {};
      Object.keys(r.history).forEach((k) => { const n = Number(k); const h = Number.isInteger(n) && n > 0 && n <= 40 ? cleanSquad(r.history[k]) : null; if (h) { delete h.round; out.history[n] = h; } });
      if (!Object.keys(out.history).length) delete out.history;
    }
    if (r.bank && typeof r.bank === "object") { const rd = numOf(r.bank.round, 100), am = numOf(r.bank.amount, 1e9); if (rd !== undefined && am !== undefined) out.bank = { round: Math.round(rd), amount: am }; }
    const opp = numOf(r.oppRound, 100); if (opp !== undefined) out.oppRound = Math.round(opp);
    if (r.league) out.league = txtOf(r.league, 24);
    return out;
  }
  function load() {
    try { rivals = (JSON.parse(localStorage.getItem(KEY) || "[]") || []).map(cleanRival).filter(Boolean); } catch (e) { rivals = []; }
    try { const v = localStorage.getItem(VIEW_KEY); view = v === "rivals" || v === "season" || v === "h2h" ? v : "h2h"; } catch (e) { view = "h2h"; }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(rivals)); } catch (e) {} }
  // "team" = My Squad; anything else opens that Versus sub-tab
  function setView(v) {
    if (v === "team") { S().setActiveNav("court"); return; }
    view = v === "rivals" || v === "season" ? v : "h2h";
    try { localStorage.setItem(VIEW_KEY, view); } catch (e) {}
    S().setActiveNav("versus");
  }

  function add({ name, ids, c, v }) {
    const st = S().getState();
    const good = (ids || []).filter((id) => st.computedById[id]).slice(0, 15);
    if (!good.length) return null;
    // Unique even when two are added in the same millisecond (they'd share an id and open each other)
    const r = { id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, name: name || `Rival ${rivals.length + 1}`, ids: good,
      c: c && good.includes(c) ? c : null, v: v && good.includes(v) ? v : null, added: new Date().toISOString() };
    rivals.push(r);
    ensureHistory(r);
    save();
    openId = r.id;
    setView("rivals");
    return r;
  }

  // ---------- maths: the same rules as My Squad and Live ----------
  function teamStats(ids, pref) {
    const st = S().getState(), RL = S().roundLock, solver = window.SCHOOPS_SOLVER;
    const players = ids.map((id) => st.computedById[id]).filter(Boolean);
    if (!players.length || !solver) return null;
    const frozen = players.map((p) => (RL ? RL.frozen(p) : p));
    const byId = {};
    frozen.forEach((p) => { byId[p.id] = p; });
    let slots = pref && pref.slots, cap = pref && pref.c, vc = pref && pref.v;
    // A rival's lineup as read from their screenshot. 6 "non-scoring" = 5 bench + the starter not counting right now:
    // try each as the starter (must still make a legal lineup), the best-projected first
    let benchNote = "";
    if (!slots && pref && Array.isArray(pref.bench) && pref.bench.length >= 5 && solver.lineupFrom) {
      const bench = pref.bench.filter((id) => byId[id]);
      if (bench.length === 5) slots = solver.lineupFrom(frozen, bench);
      else if (bench.length === 6) {
        const order = bench.slice().sort((a, b) => (byId[b].proj || 0) - (byId[a].proj || 0));
        for (const starter of order) { slots = solver.lineupFrom(frozen, bench.filter((id) => id !== starter)); if (slots) { benchNote = byId[starter].name; break; } }
      }
    }
    const filled = slots ? solver.STARTER_SLOTS.filter((x) => slots[x.key] && byId[slots[x.key]]).length : 0;
    let assumed = false;
    if (filled < 5) {
      const sol = solver.solveOptimalLineup(frozen, {});
      slots = sol.slots;
      assumed = true;
      if (!cap || !byId[cap]) cap = sol.captainId;
      if (!vc || !byId[vc]) vc = sol.viceCaptainId;
    }
    const L = window.SchoopsLive;
    const live = L && L.ready && L.ready() && L.players ? L.players(players.map((p) => p.id)) : null;
    // Emergencies: a starter who won't play a game this round (out for every game left, or his games done without
    // playing) is replaced by the bench player in his position, as SuperCoach does (owner, 1 Dec: Boozer)
    const zero = (p) => {
      const cur = st.computedById[p.id] || p, lp = live && live[p.id];
      const out = (S().isOutNow ? S().isOutNow(cur) : /^(out|susp)/i.test(String(cur.injuryStatus || ""))) && Number(cur.expGames ?? 1) === 0;
      if (lp && lp.total > 0) return lp.played === 0 && !lp.inGame && !lp.now && (lp.left === 0 || out);
      return (Number(cur.games) || 0) === 0 || out;
    };
    let subs = [];
    if (solver.applyEmergencies && slots) ({ slots, subs } = solver.applyEmergencies(slots, byId, zero, cap));
    const ev = solver.evaluateLineup(slots, byId, cap, vc);
    const started = !!live && players.some((p) => live[p.id] && (live[p.id].played > 0 || live[p.id].inGame));
    const total = (key) => {
      if (!live) return null;
      let c = ev.captain;
      const lc = c && live[c.id];
      if (lc && lc.played === 0 && !lc.now && (lc.left === 0 || (lc.finish ?? 0) <= 0) && ev.viceCaptain) c = ev.viceCaptain;
      const vals = ev.starters.map((p) => ({ id: p.id, v: live[p.id] ? live[p.id][key] : (key === "finish" ? p.proj : 0) }));
      let drop = null;
      if (vals.length === 10) drop = vals.filter((x) => !c || x.id !== c.id).sort((a, b) => a.v - b.v)[0];
      const capV = c ? (vals.find((x) => x.id === c.id) || { v: 0 }).v : 0;
      return Math.round(vals.reduce((t, x) => t + (drop && x.id === drop.id ? 0 : x.v), 0) + capV);
    };
    const { projectPrice, DEFAULT_MAGIC_NUMBER } = window.SchoopsPricing;
    const magic = st.magicNumber || DEFAULT_MAGIC_NUMBER;
    // cashLocked = price changes of players whose round is over (their games are all done: the change is settled);
    // the rest is still to come (Batch 3A: "+$1.20M locked · +$2.97M to come")
    let cashProj = 0, cashLive = 0, cashLocked = 0;
    frozen.forEach((p) => {
      cashProj += p.priceChange || 0;
      const lp = live && live[p.id];
      if (lp && started) {
        const cur = st.computedById[p.id] || p;
        const canPlay = (cur.proj || 0) > 0 && Number(cur.expGames ?? 1) > 0;
        const games = lp.played + (canPlay ? lp.left + (lp.now && !lp.inGame ? 1 : 0) : 0);
        const ch = p.isInactive ? 0 : (lp.roundFinish ? lp.roundFinish.priceChange : projectPrice(p, games ? lp.finish : 0, games, magic) - p.price);
        cashLive += ch;
        if (lp.total > 0 && lp.left === 0 && !lp.now && !lp.inGame) cashLocked += ch;
      } else cashLive += p.priceChange || 0;
    });
    return {
      players, frozen, byId, ev, assumed, live, started,
      proj: ev.totalProj, soFar: started ? total("sc") : 0, finish: started ? total("finish") : ev.totalProj,
      cash: started ? cashLive : cashProj, cashProj, cashLocked: started ? cashLocked : 0, value: players.reduce((t, p) => t + p.price, 0),
      starterIds: new Set(ev.starters.map((p) => p.id)), captain: ev.captain, vice: ev.viceCaptain, subs, benchNote
    };
  }

  // Your own bank and trades this round (owner, 2 Dec: they showed "—"): from My Squad → Season (bank carried by your
  // trades, worked out from the squad saved each round), else the bank you typed in Trade Advisor.
  function myBank() {
    const SS = window.SchoopsSeason, R = curRound();
    let b = SS && SS.bankFor ? SS.bankFor(R) : null;
    if (b === null || b === undefined) { const tl = S().getState().tradeLab; const m = tl && Number(tl.bankM); if (m > 0) b = m * 1e6; }
    return b === null || b === undefined ? `<span class="muted" title="Type your bank in Trade Advisor (or My Squad → Season)">?</span>` : `$${(b / 1e6).toFixed(2)}M`;
  }
  function myTrades() {
    const SS = window.SchoopsSeason;
    const n = SS && SS.tradeCount ? SS.tradeCount(curRound()) : null;
    return n === null || n === undefined ? `<span class="muted" title="Shows once last round's squad is in My Squad → Season">–</span>` : String(n);
  }
  // Owner, 2 Dec: each coach's projected team-value gain this round = their 15 players' projected price changes (frozen at tip-off)
  // Once the round is under way: the live estimate, split into settled ("locked") and still to come
  const valueGain = (t) => (t.started ? t.cash : Object.values(t.byId || {}).reduce((sum, q) => sum + (Number(q.priceChange) || 0), 0));
  const fmtM = (v) => `${v >= 0 ? "+" : "−"}$${(Math.abs(v) / 1e6).toFixed(2)}M`;
  function valueHtml(t) {
    const g = valueGain(t);
    const c = (v) => (v > 0 ? "pos-text" : v < 0 ? "neg-text" : "");
    if (!t.started) return `<span class="${c(g)}" title="Projected: team value $${((t.value + g) / 1e6).toFixed(2)}M after this round">${fmtM(g)}</span>`;
    const locked = t.cashLocked || 0, toCome = g - locked;
    const tip = `Live estimate: team value $${((t.value + g) / 1e6).toFixed(2)}M after this round. Locked = players whose games this round are all done.`;
    return `<span class="rv-val" title="${tip}"><span class="rv-val-desk">${locked ? `<span class="${c(locked)}">${fmtM(locked)}</span> <small>locked</small> ` : ""}<span class="${c(toCome)}">${fmtM(toCome)}</span> <small>to come</small></span><span class="rv-val-mob ${c(g)}">${fmtM(g)}</span></span>`;
  }
  function mine() {
    const st = S().getState();
    const ids = S().getSquadPlayers().map((p) => p.id);
    if (!ids.length) return null;
    return teamStats(ids, { slots: st.court && st.court.slots, c: st.court && st.court.captainId, v: st.court && st.court.viceCaptainId });
  }

  // ---------- view ----------
  function switchHtml() {
    return `<div class="rv-switch" role="tablist" aria-label="Head-to-head matchups, tracked coaches or season">
      ${window.SchoopsH2H ? `<button type="button" role="tab" aria-selected="${view === "h2h"}" class="${view === "h2h" ? "on" : ""}" data-rv-view="h2h"><span class="rv-long">H2H Matchups</span><span class="rv-short-l">H2H</span>${window.SchoopsH2H.count() ? ` <b>${window.SchoopsH2H.count()}</b>` : ""}</button>` : ""}
      <button type="button" role="tab" aria-selected="${view === "rivals"}" class="${view === "rivals" ? "on" : ""}" data-rv-view="rivals">Tracked${rivals.length ? ` <b>${rivals.length}</b>` : ""}</button>
      ${window.SchoopsSeason ? `<button type="button" role="tab" aria-selected="${view === "season"}" class="${view === "season" ? "on" : ""}" data-rv-view="season">Season</button>` : ""}
    </div>`;
  }

  // "Darius Acuff Jr." -> "Acuff"
  const surname = (n) => String(n).replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/i, "").split(" ").slice(-1)[0];
  const signed = (v) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(Math.round(v))}`;
  const cls = (v) => (v > 0 ? "pos-text" : v < 0 ? "neg-text" : "");

  function playerRow(p, t, isCap) {
    const lp = t.live && t.live[p.id];
    const f = t.byId[p.id] || p;
    const mult = isCap ? 2 : 1;
    const score = t.started && lp ? `<b>${lp.sc * mult}</b><small>→ ${lp.finish * mult}</small>` : `<b>${Math.round(f.proj * mult)}</b><small>proj</small>`;
    const bench = !t.starterIds.has(p.id);
    return `<button type="button" class="rv-p ${bench ? "bench" : ""}" data-rv-player="${esc(p.id)}">
      ${S().renderAvatar(p, 30)}
      <span class="rv-pn"><span>${esc(p.name)}</span>${isCap ? `<i class="rv-c">C</i>` : ""}${bench ? `<i class="rv-b">bench</i>` : ""}</span>
      <span class="rv-ps">${score}</span>
    </button>`;
  }

  // ---------- Tracked coaches (owner, 1 Dec: "track player": team value, bank, this week's trades, carried over) ----------
  // r.history = { round: { ids, c, v, bench } }: his squad each round, from the screenshots you import (this round's,
  // or an earlier round's via "Add an earlier round"). Trades in round k = the difference from round k-1, at round k's
  // prices (the saved round file's price during the round; this round: today's). His bank (owner: you can't know a
  // rival's bank) is rebuilt like your Season tab: from SuperCoach's starting budget and his Round 1 team, then every
  // round's trades. A round missing in between stops the chain there (you can't tell when those trades happened).
  // r.bank = { round, amount } is an optional figure typed in, used when Round 1 isn't saved.
  const BUDGET = 164961000; // SuperCoach NBA 2026-27 starting budget (season.js)
  const curRound = () => Number(S().getState().liveRound || S().getState().round);
  const snaps = {}, loadingSnap = {};
  function snapPrices(k) {
    if (k === curRound()) return null; // today's prices
    if (snaps[k]) return snaps[k];
    if (!loadingSnap[k]) {
      loadingSnap[k] = fetch(S().historyUrl(k)).then((res) => (res.ok ? res.json() : Promise.reject(res.status))).then((d) => {
        const m = {}; (d.players || []).forEach((p) => { m[String(p.id)] = Number(p.price) || 0; });
        snaps[k] = m; S().render();
      }).catch(() => { snaps[k] = {}; S().render(); });
    }
    return undefined; // loading
  }
  // Price during round k (undefined while that round's file is loading)
  function priceAt(k, id) {
    if (k === curRound()) return ((S().getState().computedById[id] || {}).price) || 0;
    const m = snapPrices(k);
    if (m === undefined) return undefined;
    return m[String(id)] || ((S().getState().computedById[id] || {}).price) || 0;
  }
  function ensureHistory(r) {
    if (r.history && typeof r.history === "object") return;
    r.history = { [curRound()]: { ids: r.ids.slice(), c: r.c || null, v: r.v || null, bench: r.bench || null } };
  }
  function recordSquad(r, round) {
    ensureHistory(r);
    r.history[round || curRound()] = { ids: r.ids.slice(), c: r.c || null, v: r.v || null, bench: r.bench || null };
  }
  // Trades in round k: null = round k-1 not saved; undefined = prices still loading
  function tradesFor(r, k) {
    const h = r.history[k], prev = r.history[k - 1];
    if (!h || !prev) return null;
    const outs = prev.ids.filter((id) => !h.ids.includes(id)), ins = h.ids.filter((id) => !prev.ids.includes(id));
    const list = [];
    for (let j = 0; j < Math.max(outs.length, ins.length); j++) {
      const sell = outs[j] ? priceAt(k, outs[j]) : 0, buy = ins[j] ? priceAt(k, ins[j]) : 0;
      if (sell === undefined || buy === undefined) return undefined;
      list.push({ out: outs[j] || null, in: ins[j] || null, sell, buy });
    }
    return list;
  }
  // { amount } | { gap: round } | { loading: true } | null (nothing to start from)
  function bankAt(r, R) {
    ensureHistory(r);
    let start = null;
    if (r.history[1]) {
      let v = 0;
      for (const id of r.history[1].ids) { const pr = priceAt(1, id); if (pr === undefined) return { loading: true }; v += pr; }
      start = { round: 1, amount: BUDGET - v };
    } else if (r.bank && Number.isFinite(Number(r.bank.amount))) start = { round: Number(r.bank.round), amount: Number(r.bank.amount) };
    if (!start) return null;
    let b = start.amount;
    if (R >= start.round) {
      for (let k = start.round + 1; k <= R; k++) {
        const t = tradesFor(r, k);
        if (t === undefined) return { loading: true };
        if (t === null) return { gap: !r.history[k] ? k : k - 1 };
        b += t.reduce((x, y) => x + y.sell - y.buy, 0);
      }
    } else {
      for (let k = start.round; k > R; k--) {
        const t = tradesFor(r, k);
        if (t === undefined) return { loading: true };
        if (t === null) return { gap: k - 1 };
        b -= t.reduce((x, y) => x + y.sell - y.buy, 0);
      }
    }
    return { amount: b };
  }

  function h2h(me, r) {
    ensureHistory(r);
    const them = teamStats(r.ids, { c: r.c, v: r.v, bench: r.bench });
    if (!them) return "";
    const R = curRound(), st = S().getState();
    const nm = (id) => { const n = (st.computedById[id] || {}).name || "?"; const w = n.split(" "); return esc(w.length > 1 ? `${w[0][0]}. ${w.slice(1).join(" ")}` : n); };
    const M = (v) => `$${(v / 1e6).toFixed(2)}M`;
    const started = me && (me.started || them.started);
    const B = bankAt(r, R);
    const h = r.history[R];
    const trades = h ? tradesFor(r, R) : null;
    const tile = (label, body, sub) => `<div class="rv-big"><span class="rv-l">${label}</span><span class="rv-v">${body}</span>${sub ? `<span class="rv-note">${sub}</span>` : ""}</div>`;
    const vs = (a, b2) => `<b>${a}</b><span class="rv-vs">vs</span><b class="rv-them">${b2}</b>`;
    const score = me ? (started ? tile("Score", vs(me.soFar, them.soFar), `heading for ${me.finish} vs ${them.finish}`) : tile("Projected", vs(me.proj, them.proj), "frozen at each player's tip-off"))
      : tile(started ? "Score" : "Projected", `<b>${started ? them.soFar : them.proj}</b>`, started ? `heading for ${them.finish}` : "");
    const tv = tile("Team value", me ? vs(M(me.value), M(them.value)) : `<b>${M(them.value)}</b>`, "players' prices, as SuperCoach shows it");
    const savedRounds = Object.keys(r.history).map(Number).sort((x, y) => x - y);
    const missing = [];
    for (let k = 1; k < R; k++) if (!r.history[k]) missing.push(k);
    const addEarlier = missing.length ? `<label class="rv-addr">Add an earlier round <select data-rv-addround="${esc(r.id)}" aria-label="Import ${esc(r.name)}'s team for an earlier round"><option value="">Round…</option>${missing.slice().reverse().map((k) => `<option value="${k}">Round ${k}</option>`).join("")}</select></label>` : "";
    const bankTile = B && B.amount !== undefined
      ? tile("Bank", `<b class="${B.amount < 0 ? "neg-text" : ""}">${M(B.amount)}</b>`, `after Round ${R} trades${r.history[1] ? ", from the starting budget and every trade since Round 1" : ""}`)
      : B && B.loading ? tile("Bank", `<b class="muted-text">…</b>`, "working it out")
      : tile("Bank", `<b class="muted-text">?</b>`, B && B.gap ? `Round ${B.gap} isn't saved, so trades can't be followed past it. Add it below.`
        : `Add their Round 1 team (and each round since) and it's worked out from the starting budget and their trades, like your Season tab.`);
    const tradeList = trades === null ? `<span class="rv-note">Add their Round ${R - 1} team to see this round's trades</span>`
      : trades === undefined ? `<span class="rv-note">…</span>`
      : !trades.length ? `<span class="rv-note">No trades this round</span>`
      : trades.map((t) => `<div class="rv-trade"><span class="neg-text">${t.out ? nm(t.out) : "–"}</span><span class="rv-arr">→</span><span class="pos-text">${t.in ? nm(t.in) : "–"}</span><span class="rv-tp">${M(t.sell)} → ${M(t.buy)}</span></div>`).join("");
    const tradesTile = `<div class="rv-big rv-trades"><span class="rv-l">Trades this round${trades && trades.length ? ` <b>${trades.length}</b>` : ""}</span>${tradeList}</div>`;
    const rounds = Object.keys(r.history).map(Number).sort((x, y) => x - y);
    const grid = me && window.SchoopsH2H && window.SchoopsH2H.gridHtml ? window.SchoopsH2H.gridHtml(me, them, "You", r.name, { lid: r.id, editB: true, attr: "rv" }) : "";
    return `<section class="rv-card rv-h2h" aria-label="You versus ${esc(r.name)}">
      <div class="rv-h2h-head">
        <label class="rv-namefield"><span class="sr-only">Coach's name</span><input class="rv-name" data-rv-rename="${esc(r.id)}" value="${esc(r.name)}" maxlength="30" /></label>
        <span class="rv-head-acts">
          <button type="button" class="lc-import-btn" data-rv-update="${esc(r.id)}" title="Import this round's screenshot of their team (Round ${R})">New screenshot</button>
          <details class="rv-more">
            <summary class="ghost-btn" aria-label="More for ${esc(r.name)}" title="More">⋯</summary>
            <div class="rv-menu" role="menu">
              <button type="button" role="menuitem" data-rv-lineup="${esc(r.id)}">Edit lineup <small>who starts, who's on the bench</small></button>
              <button type="button" role="menuitem" data-rv-fill="${esc(r.id)}">Edit players <small>add or remove by hand</small></button>
              <button type="button" role="menuitem" class="rv-del" data-rv-remove="${esc(r.id)}">Stop tracking</button>
            </div>
          </details>
        </span>
      </div>
      ${r.ids.length < 15 ? `<div class="rv-missing" role="status"><span><b>${r.ids.length} of 15 players.</b> ${15 - r.ids.length} weren't picked up from the screenshot.</span>
        <button type="button" class="lc-import-btn" data-rv-fill="${esc(r.id)}">Add missing players</button></div>` : ""}
      ${!h || (rounds[rounds.length - 1] < R) ? `<div class="rv-missing" role="status"><span>This is ${esc(r.name)}'s Round ${rounds[rounds.length - 1]} team. Import this round's screenshot to see their trades and Round ${R}.</span></div>` : ""}
      <div class="rv-bigs rv-bigs4">${score}${tv}${bankTile}${tradesTile}</div>
      ${them.assumed ? `<div class="rv-assumed-note" role="status"><span><b>Lineup assumed.</b> The screenshot didn't show ${esc(r.name)}'s bench, so we've picked their best lineup.</span><button type="button" class="ghost-btn" data-rv-lineup="${esc(r.id)}">Set lineup</button></div>` : ""}
      ${grid || `<div class="rv-empty">Add your own squad in My team to compare player by player.</div>`}
      <div class="rv-rounds"><span class="rv-note">Rounds saved: ${savedRounds.map((k) => `R${k}`).join(" ")}. Saved in this browser.</span>${addEarlier}</div>
    </section>`;
  }

  // Spread of a projection (likely range when we have it). Removed by mistake with the old Rivals card (1 Dec): H2H went blank.
  const sigmaOf = (p) => (S().projSigma ? S().projSigma(p) : Math.max(6, (p.proj || 0) * 0.22));
  function playerOutlook(p, t) {
    const f = t.byId[p.id] || p;
    const lp = t.live && t.live[p.id];
    if (lp && (lp.played > 0 || lp.inGame || lp.left < lp.total)) {
      const left = lp.left + (lp.inGame ? 0.5 : lp.now ? 1 : 0);
      const mean = Math.max(0, lp.finish - lp.sc);
      const exp = Math.max(1, f.expGames || f.games || lp.total || 1);
      // 3-season H2H audit (4,400 matchups): shrinking remaining spread linearly with expected games left cuts
      // mid-round underconfidence from 6.2 to 2.6 pts ECE (pre-round stays untouched at 1.4 pts ECE).
      const rf = lp.roundFinish;
      const remExp = rf ? Math.max(0, (rf.remExp || 0) + (rf.ppg > 0 ? (rf.inGameRem || 0) / rf.ppg : (lp.inGame ? 0.5 : 0))) : left;
      return { has: lp.sc, mean, sd: mean > 0 ? sigmaOf(f) * Math.min(1, remExp / exp) : 0, left, out: lp.played === 0 && !lp.now && (lp.left === 0 || (lp.finish ?? 0) <= 0) };
    }
    const g = Number(f.games) || 0;
    return { has: 0, mean: Math.max(0, f.proj || 0), sd: (f.proj || 0) > 0 ? sigmaOf(f) : 0, left: g, out: (f.proj || 0) <= 0 };
  }
  // Chance you win: simulate both teams many times (a shared player gets the SAME result on both sides), each with its
  // real lineup: best 9 of 10 starters + captain x2 (vice-captain if the captain doesn't play). Antithetic pairs.
  function winChance(me, them, n = 2000) {
    const sides = [me, them].map((t) => {
      const st = t.ev.starters;
      const cap = t.captain && !playerOutlook(t.captain, t).out ? t.captain : (t.vice || t.captain);
      return { t, ids: st.map((p) => p.id), cap: cap ? cap.id : null, o: Object.fromEntries(st.map((p) => [p.id, playerOutlook(p, t)])) };
    });
    const ids = [...new Set(sides.flatMap((x) => x.ids))];
    let seed = 11;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, rnd()))) * Math.cos(2 * Math.PI * rnd());
    let wins = 0, z = null;
    const score = (side, Z) => {
      const vals = side.ids.map((id) => { const o = side.o[id]; return { id, v: o.has + (o.sd > 0 ? Math.max(-5, o.mean + o.sd * Z.get(id)) : o.mean) }; });
      let drop = null;
      if (vals.length === 10) drop = vals.filter((x) => x.id !== side.cap).sort((a, b) => a.v - b.v)[0];
      return vals.reduce((t, x) => t + (drop && x.id === drop.id ? 0 : x.v), 0) + ((vals.find((x) => x.id === side.cap) || { v: 0 }).v);
    };
    for (let k = 0; k < n; k++) {
      if (k % 2 === 0) { z = new Map(ids.map((id) => [id, gauss()])); }
      const Z = k % 2 === 0 ? z : new Map([...z].map(([id, v]) => [id, -v]));
      // to 0.01 of a point: the same players added in a different order mustn't decide a tie
      const a = Math.round(score(sides[0], Z) * 100), b = Math.round(score(sides[1], Z) * 100);
      wins += a > b ? 1 : a === b ? 0.5 : 0;
    }
    return { p: wins / n, sides };
  }
  // Players who decide it: starters only one side has (a shared player cancels out), plus captains (doubled), ranked
  // by how much is still to come and how uncertain it is
  function deciders(sim) {
    const [A, B] = sim.sides;
    const pick = (X, Y) => X.ids.map((id) => {
      const o = X.o[id], mult = id === X.cap ? 2 : 1, yMult = Y.ids.includes(id) ? (id === Y.cap ? 2 : 1) : 0;
      const net = mult - yMult;
      return { p: X.t.byId[id] || X.t.players.find((q) => q.id === id), o, cap: id === X.cap, both: yMult > 0, w: Math.abs(net) * (o.mean + o.sd), net };
    }).filter((x) => x.net > 0 && x.o.left > 0 && x.w > 0).sort((a, b) => b.w - a.w).slice(0, 4);
    return [pick(A, B), pick(B, A)];
  }
  const gamesLeft = (sim, k) => sim.sides[k].ids.reduce((t, id) => t + sim.sides[k].o[id].left, 0);

  function matchupCard(me, r) {
    const them = teamStats(r.ids, { c: r.c, v: r.v, bench: r.bench });
    if (!me || !them) return "";
    const sim = winChance(me, them);
    const pct = Math.round(sim.p * 100);
    const [dMe, dThem] = deciders(sim);
    const started = me.started || them.started;
    const gl = [gamesLeft(sim, 0), gamesLeft(sim, 1)];
    const over = started && gl[0] === 0 && gl[1] === 0;
    const fmtG = (g) => (Number.isInteger(g) ? String(g) : g.toFixed(1));
    const sideHtml = (label, t, g, cls2) => `<div class="mu-side ${cls2}">
        <span class="mu-who">${esc(label)}</span>
        <span class="mu-score">${started ? `<b>${t.soFar}</b><small>→ ${t.finish}</small>` : `<b>${t.proj}</b><small>projected</small>`}</span>
        <span class="mu-games"><b>${fmtG(g)}</b> game${g === 1 ? "" : "s"} left</span>
        <span class="mu-cap">C ${t.captain ? esc(surname(t.captain.name)) : "–"}</span>
      </div>`;
    const dRow = (x) => {
      const p = x.p;
      return `<button type="button" class="mu-d" data-rv-player="${esc(p.id)}">${S().renderAvatar(p, 26)}<span class="rv-pn"><span>${esc(p.name)}${x.cap ? ` <i class="rv-c">C</i>` : ""}</span><small>${started ? `${Math.round(x.o.has * (x.cap ? 2 : 1))} so far ` : ""}~${Math.round(x.o.mean * (x.cap ? 2 : 1))} to come ${fmtG(x.o.left)} game${x.o.left === 1 ? "" : "s"} left${x.both ? " both have him, captain here" : ""}</small></span></button>`;
    };
    const tone = pct >= 60 ? "win" : pct <= 40 ? "lose" : "even";
    const tip = `<div class="tip-h">Chance you win: ${pct}%</div><div class="tip-dim">From simulating both teams 2,000 times: every player's likely range (${started ? "his live score so far plus the rest of his games" : "projected, frozen at his tip-off"}), each team's real lineup, best 9 of 10 + captain x2. A player you both have scores the same for both of you, so only the differences decide it.</div>`;
    return `<section class="rv-card mu" aria-label="Matchup: you versus ${esc(r.name)}">
      <div class="mu-h"><span>Round ${S().getState().round} matchup${r.league ? ` ${esc(r.league)}` : ""}</span>
        <label class="mu-league">League <input data-rv-league="${esc(r.id)}" value="${esc(r.league || "")}" maxlength="24" placeholder="name (optional)" /></label></div>
      <div class="mu-main">
        ${sideHtml("You", me, gl[0], "me")}
        <div class="mu-mid ${tone}" data-tip="${esc(tip)}">
          <span class="mu-pct">${over ? (me.finish > them.finish ? "Won" : me.finish < them.finish ? "Lost" : "Draw") : `${pct}%`}</span>
          <span class="mu-pl">${over ? "final" : "chance you win"}</span>
          <span class="mu-bar" aria-hidden="true"><i style="transform:scaleX(${(pct / 100).toFixed(3)})"></i></span>
        </div>
        ${sideHtml(r.name, them, gl[1], "them")}
      </div>
      ${over ? "" : `<div class="mu-dh">These players decide it: keep an eye on them</div>
      <div class="mu-ds">
        <div><div class="mu-dcol">Yours</div>${dMe.map(dRow).join("") || `<div class="rv-none">Nothing left that only you have</div>`}</div>
        <div><div class="mu-dcol them">${esc(r.name)}'s</div>${dThem.map(dRow).join("") || `<div class="rv-none">Nothing left that only ${esc(r.name)} has</div>`}</div>
      </div>`}
      ${them.assumed ? `<div class="rv-note">${esc(r.name)}'s lineup is assumed (their screenshot didn't show the bench). <button type="button" class="linklike" data-rv-lineup="${esc(r.id)}">Set it</button></div>` : ""}
    </section>`;
  }

  function render(root, headerActions) {
    const me = mine();
    if (headerActions) headerActions.innerHTML = `<button type="button" class="lc-import-btn" data-rv-add>+ Track a coach</button>`;
    if (!rivals.length) {
      root.innerHTML = `${switchHtml()}<div class="rv-wrap"><section class="rv-card rv-intro">
        <h3>Track a coach</h3>
        <p>Follow a friend or rival all season: their score against yours, team value, bank and the trades they make each round, kept round to round.</p>
        <ol>
          <li><b>Screenshot:</b> once the round starts, open their team in the SuperCoach app, screenshot it and import it here.</li>
          <li><b>Their link:</b> if they use SC Lab, they tap <b>Share</b> in My Squad and send you the link; open it and choose <b>Add as rival</b>.</li>
        </ol>
        <button type="button" class="lc-import-btn big" data-rv-add>+ Track a coach</button>
        <p class="rv-note">Saved in this browser only. Import their screenshot once a round (after lockout) and their trades are worked out for you.</p>
      </section></div>`;
      return;
    }
    if (!openId || !rivals.some((r) => r.id === openId)) openId = rivals[0].id;
    const rows = rivals.map((r) => ({ r, t: teamStats(r.ids, { c: r.c, v: r.v, bench: r.bench }) })).filter((x) => x.t);
    const all = (me ? [{ r: { id: "me", name: "You" }, t: me }] : []).concat(rows);
    const started = all.some((x) => x.t.started);
    const key = (x) => (started ? x.t.finish : x.t.proj);
    all.sort((a, b) => key(b) - key(a));
    const table = `<section class="rv-card rv-league" aria-label="Mini-league">
      <div class="rv-lh"><span>Tracked coaches Round ${S().getState().round}</span><span>${started ? "live: so far → heading for" : "projected (frozen at tip-off)"}</span></div>
      <table class="rv-table"><thead><tr><th>#</th><th>Coach</th><th class="num">${started ? "Score" : "Proj"}</th><th class="num">Team value</th><th class="num" title="Projected change in team value this round: the 15 players' projected price changes added up">Value change</th><th class="num rv-hide-s">Bank</th><th class="num rv-hide-s">Trades</th></tr></thead>
      <tbody>${all.map((x, i) => `<tr class="${x.r.id === "me" ? "me" : ""} ${x.r.id === openId ? "open" : ""}" ${x.r.id !== "me" ? `data-rv-open="${esc(x.r.id)}" tabindex="0"` : ""}>
        <td class="rk">${i + 1}</td>
        <td class="nm">${esc(x.r.name)}${x.r.ids && x.r.ids.length < 15 ? ` <span class="rv-short" title="${15 - x.r.ids.length} players missing">${x.r.ids.length}/15</span>` : ""}${x.r.id !== "me" && !x.r.c ? ` <button type="button" class="rv-setc-btn" data-rv-focusc="${esc(x.r.id)}" title="Captain assumed (we couldn't see it). Set their captain: it can move their score by 50+ points.">Set C</button>` : ""}</td>
        <td class="num">${started ? `<b>${x.t.soFar}</b> <small>→ ${x.t.finish}</small>` : `<b>${x.t.proj}</b>`}</td>
        <td class="num">$${(x.t.value / 1e6).toFixed(1)}M</td>
        <td class="num">${valueHtml(x.t)}</td>
        <td class="num rv-hide-s">${x.r.id === "me" ? myBank() : (() => { const b2 = bankAt(x.r, curRound()); return b2 && b2.amount !== undefined ? `$${(b2.amount / 1e6).toFixed(2)}M` : "?"; })()}</td>
        <td class="num rv-hide-s">${x.r.id === "me" ? myTrades() : (() => { ensureHistory(x.r); const tt = tradesFor(x.r, curRound()); return Array.isArray(tt) ? tt.length : "–"; })()}</td></tr>`).join("")}</tbody></table>
    </section>`;
    const open = rivals.find((r) => r.id === openId);
    const round = S().getState().round;
    void round;
    root.innerHTML = `${switchHtml()}<div class="rv-wrap">${table}${open ? h2h(me, open) : ""}</div>`;
  }

  // ---------- events ----------
  function onClick(e) {
    const t = e.target;
    const v = t.closest("[data-rv-view]");
    if (v) { setView(v.dataset.rvView); return; }
    if (t.closest("[data-rv-add]")) { openImporter(null); return; }
    const up = t.closest("[data-rv-update]");
    if (up) { openImporter(up.dataset.rvUpdate); return; }
    const fill = t.closest("[data-rv-fill]");
    if (fill) { openImporter(fill.dataset.rvFill, true); return; }
    const rm = t.closest("[data-rv-remove]");
    if (rm) {
      const r = rivals.find((x) => x.id === rm.dataset.rvRemove);
      if (r && window.confirm(`Stop tracking ${r.name}? Their saved rounds are deleted. This can't be undone.`)) { rivals = rivals.filter((x) => x !== r); save(); openId = null; S().render(); }
      return;
    }
    const opp = t.closest("[data-rv-opp]");
    if (opp) {
      const r = rivals.find((x) => x.id === opp.dataset.rvOpp);
      const round = S().getState().round;
      if (r) { r.oppRound = r.oppRound === round ? null : round; save(); S().render(); }
      return;
    }
    const fc = t.closest("[data-rv-focusc]");
    if (fc) {
      // "Set C" in the table: open that coach's card on their board, where the C buttons are
      openId = fc.dataset.rvFocusc; S().render();
      setTimeout(() => { const el = document.querySelector(".rv-h2h [data-rv-setc]") || document.querySelector(".rv-h2h"); if (el) el.scrollIntoView({ block: "center", behavior: "smooth" }); }, 60);
      return;
    }
    if (t.closest(".rv-menu button")) { const d = t.closest("details"); if (d) d.open = false; }
    const sc = t.closest("[data-rv-setc], [data-rv-setv]");
    if (sc && !sc.disabled) {
      const isC = !!sc.dataset.rvSetc;
      const [id, , pid] = (sc.dataset.rvSetc || sc.dataset.rvSetv).split(":");
      const r = rivals.find((x) => x.id === id);
      if (r) {
        if (isC) { if (r.v === pid) r.v = r.c || null; r.c = pid; } else { if (r.c === pid) r.c = r.v || null; r.v = pid; }
        ensureHistory(r); const hh = r.history[curRound()]; if (hh) { hh.c = r.c; hh.v = r.v; }
        save(); S().render();
      }
      return;
    }
    const be = t.closest("[data-rv-bankedit]");
    if (be) { const r = rivals.find((x) => x.id === be.dataset.rvBankedit); if (r) { r.bank = null; save(); S().render(); } return; }
    const lu = t.closest("[data-rv-lineup]");
    if (lu) { openLineup(lu.dataset.rvLineup); return; }
    const op = t.closest("[data-rv-open]");
    if (op) { openId = op.dataset.rvOpen; S().render(); return; }
    const pl = t.closest("[data-rv-player]");
    if (pl) { S().openInspector(pl.dataset.rvPlayer); return; }
    const tr = t.closest("[data-rv-trade]");
    if (tr && S().sendToTradeLab) { S().sendToTradeLab("in", tr.dataset.rvTrade); }
  }
  function onChange(e) {
    const c = e.target.closest("[data-rv-cap]");
    if (c) { const r = rivals.find((x) => x.id === c.dataset.rvCap); if (r) { r.c = c.value; save(); S().render(); } return; }
    const ar = e.target.closest("[data-rv-addround]");
    if (ar && ar.value) { const k = Number(ar.value); ar.value = ""; openRoundImporter(ar.dataset.rvAddround, k); return; }
    const bk = e.target.closest("[data-rv-bank]");
    if (bk) {
      const r = rivals.find((x) => x.id === bk.dataset.rvBank), v = Number(String(bk.value).replace(/[$,m\s]/gi, ""));
      if (r && Number.isFinite(v) && v > -50 && v < 100) { r.bank = { round: curRound(), amount: Math.round(v * 1e6) }; save(); S().render(); }
      return;
    }
    const lg = e.target.closest("[data-rv-league]");
    if (lg) { const r = rivals.find((x) => x.id === lg.dataset.rvLeague); if (r) { r.league = lg.value.trim(); save(); S().render(); } return; }
    const n = e.target.closest("[data-rv-rename]");
    if (n) { const r = rivals.find((x) => x.id === n.dataset.rvRename); if (r) { r.name = n.value.trim() || r.name; save(); S().render(); } }
  }
  function onKey(e) {
    if (e.key === "Enter" && e.target.matches && e.target.matches("[data-rv-open]")) { openId = e.target.dataset.rvOpen; S().render(); }
    if (e.key === "Enter" && e.target.matches && e.target.matches("[data-rv-rename], [data-rv-league]")) e.target.blur();
  }

  // The importer in "rival" mode: same reader and review step, saves here instead of over your squad
  function openImporter(updateId, keep) {
    const I = window.SchoopsImporter;
    if (!I) return;
    const r = updateId && rivals.find((x) => x.id === updateId);
    I.open({
      target: "rival",
      title: r ? (keep ? `Edit ${r.name}'s players` : `This round's screenshot of ${r.name}'s team`) : "Track a coach: import their team",
      saveLabel: r ? "Save changes" : "Track this coach",
      // "Add missing players": start from the players we already have, so you only add the rest
      presetIds: keep && r ? r.ids : null,
      // roles: captain / vice-captain read from the screenshot's badges (ⓒ ⓥ), when it shows them
      onSave(ids, roles) {
        const c = roles && roles.c, v = roles && roles.v;
        if (r) {
          r.ids = ids.slice(0, 15);
          if (roles && Array.isArray(roles.bench)) r.bench = roles.bench.filter((id) => r.ids.includes(id));
          if (c) r.c = c; else if (r.c && !r.ids.includes(r.c)) r.c = null;
          if (v) r.v = v; else if (r.v && !r.ids.includes(r.v)) r.v = null;
          recordSquad(r, curRound());
          save(); openId = r.id; setView("rivals");
        } else { const nr = add({ ids, c, v }); if (nr && roles && Array.isArray(roles.bench)) { nr.bench = roles.bench.filter((id) => nr.ids.includes(id)); save(); S().render(); } }
      }
    });
  }

  // An earlier round's screenshot for a tracked coach (SuperCoach website: his team, past round). Copies his nearest
  // saved round as a start, so you can also just edit the players by hand.
  function openRoundImporter(id, k) {
    const I = window.SchoopsImporter;
    const r = rivals.find((x) => x.id === id);
    if (!I || !r) return;
    ensureHistory(r);
    I.open({ target: "rival", title: `${r.name}'s Round ${k} team`, saveLabel: `Save Round ${k}`, round: k,
      onSave(ids, roles) {
        const entry = { ids: ids.slice(0, 15), c: (roles && roles.c) || null, v: (roles && roles.v) || null,
          bench: roles && Array.isArray(roles.bench) ? roles.bench : null };
        r.history[k] = entry;
        if (k === curRound()) {
          r.ids = entry.ids.slice();
          if (entry.c) r.c = entry.c;
          if (entry.v) r.v = entry.v;
          if (entry.bench) r.bench = entry.bench.slice();
        }
        save();
        if (view === "season") S().render();
        else { openId = r.id; setView("rivals"); }
      } });
  }

  // Who starts and who's on the bench: the importer's review step with starter / bench switches
  function openLineup(id) {
    const I = window.SchoopsImporter;
    const r = rivals.find((x) => x.id === id);
    if (!I || !r) return;
    let bench = Array.isArray(r.bench) && r.bench.length ? r.bench : null;
    if (!bench) { const t = teamStats(r.ids, { c: r.c, v: r.v }); bench = t ? t.players.filter((p) => !t.starterIds.has(p.id)).map((p) => p.id) : []; }
    I.open({ target: "rival", title: `${r.name}'s lineup`, saveLabel: "Save lineup", presetIds: r.ids, presetBench: bench,
      onSave(ids, roles) {
        r.ids = ids.slice(0, 15);
        if (roles && Array.isArray(roles.bench)) r.bench = roles.bench.filter((x) => r.ids.includes(x));
        recordSquad(r);
        save(); openId = r.id; setView("rivals");
      } });
  }

  function css() {
    const s = document.createElement("style");
    s.textContent = `
      .rv-switch { display: inline-flex; gap: 2px; margin: 12px 18px 0; padding: 3px; border-radius: 10px; background: rgba(var(--th-ink, 255, 255, 255), 0.04); border: 1px solid var(--border-subtle); }
      .rv-switch button { height: 30px; padding: 0 14px; border: none; border-radius: 7px; background: transparent; color: var(--text-secondary); font-family: var(--sans); font-size: 12.5px; font-weight: 600; cursor: pointer;
        transition: background-color 120ms ease, color 120ms ease; }
      .rv-switch button.on { background: var(--bg-active); color: var(--text-primary); box-shadow: 0 1px 2px rgba(0, 0, 0, calc(0.3 * var(--th-shadow, 1))); }
      .rv-switch b { margin-left: 3px; font-size: 11px; color: var(--accent); }
      .rv-short-l { display: none; }
      .rv-val-mob { display: none; }
      .rv-switch button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .rv-bigs4 { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }
      @media (max-width: 760px) {
        .rv-h2h-head { flex-wrap: wrap; } .rv-h2h .rv-head-acts { flex-wrap: wrap; gap: 6px; flex-shrink: 1; min-width: 0; width: 100%; }
        .rv-bigs4 .rv-v { flex-wrap: wrap; row-gap: 2px; } .rv-bigs4 .rv-v b { font-size: 17px; }
        .rv-trade { font-size: 12px; }
      }
      @media (max-width: 1100px) { .rv-bigs4 { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; } }
      .rv-trade { display: flex; align-items: baseline; gap: 6px; font-size: 12.5px; flex-wrap: wrap; }
      .rv-arr { color: var(--text-tertiary); }
      .rv-tp { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); }
      .rv-trades .rv-l b { color: var(--text-primary); }
      .rv-rounds { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }
      .rv-addr { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-secondary); }
      .rv-addr select { height: 30px; border-radius: 7px; background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border-default); font: 12px var(--sans); }
      .rv-bankin { display: inline-flex; align-items: center; gap: 4px; font-family: var(--mono); }
      .rv-bankin input { width: 80px; height: 28px; padding: 0 8px; border-radius: 7px; border: 1px solid var(--border-default); background: var(--bg-input); color: var(--text-primary); font: 13px var(--mono); }
      .rv-wrap { display: grid; grid-template-columns: minmax(0, 1fr); max-width: 1500px; gap: 16px; padding: 14px 18px 24px; align-items: start; }
      .rv-card { background: var(--th-well, #0D0D10); border: 1px solid var(--border-subtle); border-radius: 12px; padding: 14px 16px; min-width: 0; }
      .rv-intro { grid-column: 1 / -1; max-width: 620px; }
      .rv-intro h3 { margin: 0 0 6px; font-size: 17px; }
      .rv-intro p, .rv-intro li { font-size: 13px; line-height: 1.55; color: var(--text-secondary); text-wrap: pretty; }
      .rv-intro ol { margin: 8px 0 14px; padding-left: 20px; }
      .rv-note { font-size: 11.5px; color: var(--text-tertiary); margin-top: 6px; display: block; }
      .rv-lh { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px; }
      .rv-lh span + span { font-weight: 400; color: var(--text-tertiary); }
      .rv-table { width: 100%; border-collapse: collapse; font-size: 13px; }
      .rv-table th { text-align: left; font-size: 11px; font-weight: 500; color: var(--text-tertiary); padding: 6px 6px; border-bottom: 1px solid var(--border-subtle); }
      .rv-table td { padding: 9px 6px; border-bottom: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.04); white-space: nowrap; }
      .rv-table .num { text-align: right; font-family: var(--mono); }
      .rv-table td.num small { color: var(--text-tertiary); font-size: 11px; }
      .rv-table .rk { width: 22px; color: var(--text-tertiary); font-family: var(--mono); }
      .rv-table .nm { font-weight: 600; max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
      .rv-table tr[data-rv-open] { cursor: pointer; }
      @media (hover: hover) { .rv-table tr[data-rv-open]:hover td { background: var(--bg-hover); } }
      .rv-table tr.me td { background: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.08); }
      .rv-table tr.me .nm { color: var(--th-accent-ink, #A5AEFF); }
      .rv-table tr.open td { box-shadow: inset 0 -2px 0 var(--accent); }
      .rv-h2h-head { display: flex; align-items: center; gap: 10px; justify-content: space-between; margin-bottom: 12px; }
      .rv-name { font-size: 17px; font-weight: 650; background: transparent; border: 1px solid transparent; border-radius: 7px; color: var(--text-primary); padding: 3px 6px; margin-left: -7px; width: 100%; max-width: 260px; font-family: var(--sans); }
      .rv-name:hover, .rv-name:focus { border-color: var(--border-default); outline: none; }
      .rv-head-acts { display: flex; gap: 6px; flex-shrink: 0; }
      .rv-head-acts .ghost-btn { height: 30px; font-size: 12px; }
      /* ⋯ menu: Edit lineup / Edit players / Stop tracking (Batch 3A) */
      .rv-more { position: relative; }
      .rv-more > summary { list-style: none; width: 32px; justify-content: center; padding: 0; font-size: 16px; letter-spacing: 0.05em; cursor: pointer; }
      .rv-more > summary::-webkit-details-marker { display: none; }
      .rv-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 30; min-width: 220px; padding: 4px; border-radius: 10px; background: var(--bg-elevated, var(--th-card, #18181d)); border: 1px solid var(--border-default); box-shadow: var(--shadow-popover, 0 12px 32px rgba(0, 0, 0, calc(0.5 * var(--th-shadow, 1)))); display: flex; flex-direction: column; transform-origin: top right; animation: rvMenuIn 140ms var(--ease-out, ease-out) both; }
      @keyframes rvMenuIn { from { opacity: 0; transform: scale(0.97) translateY(-2px); } }
      .rv-menu button { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 8px 10px; border: none; border-radius: 7px; background: transparent; color: var(--text-primary); font: 500 12.5px var(--sans); text-align: left; cursor: pointer; }
      .rv-menu button small { font-size: 11px; font-weight: 400; color: var(--text-tertiary); }
      .rv-menu button.rv-del { color: var(--neg-soft); }
      @media (hover: hover) { .rv-menu button:hover { background: var(--bg-hover); } }
      .rv-menu button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
      .rv-assumed-note { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 2px 0 10px; padding: 9px 12px; border-radius: 10px; background: var(--warn-bg); border: 1px solid rgba(var(--th-gold-rgb, 255, 196, 0), 0.3); color: var(--warn-bright); font-size: 12.5px; line-height: 1.45; }
      .rv-assumed-note b { color: var(--warn-bright); font-weight: 650; }
      .rv-assumed-note .ghost-btn { flex-shrink: 0; height: 28px; font-size: 12px; }
      .rv-setc-btn { margin-left: 6px; height: 20px; padding: 0 7px; border-radius: 5px; border: 1px solid rgba(var(--th-gold-rgb, 255, 196, 0), 0.45); background: var(--warn-bg); color: var(--warn-bright); font: 600 10.5px var(--sans); cursor: pointer; vertical-align: 1px; }
      @media (hover: hover) { .rv-setc-btn:hover { background: rgba(var(--th-gold-rgb, 229, 160, 50), 0.25); } }
      .rv-setc-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .rv-val small { font-size: 10.5px; color: var(--text-tertiary); }
      .rv-del:hover { color: var(--neg-soft); }
      .rv-bigs { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; margin-bottom: 12px; }
      .rv-missing { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; padding: 10px 12px; border-radius: 10px;
        background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.08); border: 1px solid rgba(var(--th-gold-rgb, 255, 196, 0), 0.28); font-size: 12.5px; line-height: 1.5; color: var(--th-gold-ink, #e8c25a); }
      .rv-missing b { color: var(--th-gold-ink, #f5d77e); }
      .rv-short { margin-left: 4px; padding: 0 4px; border-radius: 4px; background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.14); color: var(--th-gold-ink, #e8c25a); font-size: 10px; font-weight: 700; font-family: var(--mono); }
      .rv-big { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; border-radius: 10px; background: rgba(var(--th-ink, 255, 255, 255), 0.03); min-width: 0; }
      .rv-l { font-size: 11px; color: var(--text-tertiary); }
      .rv-v { display: flex; align-items: baseline; gap: 6px; font-family: var(--mono); white-space: nowrap; overflow: hidden; }
      .rv-v b { font-size: 18px; } .rv-v .rv-them { font-size: 15px; color: var(--text-secondary); font-weight: 600; }
      .rv-vs { font-size: 10px; color: var(--text-tertiary); font-family: var(--sans); }
      .rv-d { font-size: 12px; font-weight: 600; font-family: var(--mono); }
      .rv-big .rv-note { margin-top: 0; }
      .rv-caps { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; font-size: 12.5px; color: var(--text-secondary); margin-bottom: 12px; }
      .rv-caps b { color: var(--text-primary); }
      .rv-caps select { margin-left: 6px; height: 28px; border-radius: 7px; background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border-default); font-size: 12.5px; max-width: 190px; }
      .rv-capwarn { padding: 4px 6px; border-radius: 8px; background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.08); outline: 1px solid rgba(var(--th-gold-rgb, 255, 196, 0), 0.3); }
      .rv-assumed { margin-left: 6px; font-size: 10.5px; padding: 1px 5px; border-radius: 4px; background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.12); color: var(--th-gold-ink, #e8c25a); cursor: help; }
      .rv-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
      .rv-colh { font-size: 11.5px; font-weight: 600; color: var(--text-secondary); margin: 0 0 6px; display: flex; align-items: baseline; gap: 6px; }
      .rv-colh b { color: var(--accent); } .rv-colh.them b { color: var(--warn-bright); }
      .rv-colh span { font-weight: 400; color: var(--text-tertiary); }
      .rv-p, .rv-idea { width: 100%; display: flex; align-items: center; gap: 9px; padding: 6px 4px; border: none; border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.04); background: transparent; color: var(--text-primary); text-align: left; font-family: var(--sans); cursor: pointer; border-radius: 6px; }
      @media (hover: hover) { .rv-p:hover { background: var(--bg-hover); } }
      .rv-p.bench { opacity: 0.75; }
      .rv-pn { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 13px; font-weight: 550; }
      .rv-pn > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .rv-pn small { font-size: 11px; color: var(--text-tertiary); font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .rv-p .rv-pn { flex-direction: row; align-items: center; gap: 5px; }
      .rv-c, .rv-b { font-style: normal; font-size: 9px; font-weight: 800; padding: 0 4px; border-radius: 4px; line-height: 14px; }
      .rv-c { background: var(--warn); color: var(--th-on-signal, #161004); } .rv-b { background: rgba(var(--th-ink, 255, 255, 255), 0.07); color: var(--text-tertiary); font-weight: 600; }
      .rv-ps { font-family: var(--mono); text-align: right; display: flex; flex-direction: column; line-height: 1.1; }
      .rv-ps b { font-size: 14px; } .rv-ps small { font-size: 10px; color: var(--text-tertiary); }
      .rv-none { font-size: 12px; color: var(--text-tertiary); padding: 6px 4px; }
      .rv-shared { font-size: 12px; color: var(--text-tertiary); margin: 10px 0 0; line-height: 1.5; }
      .rv-ideas { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border-subtle); }
      .rv-idea { cursor: default; }
      .rv-idea .ghost-btn { height: 30px; font-size: 12px; flex-shrink: 0; }
      .rv-empty { font-size: 13px; color: var(--text-tertiary); margin-bottom: 12px; }
      .rv-opp.on { color: var(--pos); border-color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.4); }
      .linklike { background: none; border: none; padding: 0; color: var(--accent); font: inherit; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
      .mu-list { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 520px), 1fr)); gap: 16px; }
      .mu-hint { grid-column: 1 / -1; padding: 10px 14px; border-radius: 10px; border: 1px dashed var(--border-default); font-size: 12.5px; color: var(--text-tertiary); text-wrap: pretty; }
      .mu-hint b { color: var(--text-secondary); }
      .mu-h { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 12px; }
      .mu-league { display: inline-flex; align-items: center; gap: 6px; font-weight: 400; color: var(--text-tertiary); font-size: 11.5px; }
      .mu-league input { width: 130px; height: 26px; padding: 0 8px; border-radius: 7px; border: 1px solid var(--border-subtle); background: var(--bg-input); color: var(--text-primary); font: 12px var(--sans); }
      .mu-main { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 14px; }
      .mu-side { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
      .mu-side.them { text-align: right; align-items: flex-end; }
      .mu-who { font-size: 13px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
      .mu-side.me .mu-who { color: var(--th-accent-ink, #A5AEFF); }
      .mu-score { font-family: var(--mono); display: flex; align-items: baseline; gap: 6px; }
      .mu-side.them .mu-score { flex-direction: row-reverse; }
      .mu-score b { font-size: 28px; line-height: 1.1; font-variant-numeric: tabular-nums; }
      .mu-score small { font-size: 12px; color: var(--text-tertiary); }
      .mu-games { font-size: 12px; color: var(--text-secondary); } .mu-games b { font-family: var(--mono); color: var(--text-primary); font-size: 13px; }
      .mu-cap { font-size: 11px; color: var(--text-tertiary); }
      .mu-mid { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 112px; padding: 8px 10px; border-radius: 12px; background: rgba(var(--th-ink, 255, 255, 255), 0.03); cursor: help; }
      .mu-pct { font-family: var(--mono); font-size: 26px; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; }
      .mu-pl { font-size: 10.5px; color: var(--text-tertiary); }
      .mu-bar { width: 88px; height: 4px; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.08); overflow: hidden; margin-top: 4px; }
      .mu-bar i { display: block; height: 100%; background: currentColor; transform-origin: left; transition: transform 300ms cubic-bezier(0.2, 0, 0, 1); }
      .mu-mid.win { color: var(--pos); } .mu-mid.lose { color: var(--neg-soft); } .mu-mid.even { color: var(--warn-bright); }
      .mu-mid .mu-pl { color: var(--text-tertiary); }
      .mu-dh { margin: 14px 0 6px; font-size: 11.5px; font-weight: 600; color: var(--text-secondary); }
      .mu-ds { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
      .mu-d { width: 100%; display: flex; align-items: center; gap: 8px; padding: 5px 4px; border: none; border-top: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.04); background: transparent; color: var(--text-primary); text-align: left; font-family: var(--sans); cursor: pointer; border-radius: 6px; }
      @media (hover: hover) { .mu-d:hover { background: var(--bg-hover); } }
      .mu-d .rv-pn > span:first-child { font-size: 12.5px; }
      .mu-dcol { font-size: 11px; font-weight: 600; color: var(--th-accent-ink, #A5AEFF); margin: 0 0 4px 4px; } .mu-dcol.them { color: var(--warn-bright); }
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
      @media (max-width: 1100px) { .rv-wrap { grid-template-columns: minmax(0, 1fr); } }
      @media (max-width: 760px) {
        .rv-switch { margin: 10px 10px 0; display: flex; } .rv-switch button { flex: 1; padding: 0 6px; }
        .rv-long { display: none; } .rv-short-l { display: inline; }
        .rv-wrap { padding: 10px; gap: 10px; }
        .rv-card { padding: 12px; }
        .rv-table th, .rv-table td { padding-left: 5px; padding-right: 5px; font-size: 12px; }
        .rv-val-desk { display: none; }
        .rv-val-mob { display: inline; }
        .rv-hide-s { display: none; }
        .rv-bigs { grid-template-columns: 1fr; gap: 6px; }
        .rv-big { flex-direction: row; flex-wrap: wrap; align-items: baseline; justify-content: space-between; padding: 8px 10px; }
        .rv-big .rv-l { width: 100%; }
        .rv-cols { grid-template-columns: 1fr; }
        .mu-main { gap: 8px; } .mu-score b { font-size: 22px; } .mu-mid { min-width: 84px; padding: 6px; } .mu-pct { font-size: 20px; } .mu-bar { width: 64px; }
        .mu-ds { grid-template-columns: 1fr; }
        .mu-h { flex-wrap: wrap; } .mu-league input { width: 110px; }
        .rv-h2h-head { flex-wrap: wrap; }
        .rv-idea { flex-wrap: wrap; } .rv-idea .ghost-btn { margin-left: 37px; }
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
    // One tracked coach's season for My Squad → Season → Tracked (owner, 2 Dec): every round saved from his screenshots,
    // trades = difference from his previous saved round, bank carried by those trades (null = can't tell yet)
    const seasonOf = (id) => {
      const r = rivals.find((x) => x.id === id);
      if (!r) return null;
      ensureHistory(r);
      const rounds = Object.keys(r.history).map(Number).sort((a, b) => a - b);
      return { name: r.name, now: curRound(), rows: rounds.map((k) => ({ round: k, ...r.history[k], trades: tradesFor(r, k), bank: bankAt(r, k) })) };
    };
    window.SchoopsRivals = { active: () => view === "rivals" && S().getState().activeNav === "versus", view: () => view, setView, render, switchHtml, add, list: () => rivals.slice(), teamStats,
      winChance, deciders, playerOutlook, mine, seasonOf, addRound: (id, k) => openRoundImporter(id, k) };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
