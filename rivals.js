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
  let view = "team";
  let openId = null;

  const S = () => window.SCHOOPS;
  const esc = (t) => S().escapeHtml(t);
  const money = (v) => S().formatMoney(v);

  function load() {
    try { rivals = JSON.parse(localStorage.getItem(KEY) || "[]").filter((r) => r && Array.isArray(r.ids)); } catch (e) { rivals = []; }
    try { const v = localStorage.getItem(VIEW_KEY); view = v === "rivals" || v === "season" || v === "h2h" ? v : "team"; } catch (e) { view = "team"; }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(rivals)); } catch (e) {} }
  function setView(v) {
    view = v;
    try { localStorage.setItem(VIEW_KEY, v); } catch (e) {}
    S().render();
  }

  function add({ name, ids, c, v }) {
    const st = S().getState();
    const good = (ids || []).filter((id) => st.computedById[id]).slice(0, 15);
    if (!good.length) return null;
    // Unique even when two are added in the same millisecond (they'd share an id and open each other)
    const r = { id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, name: name || `Rival ${rivals.length + 1}`, ids: good,
      c: c && good.includes(c) ? c : null, v: v && good.includes(v) ? v : null, added: new Date().toISOString() };
    rivals.push(r);
    save();
    openId = r.id;
    view = "rivals";
    try { localStorage.setItem(VIEW_KEY, "rivals"); } catch (e) {}
    S().setActiveNav("court");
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
      const out = String(cur.injuryStatus || "").toLowerCase().startsWith("out") && Number(cur.expGames ?? 1) === 0;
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
      if (lc && lc.played === 0 && lc.left === 0 && !lc.now && ev.viceCaptain) c = ev.viceCaptain;
      const vals = ev.starters.map((p) => ({ id: p.id, v: live[p.id] ? live[p.id][key] : (key === "finish" ? p.proj : 0) }));
      let drop = null;
      if (vals.length === 10) drop = vals.filter((x) => !c || x.id !== c.id).sort((a, b) => a.v - b.v)[0];
      const capV = c ? (vals.find((x) => x.id === c.id) || { v: 0 }).v : 0;
      return Math.round(vals.reduce((t, x) => t + (drop && x.id === drop.id ? 0 : x.v), 0) + capV);
    };
    const { projectPrice, DEFAULT_MAGIC_NUMBER } = window.SchoopsPricing;
    const magic = st.magicNumber || DEFAULT_MAGIC_NUMBER;
    let cashProj = 0, cashLive = 0;
    frozen.forEach((p) => {
      cashProj += p.priceChange || 0;
      const lp = live && live[p.id];
      if (lp && started) {
        const cur = st.computedById[p.id] || p;
        const canPlay = (cur.proj || 0) > 0 && !String(cur.injuryStatus || "").toLowerCase().startsWith("out");
        const games = lp.played + (canPlay ? lp.left + (lp.now && !lp.inGame ? 1 : 0) : 0);
        cashLive += p.isInactive ? 0 : projectPrice(p, games ? lp.finish : 0, games, magic) - p.price;
      } else cashLive += p.priceChange || 0;
    });
    return {
      players, frozen, byId, ev, assumed, live, started,
      proj: ev.totalProj, soFar: started ? total("sc") : null, finish: started ? total("finish") : null,
      cash: started ? cashLive : cashProj, cashProj, value: players.reduce((t, p) => t + p.price, 0),
      starterIds: new Set(ev.starters.map((p) => p.id)), captain: ev.captain, vice: ev.viceCaptain, subs, benchNote
    };
  }

  function mine() {
    const st = S().getState();
    const ids = S().getSquadPlayers().map((p) => p.id);
    if (!ids.length) return null;
    return teamStats(ids, { slots: st.court && st.court.slots, c: st.court && st.court.captainId, v: st.court && st.court.viceCaptainId });
  }

  // ---------- view ----------
  function switchHtml() {
    return `<div class="rv-switch" role="tablist" aria-label="My team, head-to-head matchups, rivals or season">
      <button type="button" role="tab" aria-selected="${view === "team"}" class="${view === "team" ? "on" : ""}" data-rv-view="team">My team</button>
      ${window.SchoopsH2H ? `<button type="button" role="tab" aria-selected="${view === "h2h"}" class="${view === "h2h" ? "on" : ""}" data-rv-view="h2h"><span class="rv-long">H2H Matchups</span><span class="rv-short-l">H2H</span>${window.SchoopsH2H.count() ? ` <b>${window.SchoopsH2H.count()}</b>` : ""}</button>` : ""}
      <button type="button" role="tab" aria-selected="${view === "rivals"}" class="${view === "rivals" ? "on" : ""}" data-rv-view="rivals">Rivals${rivals.length ? ` <b>${rivals.length}</b>` : ""}</button>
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

  function h2h(me, r) {
    const them = teamStats(r.ids, { c: r.c, v: r.v, bench: r.bench });
    if (!them) return "";
    const myIds = new Set(me ? me.players.map((p) => p.id) : []);
    const theirIds = new Set(them.players.map((p) => p.id));
    const onlyMe = me ? me.players.filter((p) => !theirIds.has(p.id)) : [];
    const onlyThem = them.players.filter((p) => !myIds.has(p.id));
    const shared = them.players.filter((p) => myIds.has(p.id));
    const sortBy = (t) => (a, b) => (t.byId[b.id] || b).proj - (t.byId[a.id] || a).proj;
    const num = (v) => String(Math.round(v));
    const dollars = (v) => `$${(Math.abs(v) / 1e6).toFixed(2)}M`;
    const big = (label, a, b, fmt, note) => {
      const d = a - b;
      const dTxt = fmt === num ? signed(d) : `${d > 0 ? "+" : "−"}${fmt === money ? money(Math.abs(d)).replace(/^[+-]/, "") : dollars(d)}`;
      return `<div class="rv-big"><span class="rv-l">${label}</span>
        <span class="rv-v"><b>${fmt(a)}</b><span class="rv-vs">vs</span><b class="rv-them">${fmt(b)}</b></span>
        <span class="rv-d ${cls(d)}">${d === 0 ? "level" : `${dTxt} ${d > 0 ? "ahead" : "behind"}`}</span>
        ${note ? `<span class="rv-note">${note}</span>` : ""}</div>`;
    };
    const started = me && (me.started || them.started);
    const capOpts = them.ev.starters.map((p) => `<option value="${esc(p.id)}" ${them.captain && them.captain.id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("");
    // Ideas for the next trade window: their best players you don't own, by points over the next 3 rounds
    const H = S().horizon;
    const ideas = onlyThem.map((p) => ({ p, pts: H ? Math.round((H(p).r1 || 0) + (H(p).r2 || 0)) : p.proj }))
      .sort((a, b) => b.pts - a.pts).slice(0, 3);
    return `<section class="rv-card rv-h2h" aria-label="You versus ${esc(r.name)}">
      <div class="rv-h2h-head">
        <label class="rv-namefield"><span class="sr-only">Rival's name</span><input class="rv-name" data-rv-rename="${esc(r.id)}" value="${esc(r.name)}" maxlength="30" /></label>
        <span class="rv-head-acts">
          <button type="button" class="ghost-btn" data-rv-lineup="${esc(r.id)}" title="Who starts and who's on the bench">Edit lineup</button>
          <button type="button" class="ghost-btn" data-rv-fill="${esc(r.id)}" title="Add or remove players by hand">Edit players</button>
          <button type="button" class="ghost-btn" data-rv-update="${esc(r.id)}" title="Import a new screenshot of their team">New screenshot</button>
          <button type="button" class="ghost-btn rv-del" data-rv-remove="${esc(r.id)}">Delete rival</button>
        </span>
      </div>
      ${r.ids.length < 15 ? `<div class="rv-missing" role="status"><span><b>${r.ids.length} of 15 players.</b> ${15 - r.ids.length} weren't picked up from the screenshot, so ${esc(r.name)}'s score and cash gen are short.</span>
        <button type="button" class="lc-import-btn" data-rv-fill="${esc(r.id)}">Add missing players</button></div>` : ""}
      ${me ? `<div class="rv-bigs">
        ${started ? big("Scored so far", me.soFar, them.soFar, num) + big("Heading for", me.finish, them.finish, num, `projected ${me.proj} vs ${them.proj}`)
          : big("Projected score", me.proj, them.proj, num, "frozen at each player's tip-off")}
        ${big(started ? "Cash gen, heading for" : "Projected cash gen", me.cash, them.cash, money)}
        ${big("Squad value", me.value, them.value, dollars)}
      </div>` : `<div class="rv-empty">Add your own squad in My team to compare.</div>`}
      <div class="rv-caps">
        <span>Your captain <b>${me && me.captain ? esc(me.captain.name) : "—"}</b></span>
        <label class="${!r.c ? "rv-capwarn" : ""}">Their captain <select data-rv-cap="${esc(r.id)}" aria-label="${esc(r.name)}'s captain">${capOpts}</select>${!r.c ? `<span class="rv-assumed" title="We couldn't see their captain, so we assume their best-projected starter. A wrong captain can move their score by 50+ points: set it if you know.">assumed: check this</span>` : ""}</label>
      </div>
      <div class="rv-cols">
        <div><div class="rv-colh">Only you have <b>${onlyMe.length}</b></div>${onlyMe.sort(sortBy(me)).map((p) => playerRow(p, me, me.captain && me.captain.id === p.id)).join("") || `<div class="rv-none">Same players</div>`}</div>
        <div><div class="rv-colh them">Only ${esc(r.name)} has <b>${onlyThem.length}</b></div>${onlyThem.sort(sortBy(them)).map((p) => playerRow(p, them, them.captain && them.captain.id === p.id)).join("") || `<div class="rv-none">Same players</div>`}</div>
      </div>
      <div class="rv-shared">${shared.length} player${shared.length === 1 ? "" : "s"} in common${shared.length ? `: ${shared.slice(0, 6).map((p) => esc(surname(p.name))).join(", ")}${shared.length > 6 ? "…" : ""}` : ""}. ${them.assumed ? "Their lineup is assumed to be their best by our projections (their screenshot didn't show the bench): use Edit lineup if you know it." : `Their lineup is as in their screenshot${them.benchNote ? ` (${esc(them.benchNote)} taken as the starter not counting at the time)` : ""}.`}</div>
      ${ideas.length ? `<div class="rv-ideas">
        <div class="rv-colh">Ideas for your next trade window <span>their players you don't own, by points over the next 2 rounds</span></div>
        ${ideas.map(({ p, pts }) => `<div class="rv-idea">${S().renderAvatar(p, 28)}<span class="rv-pn"><span>${esc(p.name)}</span><small>${esc(p.team)} · ${esc(p.pos)} · $${(p.price / 1e6).toFixed(2)}M · ${pts} pts next 2 rds</small></span>
          <button type="button" class="ghost-btn" data-rv-trade="${esc(p.id)}">Try in Trade Advisor</button></div>`).join("")}
        <div class="rv-note">You can only see a rival's real team after lockout, when trades are closed, so these are for next week.</div>
      </div>` : ""}
    </section>`;
  }


  // ---------- head-to-head matchup (Rivals v2) ----------
  // One player's round: what he has (so far) + what's still to come (mean, spread, games left). Before his games,
  // his frozen projection and its likely range; during the round, the live box scores plus the rest of his games.
  const sigmaOf = (p) => (S().projSigma ? S().projSigma(p) : Math.max(6, (p.proj || 0) * 0.22));
  function playerOutlook(p, t) {
    const f = t.byId[p.id] || p;
    const lp = t.live && t.live[p.id];
    if (lp && (lp.played > 0 || lp.inGame || lp.left < lp.total)) {
      const left = lp.left + (lp.inGame ? 0.5 : lp.now ? 1 : 0);
      const mean = Math.max(0, lp.finish - lp.sc);
      const exp = Math.max(1, f.expGames || f.games || lp.total || 1);
      return { has: lp.sc, mean, sd: mean > 0 ? sigmaOf(f) * Math.sqrt(Math.min(1, left / exp)) : 0, left, out: lp.played === 0 && lp.left === 0 && !lp.now };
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
        <span class="mu-cap">C ${t.captain ? esc(surname(t.captain.name)) : "—"}</span>
      </div>`;
    const dRow = (x) => {
      const p = x.p;
      return `<button type="button" class="mu-d" data-rv-player="${esc(p.id)}">${S().renderAvatar(p, 26)}<span class="rv-pn"><span>${esc(p.name)}${x.cap ? ` <i class="rv-c">C</i>` : ""}</span><small>${started ? `${Math.round(x.o.has * (x.cap ? 2 : 1))} so far · ` : ""}~${Math.round(x.o.mean * (x.cap ? 2 : 1))} to come · ${fmtG(x.o.left)} game${x.o.left === 1 ? "" : "s"} left${x.both ? " · both have him, captain here" : ""}</small></span></button>`;
    };
    const tone = pct >= 60 ? "win" : pct <= 40 ? "lose" : "even";
    const tip = `<div class="tip-h">Chance you win: ${pct}%</div><div class="tip-dim">From simulating both teams 2,000 times: every player's likely range (${started ? "his live score so far plus the rest of his games" : "projected, frozen at his tip-off"}), each team's real lineup, best 9 of 10 + captain x2. A player you both have scores the same for both of you, so only the differences decide it.</div>`;
    return `<section class="rv-card mu" aria-label="Matchup: you versus ${esc(r.name)}">
      <div class="mu-h"><span>Round ${S().getState().round} matchup${r.league ? ` · ${esc(r.league)}` : ""}</span>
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
    if (headerActions) headerActions.innerHTML = `<button type="button" class="lc-import-btn" data-rv-add>${"+ Add a rival"}</button>`;
    if (!rivals.length) {
      root.innerHTML = `${switchHtml()}<div class="rv-wrap"><section class="rv-card rv-intro">
        <h3>Race your friends</h3>
        <p>Add a friend's team and see who's ahead this round, live as games happen: score, cash generation, squad value, and the players that decide it.</p>
        <ol>
          <li><b>Screenshot:</b> once the round starts, open their team in the SuperCoach app, screenshot it and import it here.</li>
          <li><b>Their link:</b> if they use SCHOOPS, they tap <b>Share</b> in My Squad and send you the link; open it and choose <b>Add as rival</b>.</li>
        </ol>
        <button type="button" class="lc-import-btn big" data-rv-add>+ Add a rival</button>
        <p class="rv-note">Rivals are saved in this browser only.</p>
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
      <div class="rv-lh"><span>Mini-league · Round ${S().getState().round}</span><span>${started ? "live: so far → heading for" : "projected (frozen at tip-off)"}</span></div>
      <table class="rv-table"><thead><tr><th>#</th><th>Team</th><th class="num">${started ? "Score" : "Proj"}</th><th class="num">Cash gen</th><th class="num rv-hide-s">Value</th></tr></thead>
      <tbody>${all.map((x, i) => `<tr class="${x.r.id === "me" ? "me" : ""} ${x.r.id === openId ? "open" : ""}" ${x.r.id !== "me" ? `data-rv-open="${esc(x.r.id)}" tabindex="0"` : ""}>
        <td class="rk">${i + 1}</td>
        <td class="nm">${esc(x.r.name)}${x.r.ids && x.r.ids.length < 15 ? ` <span class="rv-short" title="${15 - x.r.ids.length} players missing">${x.r.ids.length}/15</span>` : ""}${x.r.id !== "me" && !x.r.c ? ` <span class="rv-short" title="Captain assumed (we couldn't see it). Open them and set their captain: it can move their score by 50+ points.">C?</span>` : ""}</td>
        <td class="num">${started ? `<b>${x.t.soFar}</b> <small>→ ${x.t.finish}</small>` : `<b>${x.t.proj}</b>`}</td>
        <td class="num ${cls(x.t.cash)}">${money(x.t.cash)}</td>
        <td class="num rv-hide-s">$${(x.t.value / 1e6).toFixed(1)}M</td></tr>`).join("")}</tbody></table>
    </section>`;
    const open = rivals.find((r) => r.id === openId);
    const round = S().getState().round;
    // Head-to-head matchups have their own tab now (h2h.js): rivals are the friends you race all season
    const matchups = window.SchoopsH2H ? `<div class="mu-hint">Playing someone this round? Head-to-head matchups have their own tab: <button type="button" class="linklike" data-rv-view="h2h">H2H Matchups</button>.</div>` : "";
    void round;
    root.innerHTML = `${switchHtml()}<div class="rv-wrap">${matchups}${table}${open ? h2h(me, open) : ""}</div>`;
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
      if (r && window.confirm(`Delete ${r.name} from your rivals? This can't be undone.`)) { rivals = rivals.filter((x) => x !== r); save(); openId = null; S().render(); }
      return;
    }
    const opp = t.closest("[data-rv-opp]");
    if (opp) {
      const r = rivals.find((x) => x.id === opp.dataset.rvOpp);
      const round = S().getState().round;
      if (r) { r.oppRound = r.oppRound === round ? null : round; save(); S().render(); }
      return;
    }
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
      title: r ? (keep ? `Edit ${r.name}'s players` : `New screenshot of ${r.name}'s team`) : "Import a rival's team",
      saveLabel: r ? "Save changes" : "Save as rival",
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
          save(); openId = r.id; setView("rivals");
        } else { const nr = add({ ids, c, v }); if (nr && roles && Array.isArray(roles.bench)) { nr.bench = roles.bench.filter((id) => nr.ids.includes(id)); save(); S().render(); } }
      }
    });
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
        save(); openId = r.id; setView("rivals");
      } });
  }

  function css() {
    const s = document.createElement("style");
    s.textContent = `
      .rv-switch { display: inline-flex; gap: 2px; margin: 12px 18px 0; padding: 3px; border-radius: 10px; background: rgba(255, 255, 255, 0.04); border: 1px solid var(--border-subtle); }
      .rv-switch button { height: 30px; padding: 0 14px; border: none; border-radius: 7px; background: transparent; color: var(--text-secondary); font-family: var(--sans); font-size: 12.5px; font-weight: 600; cursor: pointer;
        transition: background-color 120ms ease, color 120ms ease; }
      .rv-switch button.on { background: var(--bg-active); color: var(--text-primary); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3); }
      .rv-switch b { margin-left: 3px; font-size: 11px; color: var(--accent); }
      .rv-short-l { display: none; }
      .rv-switch button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .rv-wrap { display: grid; grid-template-columns: minmax(0, 460px) minmax(0, 1fr); gap: 16px; padding: 14px 18px 24px; align-items: start; }
      .rv-card { background: #0D0D10; border: 1px solid var(--border-subtle); border-radius: 12px; padding: 14px 16px; min-width: 0; }
      .rv-intro { grid-column: 1 / -1; max-width: 620px; }
      .rv-intro h3 { margin: 0 0 6px; font-size: 17px; }
      .rv-intro p, .rv-intro li { font-size: 13px; line-height: 1.55; color: var(--text-secondary); text-wrap: pretty; }
      .rv-intro ol { margin: 8px 0 14px; padding-left: 20px; }
      .rv-note { font-size: 11.5px; color: var(--text-tertiary); margin-top: 6px; display: block; }
      .rv-lh { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px; }
      .rv-lh span + span { font-weight: 400; color: var(--text-tertiary); }
      .rv-table { width: 100%; border-collapse: collapse; font-size: 13px; }
      .rv-table th { text-align: left; font-size: 11px; font-weight: 500; color: var(--text-tertiary); padding: 6px 6px; border-bottom: 1px solid var(--border-subtle); }
      .rv-table td { padding: 9px 6px; border-bottom: 1px solid rgba(255, 255, 255, 0.04); white-space: nowrap; }
      .rv-table .num { text-align: right; font-family: var(--mono); }
      .rv-table td.num small { color: var(--text-tertiary); font-size: 11px; }
      .rv-table .rk { width: 22px; color: var(--text-tertiary); font-family: var(--mono); }
      .rv-table .nm { font-weight: 600; max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
      .rv-table tr[data-rv-open] { cursor: pointer; }
      @media (hover: hover) { .rv-table tr[data-rv-open]:hover td { background: var(--bg-hover); } }
      .rv-table tr.me td { background: rgba(110, 123, 242, 0.08); }
      .rv-table tr.me .nm { color: #A5AEFF; }
      .rv-table tr.open td { box-shadow: inset 0 -2px 0 var(--accent); }
      .rv-h2h-head { display: flex; align-items: center; gap: 10px; justify-content: space-between; margin-bottom: 12px; }
      .rv-name { font-size: 17px; font-weight: 650; background: transparent; border: 1px solid transparent; border-radius: 7px; color: var(--text-primary); padding: 3px 6px; margin-left: -7px; width: 100%; max-width: 260px; font-family: var(--sans); }
      .rv-name:hover, .rv-name:focus { border-color: var(--border-default); outline: none; }
      .rv-head-acts { display: flex; gap: 6px; flex-shrink: 0; }
      .rv-head-acts .ghost-btn { height: 30px; font-size: 12px; }
      .rv-del:hover { color: var(--neg-soft); }
      .rv-bigs { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; margin-bottom: 12px; }
      .rv-missing { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; padding: 10px 12px; border-radius: 10px;
        background: rgba(255, 196, 0, 0.08); border: 1px solid rgba(255, 196, 0, 0.28); font-size: 12.5px; line-height: 1.5; color: #e8c25a; }
      .rv-missing b { color: #f5d77e; }
      .rv-short { margin-left: 4px; padding: 0 4px; border-radius: 4px; background: rgba(255, 196, 0, 0.14); color: #e8c25a; font-size: 10px; font-weight: 700; font-family: var(--mono); }
      .rv-big { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; border-radius: 10px; background: rgba(255, 255, 255, 0.03); min-width: 0; }
      .rv-l { font-size: 11px; color: var(--text-tertiary); }
      .rv-v { display: flex; align-items: baseline; gap: 6px; font-family: var(--mono); white-space: nowrap; overflow: hidden; }
      .rv-v b { font-size: 18px; } .rv-v .rv-them { font-size: 15px; color: var(--text-secondary); font-weight: 600; }
      .rv-vs { font-size: 10px; color: var(--text-tertiary); font-family: var(--sans); }
      .rv-d { font-size: 12px; font-weight: 600; font-family: var(--mono); }
      .rv-big .rv-note { margin-top: 0; }
      .rv-caps { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; font-size: 12.5px; color: var(--text-secondary); margin-bottom: 12px; }
      .rv-caps b { color: var(--text-primary); }
      .rv-caps select { margin-left: 6px; height: 28px; border-radius: 7px; background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border-default); font-size: 12.5px; max-width: 190px; }
      .rv-capwarn { padding: 4px 6px; border-radius: 8px; background: rgba(255, 196, 0, 0.08); outline: 1px solid rgba(255, 196, 0, 0.3); }
      .rv-assumed { margin-left: 6px; font-size: 10.5px; padding: 1px 5px; border-radius: 4px; background: rgba(255, 196, 0, 0.12); color: #e8c25a; cursor: help; }
      .rv-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
      .rv-colh { font-size: 11.5px; font-weight: 600; color: var(--text-secondary); margin: 0 0 6px; display: flex; align-items: baseline; gap: 6px; }
      .rv-colh b { color: var(--accent); } .rv-colh.them b { color: var(--warn-bright); }
      .rv-colh span { font-weight: 400; color: var(--text-tertiary); }
      .rv-p, .rv-idea { width: 100%; display: flex; align-items: center; gap: 9px; padding: 6px 4px; border: none; border-top: 1px solid rgba(255, 255, 255, 0.04); background: transparent; color: var(--text-primary); text-align: left; font-family: var(--sans); cursor: pointer; border-radius: 6px; }
      @media (hover: hover) { .rv-p:hover { background: var(--bg-hover); } }
      .rv-p.bench { opacity: 0.75; }
      .rv-pn { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 13px; font-weight: 550; }
      .rv-pn > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .rv-pn small { font-size: 11px; color: var(--text-tertiary); font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .rv-p .rv-pn { flex-direction: row; align-items: center; gap: 5px; }
      .rv-c, .rv-b { font-style: normal; font-size: 9px; font-weight: 800; padding: 0 4px; border-radius: 4px; line-height: 14px; }
      .rv-c { background: var(--warn); color: #161004; } .rv-b { background: rgba(255, 255, 255, 0.07); color: var(--text-tertiary); font-weight: 600; }
      .rv-ps { font-family: var(--mono); text-align: right; display: flex; flex-direction: column; line-height: 1.1; }
      .rv-ps b { font-size: 14px; } .rv-ps small { font-size: 10px; color: var(--text-tertiary); }
      .rv-none { font-size: 12px; color: var(--text-tertiary); padding: 6px 4px; }
      .rv-shared { font-size: 12px; color: var(--text-tertiary); margin: 10px 0 0; line-height: 1.5; }
      .rv-ideas { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border-subtle); }
      .rv-idea { cursor: default; }
      .rv-idea .ghost-btn { height: 30px; font-size: 12px; flex-shrink: 0; }
      .rv-empty { font-size: 13px; color: var(--text-tertiary); margin-bottom: 12px; }
      .rv-opp.on { color: var(--pos); border-color: rgba(52, 211, 153, 0.4); }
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
      .mu-side.me .mu-who { color: #A5AEFF; }
      .mu-score { font-family: var(--mono); display: flex; align-items: baseline; gap: 6px; }
      .mu-side.them .mu-score { flex-direction: row-reverse; }
      .mu-score b { font-size: 28px; line-height: 1.1; font-variant-numeric: tabular-nums; }
      .mu-score small { font-size: 12px; color: var(--text-tertiary); }
      .mu-games { font-size: 12px; color: var(--text-secondary); } .mu-games b { font-family: var(--mono); color: var(--text-primary); font-size: 13px; }
      .mu-cap { font-size: 11px; color: var(--text-tertiary); }
      .mu-mid { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 112px; padding: 8px 10px; border-radius: 12px; background: rgba(255, 255, 255, 0.03); cursor: help; }
      .mu-pct { font-family: var(--mono); font-size: 26px; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; }
      .mu-pl { font-size: 10.5px; color: var(--text-tertiary); }
      .mu-bar { width: 88px; height: 4px; border-radius: 2px; background: rgba(255, 255, 255, 0.08); overflow: hidden; margin-top: 4px; }
      .mu-bar i { display: block; height: 100%; background: currentColor; transform-origin: left; transition: transform 300ms cubic-bezier(0.2, 0, 0, 1); }
      .mu-mid.win { color: var(--pos); } .mu-mid.lose { color: var(--neg-soft); } .mu-mid.even { color: var(--warn-bright); }
      .mu-mid .mu-pl { color: var(--text-tertiary); }
      .mu-dh { margin: 14px 0 6px; font-size: 11.5px; font-weight: 600; color: var(--text-secondary); }
      .mu-ds { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
      .mu-d { width: 100%; display: flex; align-items: center; gap: 8px; padding: 5px 4px; border: none; border-top: 1px solid rgba(255, 255, 255, 0.04); background: transparent; color: var(--text-primary); text-align: left; font-family: var(--sans); cursor: pointer; border-radius: 6px; }
      @media (hover: hover) { .mu-d:hover { background: var(--bg-hover); } }
      .mu-d .rv-pn > span:first-child { font-size: 12.5px; }
      .mu-dcol { font-size: 11px; font-weight: 600; color: #A5AEFF; margin: 0 0 4px 4px; } .mu-dcol.them { color: var(--warn-bright); }
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
      @media (max-width: 1100px) { .rv-wrap { grid-template-columns: minmax(0, 1fr); } }
      @media (max-width: 760px) {
        .rv-switch { margin: 10px 10px 0; display: flex; } .rv-switch button { flex: 1; padding: 0 6px; }
        .rv-long { display: none; } .rv-short-l { display: inline; }
        .rv-wrap { padding: 10px; gap: 10px; }
        .rv-card { padding: 12px; }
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
    window.SchoopsRivals = { active: () => view === "rivals", view: () => view, setView, render, switchHtml, add, list: () => rivals.slice(), teamStats,
      winChance, deciders, playerOutlook, mine };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
