// Live in-game check from a real night, replayed: screenshots of Live + My Squad as they looked mid-game.
// ESPN's real scoreboard + play-by-play for one US date are cut at a chosen moment (each play has its wall-clock
// time): games not yet tipped off show as upcoming, games in progress show the score, quarter and clock of the
// last play before that moment, and their box scores are rebuilt from those plays (points, shots, rebounds,
// assists, steals, blocks, turnovers, fouls). Minutes are the final minutes scaled by how much of the game had
// been played (play-by-play has no minutes). Who's on court = the starters, then every substitution up to then.
// The page's clock is frozen at the same moment, so tip-off locks and "heading for" match.
//   node scripts/check-live-replay.mjs                       -> Wed 2 Dec AEDT night (US 1 Dec) at 02:35 UTC
//   SCHOOPS_REPLAY_DAY=20261201 SCHOOPS_REPLAY_AT=2026-12-02T02:35:00Z node scripts/check-live-replay.mjs
// Needs ESPN to be reachable (this PC; GitHub Actions). Screenshots: .checks/live-replay*@<size>.png
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { startServer } from "./serve.mjs";
import { cspSafeWaits } from "./lib/csp_wait.mjs";

const OUT = resolve(import.meta.dirname, "..", ".checks");
const PORT = 8797;
const BASE = `http://localhost:${PORT}/`;
const DAY = process.env.SCHOOPS_REPLAY_DAY || "20261201";
const AT = Date.parse(process.env.SCHOOPS_REPLAY_AT || "2026-12-02T02:35:00Z");
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
// A squad from that night's games, incl. long names (owner, 2 Dec: long names must not squeeze the THIS GAME pills)
const SQUAD = ["Karl-Anthony Towns", "Jalen Brunson", "Mikal Bridges", "Josh Giddey", "Coby White", "Alperen Sengun", "Amen Thompson",
  "Kevin Durant", "Scottie Barnes", "Bam Adebayo", "Jalen Johnson", "Devin Booker", "Kawhi Leonard", "Lauri Markkanen", "Stephen Curry",
  "Tyler Herro", "Immanuel Quickley", "Nickeil Alexander-Walker"];

const getJson = async (url) => {
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
};
const ord = (n) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : n === 4 ? "4th" : `OT${n - 4 > 1 ? n - 4 : ""}`);
const mins = (clock) => { const [m, s] = String(clock || "0:0").split(":").map(Number); return (m || 0) + (s || 0) / 60; };

// ---------- cutting a game at AT ----------
function cutGame(summary) {
  const plays = (summary.plays || []).filter((p) => p.wallclock);
  const before = plays.filter((p) => Date.parse(p.wallclock) <= AT);
  if (!before.length) return { state: "pre" };
  if (before.length === plays.length) return { state: "post" };
  const last = before[before.length - 1];
  const period = last.period.number, clock = last.clock.displayValue;
  const endOf = /end period|end of/i.test(`${last.type && last.type.text} ${last.text}`);
  const detail = endOf ? (period === 2 ? "Halftime" : `End of ${ord(period)} Quarter`) : `${clock} - ${ord(period)} Qtr`;
  const elapsed = Math.min(48, (Math.min(period, 4) - 1) * 12 + (12 - mins(clock)));
  return { state: "in", plays: before, period, clock, detail, home: last.homeScore, away: last.awayScore, frac: elapsed / 48 };
}

function rebuildBox(summary, cut) {
  const stat = {};
  const S = (id) => (stat[id] = stat[id] || { PTS: 0, FGM: 0, FGA: 0, TPM: 0, TPA: 0, FTM: 0, FTA: 0, OREB: 0, DREB: 0, AST: 0, TO: 0, STL: 0, BLK: 0, PF: 0 });
  const seen = new Set();
  const onCourt = {};
  const teamOf = {};
  for (const team of summary.boxscore.players) {
    const tid = String(team.team.id);
    onCourt[tid] = new Set();
    for (const a of team.statistics[0].athletes) {
      teamOf[String(a.athlete.id)] = tid;
      if (a.starter) { onCourt[tid].add(String(a.athlete.id)); seen.add(String(a.athlete.id)); }
    }
  }
  for (const p of cut.plays) {
    const t = String((p.type && p.type.text) || "").toLowerCase();
    const ids = (p.participants || []).map((x) => String((x.athlete && x.athlete.id) || ""));
    const low = String(p.text || "").toLowerCase();
    if (t === "substitution" && ids[0] && ids[1]) {
      const tid = teamOf[ids[0]] || teamOf[ids[1]];
      if (tid) { onCourt[tid].delete(ids[1]); onCourt[tid].add(ids[0]); }
      seen.add(ids[0]);
      continue;
    }
    ids.filter(Boolean).forEach((id) => seen.add(id));
    if (p.shootingPlay && ids[0]) {
      const s = S(ids[0]);
      if (t.startsWith("free throw")) { s.FTA++; if (p.scoringPlay) { s.FTM++; s.PTS += Number(p.scoreValue) || 1; } }
      else if (!t.includes("heave")) {
        const three = Number(p.pointsAttempted) === 3 || /three point/.test(low);
        s.FGA++; if (three) s.TPA++;
        if (p.scoringPlay) { s.FGM++; if (three) s.TPM++; s.PTS += Number(p.scoreValue) || 2; if (ids[1]) S(ids[1]).AST++; }
        else if (ids[1] && low.includes("block")) S(ids[1]).BLK++;
      }
    } else if (t.includes("rebound") && ids[0]) {
      if (t.includes("offensive")) S(ids[0]).OREB++; else S(ids[0]).DREB++;
    } else if ((t.includes("turnover") || t.includes("traveling") || String(p.shortDescription || "").toLowerCase() === "turnover") && ids[0]) {
      S(ids[0]).TO++; if (ids[1] && low.includes("steal")) S(ids[1]).STL++;
    } else if (t.includes("foul") && ids[0]) S(ids[0]).PF++;
  }
  for (const team of summary.boxscore.players) {
    const grp = team.statistics[0];
    const labels = grp.labels;
    for (const a of grp.athletes) {
      const id = String(a.athlete.id);
      const finalMin = Number(a.stats && a.stats[labels.indexOf("MIN")]) || 0;
      if (a.didNotPlay) continue; // a real DNP (injury, rest...) was known before the game
      if (!seen.has(id)) { a.stats = []; a.didNotPlay = true; a.reason = ""; a.active = false; continue; }
      const s = S(id);
      const v = { MIN: Math.max(1, Math.round(finalMin * cut.frac)), PTS: s.PTS, FG: `${s.FGM}-${s.FGA}`, "3PT": `${s.TPM}-${s.TPA}`, FT: `${s.FTM}-${s.FTA}`,
        REB: s.OREB + s.DREB, AST: s.AST, TO: s.TO, STL: s.STL, BLK: s.BLK, OREB: s.OREB, DREB: s.DREB, PF: s.PF, "+/-": 0 };
      a.stats = labels.map((l) => String(v[l] ?? 0));
      a.active = onCourt[String(team.team.id)].has(id);
    }
  }
  summary.plays = cut.plays;
  return summary;
}

// ---------- load and cut the night ----------
const board = await getJson(`${ESPN}/scoreboard?dates=${DAY}`);
const cuts = {}, summaries = {};
for (const ev of board.events) {
  const sum = await getJson(`${ESPN}/summary?event=${ev.id}`);
  const cut = cutGame(sum);
  cuts[ev.id] = cut;
  if (cut.state === "in") summaries[ev.id] = rebuildBox(sum, cut);
  const comp = ev.competitions[0];
  const names = comp.competitors.map((c) => c.team.abbreviation).join(" v ");
  if (cut.state === "pre") {
    const st = { type: { id: "1", name: "STATUS_SCHEDULED", state: "pre", completed: false, description: "Scheduled", detail: "Scheduled", shortDetail: "Scheduled" }, period: 0, displayClock: "0:00", clock: 0 };
    comp.status = st; ev.status = st;
    comp.competitors.forEach((c) => { c.score = "0"; });
  } else if (cut.state === "in") {
    const st = { type: { id: "2", name: "STATUS_IN_PROGRESS", state: "in", completed: false, description: "In Progress", detail: cut.detail, shortDetail: cut.detail },
      period: cut.period, displayClock: cut.clock, clock: mins(cut.clock) * 60 };
    comp.status = st; ev.status = st;
    comp.competitors.forEach((c) => { c.score = String(c.homeAway === "home" ? cut.home : cut.away); });
  }
  console.log(`${names}: ${cut.state}${cut.state === "in" ? ` ${cut.detail} ${cut.away}-${cut.home}` : ""}`);
}
if (!Object.keys(summaries).length) throw new Error("No game was in progress at that moment: pick another SCHOOPS_REPLAY_AT");

// ---------- browse it ----------
const server = await startServer(PORT);
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
const problems = [];
const VPS = {
  desktop: { width: 1440, height: 900 },
  xwide: { width: 2560, height: 1300 },
  phone: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};
try {
  for (const [vpName, vp] of Object.entries(VPS)) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, ...vp,
      userAgent: vp.isMobile ? "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" : UA });
    await ctx.clock.setFixedTime(AT);
    await ctx.route(/site\.api\.espn\.com\/apis\/site\/v2\/sports\/basketball\/nba\/(scoreboard|summary)/, async (route) => {
      const url = route.request().url();
      if (url.includes(`dates=${DAY}`)) return route.fulfill({ json: board });
      const m = /event=(\d+)/.exec(url);
      if (m && summaries[m[1]]) return route.fulfill({ json: summaries[m[1]] });
      return route.continue();
    });
    const page = cspSafeWaits(await ctx.newPage());
    page.on("pageerror", (e) => problems.push(`${vpName}: page error ${e.message}`));
    await page.goto(BASE, { waitUntil: "load" });
    await page.waitForFunction(() => window.SCHOOPS && Object.keys(window.SCHOOPS.getState().computedById || {}).length > 100, null, { timeout: 30000 });
    const got = await page.evaluate((names) => {
      const st = window.SCHOOPS.getState();
      const norm = (s) => String(s).toLowerCase().replace(/[^a-z]/g, "");
      const all = Object.values(st.computedById);
      const ids = names.map((n) => (all.find((p) => norm(p.name) === norm(n)) || {}).id).filter(Boolean).slice(0, 15);
      st.squadIds = {};
      ids.forEach((id) => { st.squadIds[id] = true; });
      const ps = ids.map((id) => st.computedById[id]);
      const sol = window.SCHOOPS_SOLVER.solveOptimalLineup(ps, {});
      st.court.slots = sol.slots; st.court.captainId = sol.captainId; st.court.viceCaptainId = sol.viceCaptainId; st.court.lockedBenchIds = {};
      window.SCHOOPS.savePrefs();
      window.SCHOOPS.render();
      return ids.length;
    }, SQUAD);
    if (got < 15) problems.push(`${vpName}: only ${got} of the replay squad found`);
    await page.waitForFunction(() => window.SchoopsLive && window.SchoopsLive.ready(), null, { timeout: 30000 });
    // Live page, on the game in progress that has the most of the squad (CHI v NYK on the default night)
    await page.evaluate(() => window.SCHOOPS.setActiveNav("live"));
    await page.waitForSelector(".lv-grid", { timeout: 30000 });
    const sel = page.locator(".lv-game", { hasText: "NYK" }).first();
    if (await sel.count()) { await sel.click(); await page.waitForTimeout(400); }
    await page.waitForSelector(".lv-plays, .lv-feed", { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(800);
    // Checks: the live stat line is never cut off; THIS GAME pills line up (desktop)
    const res = await page.evaluate(() => {
      const cut = [...document.querySelectorAll(".lv-stats")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim());
      const xs = [...document.querySelectorAll(".lv-row .lv-gcol")].map((el) => Math.round(el.getBoundingClientRect().left));
      return { live: document.querySelectorAll(".lv-row.is-live").length, stats: document.querySelectorAll(".lv-stats").length, cut, xs: [...new Set(xs)] };
    });
    if (!res.live) problems.push(`${vpName}: no live rows (is-live) on the Live page`);
    if (res.cut.length) problems.push(`${vpName}: stat line cut off: ${res.cut.join(" | ")}`);
    if (res.xs.length > 2) problems.push(`${vpName}: THIS GAME pills don't line up (${res.xs.join(", ")})`);
    console.log(`${vpName}: ${res.live} live rows, ${res.stats} stat lines, pill columns at ${res.xs.join(", ")}`);
    await page.screenshot({ path: resolve(OUT, `live-replay@${vpName}.png`), fullPage: vpName === "phone" });
    // My Squad live
    await page.evaluate(() => window.SCHOOPS.setActiveNav("court"));
    await page.waitForTimeout(800);
    await page.screenshot({ path: resolve(OUT, `live-replay-court@${vpName}.png`), fullPage: vpName === "phone" });
    // The profile of a player in a game right now
    const pid = await page.evaluate(() => { const t = window.SchoopsLive.team(); return t ? Object.keys(t.players).find((id) => t.players[id].now) : null; });
    if (pid) {
      await page.evaluate((id) => window.SCHOOPS.openInspector(id), pid);
      await page.waitForTimeout(600);
      await page.screenshot({ path: resolve(OUT, `live-replay-profile@${vpName}.png`) });
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}
if (problems.length) { console.error(`Live replay check failed:\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log("Live replay check passed: screenshots in .checks/live-replay*.png");
