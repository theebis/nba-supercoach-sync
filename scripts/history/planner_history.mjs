// Season planner replay on rebuilt past seasons (the companion to scripts/planner_backtest.mjs, which only has this
// season's real rounds). For each start round with 3 finished rounds after it: build the data file as it stood before
// that lockout (round_data.mjs: real projection model walk-forward, injury news), plan the next 4 trade windows with the
// REAL planner.js for test squads, follow the plan exactly with real prices, and score it against holding the squad:
//   points: the first round with the lineup picked from projections; later rounds with the hindsight-best lineup for
//           both squads (same rule as planner_backtest.mjs), real scores. Cash: real price changes of players held.
// A planned trade that real prices made unaffordable (or illegal) at its window is skipped (counted); a funded pair is
// made or skipped as one. The real question for showing it: does planning ahead beat simply asking the Trade Advisor
// each week? So the same squads also follow the advisor week by week (each week on that week's data, same number of
// trades the plan made that week, balanced goal, 3-round view, its "hold" respected), scored the same way. Squads are "realistic" (popularity proxy, inside a budget) like advisor_history.mjs.
// Results are PRIVATE: .private/lab/history/planner_history.json (or $SCHOOPS_HISTORY_OUT).
//   node scripts/history/planner_history.mjs [--seasons 2022-23,...] [--starts 3-20] [--step 1] [--squads 30]
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "../serve.mjs";
import { ROOT, loadSeason, mean } from "./lib_history.mjs";
import { buildData, results, squadBudget } from "./round_data.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const SEASONS = opt("seasons", "2022-23,2023-24,2024-25,2025-26").split(",");
const [S0, S1] = opt("starts", "3-20").split("-").map(Number);
const STEP = Number(opt("step", 1)), SQUADS = Number(opt("squads", 30));
const OUT = resolve(process.env.SCHOOPS_HISTORY_OUT || resolve(ROOT, ".private", "lab", "history"));
mkdirSync(OUT, { recursive: true });

// Step 1 (page for the start round): squads + their 4-window plans
async function makePlans({ r0, SQUADS, budget }) {
  const S = window.SCHOOPS, st = S.getState(), solver = window.SCHOOPS_SOLVER, byId = st.computedById;
  let seed = 4242 + r0;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pool = Object.values(byId).filter((p) => !p.isInactive && !p.isLikelyDnp && p.price > 0);
  const posOf = (p) => String(p.pos).split("/");
  const makeSquad = () => {
    for (let attempt = 0; attempt < 80; attempt++) {
      const taken = new Set();
      for (const [ps, n] of [["PG", 3], ["SG", 3], ["C", 2], ["SF", 3], ["PF", 3], [null, 1]]) {
        for (let k = 0; k < n; k++) {
          const c = pool.filter((p) => !taken.has(p.id) && (!ps || posOf(p).includes(ps)));
          const w = c.map((p) => Math.max(0.1, p.owned || 0));
          let x = rnd() * w.reduce((a, b) => a + b, 0), pick = c[c.length - 1];
          for (let i = 0; i < c.length; i++) { x -= w[i]; if (x <= 0) { pick = c[i]; break; } }
          taken.add(pick.id);
        }
      }
      const ids = [...taken], value = ids.reduce((t, id) => t + byId[id].price, 0);
      if (value > budget || value < budget * 0.75) continue;
      if (solver.isLegalSquad(ids.map((id) => byId[id]))) return ids;
    }
    return null;
  };
  const squads = [];
  for (let s = 0; s < SQUADS; s++) {
    const ids0 = makeSquad();
    if (!ids0) continue;
    const bankM = Math.round(rnd() * 150) / 100;
    st.squadIds = {}; ids0.forEach((id) => { st.squadIds[id] = true; });
    st.court = { slots: {}, lockedBenchIds: {}, captainId: null, viceCaptainId: null };
    st.tradeLab.bankM = bankM; st.tradeLab.tradesLeft = ""; st.tradeLab.boostsLeft = "";
    S.render();
    const squad = S.getSquadPlayers();
    const plan = await window.SchoopsPlanner.compute(st, squad, window.SchoopsPlanner.options(st, squad, "balanced"));
    squads.push({ s, ids0, bankM, windows: plan.windows.slice(0, 4).map((w) => w.trades.map((t) => ({ o: t.o, i: t.i, pair: t.pair || null }))),
      boost: plan.boost ? plan.boost.round : null, predPts: Math.round(plan.total.pts), predCash: Math.round(plan.total.cash) });
  }
  return squads;
}

// Step 2 (page for window k's round, its own data): the Trade Advisor asked each week instead, for the same number of
// trades the plan made that week (balanced goal, 3-round view), followed as a coach would (its "hold" is respected)
async function adviseWeek({ jobs }) {
  const S = window.SCHOOPS, st = S.getState(), solver = window.SCHOOPS_SOLVER, byId = st.computedById;
  const out = [];
  for (const j of jobs) {
    if (!j.n || j.ids.some((id) => !byId[id])) { out.push({ trades: [], hold: !j.n ? null : "missing" }); continue; }
    st.squadIds = {}; j.ids.forEach((id) => { st.squadIds[id] = true; });
    st.court = { slots: {}, lockedBenchIds: {}, captainId: null, viceCaptainId: null };
    st.tradeLab.bankM = Math.max(0, j.bank) / 1e6;
    S.render();
    const res = await window.SchoopsAdvisor.run({ n: Math.min(4, j.n), goal: "balanced", horizon: 3 });
    const r = res && res[0];
    const hold = !r || (typeof r.hold === "boolean" ? r.hold : typeof r.pBetter === "number" && r.pBetter < 0.6);
    out.push({ trades: !r || hold ? [] : r.trades.map((t) => ({ o: t.outId, i: t.inId })), hold });
  }
  return out;
}

// Step 3 (back on the start round's page): follow both with real prices and score them against holding
async function scoreAll({ squads, advice, results, startPrice }) {
  const solver = window.SCHOOPS_SOLVER, byId = window.SCHOOPS.getState().computedById;
  const real = (ids, k, m) => {
    const ps = ids.map((id) => byId[id]).filter(Boolean);
    const sol = solver.solveOptimalLineup(k === 0 ? ps : ps.map((p) => ({ ...p, proj: (m[p.id] || { pts: 0 }).pts })), {});
    const b = {}; ps.forEach((p) => { b[p.id] = { ...p, proj: (m[p.id] || { pts: 0 }).pts }; });
    return solver.evaluateLineup(sol.slots, b, sol.captainId, sol.viceCaptainId).totalProj;
  };
  const cash = (ids, m) => ids.reduce((t, id) => t + ((m[id] || { cash: 0 }).cash || 0), 0);
  const priceAt = (k, id) => startPrice[k][id] || (byId[id] || { price: 0 }).price;
  // make a group of trades if still possible, affordable at real prices and legal
  const apply = (st, trades, k) => {
    if (trades.some((t) => !st.ids.includes(t.o) || st.ids.includes(t.i) || !byId[t.i])) return false;
    const outs = new Set(trades.map((t) => t.o));
    const after = st.ids.filter((x) => !outs.has(x)).concat(trades.map((t) => t.i));
    const net = trades.reduce((x, t) => x + priceAt(k, t.o) - priceAt(k, t.i), 0);
    if (st.bank + net < 0 || !solver.isLegalSquad(after.map((id) => byId[id]))) return false;
    st.bank += net; st.ids = after; return true;
  };
  return squads.map((q, s) => {
    const plan = { ids: q.ids0.slice(), bank: q.bankM * 1e6 }, adv = { ids: q.ids0.slice(), bank: q.bankM * 1e6 };
    let skipped = 0, made = 0, advMade = 0, advHolds = 0, advSkipped = 0;
    let pts = 0, csh = 0, hPts = 0, hCash = 0, aPts = 0, aCash = 0;
    for (let k = 0; k < 4; k++) {
      const groups = [];
      (q.windows[k] || []).forEach((t) => {
        const g = t.pair ? groups.find((x) => x.pair === t.pair) : null;
        if (g) g.trades.push(t); else groups.push({ pair: t.pair, trades: [t] });
      });
      groups.forEach(({ trades }) => { if (apply(plan, trades, k)) made += trades.length; else skipped += trades.length; });
      const a = advice[k] && advice[k][s];
      if (a && a.trades.length) { if (apply(adv, a.trades, k)) advMade += a.trades.length; else advSkipped += a.trades.length; }
      if (a && a.hold === true) advHolds++;
      pts += real(plan.ids, k, results[k]); csh += cash(plan.ids, results[k]);
      aPts += real(adv.ids, k, results[k]); aCash += cash(adv.ids, results[k]);
      hPts += real(q.ids0, k, results[k]); hCash += cash(q.ids0, results[k]);
    }
    return { s, bankM: q.bankM, planned: q.windows.reduce((t, w) => t + w.length, 0), made, skipped, boost: q.boost,
      predPts: q.predPts, predCash: q.predCash, gotPts: pts - hPts, gotCash: csh - hCash,
      advPts: aPts - hPts, advCash: aCash - hCash, advMade, advHolds, advSkipped };
  });
}

const out = { ran: new Date().toISOString(), seasons: SEASONS, squads: SQUADS, starts: [] };
const port = 8990 + Math.floor(Math.random() * 9);
const server = await startServer(port);
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
try {
  for (const season of SEASONS) {
    const R = loadSeason(season);
    for (let r0 = S0; r0 <= S1; r0 += STEP) {
      if (![0, 1, 2, 3].every((k) => R[r0 + k])) continue;
      const t0 = Date.now();
      const data = buildData(season, R, r0);
      const res = [0, 1, 2, 3].map((k) => results(R[r0 + k]));
      // real price going into each round (the price during that round)
      const startPrice = [0, 1, 2, 3].map((k) => Object.fromEntries(R[r0 + k].players.map((p) => [String(p.id), p.price])));
      const open = async (d) => {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        await ctx.clock.setFixedTime(Date.parse(d.lastUpdated) + 60000);
        const body = JSON.stringify(d);
        await ctx.route("**/supercoach_data.json*", (q) => q.fulfill({ status: 200, contentType: "application/json", body }));
        await ctx.route(/^https:\/\/(?!localhost)/, (q) => q.abort());
        const page = await ctx.newPage();
        page.on("pageerror", (e) => console.error(`  page error: ${e.message}`));
        await page.goto(`http://localhost:${port}/`, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => window.SCHOOPS && Object.keys(window.SCHOOPS.getState().computedById || {}).length > 100 && window.SchoopsPlanner && window.SchoopsAdvisor, null, { timeout: 90000 });
        return { ctx, page };
      };
      const p0 = await open(data);
      const squads = await p0.page.evaluate(makePlans, { r0, SQUADS, budget: squadBudget(R, r0, loadSeason) });
      // the advisor arm moves week by week: each week's squad + bank depend on last week's advice
      const advice = [], st = squads.map((q) => ({ ids: q.ids0.slice(), bank: q.bankM * 1e6 }));
      for (let k = 0; k < 4; k++) {
        const pk = k === 0 ? p0 : await open(buildData(season, R, r0 + k));
        const jobs = squads.map((q, s) => ({ ids: st[s].ids, bank: st[s].bank, n: (q.windows[k] || []).length }));
        advice[k] = await pk.page.evaluate(adviseWeek, { jobs });
        advice[k].forEach((a, s) => {
          if (!a.trades.length) return;
          const outs = new Set(a.trades.map((t) => t.o));
          const net = a.trades.reduce((x, t) => x + (startPrice[k][t.o] || 0) - (startPrice[k][t.i] || 0), 0);
          if (st[s].bank + net < 0) return; // scoreAll re-checks legality the same way and counts it as skipped
          st[s].ids = st[s].ids.filter((x) => !outs.has(x)).concat(a.trades.map((t) => t.i)); st[s].bank += net;
        });
        if (k > 0) await pk.ctx.close();
      }
      const rows = await p0.page.evaluate(scoreAll, { squads, advice, results: res, startPrice });
      await p0.ctx.close();
      const sum = { season, round: r0, squads: rows.length,
        helpedPts: rows.filter((x) => x.gotPts > 0).length / rows.length,
        helpedValue: rows.filter((x) => x.gotPts + x.gotCash / 50000 > 0).length / rows.length,
        avgPts: mean(rows.map((x) => x.gotPts)), avgCash: mean(rows.map((x) => x.gotCash)),
        predPts: mean(rows.map((x) => x.predPts)), predCash: mean(rows.map((x) => x.predCash)),
        advPts: mean(rows.map((x) => x.advPts)), advCash: mean(rows.map((x) => x.advCash)),
        // plan vs the advisor asked each week (points + cash at $50K a point)
        vsAdv: mean(rows.map((x) => x.gotPts - x.advPts + (x.gotCash - x.advCash) / 50000)),
        beatAdv: rows.filter((x) => x.gotPts - x.advPts + (x.gotCash - x.advCash) / 50000 > 0).length / rows.length,
        trades: mean(rows.map((x) => x.made)), advTrades: mean(rows.map((x) => x.advMade)), skipped: rows.reduce((t, x) => t + x.skipped, 0) };
      out.starts.push({ ...sum, rows });
      console.log(`${season} plan from R${r0}: helped ${(sum.helpedPts * 100).toFixed(0)}% on points, ${(sum.helpedValue * 100).toFixed(0)}% on points + cash · ${sum.avgPts >= 0 ? "+" : ""}${sum.avgPts.toFixed(0)} pts, ${(sum.avgCash / 1e3).toFixed(0)}K vs holding (predicted ${sum.predPts.toFixed(0)} pts, ${(sum.predCash / 1e3).toFixed(0)}K) · advisor each week ${sum.advPts.toFixed(0)} pts, ${(sum.advCash / 1e3).toFixed(0)}K · plan vs advisor ${sum.vsAdv >= 0 ? "+" : ""}${sum.vsAdv.toFixed(0)} (beat it ${(sum.beatAdv * 100).toFixed(0)}%) · trades ${sum.trades.toFixed(1)} vs ${sum.advTrades.toFixed(1)}, ${sum.skipped} skipped · ${Math.round((Date.now() - t0) / 1000)} s`);
      writeFileSync(resolve(OUT, "planner_history.json"), JSON.stringify(out, null, 1));
    }
  }
} finally {
  await browser.close(); server.close();
}
// Overall: every start round counts once; error bar across start rounds (squads inside a round move together)
const S = out.starts, m = (f) => mean(S.map(f));
const sd = (f) => { const a = S.map(f), mu = mean(a); return Math.sqrt(a.reduce((t, x) => t + (x - mu) ** 2, 0) / Math.max(1, a.length - 1)); };
const ci = (f) => 1.96 * sd(f) / Math.sqrt(Math.max(1, S.length));
out.overall = { starts: S.length, helpedPts: m((x) => x.helpedPts), helpedValue: m((x) => x.helpedValue), avgPts: m((x) => x.avgPts), avgPtsCi: ci((x) => x.avgPts),
  avgCash: m((x) => x.avgCash), avgValue: m((x) => x.avgPts + x.avgCash / 50000), avgValueCi: ci((x) => x.avgPts + x.avgCash / 50000), predPts: m((x) => x.predPts),
  worseStarts: S.filter((x) => x.avgPts + x.avgCash / 50000 < 0).length, skipped: S.reduce((t, x) => t + x.skipped, 0),
  advPts: m((x) => x.advPts), advCash: m((x) => x.advCash), vsAdv: m((x) => x.vsAdv), vsAdvCi: ci((x) => x.vsAdv), beatAdv: m((x) => x.beatAdv),
  vsAdvWorseStarts: S.filter((x) => x.vsAdv < 0).length };
writeFileSync(resolve(OUT, "planner_history.json"), JSON.stringify(out, null, 1));
const o = out.overall;
console.log(`\nOverall, ${o.starts} start rounds: plan vs holding ${o.avgPts >= 0 ? "+" : ""}${o.avgPts.toFixed(0)} ± ${o.avgPtsCi.toFixed(0)} pts, ${(o.avgCash / 1e3).toFixed(0)}K (points + cash ${o.avgValue.toFixed(0)} ± ${o.avgValueCi.toFixed(0)}); helped ${(o.helpedPts * 100).toFixed(0)}% on points, ${(o.helpedValue * 100).toFixed(0)}% on points + cash; predicted ${o.predPts.toFixed(0)} pts; worse than holding in ${o.worseStarts} of ${o.starts}; ${o.skipped} planned trades skipped`);
console.log(`Plan vs asking the Trade Advisor each week (same number of trades): ${o.vsAdv >= 0 ? "+" : ""}${o.vsAdv.toFixed(1)} ± ${o.vsAdvCi.toFixed(1)} points + cash; plan better for ${(o.beatAdv * 100).toFixed(0)}% of squads; plan behind in ${o.vsAdvWorseStarts} of ${o.starts} start rounds`);
