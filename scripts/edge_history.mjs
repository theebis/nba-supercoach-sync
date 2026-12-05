// "Beat my opponent" exam on four rebuilt past seasons (owner, 5 Dec 2026: ship opponent-aware trades only if they WIN
// MORE MATCHUPS than the current advice). Each past round is replayed at the moment that matters: the first night of
// the round is over (those teams are locked: their players can't be sold or bought, and their scores so far are
// known), the other teams haven't played. Pairs of test squads play each other; side A asks for advice, side B keeps
// its team. Each strategy is then scored with what really happened:
//   hold     keep the team, captain = best projection (the normal pick)
//   cap      keep the team, captain/VC picked for the matchup (edge.js bestCaptain)
//   points   the Trade Advisor's top "Most points, this round" trade whose players are all still tradeable
//   advice   the Trade Advisor's top default trade (Balanced, next 3 rounds), same rule
//   edge     edge.js: the trade (and captain) with the best chance to win this matchup
// Win = more real points than B (best 9 of 10 + captain x2, VC if the captain played 0 games; locked players keep
// their slots). Also reported: what each strategy's trade did over the NEXT TWO rounds (hindsight lineups, points +
// $50K of price rise = 1 pt), so a matchup win isn't bought with the season.
// Results PRIVATE: .private/lab/edge/ (or $SCHOOPS_EDGE_OUT).
//   node scripts/edge_history.mjs [--seasons 2024-25,2025-26] [--rounds 3-21] [--pairs 30] [--workers 4] [--query "edgecost=40"] [--tag X] [--report]
import { chromium } from "playwright";
import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { ROOT, loadSeason, mean } from "./history/lib_history.mjs";
import { buildData, results, squadBudget } from "./history/round_data.mjs";
import { startServer } from "./serve.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(`--${n}`);
const SEASONS = opt("seasons", "2022-23,2023-24,2024-25,2025-26").split(",");
const ROUNDS_ARG = opt("rounds", "3-21");
const PAIRS = Number(opt("pairs", 30));
const WORKERS = Number(opt("workers", 4));
const TAG = opt("tag", "");
const QUERY = opt("query", "");
const OUT = resolve(process.env.SCHOOPS_EDGE_OUT || resolve(ROOT, ".private", "lab", "edge"));
mkdirSync(OUT, { recursive: true });
const STRATS = ["hold", "cap", "points", "advice", "edge", "rerank"];
const roundList = (R) => {
  const want = ROUNDS_ARG.includes("-") ? (([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k))(ROUNDS_ARG.split("-").map(Number)) : ROUNDS_ARG.split(",").map(Number);
  return want.filter((r) => R[r] && R[r + 1] && R[r + 2]);
};
const fileFor = (season, r) => join(OUT, `${season}_r${r}${TAG ? `_${TAG}` : ""}.json`);

// The first night: the earliest US date of the round. Its teams lock; everyone else is still tradeable until the next
// night's first tip. Scores so far = that night's real SuperCoach scores.
function firstNight(d) {
  const dates = [...new Set(d.fixtures.map((g) => g.date))].sort();
  const d1 = dates[0];
  const teams = new Set(d.fixtures.filter((g) => g.date === d1).flatMap((g) => [g.home, g.away]));
  const nextTip = Math.min(...d.fixtures.filter((g) => g.date > d1).map((g) => Date.parse(g.utc)));
  const day1 = {};
  d.players.forEach((p) => {
    if (!teams.has(p.team)) return;
    const g = (p.game_log || []).filter((x) => x[0] === d1);
    day1[p.id] = { sc: g.reduce((t, x) => t + (x[3] || 0), 0), played: g.filter((x) => (x[2] || 0) > 0).length };
  });
  return { d1, teams: [...teams], at: nextTip - 3600e3, day1 };
}

// ---------- in the page: one matchup ----------
async function match({ job, budget, act, later, day1, round }) {
  const S = window.SCHOOPS, st = S.getState(), solver = window.SCHOOPS_SOLVER, RL = S.roundLock;
  const byId = st.computedById;
  let seed = 7;
  for (const ch of `${round}:edge:${job.i}`) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const active = Object.values(byId).filter((p) => p.price > 0 && !p.isInactive && !p.isLikelyDnp);
  const posOf = (p) => String(p.pos).split("/");
  const own = (p) => Math.max(0.1, p.owned || 0);
  const QUOTA = [["PG", 3], ["SG", 3], ["C", 2], ["SF", 3], ["PF", 3], [null, 1]];
  const pickW = (c, w) => { const ws = c.map(w); let x = rnd() * ws.reduce((a, b) => a + b, 0); for (let k = 0; k < c.length; k++) { x -= ws[k]; if (x <= 0) return c[k]; } return c[c.length - 1]; };
  const squad = () => {
    for (let attempt = 0; attempt < 80; attempt++) {
      const taken = new Set();
      for (const [ps, n] of QUOTA) for (let k = 0; k < n; k++) taken.add(pickW(active.filter((p) => !taken.has(p.id) && (!ps || posOf(p).includes(ps))), own).id);
      const ps = [...taken].map((id) => byId[id]);
      const value = ps.reduce((t, p) => t + p.price, 0);
      if (value > budget || value < budget * 0.75) continue;
      if (solver.isLegalSquad(ps)) return [...taken];
    }
    return null;
  };
  const A = squad(), B = squad();
  if (!A || !B) return null;
  // Scores so far (the first night), as the Live page would give them
  const live = window.SchoopsLive;
  live.ready = () => true;
  live.players = (ids) => {
    const out = {};
    (ids || []).forEach((id) => {
      const p = byId[id];
      if (!p) return;
      const g = p.games || 0, d = day1[id];
      if (!d || !RL.isLocked(p)) { out[id] = { sc: 0, finish: p.proj || 0, played: 0, total: g, left: g, now: false, inGame: false, roundFinish: null }; return; }
      const left = Math.max(0, g - 1);
      out[id] = { sc: d.sc, finish: d.sc + (g ? (p.proj || 0) * left / g : 0), played: d.played, total: g, left, now: false, inGame: false, roundFinish: null };
    });
    return out;
  };
  const bankM = Math.round(100 * rnd() * 1.5) / 100;
  // A's lineup and captain as picked before the round (best projection), B's the same way
  const solA = solver.solveOptimalLineup(A.map((id) => byId[id]), {});
  const solB = solver.solveOptimalLineup(B.map((id) => byId[id]), {});
  const benchB = solver.BENCH_SLOTS.map((s) => solB.slots[s.key]).filter(Boolean);
  const leagues = [{ id: "x", opp: { ids: B, c: solB.captainId, v: solB.viceCaptainId, bench: benchB } }];
  st.squadIds = {}; A.forEach((id) => { st.squadIds[id] = true; });
  st.court = { slots: { ...solA.slots }, lockedBenchIds: {}, captainId: solA.captainId, viceCaptainId: solA.viceCaptainId };
  st.tradeLab.bankM = bankM;
  st.tradeLab.tradesLeft = ""; st.tradeLab.boostsLeft = "";
  S.render();
  const cur = st.court;

  // Real score of a team: lineup (locked players stay put), best 9 of 10 + captain x2 (VC if the captain played 0)
  const real = (id) => (act[id] || { pts: 0, games: 0 });
  const scoreOf = (slots, c, v) => {
    const starters = solver.STARTER_SLOTS.map((s) => slots[s.key]).filter(Boolean);
    const cap = real(c).games > 0 ? c : v;
    const vals = starters.map((id) => ({ id, v: real(id).pts }));
    const drop = vals.length === 10 ? vals.filter((x) => x.id !== cap).sort((a, b) => a.v - b.v)[0] : null;
    return vals.reduce((t, x) => t + (drop && x.id === drop.id ? 0 : x.v), 0) + (cap && starters.includes(cap) ? real(cap).pts : 0);
  };
  const scoreB = scoreOf(solB.slots, solB.captainId, solB.viceCaptainId);
  const lineupA = (ids, c, v) => {
    const ps = ids.map((id) => byId[id]);
    const sol = solver.solveWithLocks(ps, {}, RL.isLocked, cur) || solver.solveOptimalLineup(ps, {});
    return scoreOf(sol.slots, c || sol.captainId, v || sol.viceCaptainId);
  };
  const hindsight = (ids, m) => {
    const ps = ids.map((id) => ({ ...byId[id], proj: (m[id] || { pts: 0 }).pts }));
    const sol = solver.solveOptimalLineup(ps, {});
    const b = {}; ps.forEach((p) => { b[p.id] = p; });
    return solver.evaluateLineup(sol.slots, b, sol.captainId, sol.viceCaptainId).totalProj;
  };
  const ahead = (ids, trades) => later.length === 2 ? later.reduce((t, m) => t + hindsight(ids, m) - hindsight(A, m), 0)
    + trades.reduce((t, x) => t + later.reduce((u, m) => u + ((m[x.i] || { cash: 0 }).cash - (m[x.o] || { cash: 0 }).cash), 0), 0) / 50000 : null;
  const tradeable = (id) => !RL.isLocked(byId[id]);
  const row = { i: job.i, B: scoreB };
  const put = (k, trades, c, v, extra) => {
    const ids = A.filter((id) => !trades.some((t) => t.o === id)).concat(trades.map((t) => t.i));
    const legal = solver.isLegalSquad(ids.map((id) => byId[id])) && trades.every((t) => tradeable(t.o) && tradeable(t.i))
      && bankM * 1e6 + trades.reduce((s, t) => s + byId[t.o].price - byId[t.i].price, 0) >= -500;
    const sc = lineupA(ids, c, v);
    row[k] = { s: sc, w: sc > scoreB ? 1 : sc === scoreB ? 0.5 : 0, t: trades.map((t) => [t.o, t.i]), legal, ah: trades.length ? ahead(ids, trades) : 0, ...extra };
  };
  put("hold", [], null, null);
  const E = window.SchoopsEdge;
  const t0 = Date.now();
  const adv = E.advise({ leagues, n: 1, bank: bankM * 1e6 });
  const ms = Date.now() - t0;
  const nowCap = adv.now && adv.now.c ? adv.now : null;
  put("cap", [], nowCap && nowCap.c, nowCap && nowCap.v, { p: adv.now ? adv.now.p : null, p0: adv.hold ? adv.hold.p : null });
  const top = adv.results[0];
  if (top) put("edge", top.trades.map((t) => ({ o: t.o.id, i: t.i.id })), top.captain && top.captain.c, top.captain && top.captain.v, { p: top.p, cost: top.cost.value });
  else row.edge = { ...row.cap, t: [], none: true };
  // The current Trade Advisor, its first idea that only uses tradeable players (it doesn't know about locks)
  for (const [k, goal, horizon] of [["points", "points", 1], ["advice", "balanced", 3]]) {
    const res = await window.SchoopsAdvisor.run({ n: 1, goal, horizon });
    const ok = res.filter((x) => x.trades.every((t) => tradeable(t.outId) && tradeable(t.inId)));
    const r = ok[0];
    if (r) put(k, r.trades.map((t) => ({ o: t.outId, i: t.inId })), null, null);
    else row[k] = { ...row.hold, none: true };
    // rerank: the normal advice's own top 4 (so its value ahead stays), re-ordered by win chance in this matchup,
    // with the best captain for that matchup
    if (k === "advice") {
      const rated = ok.slice(0, 4).map((x) => { const tr = x.trades.map((t) => ({ o: t.outId, i: t.inId })); return { tr, r: E.rate(tr, { leagues }) }; }).filter((x) => x.r);
      rated.sort((a, b) => b.r.p - a.r.p);
      const best = rated[0];
      if (best) put("rerank", best.tr, best.r.captain && best.r.captain.c, best.r.captain && best.r.captain.v, { p: best.r.p });
      else row.rerank = { ...row.hold, none: true };
    }
  }
  row.ms = ms;
  return row;
}

async function runRound(browser, port, data, budget, ctxData) {
  const body = JSON.stringify(data);
  const work = async (w) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.clock.setFixedTime(ctxData.at);
    await ctx.route("**/supercoach_data.json*", (r) => r.fulfill({ status: 200, contentType: "application/json", body }));
    await ctx.route(/^https:\/\/(?!localhost)/, (r) => r.abort());
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.error(`  page error: ${e.message}`));
    await page.goto(`http://localhost:${port}/${QUERY ? `?${QUERY}` : ""}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.SCHOOPS && Object.keys(window.SCHOOPS.getState().computedById || {}).length > 100 && window.SchoopsAdvisor && window.SchoopsEdge && window.SchoopsLive, null, { timeout: 90000 });
    const rows = [];
    for (let i = w; i < PAIRS; i += WORKERS) {
      const r = await page.evaluate(match, { job: { i }, budget, act: ctxData.act, later: ctxData.later, day1: ctxData.day1, round: ctxData.round });
      if (r) rows.push(r);
    }
    await ctx.close();
    return rows;
  };
  return (await Promise.all(Array.from({ length: WORKERS }, (_, w) => work(w)))).flat();
}

// ---------- report ----------
function clus(items) { // mean of d, 95% range clustered by round (c)
  const by = new Map();
  items.forEach((x) => { if (!by.has(x.c)) by.set(x.c, []); by.get(x.c).push(x.d); });
  const n = items.length, m = n ? items.reduce((t, x) => t + x.d, 0) / n : 0, G = by.size;
  const resid = [...by.values()].map((a) => a.reduce((t, v) => t + (v - m), 0));
  const se = G > 1 && n ? Math.sqrt(resid.reduce((t, v) => t + v * v, 0) * G / (G - 1)) / n : 0;
  return { n, m, ci: 1.96 * se, t: se > 0 ? m / se : 0 };
}
function report(rows) {
  const f = (x, d = 1) => (x === null || x === undefined || Number.isNaN(x) ? "–" : x.toFixed(d));
  const out = [`# Beat my opponent: past-season exam`, "", `${rows.length} matchups on ${new Set(rows.map((r) => r.c)).size} past rounds (${SEASONS.join(", ")}), after each round's first night. Side A follows each strategy; side B keeps its team.`, "",
    "| strategy | won | avg score | trade made | illegal | next 2 rounds (goal pts, trades only) |", "|---|---|---|---|---|---|"];
  for (const k of STRATS) {
    const xs = rows.map((r) => r[k]).filter(Boolean);
    const made = xs.filter((x) => x.t && x.t.length);
    out.push(`| ${k} | ${f(100 * mean(xs.map((x) => x.w)))}% | ${f(mean(xs.map((x) => x.s)))} | ${f(100 * made.length / Math.max(1, xs.length), 0)}% | ${xs.filter((x) => x.legal === false).length} | ${f(mean(made.map((x) => x.ah).filter((v) => typeof v === "number")))} |`);
  }
  out.push("", "Paired differences (A's result with strategy X minus with strategy Y, same matchup), 95% range clustered by round:", "", "| | wins (pts of 100) | ± | t | score | ± | next 2 rds | ± |", "|---|---|---|---|---|---|---|---|");
  for (const [a, b] of [["edge", "hold"], ["edge", "points"], ["edge", "advice"], ["rerank", "advice"], ["rerank", "edge"], ["cap", "hold"], ["points", "hold"], ["advice", "hold"]]) {
    const ok = rows.filter((r) => r[a] && r[b]);
    const w = clus(ok.map((r) => ({ c: r.c, d: 100 * (r[a].w - r[b].w) })));
    const s = clus(ok.map((r) => ({ c: r.c, d: r[a].s - r[b].s })));
    const h = clus(ok.filter((r) => typeof r[a].ah === "number" && typeof r[b].ah === "number").map((r) => ({ c: r.c, d: r[a].ah - r[b].ah })));
    out.push(`| ${a} vs ${b} | ${f(w.m)} | ${f(w.ci)} | ${f(w.t, 2)} | ${f(s.m)} | ${f(s.ci)} | ${f(h.m)} | ${f(h.ci)} |`);
  }
  // Honesty of the win chance edge.js shows (after its trade)
  const bins = Array.from({ length: 10 }, () => ({ n: 0, said: 0, won: 0 }));
  rows.forEach((r) => { const x = r.edge; if (!x || typeof x.p !== "number") return; const b = bins[Math.min(9, Math.floor(x.p * 10))]; b.n++; b.said += x.p; b.won += x.w; });
  out.push("", "Win chance shown (edge) vs how often it really won:", "", "| band | n | said | won |", "|---|---|---|---|",
    ...bins.map((b, k) => b.n ? `| ${k * 10}-${k * 10 + 10}% | ${b.n} | ${f(100 * b.said / b.n)}% | ${f(100 * b.won / b.n)}% |` : null).filter(Boolean));
  out.push("", `Speed: edge advice took ${f(mean(rows.map((r) => r.ms)), 0)} ms a matchup on average.`);
  return out.join("\n");
}

// ---------- run ----------
const all = [];
let server = null, browser = null, port = 0;
try {
  for (const season of SEASONS) {
    const R = loadSeason(season);
    for (const r of roundList(R)) {
      const f = fileFor(season, r);
      if (existsSync(f) && !flag("fresh")) { all.push(...JSON.parse(readFileSync(f, "utf8")).rows); continue; }
      if (flag("report")) continue;
      if (!browser) {
        port = 8980 + Math.floor(Math.random() * 15);
        server = await startServer(port, ROOT);
        browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
      }
      const t1 = Date.now();
      const night = firstNight(R[r]);
      const data = buildData(season, R, r, { cacheDir: join(ROOT, ".private", "lab", "history", "proj_cache") });
      const rows = await runRound(browser, port, data, squadBudget(R, r, loadSeason), {
        at: night.at, day1: night.day1, act: results(R[r]), later: [results(R[r + 1]), results(R[r + 2])], round: `${season}:${r}` });
      rows.forEach((x) => { x.c = `${season} R${r}`; });
      writeFileSync(f, JSON.stringify({ season, round: r, locked: night.teams, rows }));
      all.push(...rows);
      console.log(`  ${season} R${r}: ${rows.length} matchups, ${night.teams.length} teams locked, ${Math.round((Date.now() - t1) / 1000)} s`);
    }
  }
} finally {
  if (browser) await browser.close();
  if (server) server.close();
}
const md = report(all);
const rep = join(OUT, `edge_report${TAG ? `_${TAG}` : ""}.md`);
writeFileSync(rep, md + "\n");
console.log(md);
console.log(`\nReport: ${rep}`);
process.exit(0);
