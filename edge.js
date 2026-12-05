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
    const all = opponents();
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
      if (ch) scored.push({ ...c, ids, quick: ch.p });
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
          if (ch) combos.push({ trades: [t1, { o, i }], ids, quick: ch.p });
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
    }).filter((r) => r.p > (now.p ?? 0) + 0.005).sort((a, b) => b.p - a.p).slice(0, 4);
    return { leagues, results, now, hold: holdCap, window: tradeWindow() };
  }

  window.SchoopsEdge = { tradeWindow, opponents, advise, bestCaptain: (leagueId) => {
    const st = S().getState();
    const all = opponents();
    const leagues = leagueId && leagueId !== "all" ? all.filter((l) => l.id === leagueId) : all;
    const squad = S().getSquadPlayers();
    return leagues.length ? bestCaptain(squad.map((p) => p.id), withSlots(squad, st.court || {}), leagues, DRAWS) : null;
  }, cost3, MAX_COST };
})();
