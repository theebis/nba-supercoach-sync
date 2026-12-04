// Test 8: "this round" vs "3 rounds" Trade Advisor advice when the coach asks EVERY week (the fair test: the
// one-shot check in advisor_history.mjs makes one trade and then holds for 3 weeks).
// Same squads (realistic, round_data.mjs), same goal, same number of trades a week; arm A asks the advisor with
// horizon 1, arm B with horizon 3, every week for 4 weeks (each week on that week's data as it stood before lockout,
// its "hold" respected, trades made at that week's real prices). Then both squads are held 2 more weeks so a trade
// that pays off late isn't cut off. Each week is scored like the exam: week 1 with the lineup picked from
// projections, later weeks with the hindsight-best lineup (same rule for both arms), real points and price changes.
// Error bars clustered by start round. Results PRIVATE: .private/lab/history/horizon_rolling.json
//   node scripts/history/horizon_rolling.mjs [--seasons ...] [--starts 3-17] [--step 2] [--squads 24] [--trades 2] [--query ...]
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "../serve.mjs";
import { ROOT, loadSeason, mean } from "./lib_history.mjs";
import { buildData, results, squadBudget } from "./round_data.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const SEASONS = opt("seasons", "2022-23,2023-24,2024-25,2025-26").split(",");
const [S0, S1] = opt("starts", "3-17").split("-").map(Number);
const STEP = Number(opt("step", 2)), SQUADS = Number(opt("squads", 24)), NTR = Number(opt("trades", 2));
const QUERY = opt("query", ""), TAG = opt("tag", "");
const WEEKS = 4, HOLD = 2, GOALS = ["points", "balanced"], ARMS = [1, 3];
const OUT = resolve(process.env.SCHOOPS_HISTORY_OUT || resolve(ROOT, ".private", "lab", "history"));
mkdirSync(OUT, { recursive: true });

// start-round page: draw the squads
async function makeSquads({ r0, SQUADS, budget }) {
  const st = window.SCHOOPS.getState(), solver = window.SCHOOPS_SOLVER, byId = st.computedById;
  let seed = 9090 + r0;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pool = Object.values(byId).filter((p) => !p.isInactive && !p.isLikelyDnp && p.price > 0);
  const posOf = (p) => String(p.pos).split("/");
  const out = [];
  for (let s = 0; s < SQUADS; s++) {
    for (let attempt = 0; attempt < 80; attempt++) {
      const taken = new Set();
      for (const [ps, n] of [["PG", 3], ["SG", 3], ["C", 2], ["SF", 3], ["PF", 3], [null, 1]]) for (let k = 0; k < n; k++) {
        const c = pool.filter((p) => !taken.has(p.id) && (!ps || posOf(p).includes(ps)));
        const w = c.map((p) => Math.max(0.1, p.owned || 0));
        let x = rnd() * w.reduce((a, b) => a + b, 0), pick = c[c.length - 1];
        for (let i = 0; i < c.length; i++) { x -= w[i]; if (x <= 0) { pick = c[i]; break; } }
        taken.add(pick.id);
      }
      const ids = [...taken], value = ids.reduce((t, id) => t + byId[id].price, 0);
      if (value > budget || value < budget * 0.75 || !solver.isLegalSquad(ids.map((id) => byId[id]))) continue;
      out.push({ ids, bank: Math.round(rnd() * 150) / 100 * 1e6 });
      break;
    }
  }
  return out;
}

// one week's page: for every (squad, goal, arm) ask (if trading) and apply, then score the week with real results
async function week({ jobs, trade, k, res, NTR }) {
  const S = window.SCHOOPS, st = S.getState(), solver = window.SCHOOPS_SOLVER, byId = st.computedById;
  const score = (ids) => {
    const ps = ids.map((id) => byId[id]).filter(Boolean);
    const sol = solver.solveOptimalLineup(k === 0 ? ps : ps.map((p) => ({ ...p, proj: (res[p.id] || { pts: 0 }).pts })), {});
    const b = {}; ps.forEach((p) => { b[p.id] = { ...p, proj: (res[p.id] || { pts: 0 }).pts }; });
    return solver.evaluateLineup(sol.slots, b, sol.captainId, sol.viceCaptainId).totalProj;
  };
  const cash = (ids) => ids.reduce((t, id) => t + ((res[id] || { cash: 0 }).cash || 0), 0);
  const out = [];
  for (const j of jobs) {
    let ids = j.ids, bank = j.bank, made = 0, hold = false;
    if (trade && j.h && ids.every((id) => byId[id])) {
      st.squadIds = {}; ids.forEach((id) => { st.squadIds[id] = true; });
      st.court = { slots: {}, lockedBenchIds: {}, captainId: null, viceCaptainId: null };
      st.tradeLab.bankM = Math.max(0, bank) / 1e6;
      S.render();
      const r = (await window.SchoopsAdvisor.run({ n: NTR, goal: j.goal, horizon: j.h }))[0];
      hold = !r || (typeof r.hold === "boolean" ? r.hold : typeof r.pBetter === "number" && r.pBetter < 0.6);
      if (r && !hold) {
        const outs = new Set(r.trades.map((t) => t.outId));
        const after = ids.filter((x) => !outs.has(x)).concat(r.trades.map((t) => t.inId));
        const net = r.trades.reduce((x, t) => x + byId[t.outId].price - byId[t.inId].price, 0);
        if (bank + net >= -500 && solver.isLegalSquad(after.map((id) => byId[id]))) { ids = after; bank += net; made = r.trades.length; }
      }
    }
    out.push({ ids, bank, made, hold, pts: score(ids), cash: cash(ids) });
  }
  return out;
}

const port = 8980 + Math.floor(Math.random() * 9);
const server = await startServer(port);
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
const open = async (d) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.clock.setFixedTime(Date.parse(d.lastUpdated) + 60000);
  const body = JSON.stringify(d);
  await ctx.route("**/supercoach_data.json*", (q) => q.fulfill({ status: 200, contentType: "application/json", body }));
  await ctx.route(/^https:\/\/(?!localhost)/, (q) => q.abort());
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error(`  page error: ${e.message}`));
  await page.goto(`http://localhost:${port}/${QUERY ? `?${QUERY}` : ""}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.SCHOOPS && Object.keys(window.SCHOOPS.getState().computedById || {}).length > 100 && window.SchoopsAdvisor, null, { timeout: 90000 });
  return { ctx, page };
};
const out = { ran: new Date().toISOString(), weeks: WEEKS, hold: HOLD, trades: NTR, squads: SQUADS, query: QUERY, starts: [] };
const file = resolve(OUT, `horizon_rolling${TAG ? `_${TAG}` : ""}.json`);
try {
  for (const season of SEASONS) {
    const R = loadSeason(season);
    for (let r0 = S0; r0 <= S1; r0 += STEP) {
      if (!Array.from({ length: WEEKS + HOLD }, (_, k) => R[r0 + k]).every(Boolean)) continue;
      const t0 = Date.now();
      // state per (squad, goal, arm) + a holding twin per squad
      let jobs = null, sums = null;
      for (let k = 0; k < WEEKS + HOLD; k++) {
        const pg = await open(buildData(season, R, r0 + k));
        if (k === 0) {
          const squads = await pg.page.evaluate(makeSquads, { r0, SQUADS, budget: squadBudget(R, r0, loadSeason) });
          jobs = [];
          squads.forEach((q, s) => {
            jobs.push({ s, goal: "hold", h: 0, ids: q.ids, bank: q.bank });
            GOALS.forEach((goal) => ARMS.forEach((h) => jobs.push({ s, goal, h, ids: q.ids, bank: q.bank })));
          });
          sums = jobs.map(() => ({ pts: 0, cash: 0, made: 0, holds: 0 }));
        }
        // 4 tabs in parallel, jobs split between them
        const res = results(R[r0 + k]);
        const parts = await Promise.all([0, 1, 2, 3].map(async (w) => {
          const mine = jobs.map((j, i) => [j, i]).filter((_, i) => i % 4 === w);
          const ctx = w === 0 ? pg : await open(buildData(season, R, r0 + k));
          const got = await ctx.page.evaluate(week, { jobs: mine.map(([j]) => j), trade: k < WEEKS, k, res, NTR });
          if (w !== 0) await ctx.ctx.close();
          return mine.map(([, i], n) => [i, got[n]]);
        }));
        await pg.ctx.close();
        parts.flat().forEach(([i, g]) => {
          jobs[i] = { ...jobs[i], ids: g.ids, bank: g.bank };
          sums[i].pts += g.pts; sums[i].cash += g.cash; sums[i].made += g.made; sums[i].holds += g.hold ? 1 : 0;
        });
      }
      const hold = new Map(jobs.map((j, i) => [j, i]).filter(([j]) => j.goal === "hold").map(([j, i]) => [j.s, sums[i]]));
      const row = { season, round: r0, squads: hold.size, arms: {} };
      for (const goal of GOALS) for (const h of ARMS) {
        const xs = jobs.map((j, i) => [j, sums[i]]).filter(([j]) => j.goal === goal && j.h === h);
        const val = (x, s) => (goal === "points" ? x.pts - hold.get(s).pts : x.pts - hold.get(s).pts + (x.cash - hold.get(s).cash) / 50000);
        row.arms[`${goal}_h${h}`] = { gain: mean(xs.map(([j, x]) => val(x, j.s))), pts: mean(xs.map(([j, x]) => x.pts - hold.get(j.s).pts)),
          cashK: mean(xs.map(([j, x]) => (x.cash - hold.get(j.s).cash) / 1000)), trades: mean(xs.map(([, x]) => x.made)), holds: mean(xs.map(([, x]) => x.holds)),
          per: xs.map(([j, x]) => [j.s, val(x, j.s)]) };
      }
      out.starts.push(row);
      writeFileSync(file, JSON.stringify(out, null, 1));
      const a = row.arms;
      console.log(`${season} R${r0}: points ${a.points_h1.gain.toFixed(0)} vs ${a.points_h3.gain.toFixed(0)} (3-round ${(a.points_h3.gain - a.points_h1.gain) >= 0 ? "+" : ""}${(a.points_h3.gain - a.points_h1.gain).toFixed(0)}) · balanced ${a.balanced_h1.gain.toFixed(0)} vs ${a.balanced_h3.gain.toFixed(0)} (${(a.balanced_h3.gain - a.balanced_h1.gain) >= 0 ? "+" : ""}${(a.balanced_h3.gain - a.balanced_h1.gain).toFixed(0)}) · trades ${a.points_h1.trades.toFixed(1)}/${a.points_h3.trades.toFixed(1)} · ${Math.round((Date.now() - t0) / 1000)} s`);
    }
  }
} finally { await browser.close(); server.close(); }
const S = out.starts;
out.overall = {};
for (const goal of GOALS) {
  const d = S.map((x) => x.arms[`${goal}_h3`].gain - x.arms[`${goal}_h1`].gain);
  const m = mean(d), sd = Math.sqrt(d.reduce((t, v) => t + (v - m) ** 2, 0) / Math.max(1, d.length - 1)), se = sd / Math.sqrt(d.length);
  out.overall[goal] = { starts: d.length, diff: m, ci95: 1.96 * se, t: se ? m / se : 0, better: d.filter((v) => v > 0).length,
    h1: mean(S.map((x) => x.arms[`${goal}_h1`].gain)), h3: mean(S.map((x) => x.arms[`${goal}_h3`].gain)) };
  const o = out.overall[goal];
  console.log(`\n${goal}: asking every week, 6 weeks scored vs holding: this-round advice ${o.h1.toFixed(0)}, 3-round advice ${o.h3.toFixed(0)}; 3-round minus this-round ${o.diff >= 0 ? "+" : ""}${o.diff.toFixed(1)} ± ${o.ci95.toFixed(1)} (t ${o.t.toFixed(1)}), better in ${o.better} of ${o.starts} start rounds`);
}
writeFileSync(file, JSON.stringify(out, null, 1));
