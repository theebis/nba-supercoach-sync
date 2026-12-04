// Shared by scripts/advisor_backtest.mjs and scripts/advisor_lab.mjs: the data a past round's Trade Advisor saw
// (the last sync saved before lockout, from git history, or a reconstruction for rounds before the history starts)
// and what really happened afterwards (scores, games, price changes; the next two rounds when they're final).
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { blendProps } from "./props_blend.mjs";

export const ROOT = resolve(import.meta.dirname, "..", "..");
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
// Windows has "python" (python3 there is a Store alias that only prints an error); Linux CI has python3. $PYTHON wins.
export const PYTHON = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");

export function liveRound() {
  return Number(JSON.parse(readFileSync(resolve(ROOT, "supercoach_data.json"), "utf8")).round);
}

const cashOfRow = (p) => ((p.price_after !== undefined && p.price_after !== null) ? Number(p.price_after) - Number(p.price) : (Number(p.actual_price_change) || 0));

// Real results of a round, by player id: { pts, games, cash }
export function roundResults(round) {
  const f = resolve(ROOT, "history", `round_${round}.json`);
  if (!existsSync(f)) return null;
  const m = {};
  JSON.parse(readFileSync(f, "utf8")).players.forEach((p) => {
    m[String(p.id)] = { pts: Number(p.actual_points) || 0, games: Number(p.games_played) || 0, cash: cashOfRow(p) };
  });
  return m;
}

export function loadReplay(round) {
  const live = JSON.parse(readFileSync(resolve(ROOT, "supercoach_data.json"), "utf8"));
  const histFile = resolve(ROOT, "history", `round_${round}.json`);
  if (!existsSync(histFile)) throw new Error(`No history/round_${round}.json yet`);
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
  let pre = null, preSha = null;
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
  if (!pre) throw new Error(`No data saved before Round ${round} locked`);
  // Injury news: SCHOOPS only saved ESPN's injury report from 25 Nov (Round 7 is the first round with it at lockout).
  // Earlier rounds get it rebuilt from what was public then: players missing from their team's latest games before
  // lockout (scripts/injury_proxy.py, box scores only, nothing after lockout). Tested on Rounds 2-6: projections
  // 14.6 -> 14.2 pts mean miss, flagged players 19 -> 15 (1 Dec 2026). SCHOOPS_INJURY_PROXY=0 turns it off.
  let injuries = "ESPN injury report as saved before lockout";
  if (!pre.players.some((p) => p.injury_status) && process.env.SCHOOPS_INJURY_PROXY !== "0") {
    const fl = JSON.parse(execFileSync(PYTHON, [resolve(ROOT, "scripts", "injury_proxy.py"), String(round), new Date(lockMs).toISOString()],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
    let n = 0;
    pre.players.forEach((p) => {
      const f = fl[String(p.id)];
      if (!f) return;
      p.injury_status = f.status; p.injury_detail = f.detail; p.injury = f.status; n++;
    });
    injuries = `rebuilt from box scores before lockout (${n} players flagged)`;
  }
  // Data saved before 25 Nov has only SuperCoach's projections. Recreate what the SCHOOPS model would have said
  // (form from earlier rounds only), so the replay tests today's advisor, as you'd use it now.
  let projection = "SCHOOPS model (as saved before lockout)";
  if (!pre.players.some((p) => p.proj_v2 !== undefined && p.proj_v2 !== null)) {
    // Round end = its last fixture (Sydney date); Round 7 runs two weeks around the NBA Cup break
    const lastTip = Math.max(...(((pre.fixtures || actual.fixtures || {})[String(round)] || []).map((g) => Date.parse(g.t)).filter((x) => !Number.isNaN(x))));
    const endSyd = new Date((Number.isFinite(lastTip) ? lastTip : lockMs + 6 * 864e5) + 11 * 3600e3).toISOString().slice(0, 10);
    // Walk-forward (default; SCHOOPS_WALK_FORWARD=0 turns it off): the model's settings are fitted only on rounds
    // before this one, so nothing from the round being replayed leaks in. SCHOOPS_MODEL_ROOT = another checkout's
    // projection_model.py (the lab's --code-model baseline replays the old model the same honest way).
    const walk = process.env.SCHOOPS_WALK_FORWARD !== "0";
    const modelRoot = process.env.SCHOOPS_MODEL_ROOT || "";
    const args = [resolve(ROOT, "scripts", "project_round.py"), String(round), endSyd].concat(reconstructed ? ["--sc-pre-only"] : [])
      .concat(walk ? ["--walk-forward"] : []).concat(modelRoot ? ["--model-root", modelRoot] : []);
    pre = JSON.parse(execFileSync(PYTHON, args,
      { cwd: ROOT, input: JSON.stringify(pre), encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "inherit"] }));
    projection = (reconstructed ? "SCHOOPS model, recreated on a RECONSTRUCTED pre-round file (no injury news)" : "SCHOOPS model, recreated (the data then only had SuperCoach's projections)")
      + (walk ? ", settings fitted on earlier rounds only (walk-forward)" : ", today's settings") + (modelRoot ? `, model code from ${modelRoot}` : "");
  }

  // Player props (live since 4 Dec 2026, props_live.py: saved as p.props_adj, already inside proj_v2/lo/hi).
  // Lab switch SCHOOPS_PROPS: "0" = take them out again (the weekly "props vs no props" watch); "1" = blend them into
  // data saved before props went live (scripts/history/props_real.py -> props_real/props_r{N}.json); unset = as saved.
  const saved = pre.players.filter((p) => typeof p.props_adj === "number" && p.props_adj !== 0);
  if (process.env.SCHOOPS_PROPS === "0") {
    saved.forEach((p) => {
      for (const k of ["proj_v2", "proj_lo", "proj_hi"]) if (typeof p[k] === "number") p[k] = Math.max(0, Math.round(p[k] - p.props_adj));
      delete p.props_adj; delete p.props;
    });
    projection += saved.length ? `, player props taken out (${saved.length} players)` : ", no player props in the saved data";
  } else if (saved.length) {
    projection += `, player props as saved (${saved.length} players)`;
  } else if (process.env.SCHOOPS_PROPS === "1") {
    const pf = resolve(process.env.SCHOOPS_HISTORY_DIR || resolve(ROOT, ".private", "lab", "multi_season"), "props_real", `props_r${round}.json`);
    if (!existsSync(pf)) throw new Error(`SCHOOPS_PROPS=1 but no ${pf} (run scripts/history/props_real.py)`);
    const n = blendProps(pre.players, JSON.parse(readFileSync(pf, "utf8")).players);
    projection += `, player props blended in (${n} players)`;
  }

  const act = {};
  actual.players.forEach((p) => {
    act[String(p.id)] = { pts: Number(p.actual_points) || 0, games: Number(p.games_played) || 0, cash: cashOfRow(p) };
  });

  // The next two rounds' real results, when both are final: 3-round advice is then judged over all 3 rounds.
  const later = [];
  for (const r of [round + 1, round + 2]) {
    if (r >= Number(live.round)) break;
    const m = roundResults(r);
    if (!m) break;
    later.push(m);
  }
  // Final once the round is over and the real price changes are in
  const final = !provisional && actual.players.filter((p) => p.price_after !== undefined && p.price_after !== null).length > actual.players.length / 2;
  return { round, live, actual, pre, preSha, lockMs, reconstructed, projection, injuries, provisional, final, act, later };
}
