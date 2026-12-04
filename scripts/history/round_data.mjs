// A past round's data file as the live site would have had it before lockout (shared by advisor_history.mjs and
// planner_history.mjs): the rebuilt round (build_season.py), projections from the REAL projection_model.py run
// walk-forward (scripts/project_round.py --history-dir; cached per round + model version), injury news at lockout
// (injury_rounds.py) and a popularity proxy for ownership (no real ownership for past seasons).
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { ROOT, MS, SEASON_DIRS } from "./lib_history.mjs";

const PY = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");

function projected(season, r, base, modelRoot, cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  const h = createHash("sha1");
  h.update(readFileSync(join(modelRoot, "projection_model.py"))); h.update(readFileSync(join(ROOT, "scripts", "project_round.py")));
  h.update(JSON.stringify(base));
  const f = join(cacheDir, `${season}_r${r}_${h.digest("hex").slice(0, 12)}.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  const out = execFileSync(PY, [join(ROOT, "scripts", "project_round.py"), String(r), base._roundEnd, "--walk-forward",
    "--history-dir", resolve(MS, "seasons", SEASON_DIRS[season] || season), "--model-root", modelRoot],
  { input: JSON.stringify(base), maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "ignore"] });
  writeFileSync(f, out);
  return JSON.parse(out.toString("utf8"));
}

// R = loadSeason(season); opts: { modelRoot, injuries (default true), cacheDir }
// props: blend bookmakers' player props into this round's projection for games whose lines existed at lockout
// (the round's first two days; props_rounds.py), PROPS_W x props + (1 - PROPS_W) x our points a game (PROPS_W chosen on
// 2024-25 in props_research.py: +0.13 to +0.24 points a game better in every season)
export const PROPS_W = 0.45;
export function buildData(season, R, r, { modelRoot = ROOT, injuries = true, cacheDir, props = false } = {}) {
  const d = R[r];
  const fx = (k) => (R[k] ? R[k].fixtures.map((g) => ({ t: g.utc, home: g.home, away: g.away })) : []);
  const fixtures = {};
  // like the live data: fixtures and games per team for this round + the next 5
  const ahead = [0, 1, 2, 3, 4, 5].map((k) => r + k).filter((k) => R[k]);
  ahead.forEach((k) => { fixtures[String(k)] = fx(k); });
  const team_schedule = {};
  Object.keys(d.team_game_dates || d.team_schedule).forEach((t) => {
    team_schedule[t] = Object.fromEntries(ahead.map((k) => [String(k), ((R[k].team_game_dates || {})[t] || []).length]));
  });
  const first = Math.min(...d.fixtures.map((g) => Date.parse(g.utc)));
  const injFile = resolve(MS, "seasons", SEASON_DIRS[season] || season, `injuries_r${r}.json`);
  const inj = injuries && existsSync(injFile) ? JSON.parse(readFileSync(injFile, "utf8")).players : {};
  const base = {
    round: r, magicNumber: 712000, lastUpdated: new Date(first - 3600e3).toISOString(),
    injurySource: injuries ? "official NBA reports (past-season lab)" : "none (past-season lab)",
    team_schedule, fixtures, availableRounds: [r], _roundEnd: d.last_game, _today: d.first_game,
    players: d.players.filter((p) => p.price > 0).map((p) => {
      const last5 = (p.trend || []).slice(-5).filter((t) => t[2] > 0);
      return {
        id: p.id, name: p.name, team: p.team, pos: p.pos, price: p.price,
        r_minus_1: p.r_minus_1 || 0, r_minus_2: p.r_minus_2 || 0, r_minus_1_games: p.r_minus_1_games || 0, r_minus_2_games: p.r_minus_2_games || 0,
        proj: 0, games: p.games || 0, next_round_games: p.next_round_games ?? null, round_after_games: p.round_after_games ?? null,
        avg5: last5.length ? Math.round(last5.reduce((t, x) => t + x[1], 0) / last5.length * 10) / 10 : null,
        trend: p.trend || [], owned: 0, _game_days: (d.team_game_dates || {})[p.team] || null,
        ...(inj[String(p.id)] || {})
      };
    })
  };
  const data = projected(season, r, base, modelRoot, cacheDir || resolve(ROOT, ".private", "lab", "history", "proj_cache"));
  delete data._roundEnd; delete data._today;
  if (props) {
    const pf = resolve(MS, "seasons", SEASON_DIRS[season] || season, `props_r${r}.json`);
    const pp = existsSync(pf) ? JSON.parse(readFileSync(pf, "utf8")).players : {};
    data.players.forEach((p) => {
      const games = pp[String(p.id)];
      if (!games || !(p.exp_ppg > 0) || !(p.games > 0)) return;
      const chance = Math.min(1, (p.exp_games || 0) / p.games); // his chance of playing a game, as the model has it
      const delta = games.reduce((t, [, est]) => t + (PROPS_W * est + (1 - PROPS_W) * p.exp_ppg - p.exp_ppg) * chance, 0);
      for (const k of ["proj_v2", "proj_lo", "proj_hi"]) if (typeof p[k] === "number") p[k] = Math.max(0, Math.round(p[k] + delta));
    });
  }
  // proj = SuperCoach's projection on the live site (the "inactive" rule reads it); here our own, like the replays
  data.players.forEach((p) => { p.proj = p.proj_v2 || 0; });
  // Ownership: learned from the REAL 2026-27 ownership (scripts/history/ownership_model.py -> owned_r{N}.json; on rounds
  // it never saw, test squads drawn from it share 63% of real pick odds vs 47% for the old guess). Fallback: the old
  // guess (top projections + points per dollar), e.g. before ownership_model.py has been run.
  const ownFile = resolve(MS, "seasons", SEASON_DIRS[season] || season, `owned_r${r}.json`);
  const learned = existsSync(ownFile) ? JSON.parse(readFileSync(ownFile, "utf8")).owned : null;
  if (learned) {
    data.players.forEach((p) => { p.owned = learned[String(p.id)] ?? 0.05; });
  } else {
    const act = data.players.filter((p) => p.proj_v2 > 0);
    const rp = new Map(act.slice().sort((a, b) => b.proj_v2 - a.proj_v2).map((p, i) => [p.id, i]));
    const rv = new Map(act.filter((p) => p.proj_v2 > 15).sort((a, b) => b.proj_v2 / b.price - a.proj_v2 / a.price).map((p, i) => [p.id, i]));
    data.players.forEach((p) => { p.owned = Math.round((0.1 + 25 * Math.exp(-(rp.get(p.id) ?? 999) / 30) + 15 * Math.exp(-(rv.get(p.id) ?? 999) / 25)) * 100) / 100; });
  }
  return data;
}

// Real results of a round: points, games played, price change caused by that round
export const results = (d) => Object.fromEntries(d.players.map((p) => [String(p.id), { pts: Number(p.actual_points) || 0, games: Number(p.games_played) || 0, cash: (p.price_after ?? p.price) - p.price }]));

// Squad budget for a past round: the 2026-27 starting budget scaled by how pricey the league's top 250 is that season,
// growing a little through the season (team values rise)
let r1Top;
export function squadBudget(R, r, loadSeason) {
  if (r1Top === undefined) {
    const R27 = loadSeason("2026-27");
    r1Top = R27[1] ? R27[1].players.map((p) => p.price).sort((a, b) => b - a).slice(0, 250).reduce((t, x) => t + x, 0) : null;
  }
  const top = R[r].players.map((p) => p.price).sort((a, b) => b - a).slice(0, 250).reduce((t, x) => t + x, 0);
  return 164961000 * (r1Top ? top / r1Top : 1) * (1 + 0.1 * Math.min(1, r / 20));
}
