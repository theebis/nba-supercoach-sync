// Season planner replay: would following the plan have helped? For each start round with 4 finished rounds after it,
// plan the next 4 trade windows (planner.js) on the data saved before that lockout (scripts/lib/replay_round.mjs, same
// data the advisor lab uses), for 30 realistic squads. Then follow the plan exactly and score it with what really
// happened, against holding the squad:
//   points: the first round with the lineup picked from projections; later rounds with the hindsight-best lineup for
//           both squads (same rule as the advisor replay), all real scores
//   cash:   real price changes of the players held each round
// A planned trade that real prices made unaffordable at its window is skipped (counted). Results are private:
// .private/planner_backtest.json (or $SCHOOPS_ADVISOR_OUT).
//   node scripts/planner_backtest.mjs [startRounds...]
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "./serve.mjs";
import { loadReplay, liveRound, roundResults, ROOT } from "./lib/replay_round.mjs";

const LIVE = liveRound();
const starts = process.argv.slice(2).map(Number).filter(Boolean);
const rounds = starts.length ? starts : [2, 3, 4, 5, 6].filter((r) => r + 3 < LIVE);
const SQUADS = Number(process.env.SCHOOPS_SQUADS) || 30, PORT = 8797;
const out = { ran: new Date().toISOString(), rounds: [] };

for (const r0 of rounds) {
  const R = loadReplay(r0);
  const results = [0, 1, 2, 3].map((k) => (k === 0 ? R.act : roundResults(r0 + k)));
  // real price going into each round = that round's snapshot price (price during the round)
  // real price going into each round = that round's snapshot price (the price during the round)
  const startPrice = [0, 1, 2, 3].map((k) => {
    const m = {};
    JSON.parse(readFileSync(resolve(ROOT, "history", `round_${r0 + k}.json`), "utf8")).players.forEach((p) => { m[String(p.id)] = Number(p.price) || 0; });
    return m;
  });
  const server = await startServer(PORT);
  const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch()); // system Edge: no browser download needed
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // a minute after the data was saved: the trade window for r0 is still open
    await ctx.clock.setFixedTime(Date.parse(R.pre.lastUpdated) + 60000);
    const body = JSON.stringify(R.pre);
    await ctx.route("**/supercoach_data.json*", (q) => q.fulfill({ status: 200, contentType: "application/json", body }));
    await ctx.route(/^https:\/\/(?!localhost)/, (q) => q.abort());
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.error(`page error: ${e.message}`));
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#tableBody tr", { timeout: 60000, state: "attached" });
    const rows = await page.evaluate(async ({ r0, results, startPrice, SQUADS }) => {
      const S = window.SCHOOPS, st = S.getState(), solver = window.SCHOOPS_SOLVER, byId = st.computedById;
      let seed = 4242 + r0;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      const pool = Object.values(byId).filter((p) => !p.isInactive && p.price > 0);
      const posOf = (p) => String(p.pos).split("/");
      const makeSquad = () => {
        for (let attempt = 0; attempt < 40; attempt++) {
          const taken = new Set();
          for (const [ps, n] of [["PG", 3], ["SG", 3], ["C", 2], ["SF", 3], ["PF", 3], [null, 1]]) {
            for (let k = 0; k < n; k++) {
              const c = pool.filter((p) => !taken.has(p.id) && (!ps || posOf(p).includes(ps)));
              const w = c.map((p) => Math.max(0.3, p.owned || 0));
              let x = rnd() * w.reduce((a, b) => a + b, 0), pick = c[c.length - 1];
              for (let i = 0; i < c.length; i++) { x -= w[i]; if (x <= 0) { pick = c[i]; break; } }
              taken.add(pick.id);
            }
          }
          const ids = [...taken];
          if (solver.isLegalSquad(ids.map((id) => byId[id]))) return ids;
        }
        return null;
      };
      const real = (ids, k, m) => {
        const ps = ids.map((id) => byId[id]).filter(Boolean);
        const sol = solver.solveOptimalLineup(k === 0 ? ps : ps.map((p) => ({ ...p, proj: (m[p.id] || { pts: 0 }).pts })), {});
        const b = {}; ps.forEach((p) => { b[p.id] = { ...p, proj: (m[p.id] || { pts: 0 }).pts }; });
        return solver.evaluateLineup(sol.slots, b, sol.captainId, sol.viceCaptainId).totalProj;
      };
      const cash = (ids, m) => ids.reduce((t, id) => t + ((m[id] || { cash: 0 }).cash || 0), 0);
      const rows = [];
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
        // follow it with real prices
        let ids = ids0.slice(), bank = bankM * 1e6, skipped = 0, made = 0, pts = 0, csh = 0, hPts = 0, hCash = 0, w1Pts = 0, w1Cash = 0;
        let w1ids = ids0.slice();
        plan.windows.slice(0, 4).forEach((w, k) => {
          // A funded pair (downgrade + the upgrade it pays for) is made or skipped as one: checked one by one, the
          // upgrade alone is unaffordable and the downgrade alone may leave a position empty
          const groups = [];
          w.trades.forEach((t) => {
            const g = t.pair ? groups.find((x) => x.pair === t.pair) : null;
            if (g) g.trades.push(t); else groups.push({ pair: t.pair || null, trades: [t] });
          });
          groups.forEach(({ trades }) => {
            if (trades.some((t) => !ids.includes(t.o) || ids.includes(t.i))) { skipped += trades.length; return; }
            const outs = new Set(trades.map((t) => t.o));
            const after = ids.filter((x) => !outs.has(x)).concat(trades.map((t) => t.i));
            const net = trades.reduce((x, t) => x + (startPrice[k][t.o] || byId[t.o].price) - (startPrice[k][t.i] || byId[t.i].price), 0);
            if (bank + net < 0 || !solver.isLegalSquad(after.map((id) => byId[id]))) { skipped += trades.length; return; }
            bank += net; ids = after; made += trades.length;
            if (k === 0) w1ids = w1ids.filter((x) => !outs.has(x)).concat(trades.map((t) => t.i));
          });
          pts += real(ids, k, results[k]); csh += cash(ids, results[k]);
          hPts += real(ids0, k, results[k]); hCash += cash(ids0, results[k]);
          w1Pts += real(w1ids, k, results[k]); w1Cash += cash(w1ids, results[k]);
        });
        rows.push({ s, bankM, planned: plan.windows.reduce((t, w) => t + w.trades.length, 0), made, skipped, boost: plan.boost ? plan.boost.round : null,
          predPts: Math.round(plan.total.pts), predCash: Math.round(plan.total.cash),
          gotPts: pts - hPts, gotCash: csh - hCash, w1Pts: w1Pts - hPts, w1Cash: w1Cash - hCash });
      }
      return rows;
    }, { r0, results, startPrice, SQUADS });
    const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
    const sum = {
      round: r0, squads: rows.length, reconstructed: R.reconstructed, injuries: R.injuries,
      helpedPts: rows.filter((x) => x.gotPts > 0).length / rows.length,
      helpedValue: rows.filter((x) => x.gotPts + x.gotCash / 50000 > 0).length / rows.length,
      avgPts: mean(rows.map((x) => x.gotPts)), avgCash: mean(rows.map((x) => x.gotCash)),
      predPts: mean(rows.map((x) => x.predPts)), predCash: mean(rows.map((x) => x.predCash)),
      w1Pts: mean(rows.map((x) => x.w1Pts)), w1Cash: mean(rows.map((x) => x.w1Cash)),
      trades: mean(rows.map((x) => x.made)), skipped: rows.reduce((t, x) => t + x.skipped, 0)
    };
    out.rounds.push({ ...sum, rows });
    console.log(`Plan from Round ${r0} (4 windows, ${rows.length} squads): helped ${(sum.helpedPts * 100).toFixed(0)}% on points, ${(sum.helpedValue * 100).toFixed(0)}% on points + cash · ${sum.avgPts >= 0 ? "+" : ""}${sum.avgPts.toFixed(0)} pts, ${(sum.avgCash / 1e3).toFixed(0)}K vs holding (predicted ${sum.predPts.toFixed(0)} pts, ${(sum.predCash / 1e3).toFixed(0)}K) · first window only: ${sum.w1Pts.toFixed(0)} pts, ${(sum.w1Cash / 1e3).toFixed(0)}K · ${sum.trades.toFixed(1)} trades made, ${sum.skipped} skipped`);
  } finally {
    await browser.close(); server.close();
  }
}
const dir = process.env.SCHOOPS_ADVISOR_OUT || resolve(ROOT, ".private");
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, "planner_backtest.json"), JSON.stringify(out, null, 1));
console.log(`Wrote ${resolve(dir, "planner_backtest.json")}`);
