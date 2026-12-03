// Mid-season exact-pricing watch for the Trade Advisor (Wave 3).
// Starting from Round 10 (when season history is deep enough that exact SuperCoach pricing may overtake the
// legacy formula in the Trade Advisor), this script runs a fast --scale 0.25 pass of `advisor_lab.mjs` with
// `?advprice=exact` on each newly finished round >= MIN_ROUND, pairs it against the regular lab run on the
// exact same squads, and writes `exact_pricing_watch.json` for `scripts/health_checks.py` to report.
//
// Usage:
//   node scripts/exact_pricing_watch.mjs [--out DIR] [--min-round 10] [--scale 0.25] [--dry-run]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { clusteredMean } from "./lib/lab_stats.mjs";
import { liveRound, ROOT } from "./lib/replay_round.mjs";

const CASH_PER_POINT = 50000;
const goalValue = (goal, pts, cash) => (goal === "points" ? pts : goal === "cash" ? cash / CASH_PER_POINT : pts + cash / CASH_PER_POINT);

function valueOf(row) {
  if (!row || row.none) return 0;
  const three = row.h === 3 && typeof row.g3 === "number";
  const pts = three ? row.g3 : row.g1;
  const cash = three ? row.c3 : row.c1;
  return goalValue(row.goal, pts, cash);
}

/**
 * Pair an exact-pricing lab run against a baseline (legacy) lab run on identical squads & questions.
 * Returns { goal_delta, se, balanced_delta, cash_delta, points_delta, squads, questions, rounds3, passed_positive }.
 */
export function compareRuns(exactData, baseData) {
  if (!exactData || !baseData || !Array.isArray(exactData.rows) || !Array.isArray(baseData.rows)) return null;
  const sqMap = (R) => new Map((R.squads || []).map((s) => [`${s.arch}:${s.i}`, (s.ids || []).join(",")]));
  const sb = sqMap(baseData);
  const sc = sqMap(exactData);
  const baseRows = new Map(baseData.rows.map((r) => [`${r.a}:${r.i}:${r.n}:${r.goal}:${r.h}`, r]));
  const items = [];
  for (const r of exactData.rows) {
    const sk = `${r.a}:${r.i}`;
    if (!sb.has(sk) || sb.get(sk) !== sc.get(sk)) continue;
    const b = baseRows.get(`${sk}:${r.n}:${r.goal}:${r.h}`);
    if (!b) continue;
    items.push({ c: sk, d: valueOf(r) - valueOf(b), goal: r.goal });
  }
  if (!items.length) return null;
  const all = clusteredMean(items);
  const bal = clusteredMean(items.filter((x) => x.goal === "balanced"));
  const cash = clusteredMean(items.filter((x) => x.goal === "cash"));
  const pts = clusteredMean(items.filter((x) => x.goal === "points"));
  const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
  const goalDelta = round2(all.mean);
  const balDelta = round2(bal.mean);
  const cashDelta = round2(cash.mean);
  const ptsDelta = round2(pts.mean);
  return {
    goal_delta: goalDelta,
    se: round2(all.se),
    balanced_delta: balDelta,
    cash_delta: cashDelta,
    points_delta: ptsDelta,
    squads: all.clusters,
    questions: all.n,
    rounds3: !!(exactData.rounds3 && baseData.rounds3),
    passed_positive: goalDelta > 0 && balDelta > 0
  };
}

function main() {
  const argv = process.argv.slice(2);
  const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
  const flag = (name) => argv.includes(`--${name}`);
  const outDir = resolve(opt("out", process.env.SCHOOPS_LAB_OUT || resolve(ROOT, ".private", "lab")));
  const minRound = Number(opt("min-round", 10));
  const scale = Number(opt("scale", 0.25));
  const dryRun = flag("dry-run");
  const quiet = !!process.env.SCHOOPS_QUIET;

  mkdirSync(outDir, { recursive: true });
  const live = liveRound();
  const candidates = [];
  for (let r = minRound; r < live; r++) {
    if (existsSync(join(outDir, `lab_r${r}.json`))) candidates.push(r);
  }
  if (!candidates.length) {
    if (!quiet) console.log(`Exact pricing watch: no finished lab rounds >= ${minRound} yet (live round ${live}).`);
    return;
  }

  const readJson = (p) => {
    if (!existsSync(p)) return null;
    try { return JSON.parse(readFileSync(p, "utf8")); } catch (err) { return null; }
  };
  const watchPath = join(outDir, "exact_pricing_watch.json");
  const existing = readJson(watchPath) || { min_round: minRound, rounds: {} };
  const roundsOut = { ...(existing.rounds || {}) };

  for (const r of candidates) {
    try {
      const base = readJson(join(outDir, `lab_r${r}.json`));
      if (!base) continue;
      const exactFile = join(outDir, `lab_r${r}_exact_watch.json`);
      let exact = readJson(exactFile);
      const needRun = !exact || (base.rounds3 && !exact.rounds3);
      if (needRun && !dryRun) {
        if (!quiet) console.log(`Exact pricing watch: running Round ${r} (--scale ${scale}, advprice=exact)...`);
        execFileSync(
          process.execPath,
          [join(ROOT, "scripts", "advisor_lab.mjs"), String(r), "--scale", String(scale), "--query", "advprice=exact", "--tag", "exact_watch", "--out", outDir],
          { cwd: ROOT, stdio: quiet ? "ignore" : "inherit", env: process.env }
        );
        exact = readJson(exactFile);
      }
      const cmp = compareRuns(exact, base);
      if (cmp) roundsOut[String(r)] = cmp;
    } catch (err) {
      console.error(quiet ? `Exact pricing watch: Round ${r} failed` : `Exact pricing watch: Round ${r} failed (${err && err.message ? err.message : "error"})`);
    }
  }

  if (Object.keys(roundsOut).length) {
    const payload = { updated: new Date().toISOString(), min_round: minRound, scale, rounds: roundsOut };
    writeFileSync(watchPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
    if (!quiet) console.log(`Exact pricing watch updated: ${watchPath} (${Object.keys(roundsOut).length} round(s))`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (err) {
    console.error(process.env.SCHOOPS_QUIET ? "Exact pricing watch failed" : err);
    process.exitCode = 1;
  }
}
