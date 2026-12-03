/* SCHOOPS: Season trade planner (Trade Advisor → "Season plan")
 * Loaded by index.html after tradelab.js. Owner's spec (1 Dec 2026, all recommended answers accepted):
 *  1. A "Season plan" view inside the Trade Advisor: the next 4 trade windows side by side.
 *  2. A suggested plan (which trades in which window, when to boost, when to bank money for a premium) you can edit:
 *     drop any trade (it's re-planned without it) and send the first window's trades to your plan.
 *  3. Cash cow timing: each rising player's likely price path, his peak and the window to sell him in.
 *  4. Boosts (4 trades in a round): the window where a 4th trade adds the most, with the reason.
 *
 * How it plans (rounds, not weeks: Rounds 7 and 17 are two weeks but ONE trade window):
 *  - every player, every round of the plan: points = points a game x his team's games (fixture list) x his chance of
 *    playing (SCHOOPS.availIn: injury return dates, usual availability); prices rolled forward with the real price
 *    model (pricing.js) from those points, so a cash cow's rise slows and turns as his breakeven catches up.
 *  - a squad's value from window W = its best 9 + captain every round from W to the end of the plan (exact lineup
 *    solver) + the price change of its players over the same rounds ($50K = 1 point on Balanced, as the advisor).
 *  - windows are planned in order: up to 3 trades each (4 with a boost), each the best legal, affordable trade or
 *    bank-funded pair (premium + the downgrade that pays for him) for the squad as it will be then, kept only while it
 *    adds enough (more when trades are tight). Later windows see the squad, bank and prices the earlier ones leave.
 * Not yet tested on past rounds (the advisor lab tests the Trade Advisor; the planner gets its own replay next).
 */
(function () {
  "use strict";

  const WINDOWS = 4;
  const SEASON_ROUNDS = 23, TRADES_PER_ROUND = 3;
  const CASH_PER_POINT = 50000;
  const LATER_WEIGHT = 0.85; // later rounds are less certain (lineups, news), as in the advisor's 3-round mode
  const MIN_GAIN = 6;        // a trade has to add at least this (goal points over the plan) to be planned

  let honesty = { shrink: 1, cashShrink: 1 };
  fetch(`model/advisor_params.json?cb=${Date.now()}`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j && j.shrink > 0) honesty = { cashShrink: 1, ...j }; }).catch(() => {});

  const ui = { key: "", result: null, busy: false, token: 0 };

  const S = () => window.SCHOOPS;
  // "Franz Wagner" -> "F. Wagner" (cards are narrow; the full name is in the hover)
  const short = (n) => { const w = String(n || "").split(" "); return w.length > 1 ? `${w[0][0]}. ${w.slice(1).join(" ")}` : String(n || ""); };
  const posOf = (p) => String(p.pos || "").split("/").map((x) => x.trim()).filter(Boolean);
  const isOut = (p) => /^(out|susp)/i.test(String(p.injuryStatus || ""));

  // ---------- the rounds the plan covers ----------
  function windowRounds(state) {
    const w = S().tradeWindow ? S().tradeWindow() : null;
    const live = Number(state.liveRound || state.round);
    const first = w && w.open ? live : live + 1;
    const out = [];
    for (let r = first; r < first + WINDOWS && r <= SEASON_ROUNDS; r++) out.push(r);
    return out;
  }
  function gamesIn(state, team, r) {
    const m = (state.teamScheduleMap || {})[team] || {};
    const v = m[String(r)];
    return v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v);
  }
  // Typical games a round when the fixture list isn't out yet (rounds 3+ ahead until the next SuperCoach read)
  const TYPICAL_GAMES = 3.3;

  // ---------- each player's points and price, round by round ----------
  // { pts: {r}, games: {r}, played: {r}, known: {r}, price: {r: price at the START of round r} }
  function playerPath(p, state, from, to, memo) {
    if (memo.has(p.id)) return memo.get(p.id);
    const live = Number(state.round);
    const P = window.SchoopsPricing;
    const magic = state.magicNumber || P.DEFAULT_MAGIC_NUMBER;
    const dead = p.isInactive || p.isLikelyDnp || p.isFringeDnp;
    const ppg = p.expPpg || (p.games ? (p.proj || 0) / Math.max(1, p.expGames || p.games) : 0);
    const out = { pts: {}, games: {}, played: {}, known: {}, price: {} };
    let price = p.price, prevPts = Number(p.r_minus_1 || 0), prevG = P.prevRoundGames(p), season = P.seasonGamesBefore(p);
    const hist = Array.isArray(p.formHistory) ? p.formHistory.map((h) => h.slice()) : []; // completed rounds, grows as we look ahead
    for (let r = live; r <= to + 1; r++) {
      out.price[r] = price;
      if (r > to) break;
      let g, played, pts;
      if (r === live) {
        // this round: the site's own numbers (frozen at tip-off for players who have played)
        g = p.games || 0; played = dead ? 0 : (p.expGames ?? g); pts = dead ? 0 : (p.proj || 0);
        out.known[r] = true;
        const next = p.newPrice ?? price;
        out.pts[r] = pts; out.games[r] = g; out.played[r] = played;
        prevPts = pts; prevG = played; if (season !== null) season += played; price = next;
        hist.push([r, pts, played, next]);
        continue;
      }
      const sched = gamesIn(state, p.team, r);
      out.known[r] = sched !== null;
      g = sched === null ? TYPICAL_GAMES : sched;
      const a = dead ? 0 : (S().availIn ? S().availIn(p, r - live) : 0.9);
      // Form fades: how far his scoring runs above (or below) what his price implies keeps only part of its size in
      // later rounds. Measured on Rounds 1-6 (1 Dec 2026): a round's lead over the price-implied average carries
      // 0.34 into the next round, 0.25 two rounds on, 0.23 three on, i.e. about 75% / 68% / 65% of the next-round
      // carry-over. Without this a hot cash cow "rose" $7M in 5 rounds.
      const implied = p.price / magic;
      const fade = [1, 0.75, 0.68, 0.65][Math.min(3, r - live)];
      played = g * a; pts = Math.max(0, implied + (ppg - implied) * fade) * played;
      out.pts[r] = pts; out.games[r] = g; out.played[r] = played;
      // Exact formula over the games he may play: each of his g games played with chance a (expectedPrice). Feeding the
      // formula a fractional game count (g x a) shrank the 6-game window and invented rises (2 Dec 2026)
      const nextPrice = P.expectedPrice({ price, r_minus_1: prevPts, prevGames: prevG, seasonGames: season, formHistory: hist.length ? hist : null }, pts, played, g, magic);
      if (played > 0) { prevPts = pts; prevG = played; if (season !== null) season += played; }
      hist.push([r, pts, played, nextPrice]);
      price = nextPrice;
    }
    memo.set(p.id, out);
    return out;
  }

  // ---------- planning ----------
  function goalValue(goal, pts, cash) {
    return goal === "points" ? pts : goal === "cash" ? cash / CASH_PER_POINT : pts + cash / CASH_PER_POINT;
  }

  function makePlanner(state, opts) {
    const solver = window.SCHOOPS_SOLVER;
    const rounds = opts.rounds;
    const last = rounds[rounds.length - 1];
    const memo = new Map();
    const path = (p) => playerPath(p, state, rounds[0], last, memo);
    const byId = state.computedById;
    const lineMemo = new Map();
    // Best 9 + captain for these players in round r (exact solver), memoised
    function lineup(ids, r) {
      const key = `${r}|${ids.slice().sort().join(",")}`;
      let v = lineMemo.get(key);
      if (v === undefined) {
        const ps = ids.map((id) => byId[id]).map((p) => ({ ...p, proj: Math.round(path(p).pts[r] * 10) / 10, games: path(p).games[r] }));
        const sol = solver.solveOptimalLineup(ps, {});
        const b = {}; ps.forEach((p) => { b[p.id] = p; });
        v = sol ? solver.evaluateLineup(sol.slots, b, sol.captainId, sol.viceCaptainId).totalProj : 0;
        lineMemo.set(key, v);
      }
      return v;
    }
    // Value of holding `ids` from window w to the end of the plan
    function value(ids, w) {
      let pts = 0, cash = 0;
      rounds.filter((r) => r >= w).forEach((r, k) => { pts += lineup(ids, r) * (k === 0 ? 1 : LATER_WEIGHT); });
      ids.forEach((id) => { const pa = path(byId[id]); cash += pa.price[last + 1] - pa.price[w]; });
      return { pts, cash, v: goalValue(opts.goal, pts, cash) };
    }
    // Who could come in: playing, not out without a return, priced
    const pool = Object.values(byId).filter((p) => !p.isInactive && !p.isLikelyDnp && !p.isFringeDnp && p.price > 0
      && !(isOut(p) && !p.injuryReturn));
    const quick = (p, w) => {
      const pa = path(p);
      let pts = 0;
      rounds.filter((r) => r >= w).forEach((r, k) => { pts += pa.pts[r] * (k === 0 ? 1 : LATER_WEIGHT); });
      return goalValue(opts.goal, pts, pa.price[last + 1] - pa.price[w]);
    };
    const legal = (ids) => solver.isLegalSquad(ids.map((id) => byId[id]));

    // The best next move for this squad in window w: a single trade, or a funded pair when 2+ trades remain
    function bestMove(ids, bank, w, slots, excluded, used) {
      const base = value(ids, w).v;
      const inSquad = new Set(ids);
      const cand = pool.filter((p) => !inSquad.has(p.id) && !used.has(p.id));
      const q = new Map(cand.concat(ids.map((id) => byId[id])).map((p) => [p.id, quick(p, w)]));
      const priceAt = (p) => path(p).price[w];
      const pairs = [];
      ids.forEach((o) => {
        if (used.has(o)) return;
        const po = byId[o];
        cand.forEach((i) => {
          if (excluded.has(`${o}>${i.id}`) || priceAt(i) > bank + priceAt(po)) return;
          if (!posOf(i).length) return;
          pairs.push({ o, i: i.id, proxy: q.get(i.id) - q.get(o) });
        });
      });
      pairs.sort((a, b) => b.proxy - a.proxy);
      let best = null;
      let tried = 0;
      for (const c of pairs) {
        if (tried >= 30) break;
        const after = ids.filter((x) => x !== c.o).concat([c.i]);
        if (!legal(after)) continue;
        tried++;
        const gain = value(after, w).v - base;
        if (!best || gain > best.gain) best = { trades: [{ o: c.o, i: c.i }], gain, perTrade: gain };
      }
      // Funded pair: a premium you can't afford straight up + a downgrade that frees the money
      if (slots >= 2) {
        const premiums = cand.filter((p) => !isOut(p)).sort((a, b) => q.get(b.id) - q.get(a.id)).slice(0, 8);
        const cheap = cand.filter((p) => !isOut(p)).sort((a, b) => q.get(b.id) / Math.max(1, priceAt(b)) - q.get(a.id) / Math.max(1, priceAt(a))).slice(0, 25);
        const sellers = ids.filter((id) => !used.has(id)).sort((a, b) => q.get(a) - q.get(b));
        const combos = [];
        premiums.forEach((P) => {
          sellers.slice(0, 6).forEach((o1) => {
            const gap = priceAt(P) - priceAt(byId[o1]) - bank;
            if (gap <= 0 || gap > 12e6 || excluded.has(`${o1}>${P.id}`)) return;
            sellers.forEach((o2) => {
              if (o2 === o1) return;
              cheap.forEach((C) => {
                if (C.id === P.id || excluded.has(`${o2}>${C.id}`)) return;
                if (priceAt(byId[o2]) - priceAt(C) < gap) return;
                combos.push({ o1, P: P.id, o2, C: C.id, proxy: q.get(P.id) - q.get(o1) + q.get(C.id) - q.get(o2) });
              });
            });
          });
        });
        combos.sort((a, b) => b.proxy - a.proxy);
        let n = 0;
        for (const c of combos) {
          if (n >= 15) break;
          const after = ids.filter((x) => x !== c.o1 && x !== c.o2).concat([c.P, c.C]);
          if (!legal(after)) continue;
          n++;
          const gain = value(after, w).v - base;
          if (gain / 2 > (best ? best.perTrade : -Infinity) && gain > (best ? best.gain : 0)) {
            // Downgrade first, then the upgrade it pays for: the order SuperCoach's trade screen needs (owner, 2 Dec)
            best = { trades: [{ o: c.o2, i: c.C }, { o: c.o1, i: c.P }], gain, perTrade: gain / 2, funded: true };
          }
        }
      }
      return best;
    }

    function run(boostAt) {
      let ids = opts.squadIds.slice();
      let bank = opts.bank;
      let left = opts.tradesLeft === null ? Infinity : opts.tradesLeft;
      const windows = [];
      let pairSeq = 0;
      for (const w of rounds) {
        const cap = Math.min(TRADES_PER_ROUND + (w === boostAt ? 1 : 0), left);
        const before = value(ids, w);
        const trades = [];
        const used = new Set();
        while (trades.length < cap) {
          const m = bestMove(ids, bank, w, cap - trades.length, opts.excluded, used);
          if (!m || m.perTrade < opts.minGain) break;
          // A funded pair only works as a pair (the upgrade needs the downgrade's money): `pair` ties them together
          const pair = m.trades.length > 1 ? ++pairSeq : null;
          m.trades.forEach((t) => {
            const po = byId[t.o], pi = byId[t.i];
            bank += path(po).price[w] - path(pi).price[w];
            ids = ids.filter((x) => x !== t.o).concat([t.i]);
            used.add(t.o); used.add(t.i);
            trades.push({ o: t.o, i: t.i, gain: m.gain / m.trades.length, funded: !!m.funded, pair, sell: path(po).price[w], buy: path(pi).price[w] });
          });
        }
        left -= trades.length;
        const after = value(ids, w);
        windows.push({ round: w, trades, boost: w === boostAt, bank, ids: ids.slice(), gain: after.v - before.v,
          dPts: after.pts - before.pts, dCash: after.cash - before.cash, roundPts: lineup(ids, w),
          games: ids.reduce((t, id) => t + (path(byId[id]).played[w] || 0), 0), known: ids.every((id) => path(byId[id]).known[w]) });
      }
      return windows;
    }

    return { path, run, bestMove, value, lineup, rounds };
  }

  async function compute(state, squad, opts) {
    const pl = makePlanner(state, opts);
    await new Promise((r) => setTimeout(r, 0));
    let windows = pl.run(null);
    // Boost: the window where a 4th trade adds the most (re-planned with it), when boosts are left (or unknown)
    let boost = null;
    if (opts.boostsLeft === null || opts.boostsLeft > 0) {
      const tradesUsed = windows.reduce((t, w) => t + w.trades.length, 0);
      if (opts.tradesLeft === null || opts.tradesLeft > tradesUsed) {
        let best = null;
        for (const w of windows) {
          await new Promise((r) => setTimeout(r, 0));
          if (w.trades.length < TRADES_PER_ROUND) continue; // a 4th trade only helps where 3 weren't enough
          const used = new Set(w.trades.flatMap((t) => [t.o, t.i]));
          const m = pl.bestMove(w.ids, w.bank, w.round, 1, opts.excluded, used);
          if (m && m.perTrade >= opts.minGain * 1.5 && (!best || m.gain > best.gain)) best = { round: w.round, gain: m.gain, trade: m.trades[0] };
        }
        if (best) {
          windows = pl.run(best.round);
          boost = best;
        }
      }
    }
    const byId = state.computedById;
    const last = pl.rounds[pl.rounds.length - 1];
    // Cash cows: your rising players, their likely price path and peak
    const sold = new Map();
    windows.forEach((w) => w.trades.forEach((t) => sold.set(t.o, w.round)));
    const cows = squad.map((p) => {
      const pa = pl.path(p);
      const rs = [];
      for (let r = Number(state.round) + 1; r <= last + 1; r++) rs.push(r);
      // Peak = the round his rise runs out: from then on he adds under $50K a round (the formula only creeps
      // towards his scoring level, so "the top" in practice is where the rise stops paying). Sell going into it.
      let peakR = rs.find((r) => r <= last && pa.price[r + 1] - pa.price[r] < 50000) || null;
      const stillRising = peakR === null;
      if (stillRising) peakR = last + 1;
      const rise = pa.price[peakR] - p.price;
      return { p, path: rs.map((r) => [r, pa.price[r]]), peakR, peak: pa.price[peakR], rise, stillRising, soldIn: sold.get(p.id) || null };
    }).filter((c) => c.rise >= Math.max(300000, 0.08 * c.p.price)).sort((a, b) => a.peakR - b.peakR || b.rise - a.rise);
    const tot = windows.reduce((t, w) => ({ pts: t.pts + w.dPts, cash: t.cash + w.dCash, n: t.n + w.trades.length }), { pts: 0, cash: 0, n: 0 });
    // Plan total over the whole plan: value of the final plan vs holding everyone from the first window
    const hold = pl.value(opts.squadIds, pl.rounds[0]);
    let planPts = 0, planCash = 0;
    pl.rounds.forEach((r, k) => {
      const w = windows[k];
      planPts += pl.lineup(w.ids, r) * (k === 0 ? 1 : LATER_WEIGHT);
    });
    windows.forEach((w, k) => {
      const nextIds = w.ids;
      const rNext = pl.rounds[k + 1] || last + 1;
      nextIds.forEach((id) => { const pa = pl.path(byId[id]); planCash += pa.price[rNext] - pa.price[w.round]; });
    });
    return { rounds: pl.rounds, windows, boost, cows, total: { trades: tot.n, pts: planPts - hold.pts, cash: planCash - hold.cash }, path: pl.path, last };
  }

  // ---------- view ----------
  function key(state, squad, opts) {
    return [state.round, state.lastUpdated, squad.map((p) => p.id).sort().join(","), opts.bank, opts.goal, opts.tradesLeft, opts.boostsLeft,
      [...opts.excluded].sort().join(","), opts.rounds.join(","), state.projSource].join("|");
  }
  function options(state, squad, goal) {
    const tl = state.tradeLab || {};
    const num = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
    const tradesLeft = num(tl.tradesLeft), boostsLeft = num(tl.boostsLeft);
    const rounds = windowRounds(state);
    // Tight trades: each planned trade must add more (same idea as the advisor's per-trade hurdle)
    const windowsLeft = Math.max(1, SEASON_ROUNDS - rounds[0] + 1);
    const capacity = windowsLeft * TRADES_PER_ROUND + Math.min(boostsLeft || 0, windowsLeft);
    const scarcity = tradesLeft === null || tradesLeft >= capacity ? 0 : 1 - tradesLeft / capacity;
    return { squadIds: squad.map((p) => p.id), bank: Math.round((Number(tl.bankM) || 0) * 1e6), goal, tradesLeft, boostsLeft,
      excluded: new Set(tl.planExclude || []), rounds, minGain: MIN_GAIN + scarcity * 30, scarcity };
  }

  function html(state, squad, goal) {
    const { escapeHtml, formatMoney, renderAvatar } = S();
    if (state.isHistorical) return `<div class="ta-empty">The season plan works from the live round. Switch back to Round ${state.liveRound} to see it.</div>`;
    const opts = options(state, squad, goal);
    if (!opts.rounds.length) return `<div class="ta-empty">No trade windows left this season.</div>`;
    const k = key(state, squad, opts);
    if (ui.key !== k && !ui.busy) {
      ui.busy = true;
      const token = ++ui.token;
      compute(state, squad, opts).then((res) => {
        if (token !== ui.token) return;
        ui.key = k; ui.result = res; ui.busy = false;
        if (state.activeNav === "tradelab") S().render();
      }).catch((err) => { ui.busy = false; ui.key = k; ui.result = { error: String(err && err.message || err) }; S().render(); });
    }
    const res = ui.key === k ? ui.result : null;
    if (!res) return `<div class="pl-loading" role="status" aria-busy="true">Planning your next ${opts.rounds.length} trade windows…</div>`;
    if (res.error) return `<div class="ta-empty">The planner hit a problem: ${escapeHtml(res.error)}</div>`;

    const byId = state.computedById;
    const name = (id) => escapeHtml((byId[id] || {}).name || "?");
    const money = (v) => `$${(v / 1e6).toFixed(2)}M`;
    const sign = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
    const pts = (v) => `${sign(v)}${Math.abs(Math.round(v))}`;
    const span = (r) => {
      const fx = (state.fixtures || {})[String(r)] || [];
      if (!fx.length) return "";
      const d = (ms) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "Australia/Sydney" });
      const a = Date.parse(fx[0].t), b = Date.parse(fx[fx.length - 1].t);
      return `${d(a)}–${d(b)}`;
    };
    const live = Number(state.round);
    const cowsById = new Map(res.cows.map((c) => [c.p.id, c]));
    const why = (t, w) => {
      const o = byId[t.o], i = byId[t.i];
      const pa = res.path(o), pi = res.path(i);
      const c = cowsById.get(t.o);
      if (c && c.peakR <= w.round) return `${escapeHtml(o.name)} has peaked (about ${money(pa.price[w.round])})`;
      if (pa.played[w.round] < 0.5 && isOut(o)) return `${escapeHtml(o.name)} is out`;
      if (t.funded && i.price > o.price) return `Premium upgrade, paid for by the downgrade above`;
      if (t.funded) return `Downgrade first: frees the money for the upgrade below`;
      if ((pi.games[w.round] || 0) > (pa.games[w.round] || 0)) return `${pi.games[w.round]} games vs ${pa.games[w.round]} this round`;
      if (pi.price[res.last + 1] - pi.price[w.round] > 150000 && i.price < 6e6) return `Cash cow: likely +${money(pi.price[res.last + 1] - pi.price[w.round]).slice(1)} by Round ${res.last + 1}`;
      return `More points per game`;
    };
    const first = res.windows[0];
    const tw = S().tradeWindow ? S().tradeWindow() : null;
    const firstOpen = tw && tw.open && first.round === tw.round;

    const cards = res.windows.map((w, k) => {
      const trades = w.trades.length ? w.trades.map((t) => {
        const o = byId[t.o], i = byId[t.i];
        return `<li class="pl-trade">
          <div class="pl-swap">
            <span class="pl-out" title="${escapeHtml(o.name)}">${renderAvatar(o, 24)}<span class="pl-n">${escapeHtml(short(o.name))}</span></span>
            <span class="pl-arrow" aria-hidden="true">→</span>
            <span class="pl-in" title="${escapeHtml(i.name)}">${renderAvatar(i, 24)}<span class="pl-n">${escapeHtml(short(i.name))}</span></span>
            <button type="button" class="pl-drop" data-pl-drop="${escapeHtml(`${t.o}>${t.i}`)}" aria-label="Plan without ${escapeHtml(o.name)} to ${escapeHtml(i.name)}" title="Plan without this trade">×</button>
          </div>
          <div class="pl-why">${why(t, w)}<span class="pl-gain ${t.gain > 0 ? "pos-text" : ""}">${goal === "cash" ? `+${money(Math.max(0, t.gain) * CASH_PER_POINT * (honesty.cashShrink || 1)).slice(1)}` : `${pts(t.gain * (honesty.shrink || 1))} ${goal === "points" ? "pts" : "value"}`}</span></div>
          <div class="pl-px">sell ${money(t.sell)} · buy ${money(t.buy)}</div>
        </li>`;
      }).join("") : `<li class="pl-none">Hold: no trade adds enough this window.</li>`;
      const known = w.known ? "" : `<span class="pl-est" data-tip="${escapeHtml(`<div class="tip-dim">Round ${w.round}'s fixture list isn't saved yet, so games are a typical ${TYPICAL_GAMES} a team. The plan updates once it is.</div>`)}">games estimated</span>`;
      return `<section class="pl-win ${w.boost ? "boost" : ""}" aria-label="Round ${w.round} trade window">
        <header class="pl-win-h">
          <div><span class="pl-win-t">Before Round ${w.round}</span>${w.boost ? `<span class="pl-boost">Boost</span>` : ""}</div>
          <span class="pl-win-d">${span(w.round) || (k === 0 && firstOpen ? "open now" : "")}${w.round === 7 || w.round === 17 ? " · two weeks" : ""}</span>
        </header>
        <ul class="pl-trades">${trades}</ul>
        <footer class="pl-win-f">
          <div><span class="pl-l">Round ${w.round} score</span><b class="mono">${Math.round(w.roundPts)}</b></div>
          <div><span class="pl-l">Games</span><b class="mono">${Math.round(w.games)}</b>${known}</div>
          <div><span class="pl-l">Bank after</span><b class="mono">${money(w.bank)}</b></div>
        </footer>
        ${k === 0 && w.trades.length ? `<button type="button" class="pl-use" data-pl-use="1">${firstOpen ? "Add these to my plan" : `Add to my plan for Round ${w.round}`}</button>` : ""}
      </section>`;
    }).join("");

    const boostNote = res.boost
      ? `<div class="pl-note"><b>Boost in Round ${res.boost.round}:</b> a 4th trade there (${name(res.boost.trade.o)} → ${name(res.boost.trade.i)}) adds about ${pts(res.boost.gain * (honesty.shrink || 1))} ${goal === "cash" ? "(in $50K points)" : "pts"} over the plan, more than in any other window.</div>`
      : (state.tradeLab && Number(state.tradeLab.boostsLeft) === 0 ? "" : `<div class="pl-note muted">No boost needed in these ${res.windows.length} windows: a 4th trade doesn't add enough anywhere.</div>`);

    const cows = res.cows.length ? `<section class="pl-cows" aria-label="When to sell your cash cows">
      <h3 class="pl-h3">When to sell your cash cows</h3>
      <div class="pl-cow-list">
        ${res.cows.map((c) => {
          const now = c.p.price;
          const steps = c.path.map(([r, v]) => `<span class="pl-step ${r === c.peakR ? "peak" : ""}" data-tip="${escapeHtml(`<div class="tip-row"><span>Price going into Round ${r}</span><b>${money(v)}</b></div>`)}"><i style="height:${Math.max(8, Math.min(100, 8 + 92 * (v - now) / Math.max(1, c.peak - now)))}%"></i></span>`).join("");
          const when = c.stillRising ? `still rising after Round ${res.last}` : c.peakR <= res.rounds[0] ? `rise runs out now: sell before Round ${c.peakR}` : `rise runs out by Round ${c.peakR}: sell in that window`;
          return `<div class="pl-cow">
            ${renderAvatar(c.p, 28)}
            <div class="pl-cow-main"><span class="pl-n">${escapeHtml(c.p.name)}</span><span class="pl-cow-sub">${money(now)} → ${money(c.peak)} · ${when}${c.soldIn ? ` · <b>plan sells him before Round ${c.soldIn}</b>` : ""}</span></div>
            <div class="pl-steps" aria-hidden="true">${steps}</div>
          </div>`;
        }).join("")}
      </div>
      <p class="pl-foot">Likely price path from each player's projection and the price formula (a rise slows as his breakeven catches up). "Rise runs out" = the first round he'd add under $50K: sell going into it and put the money to work.</p>
    </section>` : "";

    const t = res.total;
    const ex = (state.tradeLab.planExclude || []).length;
    return `<div class="plan-v">
      <div class="pl-sum" role="status">
        <div><span class="pl-l">Planned trades</span><b class="mono">${t.trades}</b><span class="pl-sub">over ${res.windows.length} windows${state.tradeLab.tradesLeft !== undefined && state.tradeLab.tradesLeft !== null && state.tradeLab.tradesLeft !== "" ? ` · ${state.tradeLab.tradesLeft} left` : ""}</span></div>
        <div><span class="pl-l">Points vs holding</span><b class="mono ${t.pts > 0 ? "pos-text" : t.pts < 0 ? "neg-text" : ""}">${pts(t.pts * (honesty.shrink || 1))}</b><span class="pl-sub">Rounds ${res.rounds[0]}–${res.last}, expected</span></div>
        <div><span class="pl-l">Price rise vs holding</span><b class="mono ${t.cash > 0 ? "pos-text" : t.cash < 0 ? "neg-text" : ""}">${formatMoney(Math.round(t.cash * (honesty.cashShrink || 1) / 10000) * 10000)}</b><span class="pl-sub">by Round ${res.last + 1}</span></div>
        ${ex ? `<button type="button" class="pl-reset" data-pl-reset="1">Bring back ${ex} dropped trade${ex === 1 ? "" : "s"}</button>` : ""}
      </div>
      ${boostNote}
      <div class="pl-wins">${cards}</div>
      ${cows}
      <p class="pl-foot">A plan, not a promise: each window is re-planned with the news, prices and your real squad once it opens. Drop any trade with × and the rest is planned without it. Expected numbers use the same corrections as the Trade Advisor (what past advice really delivered).</p>
    </div>`;
  }

  // Clicks inside the season plan (called first by tradelab.js's click handler); true = handled
  function click(e) {
    const state = S().getState();
    const drop = e.target.closest("[data-pl-drop]");
    if (drop) {
      state.tradeLab.planExclude = [...new Set([...(state.tradeLab.planExclude || []), drop.dataset.plDrop])];
      S().savePrefs(); S().render();
      return true;
    }
    if (e.target.closest("[data-pl-reset]")) { state.tradeLab.planExclude = []; S().savePrefs(); S().render(); return true; }
    if (e.target.closest("[data-pl-use]") && ui.result && ui.result.windows) {
      const w = ui.result.windows[0];
      if (window.SchoopsAdvisor && window.SchoopsAdvisor.addSwaps) window.SchoopsAdvisor.addSwaps(w.trades.map((t) => ({ outId: t.o, inId: t.i })));
      return true;
    }
    return false;
  }

  const css = `
    .plan-v { display: flex; flex-direction: column; gap: 16px; padding-bottom: 8px; }
    .pl-loading { padding: 28px 4px; color: var(--text-secondary); font-size: 13px; }
    .pl-sum { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px 32px; padding: 14px 16px; border-radius: 12px; background: var(--th-well, #0D0D10); border: 1px solid var(--border-subtle); }
    .pl-sum > div { display: flex; flex-direction: column; gap: 2px; }
    .pl-sum b { font-size: 22px; font-weight: 600; }
    .pl-l { font-size: 11px; color: var(--text-tertiary); letter-spacing: 0.02em; }
    .pl-sub { font-size: 11.5px; color: var(--text-tertiary); }
    .pl-reset { margin-left: auto; height: 30px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--border-default); background: transparent; color: var(--text-secondary); font-size: 12.5px; cursor: pointer; }
    .pl-note { padding: 10px 12px; border-radius: 10px; background: rgba(var(--th-indigo-rgb, 124, 108, 255), 0.08); border: 1px solid rgba(var(--th-indigo-rgb, 124, 108, 255), 0.28); color: var(--text-secondary); font-size: 12.5px; line-height: 1.5; }
    .pl-note b { color: var(--text-primary); }
    .pl-note.muted { background: transparent; border-color: var(--border-subtle); color: var(--text-tertiary); }
    .pl-wins { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; align-items: start; }
    @media (max-width: 1700px) { .pl-wins { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 760px) { .pl-wins { grid-template-columns: 1fr; } }
    .pl-win { display: flex; flex-direction: column; border-radius: 12px; background: var(--th-well, #0D0D10); border: 1px solid var(--border-subtle); min-width: 0; }
    .pl-win.boost { border-color: rgba(var(--th-indigo-rgb, 124, 108, 255), 0.45); }
    .pl-win-h { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 14px 8px; }
    .pl-win-h > div { display: flex; align-items: center; white-space: nowrap; }
    .pl-win-t { font-size: 13.5px; font-weight: 600; }
    .pl-win-d { font-size: 11.5px; color: var(--text-tertiary); white-space: nowrap; }
    .pl-boost { margin-left: 8px; font-size: 10.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; padding: 2px 7px; border-radius: 99px; background: rgba(var(--th-indigo-rgb, 124, 108, 255), 0.16); color: var(--th-accent-ink, #b3a9ff); }
    .pl-trades { list-style: none; margin: 0; padding: 0 8px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
    .pl-trade { padding: 8px; border-radius: 8px; background: var(--th-card, #141418); border: 1px solid var(--border-default); }
    .pl-swap { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) 24px; align-items: center; gap: 6px; }
    .pl-out, .pl-in { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .pl-out .pl-n { color: var(--neg-soft); }
    .pl-in .pl-n { color: var(--pos-bright); }
    .pl-n { font-size: 12.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .pl-arrow { color: var(--text-tertiary); font-size: 12px; }
    .pl-drop { width: 24px; height: 24px; border-radius: 6px; border: none; background: transparent; color: var(--text-tertiary); cursor: pointer; font-size: 15px; line-height: 1; }
    @media (hover: hover) { .pl-drop:hover { background: var(--neg-bg); color: var(--neg-soft); } .pl-reset:hover, .pl-use:hover { border-color: var(--border-strong); color: var(--text-primary); } }
    .pl-why { margin-top: 5px; display: flex; justify-content: space-between; gap: 8px; font-size: 11.5px; color: var(--text-secondary); line-height: 1.4; }
    .pl-gain { font-family: var(--mono); font-size: 11.5px; white-space: nowrap; }
    .pl-px { font-family: var(--mono); font-size: 10.5px; color: var(--text-tertiary); margin-top: 2px; }
    .pl-none { padding: 10px 8px; font-size: 12.5px; color: var(--text-tertiary); }
    .pl-win-f { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; padding: 10px 14px 12px; margin-top: 8px; border-top: 1px solid var(--border-subtle); }
    .pl-win-f > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .pl-win-f b { font-size: 13px; font-weight: 600; }
    .pl-est { font-size: 10.5px; color: var(--th-gold-ink, #e8c25a); white-space: nowrap; }
    .pl-use { margin: 0 12px 12px; height: 34px; border-radius: 8px; border: 1px solid var(--border-default); background: transparent; color: var(--text-secondary); font-size: 12.5px; font-weight: 500; cursor: pointer; transition: transform 160ms var(--ease-out); }
    .pl-use:active, .pl-reset:active { transform: scale(0.98); }
    .pl-h3 { margin: 0 0 8px; font-size: 13px; font-weight: 600; color: var(--text-secondary); }
    .pl-cows { padding: 14px 16px; border-radius: 12px; background: var(--th-well, #0D0D10); border: 1px solid var(--border-subtle); }
    .pl-cow-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 24px; }
    @media (max-width: 1100px) { .pl-cow-list { grid-template-columns: 1fr; } }
    .pl-cow { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--border-subtle); }
    .pl-cow-main { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .pl-cow-sub { font-size: 11.5px; color: var(--text-tertiary); font-variant-numeric: tabular-nums; }
    .pl-cow-sub b { color: var(--text-secondary); font-weight: 500; }
    .pl-steps { display: flex; align-items: flex-end; gap: 3px; height: 26px; }
    .pl-step { display: flex; align-items: flex-end; width: 8px; height: 100%; }
    .pl-step i { display: block; width: 100%; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.16); }
    .pl-step.peak i { background: var(--pos-bright); }
    .pl-foot { margin: 8px 0 0; font-size: 11.5px; color: var(--text-tertiary); line-height: 1.5; max-width: 80ch; }
    .ta-view { display: inline-flex; gap: 2px; padding: 3px; border-radius: 10px; background: var(--th-well, #0D0D10); border: 1px solid var(--border-subtle); margin-top: 12px; }
    .ta-view button { height: 30px; padding: 0 14px; border-radius: 7px; border: none; background: transparent; color: var(--text-secondary); font-size: 13px; font-weight: 500; cursor: pointer; }
    .ta-view button.on { background: var(--bg-active); color: var(--text-primary); }
    @media (hover: hover) { .ta-view button:not(.on):hover { color: var(--text-primary); } }
  `;
  if (!document.getElementById("schoops-planner-styles")) {
    const st = document.createElement("style");
    st.id = "schoops-planner-styles";
    st.textContent = css;
    document.head.appendChild(st);
  }

  window.SchoopsPlanner = { html, click, compute, options, makePlanner };
})();
