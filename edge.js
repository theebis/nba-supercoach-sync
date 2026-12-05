// "Beat my opponent" (owner, 5 Dec 2026): opponent-aware trades and captain for the mid-round window.
//
// SuperCoach NBA trading (owner, 5 Dec): after the round's first game you can still trade, but not a LOCKED player:
// anyone on a team that has tipped off this round can't be sold, and nobody from those teams can be bought. A player
// bought mid-round scores for you this round, the trade comes out of the normal allowance, and your H2H opponent's
// team only becomes visible after the first game. So the edge window = see their team, then trade among the teams
// that haven't played yet.
//
// Ranks trades by the CHANCE YOU WIN THIS MATCHUP (rivals.js winChance: both teams simulated together, a shared
// player gets the same score on both sides, best 9 of 10 + captain x2, VC if the captain doesn't play), not by raw
// points: when you're ahead a safe swap can be worth more than a bigger projection, when behind a different player
// from your opponent is worth more than one they also have. Each idea also shows its cost over the next two rounds
// (points + $50K of price rise = 1 pt, the Balanced scale), and ideas that throw away more than MAX_COST are dropped.
// Several leagues: the chosen league by default, or the average win chance across all of them.
//
// Display + ranking only: nothing here changes your squad until you add the trade to your plan.
(function () {
  const S = () => window.SCHOOPS;
  const R = () => window.SchoopsRivals;
  const SOLVER = () => window.SCHOOPS_SOLVER;
  const CASH_PER_POINT = 50000;
  const qs = (k) => { const m = new RegExp(`[?&]${k}=([^&]*)`).exec(location.search); return m ? m[1] : null; };
  // Lab switches: ?edgecost=N (largest 2-round cost allowed, pts), ?edgedraws=N (simulations for the final ranking)
  const MAX_COST = (() => { const v = Number(qs("edgecost")); return Number.isFinite(v) && v > 0 ? v : 40; })();
  const DRAWS = (() => { const v = Number(qs("edgedraws")); return Number.isFinite(v) && v >= 200 ? v : 2000; })();
  // The next two rounds count too (past-season exam, 5 Dec: ranking on this matchup alone won 2.3 more matchups in 100
  // than the default advice but gave up 26 pts over the next two rounds; in that exam ~4 pts of score = 1 win in 100).
  // FUT = win chance per goal point ahead. Lab switch ?edgefut=X.
  const FUT = (() => { const v = Number(qs("edgefut")); return Number.isFinite(v) && v >= 0 && qs("edgefut") !== null ? v : 0.0024; })();
  const QUICK = 500; // first pass (antithetic pairs, so the noise is small already)
  const SHORTLIST = 60; // trades simulated in the first pass

  const isLocked = (p) => !!(S().roundLock && S().roundLock.isLocked(p));
  const isOut = (p) => (S().isOutNow ? S().isOutNow(p) : /^(out|susp)/i.test(String(p.injuryStatus || "")));

  // ---------- the trade window ----------
  // open: anything tradeable this round; lockedTeams: teams that have tipped off (their players can't move either way)
  function tradeWindow() {
    const st = S().getState();
    const tips = S().roundLock ? S().roundLock.tips() : {};
    const now = Date.now();
    const teams = Object.keys(tips);
    const locked = teams.filter((t) => now >= tips[t]);
    const next = teams.filter((t) => now < tips[t]).map((t) => tips[t]).sort((a, b) => a - b)[0] || null;
    return { round: st.round, started: locked.length > 0, lockedTeams: new Set(locked), openTeams: teams.length - locked.length, nextTip: next, open: teams.length > locked.length };
  }

  // ---------- this round's opponents ----------
  // H2H leagues (h2h.js) with an opponent imported for THIS round
  function opponents() {
    const H = window.SchoopsH2H;
    if (!H || !H.leagues) return [];
    const round = S().getState().round;
    return H.leagues().filter((l) => l.kind !== "watch" && l.opp && l.opp.ids && l.opp.ids.length >= 10 && (!l.opp.round || l.opp.round === round))
      .map((l) => ({ id: l.id, name: l.name, oppName: l.oppName, opp: l.opp }));
  }

  // ---------- scoring a squad against the opponents ----------
  // My lineup after trades: locked players stay where they are (SuperCoach's rolling lockout), the rest re-picked.
  // cur.slots must hold every locked player (they can't move); when the saved lineup doesn't (never opened My Squad,
  // or out of date), start from the best lineup for the squad as it is
  function withSlots(squad, cur) {
    const placed = new Set(Object.values(cur.slots || {}));
    if (squad.every((p) => !isLocked(p) || placed.has(p.id))) return cur;
    const sol = SOLVER().solveOptimalLineup(squad, cur.lockedBenchIds || {});
    return { ...cur, slots: sol.slots, captainId: cur.captainId || sol.captainId, viceCaptainId: cur.viceCaptainId || sol.viceCaptainId };
  }
  function myLineup(players, cur, capPick) {
    const solver = SOLVER();
    const sol = solver.solveWithLocks ? solver.solveWithLocks(players, cur.lockedBenchIds || {}, isLocked, cur) : null;
    const base = sol || solver.solveOptimalLineup(players, cur.lockedBenchIds || {});
    const c = capPick && capPick.c ? capPick.c : base.captainId;
    const v = capPick && capPick.v ? capPick.v : base.viceCaptainId;
    return { slots: base.slots, c, v };
  }
  function statsFor(ids, cur, capPick) {
    const st = S().getState();
    const players = ids.map((id) => st.computedById[id]).filter(Boolean);
    const lu = myLineup(players, cur, capPick);
    return R().teamStats(ids, { slots: lu.slots, c: lu.c, v: lu.v });
  }
  const oppCache = new Map();
  function oppStats(o) {
    const k = `${o.ids.join(",")}|${o.c}|${o.v}|${(o.bench || []).join(",")}|${S().getState().round}`;
    if (!oppCache.has(k)) oppCache.set(k, R().teamStats(o.ids, { c: o.c, v: o.v, bench: o.bench }));
    return oppCache.get(k);
  }
  // Average win chance across the leagues given (one league = that league's chance)
  function chance(me, leagues, n) {
    if (!me) return null;
    const per = leagues.map((l) => { const t = oppStats(l.opp); return t ? R().winChance(me, t, n).p : null; }).filter((x) => x !== null);
    return per.length ? { p: per.reduce((a, b) => a + b, 0) / per.length, per } : null;
  }

  // ---------- cost over the next two rounds (Balanced scale) ----------
  const horizon = (p) => S().horizon(p) || {};
  function cost3(trades) {
    let pts = 0, cash = 0;
    trades.forEach(({ o, i }) => {
      const hi = horizon(i), ho = horizon(o);
      pts += (hi.r1 || 0) + (hi.r2 || 0) - (ho.r1 || 0) - (ho.r2 || 0);
      cash += (hi.cashAhead || 0) - (ho.cashAhead || 0);
    });
    return { pts: Math.round(pts), cash: Math.round(cash / 10000) * 10000, value: Math.round(pts + cash / CASH_PER_POINT) };
  }

  // ---------- captain ----------
  // Best C/VC for the matchup among starters whose games haven't started (a locked captain stays: SuperCoach rule)
  function bestCaptain(ids, cur, leagues, n = QUICK) {
    const st = S().getState();
    const base = statsFor(ids, cur);
    if (!base) return null;
    const capLocked = cur.captainId && ids.includes(cur.captainId) && isLocked(st.computedById[cur.captainId] || {});
    const open = base.ev.starters.filter((p) => !isLocked(p)).sort((a, b) => (b.proj || 0) - (a.proj || 0)).slice(0, 5);
    const capOpts = capLocked ? [cur.captainId] : open.map((p) => p.id);
    const vcLocked = cur.viceCaptainId && ids.includes(cur.viceCaptainId) && isLocked(st.computedById[cur.viceCaptainId] || {});
    let best = null;
    capOpts.forEach((c) => {
      const vcOpts = vcLocked ? [cur.viceCaptainId] : open.filter((p) => p.id !== c).slice(0, 3).map((p) => p.id);
      (vcOpts.length ? vcOpts : [null]).forEach((v) => {
        const me = statsFor(ids, cur, { c, v });
        const ch = chance(me, leagues, n);
        if (ch && (!best || ch.p > best.p + 1e-9)) best = { c, v, p: ch.p, per: ch.per };
      });
    });
    return best;
  }

  // ---------- trades ----------
  function legalSwap(squad, outs, ins) {
    const solver = SOLVER();
    const outIds = new Set(outs.map((p) => p.id));
    const after = squad.filter((p) => !outIds.has(p.id)).concat(ins);
    return solver.isLegalSquad ? solver.isLegalSquad(after) : true;
  }
  // opts: { leagueId: id | "all", n: 1 | 2, bank: $ }
  function advise(opts = {}) {
    const st = S().getState();
    const all = opts.leagues || opponents(); // opts.leagues: [{ id, opp: { ids, c, v, bench } }] (the exams pass their own)
    const leagues = opts.leagueId && opts.leagueId !== "all" ? all.filter((l) => l.id === opts.leagueId) : all;
    if (!leagues.length) return { leagues: [], results: [], reason: "no-opponent" };
    const squad = S().getSquadPlayers();
    if (squad.length < 10) return { leagues, results: [], reason: "no-squad" };
    const cur = withSlots(squad, st.court || {});
    const bank = Number.isFinite(opts.bank) ? opts.bank : Math.round((Number(st.tradeLab && st.tradeLab.bankM) || 0) * 1000) * 1000;
    const ids0 = squad.map((p) => p.id);
    const now = bestCaptain(ids0, cur, leagues, DRAWS) || { p: (chance(statsFor(ids0, cur), leagues, DRAWS) || { p: null }).p };
    const holdCap = chance(statsFor(ids0, cur), leagues, DRAWS);
    const pool = Object.values(st.computedById).filter((p) => !ids0.includes(p.id) && !p.isInactive && !p.isLikelyDnp
      && (p.games || 0) > 0 && !isOut(p) && !isLocked(p));
    const outs = squad.filter((p) => !isLocked(p));
    if (!outs.length) return { leagues, results: [], now, hold: holdCap, reason: "all-locked" };

    // First pass: every legal, affordable swap, ranked by projected points this round (minus a share of the cost
    // ahead), then the best SHORTLIST simulated against the opponents
    const cands = [];
    outs.forEach((o) => pool.forEach((i) => {
      if (i.price > bank + o.price || !legalSwap(squad, [o], [i])) return;
      const c3 = cost3([{ o, i }]);
      if (c3.value < -MAX_COST) return;
      cands.push({ trades: [{ o, i }], proxy: (i.proj || 0) - (o.proj || 0) + 0.25 * c3.value });
    }));
    cands.sort((a, b) => b.proxy - a.proxy);
    // Also try the players the opponent starts (owning them too cancels his score out: safer when you're ahead)
    const oppIds = new Set(leagues.flatMap((l) => { const t = oppStats(l.opp); return t ? t.ev.starters.map((p) => p.id) : []; }));
    const short = cands.slice(0, SHORTLIST).concat(cands.filter((c) => oppIds.has(c.trades[0].i.id)).slice(0, 15));
    const seen = new Set();
    const scored = [];
    short.forEach((c) => {
      const k = `${c.trades[0].o.id}>${c.trades[0].i.id}`;
      if (seen.has(k)) return;
      seen.add(k);
      const ids = ids0.filter((id) => id !== c.trades[0].o.id).concat([c.trades[0].i.id]);
      const ch = chance(statsFor(ids, cur), leagues, QUICK);
      if (ch) scored.push({ ...c, ids, quick: ch.p + FUT * cost3(c.trades).value });
    });
    scored.sort((a, b) => b.quick - a.quick);

    // Two trades: the best follow-up to each of the top singles (bank carried)
    let pool2 = scored.slice(0, 8);
    if ((opts.n || 1) >= 2) {
      const combos = [];
      scored.slice(0, 5).forEach((first) => {
        const t1 = first.trades[0];
        const squad1 = squad.filter((p) => p.id !== t1.o.id).concat([t1.i]);
        const bank1 = bank + t1.o.price - t1.i.price;
        const outs1 = squad1.filter((p) => !isLocked(p) && p.id !== t1.i.id);
        const c2 = [];
        outs1.forEach((o) => pool.forEach((i) => {
          if (i.id === t1.i.id || i.price > bank1 + o.price || !legalSwap(squad1, [o], [i])) return;
          const c3 = cost3([t1, { o, i }]);
          if (c3.value < -MAX_COST) return;
          c2.push({ o, i, proxy: (i.proj || 0) - (o.proj || 0) + 0.25 * c3.value });
        }));
        c2.sort((a, b) => b.proxy - a.proxy).slice(0, 12).forEach(({ o, i }) => {
          const ids = first.ids.filter((id) => id !== o.id).concat([i.id]);
          const ch = chance(statsFor(ids, cur), leagues, QUICK);
          if (ch) combos.push({ trades: [t1, { o, i }], ids, quick: ch.p + FUT * cost3([t1, { o, i }]).value });
        });
      });
      const key = (r) => `${r.trades.map((t) => t.o.id).sort()}>${r.trades.map((t) => t.i.id).sort()}`;
      const uniq = new Map();
      combos.sort((a, b) => b.quick - a.quick).forEach((r) => { if (!uniq.has(key(r))) uniq.set(key(r), r); });
      pool2 = [...uniq.values()].slice(0, 8);
    }

    // Final: more simulations, the best captain for the new team, the cost ahead
    const results = pool2.map((r) => {
      const cap = bestCaptain(r.ids, cur, leagues, QUICK);
      const me = statsFor(r.ids, cur, cap ? { c: cap.c, v: cap.v } : null);
      const ch = chance(me, leagues, DRAWS);
      return { trades: r.trades, p: ch ? ch.p : r.quick, per: ch ? ch.per : [], captain: cap, cost: cost3(r.trades),
        bankAfter: bank + r.trades.reduce((t, x) => t + x.o.price - x.i.price, 0) };
    }).map((r) => ({ ...r, score: r.p + FUT * r.cost.value }))
      .filter((r) => r.p > (now.p ?? 0) + 0.005 && r.score > (now.p ?? 0) + 0.005).sort((a, b) => b.score - a.score).slice(0, 4);
    return { leagues, results, now, hold: holdCap, window: tradeWindow() };
  }

  // ---------- the Trade Advisor's "Beat my opponent" view ----------
  // Worked out in the background (a few hundred simulations per idea), remembered until the squad, bank, opponents,
  // number of trades, league or locks change.
  const ui = { key: "", busy: false, res: null, league: "auto" };
  function uiKey(n) {
    const st = S().getState();
    const w = tradeWindow();
    return [st.round, S().getSquadPlayers().map((p) => p.id).sort().join(","), st.tradeLab && st.tradeLab.bankM, n, ui.league,
      JSON.stringify(opponents()), w.lockedTeams.size, st.court && st.court.captainId, st.court && st.court.viceCaptainId, st.projSource].join("|");
  }
  function leagueFor(all) {
    if (ui.league === "all" && all.length > 1) return "all";
    const pinned = window.SchoopsH2H && window.SchoopsH2H.pinnedId ? window.SchoopsH2H.pinnedId() : null;
    const found = all.find((l) => l.id === ui.league) || all.find((l) => l.id === pinned) || all[0];
    return found ? found.id : null;
  }
  function ensure(n) {
    const key = uiKey(n);
    if (ui.key === key || ui.busy) return;
    ui.busy = true; ui.key = key;
    setTimeout(() => {
      let res;
      try { res = advise({ n, leagueId: leagueFor(opponents()) }); } catch (err) { console.error("Beat my opponent:", err); res = { results: [], reason: "error" }; }
      ui.busy = false;
      if (uiKey(n) === key) ui.res = res; else ui.key = "";
      if (S().getState().activeNav === "tradelab") S().render();
    }, 30);
  }
  const pctOf = (p) => `${Math.max(1, Math.min(99, Math.round(p * 100)))}%`;
  const surname = (n) => String(n || "").split(" ").filter((w) => !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w)).pop() || n;
  // Trade Advisor calls this instead of its own list while "Beat my opponent" is on
  function panelHtml({ n, inPlan, planName }) {
    const { escapeHtml: esc, renderAvatar } = S();
    const st = S().getState();
    const all = opponents();
    if (!all.length) return `<div class="ta-empty">Add this round's opponent in Versus → H2H Matchups to see which trades help you beat them.</div>`;
    ensure(n);
    const lid = leagueFor(all);
    const leagueSel = all.length > 1 ? `<div class="ed-leagues" role="group" aria-label="Which matchup">${all.map((l) => `<button type="button" class="${lid === l.id ? "on" : ""}" data-edge-league="${esc(l.id)}" aria-pressed="${lid === l.id}" title="vs ${esc(l.oppName)} · ${esc(l.name)}">vs ${esc(l.oppName)} <small>${esc(l.name)}</small></button>`).join("")}<button type="button" class="${lid === "all" ? "on" : ""}" data-edge-league="all" aria-pressed="${lid === "all"}">All ${all.length} matchups <small>average chance</small></button></div>` : "";
    const res = ui.res;
    if (!res || ui.busy && !res.results) return leagueSel + `<div class="ta-empty">Playing your team against ${lid === "all" ? "your opponents" : esc((all.find((l) => l.id === lid) || all[0]).oppName)} a few thousand times…</div>`;
    const opp = lid === "all" ? `your ${all.length} opponents` : esc((all.find((l) => l.id === lid) || all[0]).oppName);
    const now = res.hold ? res.hold.p : null;
    const w = res.window || tradeWindow();
    const head = now === null ? "" : `<div class="ed-head" role="status">
        <div class="ed-now"><span class="ta-l">Chance you beat ${opp} now</span><b class="ed-big">${pctOf(now)}</b></div>
        <div class="ed-note">${w.started ? `Only players on the ${w.openTeams} team${w.openTeams === 1 ? "" : "s"} that haven't played yet can be traded, either way. Players you bring in score for you this round.` : `Before the round starts every player can be traded. In SuperCoach you see your opponent's team after the round's first game.`}</div>
      </div>`;
    // Captain for this matchup (only when it changes something)
    let capHtml = "";
    const cap = res.now;
    if (cap && cap.c && now !== null && (cap.c !== (st.court || {}).captainId || cap.v !== (st.court || {}).viceCaptainId) && cap.p > now + 0.005) {
      const c = st.computedById[cap.c], v = st.computedById[cap.v];
      capHtml = `<div class="ed-cap"><span class="ed-cap-txt"><span class="ta-l">Captain for this matchup</span><span><b>${esc(c ? c.name : "?")}</b>${v ? ` <span class="muted-text">VC ${esc(v.name)}</span>` : ""}</span></span>
        <span class="ed-move"><span class="muted-text">${pctOf(now)}</span><span aria-hidden="true">→</span><b class="pos-text">${pctOf(cap.p)}</b></span>
        <button type="button" class="ta-add" data-edge-cap="${esc(cap.c)}|${esc(cap.v || "")}">Use C &amp; VC</button></div>`;
    }
    if (res.reason === "all-locked") return leagueSel + head + capHtml + `<div class="ta-empty">Every player in your squad has played this round, so there's nobody left to trade. Trades open again for next round.</div>`;
    if (!res.results.length) return leagueSel + head + capHtml + `<div class="ta-hold" role="status"><b>No trade raises your chance to win.</b> Keeping your team is the best call for this matchup${capHtml ? "; the captain change above still helps" : ""}.</div>`;
    const cards = res.results.map((r, idx) => {
      const allIn = r.trades.every(({ o, i }) => inPlan(o, i));
      const swaps = r.trades.map(({ o, i }) => `<div class="ta-sw">
          <span class="ta-faces">${renderAvatar(o, 32)}${renderAvatar(i, 32)}</span>
          <span class="ta-sw-txt">
            <span class="ta-sw-names"><button type="button" class="ta-out ta-pname" data-ta-profile="${esc(o.id)}">${esc(o.name)}</button><span class="ta-arrow" aria-hidden="true">→</span><button type="button" class="ta-in ta-pname" data-ta-profile="${esc(i.id)}">${esc(i.name)}</button></span>
            <span class="ta-sw-meta">${esc(i.team)} ${i.games ?? 0} game${i.games === 1 ? "" : "s"}, projected ${Math.round(i.proj || 0)} (${esc(surname(o.name))} ${Math.round(o.proj || 0)})</span>
          </span>
        </div>`).join("");
      const capNote = r.captain && r.captain.c && r.captain.c !== (cap && cap.c) && st.computedById[r.captain.c] ? `<div class="ta-why"><span class="ta-why-l">Then</span><span>captain <b>${esc(surname(st.computedById[r.captain.c].name))}</b> for this matchup</span></div>` : "";
      const c = r.cost.value;
      const costTip = `<div class="tip-h">Next two rounds</div><div>What this trade does to your points and price rise over the two rounds after this one, from projections ($50K of price rise = 1 pt). Ideas that would cost more than ${MAX_COST} pts there are never shown.</div><div class="tip-row"><span>Points</span><b>${r.cost.pts > 0 ? "+" : ""}${r.cost.pts}</b></div><div class="tip-row"><span>Price rise</span><b>${S().formatMoney(r.cost.cash)}</b></div>`;
      const winTip = `<div class="tip-h">Chance you win this matchup</div><div>Both teams played out thousands of times from each player's likely range, with the points already scored this round. A player you both have scores the same for both of you. Best 9 of 10 count, captain doubled (vice-captain if the captain doesn't play).</div>${r.per.length > 1 ? r.per.map((p, k) => `<div class="tip-row"><span>vs ${esc((all[k] || {}).oppName || "")}</span><b>${pctOf(p)}</b></div>`).join("") : ""}`;
      return `<article class="ta-sug ed-sug ${allIn ? "inplan" : ""}">
        <div class="ta-swaps">${swaps}${capNote}</div>
        <div class="ta-stat ta-pts" data-tip="${esc(winTip)}"><span class="ta-l">Win chance</span><span class="ta-v pos-text">${pctOf(r.p)}</span><span class="ta-this">from ${pctOf(now ?? 0)}</span></div>
        <div class="ta-stat ed-cost" data-tip="${esc(costTip)}"><span class="ta-l">Next 2 rounds</span><span class="ed-costv ${c > 0 ? "pos-text" : c < 0 ? "neg-text" : "muted-text"}">${c > 0 ? "+" : ""}${c} pts</span></div>
        <div class="ta-act"><button type="button" class="ta-add ${allIn ? "done" : ""}" data-edge-add="${idx}">${allIn ? `✓ In ${esc(planName)}` : `+ Add${r.trades.length > 1 ? ` both` : ""}`}</button></div>
      </article>`;
    }).join("");
    return leagueSel + head + capHtml + cards;
  }
  function css() {
    if (document.getElementById("edgeCss")) return;
    const el = document.createElement("style");
    el.id = "edgeCss";
    el.textContent = `
      .ed-leagues { display: flex; flex-wrap: wrap; gap: 6px; padding: 12px 16px 0; }
      .ed-leagues button { height: 30px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--border-default); background: transparent; color: var(--text-secondary); font: 600 12px var(--sans); cursor: pointer; transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease; }
      .ed-leagues button { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ed-leagues button small { font-weight: 500; color: var(--text-tertiary); margin-left: 4px; }
      .ed-leagues button.on { background: var(--bg-active); color: var(--text-primary); border-color: var(--border-strong); }
      .ed-leagues button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .ed-head { display: flex; align-items: center; gap: 18px; padding: 14px 16px; border-bottom: 1px solid var(--border-subtle); }
      .ed-now { display: flex; flex-direction: column; gap: 2px; flex-shrink: 0; }
      .ed-big { font: 600 26px/1.1 var(--mono); color: var(--text-primary); font-variant-numeric: tabular-nums; }
      .ed-note { font-size: 12px; line-height: 1.45; color: var(--text-tertiary); text-wrap: pretty; max-width: 60ch; }
      .ed-cap { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 14px; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--border-subtle); background: rgba(var(--th-mint-rgb, 52, 211, 153), 0.05); }
      .ed-cap-txt { display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 13px; }
      .ed-move { display: inline-flex; gap: 6px; align-items: baseline; font: 600 14px var(--mono); font-variant-numeric: tabular-nums; }
      .ed-costv { font: 600 15px var(--mono); font-variant-numeric: tabular-nums; }
      @media (max-width: 1700px) { .ed-sug .ed-cost { grid-area: ch; } }
      @media (max-width: 760px) {
        .ed-head { flex-direction: column; align-items: flex-start; gap: 6px; }
        .ed-cap { grid-template-columns: minmax(0, 1fr) auto; }
        .ed-cap .ta-add { grid-column: 1 / -1; }
        .ta-sug.ed-sug .ta-l { display: block !important; font-size: 10px; }
        .ed-leagues { padding: 10px 12px 0; }
      }`;
    document.head.appendChild(el);
  }
  // Clicks inside the panel (the Trade Advisor re-renders after each)
  document.addEventListener("click", (e) => {
    const lg = e.target.closest("[data-edge-league]");
    if (lg) { ui.league = lg.dataset.edgeLeague; ui.key = ""; ui.res = null; S().render(); return; }
    const cp = e.target.closest("[data-edge-cap]");
    if (cp) {
      const [c, v] = cp.dataset.edgeCap.split("|");
      const st = S().getState();
      if (!st.court) return;
      st.court.captainId = c; if (v) st.court.viceCaptainId = v;
      S().savePrefs(); S().render();
      return;
    }
    const add = e.target.closest("[data-edge-add]");
    if (add && ui.res && ui.res.results) {
      const r = ui.res.results[Number(add.dataset.edgeAdd)];
      if (!r) return;
      const swaps = r.trades.map(({ o, i }) => ({ outId: o.id, inId: i.id }));
      if (window.SchoopsAdvisor && window.SchoopsAdvisor.toggleSwaps) window.SchoopsAdvisor.toggleSwaps(swaps);
      else if (window.SchoopsAdvisor) window.SchoopsAdvisor.addSwaps(swaps);
    }
  });
  if (document.readyState !== "loading") css(); else document.addEventListener("DOMContentLoaded", css);

  window.SchoopsEdge = { tradeWindow, opponents, advise, bestCaptain: (leagueId) => {
    const st = S().getState();
    const all = opponents();
    const leagues = leagueId && leagueId !== "all" ? all.filter((l) => l.id === leagueId) : all;
    const squad = S().getSquadPlayers();
    return leagues.length ? bestCaptain(squad.map((p) => p.id), withSlots(squad, st.court || {}), leagues, DRAWS) : null;
  }, cost3, MAX_COST, panelHtml,
  // Hidden on the live site until it wins more matchups overall on the exams (owner, 5 Dec: "keep working on it");
  // ?edge=1 shows it for testing
  available: () => /[?&]edge=1/.test(location.search) && opponents().length > 0,
  // Win chance of a given set of trades (ids) with its best captain: re-ranking the normal advice by this matchup
  rate(trades, opts = {}) {
    const st = S().getState();
    const leagues = opts.leagues || opponents();
    const squad = S().getSquadPlayers();
    if (!leagues.length || !squad.length) return null;
    const cur = withSlots(squad, st.court || {});
    const outs = new Set(trades.map((t) => t.o));
    const ids = squad.map((p) => p.id).filter((id) => !outs.has(id)).concat(trades.map((t) => t.i));
    const cap = bestCaptain(ids, cur, leagues, QUICK);
    const ch = chance(statsFor(ids, cur, cap ? { c: cap.c, v: cap.v } : null), leagues, opts.n || DRAWS);
    return ch ? { p: ch.p, captain: cap } : null;
  } };
})();
