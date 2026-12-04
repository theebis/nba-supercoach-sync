// Advisor history exam: the Trade Advisor replayed on every round of four rebuilt past seasons (2022-23..2025-26), the
// companion to scripts/advisor_lab.mjs (which only has this season's real rounds). Same idea: the REAL site
// (tradelab.js advisor, court.js solver, index.html rows) runs in Edge on a data file built from a past round as it
// stood before lockout, test squads ask it questions, and each top suggestion is scored with what really happened
// (this round, and over 3 rounds for 3-round advice).
// Projections: the REAL projection_model.py, walk-forward (scripts/project_round.py --history-dir: settings fitted only
// on earlier rounds of that season), with each round's injury news at lockout (scripts/history/injury_rounds.py:
// the NBA's official 5 PM reports + games missed in a row) handled by the model exactly as live.
//
// Past rounds: real NBA.com scores and schedules, SuperCoach's exact price formula, our tested Round 1 prices
// (scripts/history/build_season.py), walk-forward projections (lib_history.mjs: fitted only on earlier rounds of that
// season; next 6 rounds of fixtures, like the live data). Limits, the same for both sides of any comparison: injury news rebuilt from the official reports (no ESPN
// notes or return dates), no real past ownership ("realistic" squads draw from ownership learned on the real 2026-27 game, scripts/history/ownership_model.py), simulated prices. So it answers "is version B better than
// version A?" with ~8x the evidence of the real rounds; the real rounds stay the judge of how good the advisor is.
//
// Results are PRIVATE (.private/lab/history/ or $SCHOOPS_HISTORY_OUT). Data: $SCHOOPS_HISTORY_DIR (default
// .private/lab/multi_season; rebuild with scripts/history/).
//
//   node scripts/advisor_history.mjs [--tag NAME] [--code GIT_REF]     run (or reuse) every past round
//     --seasons 2022-23,2023-24,2024-25,2025-26   --rounds 3-21 (or 3,5,7)   --squads 40 (realistic; + a fifth as many random)
//     --trades 1,2   --workers 4   --query "advprice=exact"   --fresh (ignore saved rounds)
//     --code-model      with --code: ALSO project with GIT_REF's projection_model.py (A/B a projection change)
//     --no-injuries     leave the injury news out
//     --props           blend the player props a coach could see at lockout into projections (test 3)
//     --gate BASE_TAG   compare this run (--tag, default working copy) with BASE_TAG on identical questions;
//                       exit 1 on FAIL. Rule: no advisor change ships if it does worse here OR in advisor_lab.mjs.
//   Before shipping a change to tradelab.js / court.js solver / advisor_params:
//     node scripts/advisor_history.mjs --code origin/main --tag main
//     node scripts/advisor_history.mjs --gate main          (runs the working copy, then compares)
//   Saved rounds are reused only while the site code is unchanged (fingerprint), so a rerun after an edit re-tests.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync, existsSync, readFileSync, rmSync, mkdtempSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { ROOT, MS, loadSeason, mean } from "./history/lib_history.mjs";
import { buildData as buildRoundData, results, squadBudget } from "./history/round_data.mjs";
import { startServer } from "./serve.mjs";

// ---------- arguments ----------
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(`--${n}`);
const SEASONS = opt("seasons", "2022-23,2023-24,2024-25,2025-26").split(",");
const ROUNDS_ARG = opt("rounds", "3-21");
const NREAL = Number(opt("squads", 40)), NRAND = Math.max(1, Math.round(NREAL / 5));
const TRADES = opt("trades", "1,2").split(",").map(Number);
const WORKERS = Number(opt("workers", 4));
const TAG = opt("tag", "");
const CODE = opt("code", "");
const GATE = opt("gate", "");
const QUERY = opt("query", "");
const INJURIES = !flag("no-injuries");
const PROPS = flag("props"); // test 3: blend lockout-time player props into projections (round_data.mjs)
const OUT = resolve(process.env.SCHOOPS_HISTORY_OUT || resolve(ROOT, ".private", "lab", "history"));
mkdirSync(OUT, { recursive: true });
const CASH_PER_POINT = 50000;
const CONFIGS = [];
for (const n of TRADES) for (const goal of ["points", "balanced", "cash"]) for (const h of [1, 3]) CONFIGS.push({ n, goal, h });
const DATA_VARIANT = { model: "projection_model.py walk-forward", injuries: INJURIES, ownership: "learned", ...(PROPS ? { props: "lockout-time, w 0.45" } : {}) };
const roundList = (R) => {
  const want = ROUNDS_ARG.includes("-")
    ? (([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k))(ROUNDS_ARG.split("-").map(Number))
    : ROUNDS_ARG.split(",").map(Number);
  return want.filter((r) => R[r] && R[r + 1] && R[r + 2]); // 3-round advice needs the next two rounds final
};
const fileFor = (season, r, tag) => join(OUT, `${season}_r${r}${tag ? `_${tag}` : ""}.json`);
// Fingerprint of the site code a run used (every top-level .js + index.html) plus the question set: a saved round is
// reused only when it matches, so results from older code are never mixed in by accident
function fingerprint(siteRoot, modelRoot) {
  const h = createHash("sha1");
  // the exam itself, the projection code and the injury builder: changing any of them re-tests too
  for (const f of [join(ROOT, "scripts", "advisor_history.mjs"), join(ROOT, "scripts", "history", "round_data.mjs"), join(ROOT, "scripts", "lib", "props_blend.mjs"), join(ROOT, "scripts", "history", "ownership_model.py"), join(ROOT, "scripts", "project_round.py"), join(modelRoot, "projection_model.py"), join(ROOT, "scripts", "history", "injury_rounds.py")])
    if (existsSync(f)) h.update(readFileSync(f));
  readdirSync(siteRoot).filter((f) => f.endsWith(".js") || f === "index.html").sort()
    .forEach((f) => { h.update(f); h.update(readFileSync(join(siteRoot, f))); });
  h.update(JSON.stringify({ CONFIGS, NREAL, NRAND, QUERY, DATA_VARIANT }));
  return h.digest("hex").slice(0, 12);
}
const savedFp = (f) => { try { return JSON.parse(readFileSync(f, "utf8")).fp; } catch { return null; } };

// ---------- data file for one past round, as the live site would have had it before lockout ----------
// (scripts/history/round_data.mjs, shared with the planner replay)
const buildData = (season, R, r, modelRoot) => buildRoundData(season, R, r, { modelRoot, injuries: INJURIES, props: PROPS, cacheDir: join(OUT, "proj_cache") });

// ---------- in-page: one squad, every question, scored with real results (advisor_lab.mjs labSquad, trimmed) ----------
async function labSquad({ job, act, later, round, configs }) {
  const S = window.SCHOOPS, st = S.getState(), solver = window.SCHOOPS_SOLVER;
  let seed = 7;
  for (const ch of `${round}:${job.arch}:${job.i}`) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const all = Object.values(st.computedById).filter((p) => p.price > 0);
  const active = all.filter((p) => !p.isInactive && !p.isLikelyDnp);
  const byId = st.computedById;
  const posOf = (p) => String(p.pos).split("/");
  const own = (p) => Math.max(0.1, p.owned || 0);
  const QUOTA = [["PG", 3], ["SG", 3], ["C", 2], ["SF", 3], ["PF", 3], [null, 1]];
  const pickW = (c, w) => { const ws = c.map(w); let x = rnd() * ws.reduce((a, b) => a + b, 0); for (let k = 0; k < c.length; k++) { x -= ws[k]; if (x <= 0) return c[k]; } return c[c.length - 1]; };
  const budget = job.budget;
  let ids = null;
  for (let attempt = 0; attempt < 80 && !ids; attempt++) {
    const taken = new Set();
    for (const [ps, n] of QUOTA) for (let k = 0; k < n; k++) {
      const c = active.filter((p) => !taken.has(p.id) && (!ps || posOf(p).includes(ps)));
      taken.add(pickW(c, job.arch === "random" ? () => 1 : own).id);
    }
    const ps = [...taken].map((id) => byId[id]);
    const value = ps.reduce((t, p) => t + p.price, 0);
    if (job.arch !== "random" && (value > budget || value < budget * 0.75)) continue;
    if (solver.isLegalSquad(ps)) ids = [...taken];
  }
  if (!ids) return null;
  const bankM = Math.round(100 * (job.arch === "random" ? rnd() * 3 : rnd() * 1.5)) / 100;
  st.squadIds = {}; ids.forEach((id) => { st.squadIds[id] = true; });
  st.court = { slots: {}, lockedBenchIds: {}, captainId: null, viceCaptainId: null };
  st.tradeLab.bankM = bankM;
  S.render();
  // This round: the lineup picked from projections, scored with real points. Later rounds: best lineup in hindsight
  // (the same for both sides of a comparison).
  const lineup = (list) => {
    const ps = list.map((id) => byId[id]).filter(Boolean);
    const sol = solver.solveOptimalLineup(ps, {});
    const real = {};
    ps.forEach((p) => { real[p.id] = { ...p, proj: (act[p.id] || { pts: 0 }).pts }; });
    return solver.evaluateLineup(sol.slots, real, sol.captainId, sol.viceCaptainId).totalProj;
  };
  const hindsight = (list, m) => {
    const ps = list.map((id) => byId[id]).filter(Boolean).map((p) => ({ ...p, proj: (m[p.id] || { pts: 0 }).pts }));
    const sol = solver.solveOptimalLineup(ps, {});
    const b = {}; ps.forEach((p) => { b[p.id] = p; });
    return solver.evaluateLineup(sol.slots, b, sol.captainId, sol.viceCaptainId).totalProj;
  };
  const base = lineup(ids);
  const base3 = later.length === 2 ? later.map((m) => hindsight(ids, m)) : null;
  const cashOf = (id, m) => (m[id] || { cash: 0 }).cash;
  const rows = [];
  for (const c of configs) {
    const res = await window.SchoopsAdvisor.run({ n: c.n, goal: c.goal, horizon: c.h });
    const r = res[0];
    const row = { a: job.arch, i: job.i, n: c.n, goal: c.goal, h: c.h };
    if (!r) { row.none = true; rows.push(row); continue; }
    const after = ids.filter((id) => !r.trades.some((t) => t.outId === id)).concat(r.trades.map((t) => t.inId));
    const bankAfter = bankM * 1e6 + r.trades.reduce((t, x) => t + byId[x.outId].price - byId[x.inId].price, 0);
    Object.assign(row, {
      t: r.trades.map((t) => [t.outId, t.inId, t.out, t.in]),
      legal: solver.isLegalSquad(after.map((id) => byId[id])) && bankAfter >= -500,
      hold: typeof r.hold === "boolean" ? r.hold : typeof r.pBetter === "number" && r.pBetter < 0.6,
      pPts: r.dPts, pPts3: r.dPts3, pCash: r.dCash, pCash3: r.dCash3, pB: r.pBetter, p1: r.p1,
      g1: lineup(after) - base,
      c1: r.trades.reduce((t, x) => t + cashOf(x.inId, act) - cashOf(x.outId, act), 0)
    });
    if (base3) {
      row.g3 = row.g1 + later.reduce((t, m, k) => t + hindsight(after, m) - base3[k], 0);
      row.c3 = row.c1 + r.trades.reduce((t, x) => t + later.reduce((u, m) => u + cashOf(x.inId, m) - cashOf(x.outId, m), 0), 0);
    }
    rows.push(row);
  }
  return { rows, squad: { arch: job.arch, i: job.i, ids, bankM } };
}

async function runRound(browser, port, data, budget, { act, later, round, plan }) {
  const body = JSON.stringify(data);
  const work = async (w) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.clock.setFixedTime(Date.parse(data.lastUpdated) + 60000);
    await ctx.route("**/supercoach_data.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", body }));
    await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.error(`  page error: ${e.message}`));
    await page.goto(`http://localhost:${port}/${QUERY ? `?${QUERY}` : ""}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.SCHOOPS && Object.keys(window.SCHOOPS.getState().computedById || {}).length > 100 && window.SchoopsAdvisor, null, { timeout: 90000 });
    const rows = [], squads = [];
    for (const job of plan.filter((_, k) => k % WORKERS === w)) {
      const res = await page.evaluate(labSquad, { job: { ...job, budget }, act, later, round, configs: CONFIGS });
      if (res) { rows.push(...res.rows); squads.push(res.squad); }
    }
    await ctx.close();
    return { rows, squads };
  };
  const parts = await Promise.all(Array.from({ length: WORKERS }, (_, w) => work(w)));
  return { rows: parts.flatMap((p) => p.rows), squads: parts.flatMap((p) => p.squads) };
}

// ---------- judging (advisor_lab.mjs rules: each question on its own goal and horizon) ----------
const goalValue = (goal, pts, cash) => (goal === "points" ? pts : goal === "cash" ? cash / CASH_PER_POINT : pts + cash / CASH_PER_POINT);
function judge(row) {
  if (row.none) return null;
  const three = row.h === 3 && typeof row.g3 === "number";
  const pts = three ? row.g3 : row.g1, cash = three ? row.c3 : row.c1;
  return { pts, cash, value: goalValue(row.goal, pts, cash), said: row.pB };
}
function summarise(rows) {
  const got = rows.map((r) => ({ r, j: judge(r) })).filter((x) => x.j);
  const bins = Array.from({ length: 10 }, (_, k) => ({ lo: k / 10, said: [], hit: 0 }));
  got.forEach(({ j }) => { if (typeof j.said !== "number") return; const b = bins[Math.min(9, Math.floor(j.said * 10))]; b.said.push(j.said); if (j.value > 0) b.hit++; });
  const cal = bins.filter((b) => b.said.length).map((b) => ({ band: `${Math.round(b.lo * 100)}-${Math.round(b.lo * 100) + 10}%`, n: b.said.length, said: +(100 * mean(b.said)).toFixed(1), helped: +(100 * b.hit / b.said.length).toFixed(1) }));
  const calN = cal.reduce((t, b) => t + b.n, 0);
  return { questions: rows.length, answered: got.length,
    helped: got.length ? +(100 * got.filter((x) => x.j.value > 0).length / got.length).toFixed(1) : null,
    avgGoal: got.length ? +mean(got.map((x) => x.j.value)).toFixed(2) : null,
    avgPts: got.length ? +mean(got.map((x) => x.j.pts)).toFixed(2) : null,
    avgCashK: got.length ? Math.round(mean(got.map((x) => x.j.cash)) / 1000) : null,
    illegal: got.filter((x) => !x.r.legal).length,
    ece: calN ? +(cal.reduce((t, b) => t + b.n * Math.abs(b.said - b.helped), 0) / calN).toFixed(1) : null, cal };
}
// Paired difference on identical (season, round, squad, question). Error bars clustered by ROUND: a whole round moves
// together (one injured star, one hot rookie), so squads inside a round aren't independent evidence.
const keyOf = (r) => `${r.season}:${r.round}:${r.a}:${r.i}:${r.n}:${r.goal}:${r.h}`;
function clus(items) {
  const by = new Map();
  items.forEach((x) => { if (!by.has(x.c)) by.set(x.c, []); by.get(x.c).push(x.d); });
  const n = items.length, m = n ? items.reduce((t, x) => t + x.d, 0) / n : 0, G = by.size;
  const resid = [...by.values()].map((a) => a.reduce((t, v) => t + (v - m), 0));
  const se = G > 1 && n ? Math.sqrt(resid.reduce((t, v) => t + v * v, 0) * G / (G - 1)) / n : 0;
  return { n, rounds: G, mean: +m.toFixed(3), ci95: +(1.96 * se).toFixed(3), t: se > 0 ? +(m / se).toFixed(2) : 0 };
}
function paired(cur, base) {
  const bm = new Map(base.map((r) => [keyOf(r), r]));
  const items = [];
  cur.forEach((r) => {
    const b = bm.get(keyOf(r));
    if (!b) return;
    const jc = judge(r), jb = judge(b);
    items.push({ c: `${r.season} R${r.round}`, d: (jc ? jc.value : 0) - (jb ? jb.value : 0), goal: r.goal, h: r.h,
      same: !!(r.t && b.t && JSON.stringify(r.t.map((x) => x[1])) === JSON.stringify(b.t.map((x) => x[1]))) });
  });
  const rounds = [...new Set(items.map((x) => x.c))];
  const perRound = Object.fromEntries(rounds.map((rd) => [rd, clus(items.filter((x) => x.c === rd)).mean]));
  return { all: clus(items), sameTopTrade: +(100 * items.filter((x) => x.same).length / Math.max(1, items.length)).toFixed(1),
    byGoal: Object.fromEntries(["points", "balanced", "cash"].map((g) => [g, clus(items.filter((x) => x.goal === g))])),
    byHorizon: Object.fromEntries([["this round", 1], ["3 rounds", 3]].map(([k, h]) => [k, clus(items.filter((x) => x.h === h))])),
    perRound, worseRounds: Object.values(perRound).filter((v) => v < 0).length, rounds: rounds.length };
}

// ---------- run ----------
function loadRows(tag) {
  const rows = [];
  for (const season of SEASONS) {
    const R = loadSeason(season);
    for (const r of roundList(R)) {
      const f = fileFor(season, r, tag);
      if (existsSync(f)) rows.push(...JSON.parse(readFileSync(f, "utf8")).rows);
    }
  }
  return rows;
}

async function runAll() {
  let siteRoot = ROOT, modelRoot = ROOT, tmp = null;
  if (CODE) {
    // The advisor as it was at CODE: its site files, this checkout's data builder and squads
    tmp = mkdtempSync(join(tmpdir(), "schoops-hist-"));
    rmSync(tmp, { recursive: true, force: true });
    execFileSync("git", ["worktree", "add", "--detach", tmp, CODE], { cwd: ROOT, stdio: "ignore" });
    siteRoot = tmp;
    if (flag("code-model")) modelRoot = tmp;
  }
  const fp = fingerprint(siteRoot, modelRoot);
  const todo = [];
  for (const season of SEASONS) {
    const R = loadSeason(season);
    for (const r of roundList(R)) { const f = fileFor(season, r, TAG); if (flag("fresh") || savedFp(f) !== fp) todo.push([season, r]); }
  }
  console.log(`Code ${CODE || "working copy"} (fingerprint ${fp}): ${todo.length} round(s) to run${todo.length ? "" : ", all saved"}`);
  if (!todo.length) { if (tmp) { execFileSync("git", ["worktree", "remove", "--force", tmp], { cwd: ROOT, stdio: "ignore" }); rmSync(tmp, { recursive: true, force: true }); } return; }
  const port = 8900 + Math.floor(Math.random() * 80);
  const server = await startServer(port, siteRoot);
  const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
  const t0 = Date.now();
  try {
    for (const season of SEASONS) {
      const R = loadSeason(season);
      const list = roundList(R);
      if (!list.length) { console.log(`${season}: no rounds found (data in ${resolve(ROOT, ".private", "lab", "multi_season")}?)`); continue; }
      for (const r of list) {
        const f = fileFor(season, r, TAG);
        if (!todo.some(([s2, r2]) => s2 === season && r2 === r)) continue;
        const act = results(R[r]), later = [results(R[r + 1]), results(R[r + 2])];
        const budget = squadBudget(R, r, loadSeason);
        const plan = [];
        for (let i = 0; i < NREAL; i++) plan.push({ arch: "realistic", i });
        for (let i = 0; i < NRAND; i++) plan.push({ arch: "random", i });
        const t1 = Date.now();
        const res = await runRound(browser, port, buildData(season, R, r, modelRoot), budget, { act, later, round: `${season}:${r}`, plan });
        res.rows.forEach((x) => { x.season = season; x.round = r; });
        writeFileSync(f, JSON.stringify({ season, round: r, code: CODE || "working copy", fp, query: QUERY, squads: res.squads, rows: res.rows }));
        console.log(`  ${season} R${r}: ${res.squads.length} squads, ${res.rows.length} questions, ${Math.round((Date.now() - t1) / 1000)} s (total ${Math.round((Date.now() - t0) / 60000)} min)`);
      }
    }
  } finally {
    await browser.close(); server.close();
    if (tmp) { execFileSync("git", ["worktree", "remove", "--force", tmp], { cwd: ROOT, stdio: "ignore" }); rmSync(tmp, { recursive: true, force: true }); }
  }
}

// ---------- report + gate ----------
const pct = (v) => (v === null ? "–" : `${v}%`);
function report(rows, label) {
  const s = summarise(rows);
  const line = (k, x) => `| ${k} | ${x.answered} | ${pct(x.helped)} | ${x.avgGoal} | ${x.avgPts} | ${x.avgCashK} | ${x.illegal} | ${x.ece} |`;
  const out = [`## ${label}`, "", `Questions ${s.questions}, answered ${s.answered}. Goal points: points, or price rise at $50K = 1 pt (cash), or both (balanced).`, "",
    "| | answered | helped | avg goal pts | avg pts | avg cash $K | illegal | chance off by (pts) |", "|---|---|---|---|---|---|---|---|", line("All", s)];
  for (const g of ["points", "balanced", "cash"]) out.push(line(g, summarise(rows.filter((x) => x.goal === g))));
  for (const [k, h] of [["this round", 1], ["3 rounds", 3]]) out.push(line(k, summarise(rows.filter((x) => x.h === h))));
  for (const se of SEASONS) out.push(line(se, summarise(rows.filter((x) => x.season === se))));
  return { s, md: out.join("\n") };
}
function gate(cur, base) {
  const p = paired(cur, base);
  const sc = summarise(cur), sb = summarise(base);
  const fails = [], flags = [];
  if (sc.illegal > sb.illegal) fails.push(`more illegal trades (${sc.illegal} vs ${sb.illegal})`);
  if (p.all.mean < 0 && p.all.t <= -2) fails.push(`worse overall: ${p.all.mean} goal pts a question (t ${p.all.t}, round-clustered)`);
  for (const [g, x] of Object.entries(p.byGoal)) if (x.mean < 0 && x.t <= -2) fails.push(`worse on ${g}: ${x.mean} (t ${x.t})`);
  if (sc.helped !== null && sb.helped !== null && sc.helped < sb.helped - 2) flags.push(`helps less often: ${sc.helped}% vs ${sb.helped}%`);
  if (p.all.mean < 0 && p.worseRounds > p.rounds * 0.6) flags.push(`worse on average and in ${p.worseRounds} of ${p.rounds} rounds`);
  if (sc.ece !== null && sb.ece !== null && sc.ece > sb.ece + 2) flags.push(`"chance it helps" less honest: off by ${sc.ece} vs ${sb.ece} pts`);
  const verdict = fails.length ? "FAIL" : flags.length ? "FLAG" : "PASS";
  const md = [`## Gate vs ${GATE}: **${verdict}**`, "",
    `Same ${p.all.n} questions on ${p.rounds} past rounds; same top trade ${p.sameTopTrade}% of the time.`,
    `Difference (this - ${GATE}), goal pts a question, 95% range clustered by round:`, "",
    "| | mean | ± | t |", "|---|---|---|---|",
    `| All | ${p.all.mean} | ${p.all.ci95} | ${p.all.t} |`,
    ...Object.entries(p.byGoal).map(([g, x]) => `| ${g} | ${x.mean} | ${x.ci95} | ${x.t} |`),
    ...Object.entries(p.byHorizon).map(([g, x]) => `| ${g} | ${x.mean} | ${x.ci95} | ${x.t} |`), "",
    `Worse in ${p.worseRounds} of ${p.rounds} rounds. Helped ${pct(sc.helped)} vs ${pct(sb.helped)}; chance off by ${sc.ece} vs ${sb.ece} pts; illegal ${sc.illegal} vs ${sb.illegal}.`,
    ...fails.map((x) => `- FAIL: ${x}`), ...flags.map((x) => `- FLAG: ${x}`)].join("\n");
  return { verdict, p, md };
}

// --gate also (re)runs this side if the code changed since its saved rounds; --report only reads what's saved
if (!flag("report")) await runAll();
const cur = loadRows(TAG);
if (!cur.length) { console.log("No results yet."); process.exit(0); }
const parts = [`# Advisor history exam (${SEASONS.join(", ")})`, "", `Generated ${new Date().toISOString().slice(0, 16)}Z. Past seasons: real NBA scores, SuperCoach's exact price formula, our Round 1 prices, the real projection model walk-forward, injury news rebuilt from the official NBA reports${INJURIES ? "" : " (OFF in this run)"}; test squads drawn from ownership learned on the real 2026-27 game. Good for "is B better than A", not for how good the advisor is this season (that's the real rounds in lab_report.md).`, "",
  report(cur, TAG ? `This run (${TAG})` : "This run (working copy)").md];
let exit = 0;
if (GATE) {
  const base = loadRows(GATE);
  if (!base.length) { console.error(`No saved rows for baseline "${GATE}". Run: node scripts/advisor_history.mjs --code origin/main --tag ${GATE}`); process.exit(2); }
  const g = gate(cur, base);
  parts.push("", report(base, `Baseline (${GATE})`).md, "", g.md);
  console.log(g.md);
  if (g.verdict === "FAIL") exit = 1;
}
const rep = join(OUT, `history_report${TAG ? `_${TAG}` : ""}${GATE ? `_vs_${GATE}` : ""}.md`);
writeFileSync(rep, parts.join("\n") + "\n");
console.log(`\nReport: ${rep}`);
process.exit(exit);
