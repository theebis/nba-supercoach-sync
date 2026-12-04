// Past-season lab helpers (code public, data private: $SCHOOPS_HISTORY_DIR, default .private/lab/multi_season).
// Loads the rebuilt seasons (seasons/<season>/round_N.json, from scripts/history/build_season.py). Projections for past
// rounds come from the REAL projection_model.py (round_data.mjs -> scripts/project_round.py --history-dir, walk-forward),
// so there is no second copy of the model to drift.
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "..", "..");
export const MS = process.env.SCHOOPS_HISTORY_DIR ? resolve(process.env.SCHOOPS_HISTORY_DIR) : resolve(ROOT, ".private", "lab", "multi_season");

// ---------- seasons ----------
export const SEASON_DIRS = { "2024-25": "2024-25", "2025-26": "2025-26", "2026-27": "2026-27_realr1" };
export function loadSeason(season) {
  const dir = resolve(MS, "seasons", SEASON_DIRS[season] || season);
  const rounds = {};
  for (let r = 1; r <= 23; r++) {
    const f = resolve(dir, `round_${r}.json`);
    if (!existsSync(f)) continue;
    const d = JSON.parse(readFileSync(f, "utf8"));
    d.byId = new Map(d.players.map((p) => [p.id, p]));
    rounds[r] = d;
  }
  return rounds;
}
export const roundNums = (rounds) => Object.keys(rounds).map(Number).sort((a, b) => a - b);

// Seeded random (same LCG the site uses)
export function rng(seedStr) {
  let seed = 7;
  for (const ch of String(seedStr)) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647;
  if (!seed) seed = 1;
  return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
}
export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
