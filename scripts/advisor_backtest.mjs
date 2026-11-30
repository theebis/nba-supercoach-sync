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
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "./serve.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const SQUADS = 30;
const PORT = 8796;

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const live = JSON.parse(readFileSync(resolve(ROOT, "supercoach_data.json"), "utf8"));
const round = Number(process.argv[2]) || Number(live.round) - 1;
const histFile = resolve(ROOT, "history", `round_${round}.json`);
if (!existsSync(histFile)) { console.error(`No history/round_${round}.json yet`); process.exit(1); }
const actual = JSON.parse(readFileSync(histFile, "utf8"));
const provisional = Number(live.round) <= round;

// First tip-off of the round, from whichever saved fixture list has it
function firstTip(data) {
  const fx = (data.fixtures || {})[String(round)] || [];
  const t = fx.map((g) => Date.parse(g.t)).filter((x) => !Number.isNaN(x));
  return t.length ? Math.min(...t) : null;
}
let lockMs = firstTip(live) || firstTip(actual);

// The last data sync saved before the round locked
let pre = null, preSha = null; // eslint-disable-line prefer-const
for (const line of git("log", "--format=%H", "--", "supercoach_data.json").trim().split("\n")) {
  let d;
  try { d = JSON.parse(git("show", `${line}:supercoach_data.json`)); } catch { continue; }
  if (!lockMs) lockMs = firstTip(d);
  const at = Date.parse(d.lastUpdated || "");
  if (Number(d.round) === round && lockMs && at < lockMs) { pre = d; preSha = line.slice(0, 7); break; }
  // (A sync on 24 Nov briefly saved Round 5 again, so older rounds are skipped, not a reason to stop)
  if (lockMs && at < lockMs - 14 * 864e5) break;
}
// Rounds from before the site's git history (Rounds 2-5): RECONSTRUCT the pre-lockout data from the round's own
// snapshot with everything that happened afterwards removed (scores, games played, price changes, injury notes,
// our projections), then recreate projections from earlier rounds only (below). Weaker than a real pre-lockout
// file: no injury news, so the advisor may suggest injured players (that costs every version equally).
let reconstructed = false;
if (!pre && process.env.SCHOOPS_RECONSTRUCT !== "0") {
  const snap = JSON.parse(JSON.stringify(actual));
  if (!lockMs) lockMs = Date.parse("2026-11-24T00:00:00Z") - (6 - round) * 7 * 864e5; // Tuesday 11 AM AEDT lockouts
  const AFTER = ["actual_points", "games_played", "price_after", "actual_price_change", "lock", "proj_v2", "proj_lo", "proj_hi",
    "exp_games", "exp_ppg", "ppg_lo", "ppg_hi", "injury_detail", "injury_return"];
  snap.players.forEach((p) => {
    // The snapshot's own `proj` is SuperCoach's projection as it stood when the snapshot was re-saved AFTER the
    // round (usually next round's, made after these games, for next round's game count): it leaks the result
    // (Round 4's 30-squad replay sent 21 squads to Jaden McDaniels on a 136-point "projection" for a 2-game round).
    // Keep only the real pre-round number (sc_pre, or the tip-off lock's sc_proj); project_round.py drops the rest.
    const L = p.lock && typeof p.lock === "object" ? p.lock : null;
    const scPre = p.sc_pre ?? (L ? L.sc_proj : null);
    AFTER.forEach((k) => delete p[k]); p.injury = ""; p.injury_status = "";
    if (scPre !== null && scPre !== undefined) p.sc_pre = Number(scPre); else delete p.sc_pre;
  });
  snap.round = round;
  snap.lastUpdated = new Date(lockMs - 3600e3).toISOString();
  delete snap.scUpdated;
  pre = snap; preSha = "snapshot"; reconstructed = true;
}
if (!pre) { console.error(`No data saved before Round ${round} locked`); process.exit(1); }
// Data saved before 25 Nov has only SuperCoach's projections. Recreate what the SCHOOPS model would have said
// (form from earlier rounds only), so the replay tests today's advisor, as you'd use it now.
let projection = "SCHOOPS model (as saved before lockout)";
if (!pre.players.some((p) => p.proj_v2 !== undefined && p.proj_v2 !== null)) {
  // Round end = its last fixture (Sydney date); Round 7 runs two weeks around the NBA Cup break
  const lastTip = Math.max(...(((pre.fixtures || actual.fixtures || {})[String(round)] || []).map((g) => Date.parse(g.t)).filter((x) => !Number.isNaN(x))));
  const endSyd = new Date((Number.isFinite(lastTip) ? lastTip : lockMs + 6 * 864e5) + 11 * 3600e3).toISOString().slice(0, 10);
  const args = [resolve(ROOT, "scripts", "project_round.py"), String(round), endSyd].concat(reconstructed ? ["--sc-pre-only"] : []);
  pre = JSON.parse(execFileSync("python3", args,
    { cwd: ROOT, input: JSON.stringify(pre), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
  projection = reconstructed ? "SCHOOPS model, recreated on a RECONSTRUCTED pre-round file (no injury news)" : "SCHOOPS model, recreated (the data then only had SuperCoach's projections)";
}
console.log(`Round ${round}: advisor replayed on data saved ${pre.lastUpdated} (${preSha}), lockout ${new Date(lockMs).toISOString()}${provisional ? " · round not finished, results provisional" : ""}`);

const act = {};
actual.players.forEach((p) => {
  act[String(p.id)] = { pts: Number(p.actual_points) || 0, games: Number(p.games_played) || 0,
    cash: (p.price_after !== undefined && p.price_after !== null) ? Number(p.price_after) - Number(p.price) : (Number(p.actual_price_change) || 0) };
});

// The next two rounds' real results, when both are final: 3-round advice is then judged over all 3 rounds.
// Later rounds use the hindsight-best lineup (best 9 + captain on real scores) for BOTH squads, so neither side is
// favoured; the first round uses the lineup you'd have picked from projections.
const later = [];
for (const r of [round + 1, round + 2]) {
  const f = resolve(ROOT, "history", `round_${r}.json`);
  if (!existsSync(f) || r >= Number(live.round)) break;
  const m = {};
  JSON.parse(readFileSync(f, "utf8")).players.forEach((p) => {
    m[String(p.id)] = { pts: Number(p.actual_points) || 0,
      cash: (p.price_after !== undefined && p.price_after !== null) ? Number(p.price_after) - Number(p.price) : (Number(p.actual_price_change) || 0) };
  });
  later.push(m);
}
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
          rows.push({ squad: s, variant: v.key, rank, trades: r.trades.map((t) => `${t.out} → ${t.in}`),
            // raw = before honesty corrections (fit_advisor.py learns from these); shown = what the site displayed
            predPts: Math.round((r.dPtsRaw ?? r.dPts) * 10) / 10, predPtsShown: Math.round(r.dPts * 10) / 10, pShown: r.p1, predPts3: Math.round((r.dPts3 || 0) * 10) / 10, predCash: Math.round((r.dCashRaw ?? r.dCash) || 0), predCashShown: Math.round(r.dCash || 0), pBetter: r.pBetter,
            // chance it helps THIS round (what one round's result can judge; 3-round chances need 3 rounds)
            p1: typeof r.p1Raw === "number" ? r.p1Raw : typeof r.p1 === "number" ? r.p1 : (v.horizon === 1 ? r.pBetter : null),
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
  // all advice types, this-round chance vs this-round result
  const shown = (r) => (typeof r.pShown === "number" ? r.pShown : r.p1);
  const g = out.rows.filter((r) => typeof shown(r) === "number" && shown(r) >= lo && shown(r) < hi);
  return { band: `${Math.round(lo * 100)}–${Math.min(100, Math.round(hi * 100))}%`, n: g.length, helped: g.length ? g.filter((r) => r.gotPts > 0).length / g.length : null };
});
const worst = out.rows.filter((r) => r.variant === "default" && r.rank === 0).sort((a, b) => a.gotPts - b.gotPts).slice(0, 5);
const best = out.rows.filter((r) => r.variant === "default" && r.rank === 0).sort((a, b) => b.gotPts - a.gotPts).slice(0, 5);

// Final once the round is over and the real price changes are in
const final = !provisional && actual.players.filter((p) => p.price_after !== undefined && p.price_after !== null).length > actual.players.length / 2;
const result = { round, provisional, final, reconstructed, projection, dataAt: pre.lastUpdated, dataSha: preSha, squads: SQUADS, summary, calibration: cal, worst, best, rows: out.rows,
  note: has3 ? "got3Pts/got3Cash: all 3 rounds (later rounds with the hindsight-best lineup for both squads)." : "3-round advice is judged on its first round only here; later rounds are added as they finish." };
const outDir = process.env.SCHOOPS_ADVISOR_OUT || resolve(ROOT, ".private");
mkdirSync(outDir, { recursive: true });
const file = resolve(outDir, `advisor_backtest_r${round}.json`);
writeFileSync(file, JSON.stringify(result, null, 1));
for (const [k, s] of Object.entries(summary)) {
  console.log(`${s.label}: helped ${(s.helped * 100).toFixed(0)}% · avg ${s.avgGotPts >= 0 ? "+" : ""}${s.avgGotPts.toFixed(1)} pts (predicted ${s.avgPredPts >= 0 ? "+" : ""}${s.avgPredPts.toFixed(1)}) · cash ${(s.avgGotCash / 1000).toFixed(0)}K (predicted ${(s.avgPredCash / 1000).toFixed(0)}K)${s.avgChance !== null ? ` · said ${(s.avgChance * 100).toFixed(0)}% chance` : ""}${s.avgGot3Pts !== undefined ? ` · over 3 rounds ${s.avgGot3Pts >= 0 ? "+" : ""}${s.avgGot3Pts.toFixed(1)} pts, helped ${(s.helped3 * 100).toFixed(0)}%, cash ${(s.avgGot3Cash / 1000).toFixed(0)}K` : ""}`);
}
console.log(`Projections used: ${projection}`);
console.log(`Calibration: ${cal.map((c) => `${c.band}: ${c.n ? `${(c.helped * 100).toFixed(0)}% helped (${c.n})` : "—"}`).join(" · ")}`);
console.log(`Wrote ${file}`);
