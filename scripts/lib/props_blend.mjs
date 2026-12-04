// Blend bookmakers' player props into this round's projection, for the games whose lines existed at lockout (the
// round's first two days). Per such game: PROPS_W x props + (1 - PROPS_W) x our points a game, at his chance of playing.
// PROPS_W chosen on 2024-25 (scripts/history/props_research.py: +0.13 to +0.24 points a game better in every season).
// Used by the past-season exam (scripts/history/round_data.mjs) and the real-round lab (replay_round.mjs, SCHOOPS_PROPS=1).
export const PROPS_W = 0.45;

// players: data rows (mutated); pp: { [player id]: [[date, props SC estimate], ...] }. Returns how many changed.
export function blendProps(players, pp, w = PROPS_W) {
  let n = 0;
  players.forEach((p) => {
    const games = pp[String(p.id)];
    if (!games || !(p.exp_ppg > 0) || !(p.games > 0)) return;
    const chance = Math.min(1, (p.exp_games || 0) / p.games); // his chance of playing a game, as the model has it
    const delta = games.reduce((t, [, est]) => t + (w * est + (1 - w) * p.exp_ppg - p.exp_ppg) * chance, 0);
    for (const k of ["proj_v2", "proj_lo", "proj_hi"]) if (typeof p[k] === "number") p[k] = Math.max(0, Math.round(p[k] + delta));
    n++;
  });
  return n;
}
