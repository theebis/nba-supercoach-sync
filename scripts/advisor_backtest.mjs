// Trade Advisor scorecard: was its advice actually good?
// Replays the advisor on the data exactly as it stood just before a round locked (from git history), for a
// set of realistic squads (players picked in proportion to how many real coaches own them), then scores
// every suggestion with what really happened that round:
//   points: your best 9 of 10 + captain, lineup picked from the PRE-round projections, scored with ACTUAL points
//   cash:   real price change of the player in minus the player out
// Writes advisor_backtest_rN.json to $SCHOOPS_ADVISOR_OUT (default .private/, which git ignores): the results are
// private until the owner chooses to publish them. The data sync stores them in the private repo, and the
// private accuracy report reads them from there.
//   node scripts/advisor_backtest.mjs [round]      (default: the last finished round)
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "./serve.mjs";
import { loadReplay, ROOT } from "./lib/replay_round.mjs";
const SQUADS = 30;
const PORT = 8796;

const live = JSON.parse(readFileSync(resolve(ROOT, "supercoach_data.json"), "utf8"));
const round = Number(process.argv[2]) || Number(live.round) - 1;
let R;
try { R = loadReplay(round); } catch (e) { console.error(e.message); process.exit(1); }
const { pre, preSha, lockMs, reconstructed, projection, injuries, provisional, act, later } = R;
console.log(`Round ${round}: advisor replayed on data saved ${pre.lastUpdated} (${preSha}), lockout ${new Date(lockMs).toISOString()}${provisional ? " · round not finished, results provisional" : ""}`);
const has3 = later.length === 2;

const server = await startServer(PORT);
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
let out;
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // SCHOOPS_NO_FUNDED=1: the advisor without bank-funded deals, to compare old and new on the same squads
  if (process.env.SCHOOPS_NO_FUNDED) await ctx.addInitScript(() => { window.__schoopsNoFunded = true; });
  await ctx.clock.setFixedTime(Date.parse(pre.lastUpdated) + 60000);
  await ctx.route("**/supercoach_data.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(pre) }));
  // Outside traffic isn't needed (and can't be reached from every machine)
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error(`page error: ${e.message}`));
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#tableBody tr", { timeout: 30000, state: "attached" });

  out = await page.evaluate(async ({ act, SQUADS, round, later }) => {
    const S = window.SCHOOPS, st = S.getState(), solver = window.SCHOOPS_SOLVER;
    // Deterministic random numbers, so reruns give the same squads
    let seed = 1234 + round;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pool = Object.values(st.computedById).filter((p) => !p.isInactive && p.price > 0);
    const pos = (p) => String(p.pos).split("/");
    const pick = (cands, taken) => {
      const c = cands.filter((p) => !taken.has(p.id));
      const w = c.map((p) => Math.max(0.3, p.owned || 0));
      let x = rnd() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < c.length; i++) { x -= w[i]; if (x <= 0) return c[i]; }
      return c[c.length - 1];
    };
    const makeSquad = () => {
      const taken = new Set();
      for (const [ps, n] of [["PG", 3], ["SG", 3], ["C", 2], ["SF", 3], ["PF", 3], [null, 1]]) {
        for (let k = 0; k < n; k++) taken.add(pick(pool.filter((p) => !ps || pos(p).includes(ps)), taken).id);
      }
      return [...taken];
    };
    // Team score with the lineup you'd pick from projections, scored with what really happened
    const teamScore = (ids) => {
      const ps = ids.map((id) => st.computedById[id]).filter(Boolean);
      const sol = solver.solveOptimalLineup(ps, {});
      const byActual = {};
      ps.forEach((p) => { byActual[p.id] = { ...p, proj: (act[p.id] || { pts: 0 }).pts }; });
      return solver.evaluateLineup(sol.slots, byActual, sol.captainId, sol.viceCaptainId).totalProj;
    };
    const cashOf = (t) => (act[t.inId] || { cash: 0 }).cash - (act[t.outId] || { cash: 0 }).cash;
    const hindsight = (ids, m) => {
      const ps = ids.map((id) => st.computedById[id]).filter(Boolean).map((p) => ({ ...p, proj: (m[p.id] || { pts: 0 }).pts }));
      const sol = solver.solveOptimalLineup(ps, {});
      const byId = {}; ps.forEach((p) => { byId[p.id] = p; });
      return solver.evaluateLineup(sol.slots, byId, sol.captainId, sol.viceCaptainId).totalProj;
    };
    const laterBase = (ids) => later.map((m) => hindsight(ids, m));

    const variants = [
      { key: "default", label: "Default advice (balanced, 3 rounds)", n: 1, goal: "balanced", horizon: 3 },
      { key: "points1", label: "Points, this round only", n: 1, goal: "points", horizon: 1 },
      { key: "two", label: "Best pair of trades (balanced, 3 rounds)", n: 2, goal: "balanced", horizon: 3 }
    ];
    const rows = [];
    for (let s = 0; s < SQUADS; s++) {
      const ids = makeSquad();
      st.squadIds = {}; ids.forEach((id) => { st.squadIds[id] = true; });
      st.court = { slots: {}, lockedBenchIds: {}, captainId: null, viceCaptainId: null };
      st.tradeLab.bankM = 0.3;
      S.render();
      const base = teamScore(ids);
      const base3 = laterBase(ids);
      for (const v of variants) {
        const res = await window.SchoopsAdvisor.run(v);
        res.slice(0, 3).forEach((r, rank) => {
          const after = ids.filter((id) => !r.trades.some((t) => t.outId === id)).concat(r.trades.map((t) => t.inId));
          rows.push({ squad: s, variant: v.key, rank, goal: v.goal, trades: r.trades.map((t) => `${t.out} → ${t.in}`),
            // raw = before honesty corrections (fit_advisor.py learns from these); shown = what the site displayed
            predPts: Math.round((r.dPtsRaw ?? r.dPts) * 10) / 10, predPtsShown: Math.round(r.dPts * 10) / 10, pShown: r.p1, predPts3: Math.round((r.dPts3 || 0) * 10) / 10, predCash: Math.round((r.dCashRaw ?? r.dCash) || 0), predCashShown: Math.round(r.dCash || 0), pBetter: r.pBetter,
            // chance it helps THIS round (what one round's result can judge; 3-round chances need 3 rounds)
            p1: typeof r.p1Raw === "number" ? r.p1Raw : typeof r.p1 === "number" ? r.p1 : (v.horizon === 1 ? r.pBetter : null),
            // p1 is the chance on the question's goal (tradelab.js simChance, 2 Dec 2026); p1Pts = chance of more points.
            // An advisor without p1Pts stated p1 on points, so it is judged on points (scripts/fit_advisor.py reads this).
            p1Pts: typeof r.p1Pts === "number" ? r.p1Pts : null, chanceOn: typeof r.p1Pts === "number" ? "goal" : "points",
            gotPts: teamScore(after) - base, gotCash: r.trades.reduce((t, x) => t + cashOf(x), 0),
            inPlayed: r.trades.every((t) => (act[t.inId] || { games: 0 }).games > 0),
            ...(later.length === 2 ? {
              got3Pts: teamScore(after) - base + laterBase(after).reduce((t, x, k) => t + x - base3[k], 0),
              got3Cash: r.trades.reduce((t, x) => t + cashOf(x) + later.reduce((u, m) => u + (m[x.inId] || { cash: 0 }).cash - (m[x.outId] || { cash: 0 }).cash, 0), 0)
            } : {}) });
        });
      }
    }
    return { rows, variants };
  }, { act, SQUADS, round, later });
} finally {
  await browser.close();
  server.close();
}

// Summaries: how often the advice helped, by how much, and whether "chance it helps" was honest
// Did it help on what "chance it helps" was about? The question's goal (points / price rise / both at $50K = 1 pt) when
// the chance was stated on the goal; points for older advisors. An exact tie counts half, as simChance counts it.
const CASH_PER_POINT = 50000;
const goalValue = (r) => (r.goal === "cash" ? r.gotCash / CASH_PER_POINT : r.goal === "balanced" ? r.gotPts + r.gotCash / CASH_PER_POINT : r.gotPts);
const helpedOnChance = (r) => { const v = r.chanceOn === "goal" ? goalValue(r) : r.gotPts; return v > 1e-9 ? 1 : v > -1e-9 ? 0.5 : 0; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const summary = {};
for (const v of out.variants) {
  const top = out.rows.filter((r) => r.variant === v.key && r.rank === 0);
  if (!top.length) continue;
  // what the site SHOWED (after corrections) is what has to be honest
  const p = top.map((r) => (typeof r.pShown === "number" ? r.pShown : r.p1)).filter((x) => typeof x === "number");
  summary[v.key] = {
    label: v.label, n: top.length,
    helped: top.filter((r) => r.gotPts > 0).length / top.length,
    helpedGoal: mean(top.map(helpedOnChance)), // on the question's goal (what "chance it helps" is about)
    hurt: top.filter((r) => r.gotPts < 0).length / top.length,
    avgGotPts: mean(top.map((r) => r.gotPts)), medGotPts: median(top.map((r) => r.gotPts)),
    avgPredPts: mean(top.map((r) => (typeof r.predPtsShown === "number" ? r.predPtsShown : r.predPts))),
    avgPredPtsRaw: mean(top.map((r) => r.predPts)),
    avgGotCash: mean(top.map((r) => r.gotCash)), avgPredCash: mean(top.map((r) => (typeof r.predCashShown === "number" ? r.predCashShown : r.predCash))), avgPredCashRaw: mean(top.map((r) => r.predCash)),
    avgChance: p.length ? mean(p) : null,
    inDnp: top.filter((r) => !r.inPlayed).length,
    ...(has3 ? { helped3: top.filter((r) => r.got3Pts > 0).length / top.length, avgGot3Pts: mean(top.map((r) => r.got3Pts)),
      avgPred3Pts: mean(top.map((r) => r.predPts3)), avgGot3Cash: mean(top.map((r) => r.got3Cash)) } : {})
  };
}
// Calibration of "chance it helps" (default advice, top 3 suggestions)
const cal = [[0, 0.6], [0.6, 0.75], [0.75, 0.9], [0.9, 1.01]].map(([lo, hi]) => {
  // all advice types, this-round chance vs this-round result on the chance's own goal
  const shown = (r) => (typeof r.pShown === "number" ? r.pShown : r.p1);
  const g = out.rows.filter((r) => typeof shown(r) === "number" && shown(r) >= lo && shown(r) < hi);
  return { band: `${Math.round(lo * 100)}–${Math.min(100, Math.round(hi * 100))}%`, n: g.length, helped: g.length ? mean(g.map(helpedOnChance)) : null };
});
const worst = out.rows.filter((r) => r.variant === "default" && r.rank === 0).sort((a, b) => a.gotPts - b.gotPts).slice(0, 5);
const best = out.rows.filter((r) => r.variant === "default" && r.rank === 0).sort((a, b) => b.gotPts - a.gotPts).slice(0, 5);

// Final once the round is over and the real price changes are in
const final = R.final;
const result = { round, provisional, final, reconstructed, projection, injuries, dataAt: pre.lastUpdated, dataSha: preSha, squads: SQUADS, summary, calibration: cal, worst, best, rows: out.rows,
  note: has3 ? "got3Pts/got3Cash: all 3 rounds (later rounds with the hindsight-best lineup for both squads)." : "3-round advice is judged on its first round only here; later rounds are added as they finish." };
const outDir = process.env.SCHOOPS_ADVISOR_OUT || resolve(ROOT, ".private");
mkdirSync(outDir, { recursive: true });
const file = resolve(outDir, `advisor_backtest_r${round}.json`);
writeFileSync(file, JSON.stringify(result, null, 1));
for (const [k, s] of Object.entries(summary)) {
  console.log(`${s.label}: helped ${(s.helped * 100).toFixed(0)}% · avg ${s.avgGotPts >= 0 ? "+" : ""}${s.avgGotPts.toFixed(1)} pts (predicted ${s.avgPredPts >= 0 ? "+" : ""}${s.avgPredPts.toFixed(1)}) · cash ${(s.avgGotCash / 1000).toFixed(0)}K (predicted ${(s.avgPredCash / 1000).toFixed(0)}K)${s.avgChance !== null ? ` · said ${(s.avgChance * 100).toFixed(0)}% chance` : ""}${s.avgGot3Pts !== undefined ? ` · over 3 rounds ${s.avgGot3Pts >= 0 ? "+" : ""}${s.avgGot3Pts.toFixed(1)} pts, helped ${(s.helped3 * 100).toFixed(0)}%, cash ${(s.avgGot3Cash / 1000).toFixed(0)}K` : ""}`);
}
console.log(`Projections used: ${projection}; injury news: ${injuries}`);
console.log(`Calibration: ${cal.map((c) => `${c.band}: ${c.n ? `${(c.helped * 100).toFixed(0)}% helped (${c.n})` : "—"}`).join(" · ")}`);
console.log(`Wrote ${file}`);
