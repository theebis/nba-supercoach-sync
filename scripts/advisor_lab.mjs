// Advisor lab: the Trade Advisor's exam. Hundreds of test squads per finished round, realistic AND deliberately odd
// (all cheap, all premium, stars and scrubs, injury-heavy, dual-position-heavy, big bank, no bank), each asked for
// 1-4 trades x every goal (points / balanced / cash) x both horizons (this round / 3 rounds), on the data exactly as
// it stood before lockout (scripts/lib/replay_round.mjs). Every top suggestion is then scored with what really
// happened: this round (lineup picked from projections, real scores) and, once they're final, the next two rounds.
// Worst calls are explained (missed games, cold per game, the player sold went off, lineup/captain).
//
// Results are PRIVATE: written to .private/lab/ (git-ignored) or $SCHOOPS_LAB_OUT; copy them to the private repo
// (schoops-private/lab/). Only scripts live here.
//
//   node scripts/advisor_lab.mjs [rounds...]          default: every finished round from 2
//     --scale 0.25          fewer squads (quick look); default 1 = 230 squads a round
//     --workers 4           parallel browser pages
//     --tag NAME            output lab_rN_NAME.json (e.g. --tag main for the baseline)
//     --code GIT_REF        test the advisor as it was at GIT_REF (e.g. origin/main), on the same data and squads
//     --code-model          with --code: ALSO recreate projections with GIT_REF's projection_model.py (walk-forward,
//                           same as the current run), so model changes are A/B tested too; without it both sides
//                           get the same (current) projections and only the advisor code differs
//     --query "a=1&b=2"     open the site with this query (lab switches, e.g. advprice=exact, simgames=1)
//     --needed              only rounds not in the lab yet (or whose 3-round results became final): the weekly run
//     --out DIR             where results go (default .private/lab, or $SCHOOPS_LAB_OUT)
//     --report              no new runs: rebuild the report from the saved files
//     --gate BASE_TAG       compare this run (or --tag) with BASE_TAG on the same squads; exit 1 if the advisor
//                           does worse (the rule: no advisor change ships if it does worse here)
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, mkdtempSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir, cpus } from "node:os";
import { startServer } from "./serve.mjs";
import { loadReplay, liveRound, ROOT } from "./lib/replay_round.mjs";
import { mean, sd, clusteredMean } from "./lib/lab_stats.mjs";

// ---------- arguments ----------
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const flag = (name) => argv.includes(`--${name}`);
const valued = new Set(["--scale", "--workers", "--tag", "--code", "--gate", "--out", "--query"]);
const positional = argv.filter((a, i) => !a.startsWith("--") && !valued.has(argv[i - 1])).map(Number).filter(Boolean);
const LIVE = liveRound();
const rounds = positional.length ? positional : Array.from({ length: Math.max(0, LIVE - 2) }, (_, k) => k + 2);
const SCALE = Number(opt("scale", 1));
const WORKERS = Number(opt("workers", Math.max(1, Math.min(4, cpus().length))));
const TAG = opt("tag", "");
const CODE = opt("code", "");
const GATE = opt("gate", "");
const QUERY = opt("query", "");
const OUT = resolve(opt("out", process.env.SCHOOPS_LAB_OUT || resolve(ROOT, ".private", "lab")));
const fileFor = (r, tag) => join(OUT, `lab_r${r}${tag ? `_${tag}` : ""}.json`);
mkdirSync(OUT, { recursive: true });

// ---------- the test squads ----------
// n = squads per round at --scale 1. Banks in $M.
export const ARCHETYPES = [
  { key: "realistic", n: 60, label: "Realistic (popular players)" },
  { key: "random", n: 25, label: "Random players" },
  { key: "cheap", n: 20, label: "All cheap (big bank)" },
  { key: "premium", n: 20, label: "All premium (no bank)" },
  { key: "stars", n: 20, label: "Stars and scrubs" },
  { key: "injury", n: 25, label: "Injury-heavy" },
  { key: "dpp", n: 20, label: "Dual-position-heavy" },
  { key: "bigbank", n: 20, label: "Big bank ($5-12M)" },
  { key: "nobank", n: 20, label: "No bank ($0)" }
];
const GOALS = ["points", "balanced", "cash"];
const CONFIGS = [];
for (const n of [1, 2, 3, 4]) for (const goal of GOALS) for (const h of [1, 3]) CONFIGS.push({ n, goal, h });
const CASH_PER_POINT = 50000; // the advisor's own exchange rate for "balanced" ($50K of price rise = 1 point)

// ---------- running the advisor ----------
async function runRound(round, siteRoot) {
  const R = loadReplay(round);
  if (!R.final) { console.log(`Round ${round}: not final yet, skipped`); return null; }
  // The props watch (SCHOOPS_PROPS=0) only means something on rounds saved with props (Round 8 on)
  if (process.env.SCHOOPS_PROPS === "0" && /no player props in the saved data/.test(R.projection)) { console.log(`Round ${round}: saved without player props, skipped`); return null; }
  const plan = [];
  ARCHETYPES.forEach((a) => { for (let i = 0; i < Math.max(1, Math.round(a.n * SCALE)); i++) plan.push({ arch: a.key, i }); });
  const port = 8810 + Math.floor(Math.random() * 80);
  const server = await startServer(port, siteRoot);
  const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
  const t0 = Date.now();
  let done = 0;
  const work = async (w) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.clock.setFixedTime(Date.parse(R.pre.lastUpdated) + 60000);
    const body = JSON.stringify(R.pre);
    await ctx.route("**/supercoach_data.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", body }));
    await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.error(`page error: ${e.message}`));
    await page.goto(`http://localhost:${port}/${QUERY ? `?${QUERY}` : ""}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#tableBody tr", { timeout: 60000, state: "attached" });
    // ...and the players are in (under a heavy load the table's placeholder row can arrive first: no squads to build)
    await page.waitForFunction(() => window.SCHOOPS && Object.keys(window.SCHOOPS.getState().computedById || {}).length > 100, null, { timeout: 60000 });
    const mine = plan.filter((_, k) => k % WORKERS === w);
    const rows = [], squads = [];
    // One squad per call, so progress can be shown and a crash loses little
    for (const job of mine) {
      const res = await page.evaluate(labSquad, { job, act: R.act, later: R.later, round, configs: CONFIGS });
      if (res) { rows.push(...res.rows); squads.push(res.squad); }
      done++;
      if (done % 20 === 0) console.log(`  Round ${round}: ${done}/${plan.length} squads · ${Math.round((Date.now() - t0) / 1000)} s`);
    }
    await ctx.close();
    return { rows, squads };
  };
  let parts;
  try { parts = await Promise.all(Array.from({ length: WORKERS }, (_, w) => work(w))); } finally { await browser.close(); server.close(); }
  const rows = parts.flatMap((p) => p.rows), squads = parts.flatMap((p) => p.squads);
  const key = (x) => `${x.arch}:${x.i}`;
  squads.sort((a, b) => key(a).localeCompare(key(b)));
  return { round, code: CODE || "working copy", query: QUERY, model: process.env.SCHOOPS_MODEL_ROOT ? `${CODE}` : "working copy", data: { at: R.pre.lastUpdated, sha: R.preSha, reconstructed: R.reconstructed, projection: R.projection, injuries: R.injuries },
    rounds3: R.later.length === 2, ran: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), squads, rows };
}

// Runs inside the page (window.SCHOOPS / SCHOOPS_SOLVER / SchoopsAdvisor): build one test squad, ask the advisor
// every question, score each top suggestion with real results.
async function labSquad({ job, act, later, round, configs }) {
  const S = window.SCHOOPS, st = S.getState(), solver = window.SCHOOPS_SOLVER;
  // Same squad for the same (round, type, number), whatever the advisor code: A/B runs compare like with like
  let seed = 7;
  for (const ch of `${round}:${job.arch}:${job.i}`) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const all = Object.values(st.computedById).filter((p) => p.price > 0);
  const active = all.filter((p) => !p.isInactive);
  const byId = st.computedById;
  const posOf = (p) => String(p.pos).split("/");
  const prices = active.map((p) => p.price).sort((a, b) => a - b);
  const q = (f) => prices[Math.floor(f * (prices.length - 1))];
  const cheapMax = q(0.35), premMin = q(0.8), starMin = q(0.93);
  const own = (p) => Math.max(0.3, p.owned || 0);
  const expG = (p) => (p.expGames ?? p.games ?? 0);
  // On the injury report, or likely to miss games (no recent games, or expected to play well under his schedule)
  const hurt = (p) => !!p.injuryStatus || p.isLikelyDnp || (p.isInactive && p.isRelevantOut) || ((p.games || 0) > 0 && expG(p) < 0.6 * p.games);
  const QUOTA = [["PG", 3], ["SG", 3], ["C", 2], ["SF", 3], ["PF", 3], [null, 1]];
  const pickW = (c, w) => {
    const ws = c.map(w);
    let x = rnd() * ws.reduce((a, b) => a + b, 0);
    for (let k = 0; k < c.length; k++) { x -= ws[k]; if (x <= 0) return c[k]; }
    return c[c.length - 1];
  };
  function build(pool, w, slotOk, accept) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const taken = new Set();
      let slot = 0;
      for (const [ps, n] of QUOTA) {
        for (let k = 0; k < n; k++, slot++) {
          const fits = (p) => !taken.has(p.id) && (!ps || posOf(p).includes(ps));
          let c = pool.filter((p) => fits(p) && (!slotOk || slotOk(slot, p)));
          if (!c.length) c = active.filter(fits); // nothing of that kind left for this position: any player
          taken.add(pickW(c, w).id);
        }
      }
      const ps = [...taken].map((id) => byId[id]);
      if (solver.isLegalSquad(ps) && (!accept || accept(ps))) return [...taken];
    }
    return null;
  }
  const a = job.arch;
  let stars = null;
  if (a === "stars") { stars = new Set(); while (stars.size < 5) stars.add(Math.floor(rnd() * 16)); }
  const ids = a === "random" ? build(active, () => 1)
    : a === "cheap" ? build(active, own, (k, p) => p.price <= cheapMax)
    : a === "premium" ? build(active, own, (k, p) => p.price >= premMin)
    : a === "stars" ? build(active, own, (k, p) => (stars.has(k) ? p.price >= starMin : p.price <= cheapMax))
    : a === "injury" ? build(all, (p) => own(p) * (hurt(p) ? 30 : 1), null, (ps) => ps.filter(hurt).length >= 4)
    : a === "dpp" ? build(active, (p) => own(p) * (posOf(p).length > 1 ? 25 : 1), null, (ps) => ps.filter((p) => posOf(p).length > 1).length >= 8)
    : build(active, own);
  if (!ids) return null;
  const value = ids.reduce((t, id) => t + byId[id].price, 0);
  const bankM = Math.round(100 * (a === "cheap" ? Math.min(25, Math.max(0, 185 - value / 1e6))
    : a === "premium" || a === "nobank" ? 0
    : a === "bigbank" ? 5 + rnd() * 7
    : a === "random" ? rnd() * 3 : rnd() * 1.5)) / 100;

  st.squadIds = {}; ids.forEach((id) => { st.squadIds[id] = true; });
  st.court = { slots: {}, lockedBenchIds: {}, captainId: null, viceCaptainId: null };
  st.tradeLab.bankM = bankM;
  S.render();

  // Lineup picked from projections (as you'd set it), scored with what really happened
  const lineup = (list) => {
    const ps = list.map((id) => byId[id]).filter(Boolean);
    const sol = solver.solveOptimalLineup(ps, {});
    const starters = solver.STARTER_SLOTS.map((x) => sol.slots[x.key]).filter(Boolean);
    const real = {};
    ps.forEach((p) => { real[p.id] = { ...p, proj: (act[p.id] || { pts: 0 }).pts }; });
    return { score: solver.evaluateLineup(sol.slots, real, sol.captainId, sol.viceCaptainId).totalProj, starters, cap: sol.captainId };
  };
  // Later rounds: best 9 + captain on real scores for both sides (hindsight), so neither squad is favoured
  const hindsight = (list, m) => {
    const ps = list.map((id) => byId[id]).filter(Boolean).map((p) => ({ ...p, proj: (m[p.id] || { pts: 0 }).pts }));
    const sol = solver.solveOptimalLineup(ps, {});
    const b = {}; ps.forEach((p) => { b[p.id] = p; });
    return solver.evaluateLineup(sol.slots, b, sol.captainId, sol.viceCaptainId).totalProj;
  };
  const base = lineup(ids);
  const base3 = later.length === 2 ? later.map((m) => hindsight(ids, m)) : null;
  const cashOf = (id, m) => (m[id] || { cash: 0 }).cash;
  const info = (id) => {
    const p = byId[id], r = act[id] || { pts: 0, games: 0 };
    // [projected pts, expected games, scheduled games, real pts, real games, injury status]
    return [Math.round(p.proj || 0), Math.round(expG(p) * 10) / 10, p.games || 0, r.pts, r.games, p.injuryStatus || (p.isLikelyDnp ? "likely DNP" : "")];
  };
  const rows = [];
  for (const c of configs) {
    const res = await window.SchoopsAdvisor.run({ n: c.n, goal: c.goal, horizon: c.h });
    const r = res[0];
    const row = { a, i: job.i, n: c.n, goal: c.goal, h: c.h };
    if (!r) { row.none = true; rows.push(row); continue; }
    const after = ids.filter((id) => !r.trades.some((t) => t.outId === id)).concat(r.trades.map((t) => t.inId));
    const L = lineup(after);
    const bankAfter = bankM * 1e6 + r.trades.reduce((t, x) => t + byId[x.outId].price - byId[x.inId].price, 0);
    const uniqueIn = new Set(r.trades.map((t) => t.inId)).size === r.trades.length && r.trades.every((t) => !ids.includes(t.inId) && ids.includes(t.outId));
    Object.assign(row, {
      t: r.trades.map((t) => [t.outId, t.inId, t.out, t.in]),
      legal: solver.isLegalSquad(after.map((id) => byId[id])) && bankAfter >= -500 && uniqueIn && r.trades.length <= c.n,
      bankAfter: Math.round(bankAfter / 1000) * 1000,
      hold: typeof r.hold === "boolean" ? r.hold : typeof r.pBetter === "number" && r.pBetter < 0.6,
      pPts: r.dPts, pPtsRaw: r.dPtsRaw, pPts3: r.dPts3, pCash: r.dCash, pCash3: r.dCash3,
      p1: r.p1, p1Raw: r.p1Raw, pB: r.pBetter, p1Pts: r.p1Pts,
      g1: L.score - base.score,
      c1: r.trades.reduce((t, x) => t + cashOf(x.inId, act) - cashOf(x.outId, act), 0),
      // why it worked or didn't: each trade's players, and the captain before/after
      x: r.trades.map((t) => ({ o: info(t.outId), i: info(t.inId), iStart: L.starters.includes(t.inId), oStart: base.starters.includes(t.outId) })),
      cap: [base.cap, L.cap, (act[base.cap] || { pts: 0 }).pts, (act[L.cap] || { pts: 0 }).pts]
    });
    if (base3) {
      row.g3 = row.g1 + later.reduce((t, m, k) => t + hindsight(after, m) - base3[k], 0);
      row.c3 = row.c1 + r.trades.reduce((t, x) => t + later.reduce((u, m) => u + cashOf(x.inId, m) - cashOf(x.outId, m), 0), 0);
    }
    rows.push(row);
  }
  return { rows, squad: { arch: a, i: job.i, ids, bankM } };
}

// ---------- judging ----------
const goalValue = (goal, pts, cash) => (goal === "points" ? pts : goal === "cash" ? cash / CASH_PER_POINT : pts + cash / CASH_PER_POINT);
// What the advice is judged on: its own goal and horizon (3-round advice over 3 rounds once they're final)
function judge(row) {
  if (row.none) return null;
  const three = row.h === 3 && typeof row.g3 === "number";
  const pts = three ? row.g3 : row.g1, cash = three ? row.c3 : row.c1;
  const said = three ? row.pB : (row.h === 1 ? row.pB : row.p1);
  return { three, pts, cash, value: goalValue(row.goal, pts, cash), helpedPts: pts > 0, said, saidOn: three ? "3" : "1" };
}

function summarise(rows) {
  const J = rows.map((r) => ({ r, j: judge(r) }));
  const got = J.filter((x) => x.j);
  const vals = got.map((x) => x.j.value);
  const helped = got.filter((x) => x.j.value > 0).length;
  // "Chance it helps" is about the question's goal: did the trade beat holding on points / balanced / cash? (Before
  // 2 Dec 2026 it was checked against points on every goal, while the advisor's chance was also points-only.)
  // ecePts = the same on "Most points" questions only, where old and new versions mean the same thing.
  const calib = (items, hit) => {
    const bins = Array.from({ length: 10 }, (_, k) => ({ lo: k / 10, said: [], hit: 0 }));
    items.forEach(({ j }) => {
      if (typeof j.said !== "number") return;
      const b = bins[Math.min(9, Math.floor(j.said * 10))];
      b.said.push(j.said); if (hit(j)) b.hit++;
    });
    const cal = bins.filter((b) => b.said.length).map((b) => ({ band: `${Math.round(b.lo * 100)}-${Math.round(b.lo * 100) + 10}%`, n: b.said.length, said: mean(b.said), helped: b.hit / b.said.length }));
    const calN = cal.reduce((t, b) => t + b.n, 0);
    return { cal, ece: calN ? cal.reduce((t, b) => t + b.n * Math.abs(b.said - b.helped), 0) / calN : null,
      worstBin: cal.filter((b) => b.n >= 30).reduce((m, b) => Math.max(m, Math.abs(b.said - b.helped)), 0) };
  };
  const { cal, ece, worstBin } = calib(got, (j) => j.value > 0);
  const ecePts = calib(got.filter((x) => x.r.goal === "points"), (j) => j.helpedPts).ece;
  // Following the advice = take the top trade unless it said "holding looks just as good"
  const follow = got.map((x) => (x.r.hold ? 0 : x.j.value));
  return {
    n: rows.length, none: rows.length - got.length,
    helped: got.length ? helped / got.length : null,
    helpedPts: got.length ? got.filter((x) => x.j.helpedPts).length / got.length : null,
    avgValue: mean(vals), sdValue: sd(vals), avgFollow: mean(follow),
    avgPts: mean(got.map((x) => x.j.pts)), avgCash: mean(got.map((x) => x.j.cash)),
    avgPredPts: mean(got.map((x) => (x.j.three ? x.r.pPts3 : x.r.pPts))),
    holdRate: got.length ? got.filter((x) => x.r.hold).length / got.length : null,
    illegal: got.filter((x) => !x.r.legal).length,
    said: mean(got.map((x) => x.j.said).filter((v) => typeof v === "number")),
    ece, ecePts, worstBin, cal
  };
}

// Why a call went wrong, in words, from each traded pair's projected vs real numbers
function explain(row) {
  const j = judge(row);
  const bits = [];
  const parts = [];
  (row.x || []).forEach((x, k) => {
    const [oN, iN] = [row.t[k][2], row.t[k][3]];
    const [ip, ieg, ig, ia, iag, iinj] = x.i, [op, oeg, og, oa, oag] = x.o;
    const ppg = ieg > 0 ? ip / ieg : 0;
    const gamesPart = (iag - ieg) * ppg, perGame = ia - ip - gamesPart;
    parts.push({ k: `${iN} missed games`, v: gamesPart, why: `${iN} played ${iag} of ${ig} games (expected ${ieg})${iinj ? `, was "${iinj}"` : ""}` });
    parts.push({ k: `${iN} cold`, v: perGame, why: `${iN} averaged ${iag ? Math.round(ia / iag) : 0} a game vs ${Math.round(ppg)} projected` });
    parts.push({ k: `${oN} went off`, v: -(oa - op), why: `${oN} (sold) scored ${oa} vs ${op} projected` });
    if (!x.iStart) parts.push({ k: "bench", v: 0, why: `${iN} wasn't even in the starting 10` });
    bits.push(`${oN} -> ${iN}: ${iN} proj ${ip} (${ieg} of ${ig} g), got ${ia} (${iag} g); ${oN} proj ${op}, got ${oa} (${oag} g)`);
  });
  const worst = parts.filter((p) => p.v < 0).sort((a, b) => a.v - b.v)[0];
  let reason = worst && worst.v < -5 ? worst.why : "small misses everywhere";
  if (row.cap && row.cap[0] !== row.cap[1]) reason += `; captain changed (${row.cap[2]} -> ${row.cap[3]} real pts, doubled)`;
  if (row.goal === "cash" || (row.goal === "balanced" && Math.abs(j.cash) / CASH_PER_POINT > Math.abs(j.pts))) reason += `; cash ${Math.round(j.cash / 1000)}K`;
  return { reason, category: worst && worst.v < -5 ? worst.k.replace(/^.* (missed games|cold|went off)$/, "$1") : "noise", detail: bits.join(" | ") };
}

function report(results) {
  const all = results.flatMap((R) => R.rows.map((r) => ({ ...r, round: R.round })));
  const pct = (x) => (x === null || x === undefined ? "-" : `${Math.round(x * 100)}%`);
  const num = (x, d = 1) => (x === null || x === undefined ? "-" : `${x >= 0 ? "+" : ""}${x.toFixed(d)}`);
  const lines = [];
  const S = summarise(all);
  const def = summarise(all.filter((r) => r.n === 1 && r.goal === "balanced" && r.h === 3));
  const real = all.filter((r) => results.find((R) => R.round === r.round && !R.data.reconstructed));
  lines.push(`# Advisor lab`, ``, `${results.length} rounds (${results.map((R) => `R${R.round}${R.data.reconstructed ? "*" : ""}`).join(", ")}; * = pre-lockout data rebuilt from the round snapshot), ${new Set(all.map((r) => `${r.round}:${r.a}:${r.i}`)).size} test squads, ${all.length} questions. Code: ${results[0].code}. Run ${results[0].ran.slice(0, 16)}.`, ``);
  lines.push(`Injury news at lockout: ${results.map((R) => `R${R.round}: ${R.data.injuries || "none"}`).join("; ")}.`, ``);
  lines.push(`Judged on each suggestion's own goal (points / balanced: $50K = 1 pt / cash, in points) and horizon (3-round advice over 3 rounds once they're final, otherwise round 1).`, ``);
  lines.push(`## Launch bar`, ``, `| Test | Target | Now |`, `|---|---|---|`);
  // Fully real = data saved before lockout WITH injury news (Round 7 on: Round 6's save predates the injury model)
  // and all 3 rounds final
  const fullyReal = results.filter((R) => !R.data.reconstructed && R.round >= 7 && R.rounds3).map((R) => R.round);
  const realData = [...new Set(real.map((r) => r.round))];
  const realistic = summarise(all.filter((r) => r.a === "realistic"));
  const realDef = summarise(all.filter((r) => r.a === "realistic" && r.n === 1 && r.goal === "balanced" && r.h === 3));
  lines.push(`| Fully real rounds replayed | 3 (Rounds 7-9) | ${fullyReal.length} of 3${realData.length ? ` (real pre-lockout data so far: R${realData.join(", R")}, judged on round 1 only until its next 2 rounds finish)` : ""} |`);
  lines.push(`| Top trade helps (all questions) | 70%+ | ${pct(S.helped)} (points ${pct(S.helpedPts)}); realistic squads ${pct(realistic.helped)} |`);
  lines.push(`| Top trade helps (default: 1 trade, balanced, 3 rounds) | 70%+ | ${pct(def.helped)}; realistic squads ${pct(realDef.helped)} (points ${pct(realDef.helpedPts)}) |`);
  // Each goal in its own money: points advice in points, cash advice in dollars, balanced in both
  const G = Object.fromEntries(GOALS.map((g) => [g, summarise(all.filter((r) => r.goal === g))]));
  const k = (x) => (x === null ? "-" : `${x >= 0 ? "+" : "-"}$${Math.abs(Math.round(x / 1000))}K`);
  lines.push(`| Beats holding on average: points advice | > 0 | ${num(G.points.avgPts)} pts (helped ${pct(G.points.helped)}) |`);
  lines.push(`| Beats holding on average: balanced advice | > 0 | ${num(G.balanced.avgPts)} pts and ${k(G.balanced.avgCash)} (helped ${pct(G.balanced.helped)}) |`);
  lines.push(`| Beats holding on average: cash advice | > 0 | ${k(G.cash.avgCash)} (${num(G.cash.avgPts)} pts; helped ${pct(G.cash.helped)}) |`);
  lines.push(`| Following "hold" advice too | > 0 | ${num(S.avgFollow)} goal pts a question vs ${num(S.avgValue)} always trading |`);
  lines.push(`| Illegal trades | 0 | ${S.illegal} |`);
  lines.push(`| "Chance it helps" honest within 10% | every band with 30+ <= 10 pts off | worst band ${Math.round(S.worstBin * 100)} pts off, average ${Math.round((S.ece || 0) * 100)} pts |`, ``);

  // "Next 3 rounds" is the advisor's default since 4 Dec 2026 (owner). Every round whose next 2 rounds are final:
  // same squad + question, 3-round advice vs this-round advice, both judged over the 3 rounds on the question's goal.
  // ALARM if it loses in 3 rounds in a row or its overall lead is gone -> reconsider the default.
  {
    const v3 = (r) => (r.none ? 0 : typeof r.g3 !== "number" ? null : r.goal === "points" ? r.g3 : r.goal === "cash" ? r.c3 / 50000 : r.g3 + r.c3 / 50000);
    const pairs = new Map();
    all.forEach((r) => { const key = `${r.round}|${r.a}|${r.i}|${r.n}|${r.goal}`; if (!pairs.has(key)) pairs.set(key, {}); pairs.get(key)[r.h] = r; });
    const byRound = new Map();
    pairs.forEach((x, key) => {
      if (!x[1] || !x[3] || key.endsWith("|cash")) return;
      const a = v3(x[3]), b = v3(x[1]);
      if (a === null || b === null) return;
      const rd = Number(key.split("|")[0]);
      if (!byRound.has(rd)) byRound.set(rd, []);
      byRound.get(rd).push(a - b);
    });
    const rounds = [...byRound.keys()].sort((a, b) => a - b);
    const avg = (a) => a.reduce((t, x) => t + x, 0) / Math.max(1, a.length);
    const per = rounds.map((rd) => [rd, avg(byRound.get(rd))]);
    const overall = avg(per.map((p) => p[1]));
    const lastThree = per.slice(-3);
    const alarm = per.length >= 2 && (overall <= 0 || (lastThree.length === 3 && lastThree.every((p) => p[1] < 0)));
    lines.push(`## "Next 3 rounds" vs "This round" (the default since 4 Dec)`, ``,
      per.length ? `Same squads and questions (points + balanced), judged over the 3 rounds: 3-round advice ${num(overall)} goal pts a question better on average. By round: ${per.map(([rd, v]) => `R${rd} ${num(v)}`).join(", ")}.${alarm ? " **ALARM: 3-round advice is no longer ahead (overall lead gone, or behind 3 rounds in a row). Reconsider the default.**" : " Still ahead."}` : `No round has its next 2 rounds final yet.`, ``);
  }

  // Player props are in the projections since 4 Dec 2026 (props_live.py; tested on 4 past seasons + real Rounds 2-6).
  // The weekly run also replays every round with them taken out (SCHOOPS_PROPS=0, tag "noprops", same squads):
  // ALARM if props are behind overall, or behind 3 rounds in a row -> switch them off (SCHOOPS_NO_PROPS / PROPS_W).
  if (!TAG) {
    const per = [];
    results.forEach((R) => {
      if (!/player props as saved/.test(R.data.projection || "")) return;
      const B = load(R.round, "noprops");
      if (!B) return;
      const bm = new Map(B.rows.map((r) => [`${r.a}:${r.i}:${r.n}:${r.goal}:${r.h}`, r]));
      const d = [];
      R.rows.forEach((r) => {
        const b = bm.get(`${r.a}:${r.i}:${r.n}:${r.goal}:${r.h}`);
        if (!b) return;
        const jc = judge(r), jb = judge(b);
        d.push((jc ? jc.value : 0) - (jb ? jb.value : 0));
      });
      if (d.length) per.push([R.round, d.reduce((t, x) => t + x, 0) / d.length]);
    });
    const overall = per.length ? per.reduce((t, p) => t + p[1], 0) / per.length : 0;
    const lastThree = per.slice(-3);
    const alarm = per.length >= 2 && (overall <= 0 || (lastThree.length === 3 && lastThree.every((p) => p[1] < 0)));
    lines.push(`## Player props vs no props (live since 4 Dec)`, ``,
      per.length ? `Same squads and questions, advice with props in the projections minus advice with them taken out: ${num(overall, 2)} goal pts a question on average. By round: ${per.map(([rd, v]) => `R${rd} ${num(v, 2)}`).join(", ")}.${alarm ? " **ALARM: props are no longer helping (behind overall, or 3 rounds in a row). Consider switching them off.**" : " Still helping (or level)."} Before going live: real Rounds 2-6 +1.83 ± 0.50 (Rounds 5-6 level), 4 past seasons +1.31 ± 0.69.`
        : `No round saved with props yet (first: Round 8, locks 15 Dec). Before going live: real Rounds 2-6 +1.83 ± 0.50 (Rounds 5-6 level), 4 past seasons +1.31 ± 0.69.`, ``);
  }

  const table = (title, groups) => {
    lines.push(`## ${title}`, ``, `| | Questions | Helped | Avg gain (goal pts) | Pts | Cash | Pred pts | Said | Hold | Illegal | Chance off by |`, `|---|---|---|---|---|---|---|---|---|---|---|`);
    groups.forEach(([label, rows]) => {
      const s = summarise(rows);
      lines.push(`| ${label} | ${s.n} | ${pct(s.helped)} | ${num(s.avgValue)} | ${num(s.avgPts)} | ${s.avgCash === null ? "-" : `${Math.round(s.avgCash / 1000)}K`} | ${num(s.avgPredPts)} | ${pct(s.said)} | ${pct(s.holdRate)} | ${s.illegal} | ${s.ece === null ? "-" : `${Math.round(s.ece * 100)}`} |`);
    });
    lines.push(``);
  };
  table("By round", results.map((R) => [`Round ${R.round}${R.data.reconstructed ? "*" : ""}${R.rounds3 ? " (3 rds)" : ""}`, all.filter((r) => r.round === R.round)]));
  table("By question", CONFIGS.map((c) => [`${c.n} trade${c.n > 1 ? "s" : ""} · ${c.goal} · ${c.h === 3 ? "3 rounds" : "this round"}`, all.filter((r) => r.n === c.n && r.goal === c.goal && r.h === c.h)]));
  table("By squad type", ARCHETYPES.map((a) => [a.label, all.filter((r) => r.a === a.key)]));
  lines.push(`## "Chance it helps" vs what happened (all questions; helped = beat holding on the question's own goal)`, ``, `| Said | Questions | Average said | Helped |`, `|---|---|---|---|`);
  S.cal.forEach((b) => lines.push(`| ${b.band} | ${b.n} | ${pct(b.said)} | ${pct(b.helped)} |`));
  lines.push(``);

  // Worst calls: the same trade given to several squads counts once
  const bad = all.map((r) => ({ r, j: judge(r) })).filter((x) => x.j && x.j.value < 0);
  const cats = {};
  bad.forEach(({ r }) => { const c = explain(r).category; cats[c] = (cats[c] || 0) + 1; });
  lines.push(`## Why advice lost`, ``, `${bad.length} of ${all.filter((r) => !r.none).length} top suggestions did worse than holding. Biggest single cause:`, ``);
  Object.entries(cats).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => lines.push(`- ${k}: ${v} (${pct(v / bad.length)})`));
  lines.push(``, `## Worst calls`, ``);
  const seen = new Map();
  bad.sort((a, b) => a.j.value - b.j.value).forEach(({ r, j }) => {
    const k = `${r.round}|${r.t.map((t) => `${t[0]}>${t[1]}`).sort().join(",")}`;
    if (seen.has(k)) { seen.get(k).times++; return; }
    seen.set(k, { r, j, times: 1 });
  });
  [...seen.values()].slice(0, 15).forEach(({ r, j, times }) => {
    const e = explain(r);
    lines.push(`- **R${r.round}, ${r.a}, ${r.n} trade${r.n > 1 ? "s" : ""} ${r.goal} ${r.h === 3 ? (j.three ? "3 rds" : "3 rds, judged on round 1 only") : "1 rd"}** (${times} squad${times > 1 ? "s" : ""}): ${r.t.map((t) => `${t[2]} -> ${t[3]}`).join(", ")}. Said ${num(j.three ? r.pPts3 : r.pPts, 0)} pts, ${pct(j.said)} chance; got ${num(j.pts, 0)} pts, ${Math.round(j.cash / 1000)}K. Why: ${e.reason}.`);
    lines.push(`  - ${e.detail}`);
  });
  const illegal = all.filter((r) => !r.none && !r.legal);
  if (illegal.length) {
    lines.push(``, `## Illegal trades`, ``);
    illegal.slice(0, 10).forEach((r) => lines.push(`- R${r.round} ${r.a}#${r.i} ${r.n}/${r.goal}/${r.h}: ${r.t.map((t) => `${t[2]} -> ${t[3]}`).join(", ")} (bank after ${Math.round(r.bankAfter / 1000)}K)`));
  }
  return lines.join("\n") + "\n";
}

// ---------- A/B gate: no advisor change ships if it does worse on the same squads ----------
// Error bars are clustered by squad (scripts/lib/lab_stats.mjs explains why): the 24 questions asked of one squad
// rise and fall together, so they aren't 24 independent tests.
function gate(current, baseline) {
  const lines = [`# Advisor lab gate: ${TAG || "working copy"} vs ${GATE}`, ``];
  const fail = [], flags = [];
  const items = [];            // { c: squad, d: goal-value difference, h: helped difference, goal, round }
  const cur = [], base = [];
  for (const C of current) {
    const B = baseline.find((x) => x.round === C.round);
    if (!B) { lines.push(`Round ${C.round}: no baseline, skipped`); continue; }
    const sq = (R) => new Map(R.squads.map((s) => [`${s.arch}:${s.i}`, s.ids.join(",")]));
    const sb = sq(B), sc = sq(C);
    const same = [...sc].filter(([k, v]) => sb.get(k) === v).length;
    if (same < sc.size) lines.push(`Round ${C.round}: ${sc.size - same} squads differ from the baseline's (compared on the ${same} that match)`);
    const bm = new Map(B.rows.map((r) => [`${r.a}:${r.i}:${r.n}:${r.goal}:${r.h}`, r]));
    C.rows.forEach((r) => {
      const k = `${r.a}:${r.i}`;
      if (sb.get(k) !== sc.get(k)) return;
      const b = bm.get(`${k}:${r.n}:${r.goal}:${r.h}`);
      if (!b) return;
      const jc = judge(r), jb = judge(b);
      const vc = jc ? jc.value : 0, vb = jb ? jb.value : 0;
      // "helped" as summarise() counts it (no suggestion = didn't help)
      const hc = jc && jc.value > 0 ? 1 : 0, hb = jb && jb.value > 0 ? 1 : 0;
      items.push({ c: `${C.round}:${k}`, d: vc - vb, h: hc - hb, goal: r.goal, round: C.round });
      cur.push(r); base.push(b);
    });
  }
  const sc = summarise(cur), sb = summarise(base);
  const all = clusteredMean(items);
  const m = all.mean || 0, t = all.t;
  const sgn = (x, d = 2) => `${x >= 0 ? "+" : ""}${x.toFixed(d)}`;
  const ci = (s, k = 1) => `${sgn(s.mean * k)} ± ${(1.96 * s.se * k).toFixed(2)}`;
  lines.push(``, `| | Baseline | This version |`, `|---|---|---|`,
    `| Avg gain (goal pts) | ${sb.avgValue?.toFixed(2)} | ${sc.avgValue?.toFixed(2)} |`,
    `| Helped | ${(sb.helped * 100).toFixed(1)}% | ${(sc.helped * 100).toFixed(1)}% |`,
    `| Illegal trades | ${sb.illegal} | ${sc.illegal} |`,
    `| Chance off by (avg, judged on each question's goal) | ${(sb.ece * 100).toFixed(1)} | ${(sc.ece * 100).toFixed(1)} |`,
    `| Chance off by (avg, "Most points" questions only) | ${sb.ecePts === null ? "-" : (sb.ecePts * 100).toFixed(1)} | ${sc.ecePts === null ? "-" : (sc.ecePts * 100).toFixed(1)} |`, ``,
    `Paired difference on ${all.n} identical questions in ${all.clusters} squads: ${ci(all)} goal pts (95%, clustered by squad; t = ${t.toFixed(1)}; `
      + `the old question-by-question t would say ${(all.naiveSe > 0 ? m / all.naiveSe : 0).toFixed(1)}).`);
  const byGoal = {};
  GOALS.forEach((g) => {
    const s = clusteredMean(items.filter((x) => x.goal === g));
    byGoal[g] = s;
    if (s.n) lines.push(`- ${g}: ${ci(s)} (t = ${s.t.toFixed(1)}, ${s.clusters} squads)`);
  });
  const helpedDiff = clusteredMean(items.map((x) => ({ c: x.c, d: x.h })));
  lines.push(`- helped: ${sgn(helpedDiff.mean * 100, 1)} pts ± ${(1.96 * helpedDiff.se * 100).toFixed(1)} (t = ${helpedDiff.t.toFixed(1)})`);
  // Round by round: a change that's worse on average should not also be worse in most rounds
  const rounds = [...new Set(items.map((x) => x.round))].sort((a, b) => a - b);
  const perRound = rounds.map((r) => ({ r, s: clusteredMean(items.filter((x) => x.round === r)) }));
  const worseRounds = perRound.filter((x) => x.s.mean < 0).length;
  lines.push(``, `By round: ${perRound.map((x) => `R${x.r} ${ci(x.s)}`).join(" · ")} (worse in ${worseRounds} of ${rounds.length})`);

  if (sc.illegal > sb.illegal) fail.push(`more illegal trades (${sc.illegal} vs ${sb.illegal})`);
  if (m < 0 && t < -2) fail.push(`clearly worse on average (${m.toFixed(2)}, clustered t ${t.toFixed(1)})`);
  Object.entries(byGoal).forEach(([g, s]) => { if (s.n > 30 && s.mean < -1 && s.t < -2) fail.push(`clearly worse for the ${g} goal (${s.mean.toFixed(2)}, clustered t ${s.t.toFixed(1)})`); });
  // Helps 2+ pts less often: fails when the drop is past 2 pts AND beyond squad-level noise; a drop past 2 pts that's
  // within the noise is flagged for a look instead
  if (helpedDiff.mean < -0.02) {
    if (helpedDiff.t < -2) fail.push(`helps less often (${(sc.helped * 100).toFixed(1)}% vs ${(sb.helped * 100).toFixed(1)}%, clustered t ${helpedDiff.t.toFixed(1)})`);
    else flags.push(`helps ${(-helpedDiff.mean * 100).toFixed(1)} pts less often, but within squad-level noise (t ${helpedDiff.t.toFixed(1)})`);
  }
  if (sc.ece > sb.ece + 0.02) fail.push(`"chance it helps" less honest (${(sc.ece * 100).toFixed(1)} vs ${(sb.ece * 100).toFixed(1)} pts off)`);
  if (m < 0 && worseRounds > 1) flags.push(`worse on average and worse in ${worseRounds} of ${rounds.length} rounds`);
  lines.push(``, fail.length ? `**FAIL**: ${fail.join("; ")}. Don't ship this advisor change.` : `**PASS**: not worse on any test.`);
  if (flags.length) lines.push(``, `**FLAG** (doesn't fail the gate; look before shipping): ${flags.join("; ")}.`);
  return { text: lines.join("\n") + "\n", pass: !fail.length };
}

// ---------- main ----------
const load = (r, tag) => (existsSync(fileFor(r, tag)) ? JSON.parse(readFileSync(fileFor(r, tag), "utf8")) : null);
// --needed (the weekly run): only rounds with no saved result yet, or whose 3-round results have become final since
let todo = flag("report") ? [] : rounds;
if (flag("needed")) {
  todo = rounds.filter((r) => {
    const f = load(r, TAG);
    return !f || (!f.rounds3 && r + 2 < LIVE && existsSync(resolve(ROOT, "history", `round_${r + 2}.json`)));
  });
  console.log(todo.length ? `Rounds to (re)run: ${todo.join(", ")}` : "Every finished round is already in the lab.");
}
const ran = [];
if (todo.length) {
  let siteRoot = ROOT, tmp = null;
  const prevModelRoot = process.env.SCHOOPS_MODEL_ROOT;
  if (CODE) {
    // The advisor as it was at CODE: its site files, today's scripts and data
    tmp = mkdtempSync(join(tmpdir(), "schoops-lab-"));
    execFileSync("git", ["worktree", "add", "--detach", tmp, CODE], { cwd: ROOT, stdio: "ignore" });
    siteRoot = tmp;
    if (flag("code-model")) process.env.SCHOOPS_MODEL_ROOT = tmp;
  }
  try {
    for (const r of todo) {
      console.log(`Round ${r}: ${ARCHETYPES.reduce((t, a) => t + Math.max(1, Math.round(a.n * SCALE)), 0)} squads x ${CONFIGS.length} questions, ${WORKERS} workers${CODE ? `, advisor from ${CODE}` : ""}`);
      const res = await runRound(r, siteRoot);
      if (!res) continue;
      writeFileSync(fileFor(r, TAG), JSON.stringify(res));
      console.log(`Round ${r}: done in ${res.seconds} s -> ${fileFor(r, TAG)}`);
      ran.push(r);
    }
  } finally {
    // The baseline's model root is gone once its worktree is removed: put the environment back as it was
    if (prevModelRoot === undefined) delete process.env.SCHOOPS_MODEL_ROOT; else process.env.SCHOOPS_MODEL_ROOT = prevModelRoot;
    if (tmp) { execFileSync("git", ["worktree", "remove", "--force", tmp], { cwd: ROOT, stdio: "ignore" }); rmSync(tmp, { recursive: true, force: true }); }
  }
}
// The report covers every round saved for this tag (the weekly run adds one round at a time)
const results = Array.from({ length: LIVE }, (_, k) => load(k + 1, TAG)).filter(Boolean).sort((a, b) => a.round - b.round);
if (!results.length) { console.log("No lab results."); process.exit(0); }
const md = report(results);
const reportFile = join(OUT, `lab_report${TAG ? `_${TAG}` : ""}.md`);
writeFileSync(reportFile, md);
// Only the launch-bar lines go to the console, and none in CI (SCHOOPS_QUIET: a public repo's logs are public)
if (!process.env.SCHOOPS_QUIET) console.log(md.split("\n## By round")[0]);
console.log(`Report: ${reportFile}`);
if (GATE) {
  // Compare on the rounds run now (or, with --report, on the rounds asked for)
  const use = ran.length ? ran : rounds;
  const current = results.filter((R) => use.includes(R.round));
  const baseline = current.map((R) => load(R.round, GATE)).filter(Boolean);
  const g = gate(current, baseline);
  writeFileSync(join(OUT, `lab_gate_${TAG || "current"}_vs_${GATE}.md`), g.text);
  console.log(g.text);
  process.exit(g.pass ? 0 : 1);
}
