// Lockout check for My Squad: fakes a mid-round moment (some players' first games started, some not),
// then proves that Optimise only moves unlocked players, keeps a locked captain, and that Undo restores
// the lineup exactly. Also checks the Projected total uses frozen (tip-off) projections.
//   npm run check:locks
import { chromium } from "playwright";
import { startServer } from "./serve.mjs";

const PORT = 8798;
const server = await startServer(PORT);
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log(`ok   ${msg}`); };

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => fails.push(`page error: ${e.message}`));
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#tableBody tr", { timeout: 20000, state: "attached" });

  // Pick a moment halfway through the round's tip-offs, and a squad with players on both sides of it
  const setup = await page.evaluate(() => {
    const S = window.SCHOOPS, st = S.getState();
    const tips = S.roundLock.tips();
    const times = Object.values(tips).sort((a, b) => a - b);
    if (times.length < 4) return { skip: "no fixtures for this round" };
    const mid = times[Math.floor(times.length / 2)] - 60000;
    const all = Object.values(st.computedById).filter((p) => !p.isInactive && p.games > 0 && tips[p.team]);
    const early = all.filter((p) => tips[p.team] <= mid).sort((a, b) => b.proj - a.proj);
    const late = all.filter((p) => tips[p.team] > mid).sort((a, b) => b.proj - a.proj);
    // 8 locked (incl. the captain), 7 unlocked, with some strong unlocked players to bring in.
    // Built slot by slot so the squad can fill all 15 positions (4 Dec: the top-8/top-7 by projection had no
    // small forwards in Round 7, the solver found no legal lineup and the check failed for a reason that wasn't the app).
    const SV = window.SCHOOPS_SOLVER;
    const posOf = (p) => String(p.pos || "").toUpperCase().split(/[\/,\s]+/);
    const used = new Set(), earlyIds = [], lateIds = [];
    [...SV.STARTER_SLOTS, ...SV.BENCH_SLOTS].forEach((slot, i) => {
      const fits = (x) => !used.has(x.id) && (slot.req === "ANY" || posOf(x).includes(slot.req));
      const tryEarly = earlyIds.length < 8 && (lateIds.length >= 7 || i % 2 === 0);
      const groups = tryEarly ? [[early, earlyIds, 8], [late, lateIds, 7]] : [[late, lateIds, 7], [early, earlyIds, 8]];
      for (const [pool, ids, cap] of groups) {
        const p = ids.length < cap && pool.find(fits);
        if (p) { used.add(p.id); ids.push(p.id); return; }
      }
    });
    const ids = [...earlyIds, ...lateIds];
    const byId = Object.fromEntries(all.map((p) => [p.id, p]));
    if (ids.length !== 15 || earlyIds.length !== 8 || !SV.isLegalSquad(ids.map((id) => byId[id]))) return { bad: `couldn't build a legal 8 locked + 7 unlocked test squad (${earlyIds.length} + ${lateIds.length})` };
    return { mid, ids, earlyIds };
  });
  if (setup.skip) { console.log(`skipped: ${setup.skip}`); process.exit(0); }
  if (setup.bad) throw new Error(setup.bad);

  // The fake clock only takes hold on a fresh load
  await ctx.clock.setFixedTime(setup.mid);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#tableBody tr", { timeout: 20000, state: "attached" });
  await page.evaluate(({ ids, earlyIds, mid }) => {
    const S = window.SCHOOPS, st = S.getState();
    const tips = S.roundLock.tips();
    // Players who haven't tipped off yet have no frozen projection in real data at this moment
    st.players.forEach((p) => { if (!(tips[p.team] <= mid)) p.lock = null; });
    st.squadIds = {}; ids.forEach((id) => { st.squadIds[id] = true; });
    // Worst-possible lineup: lowest projected starters, the captain a locked player
    st.court = { slots: {}, lockedBenchIds: {}, captainId: null, viceCaptainId: null };
    S.savePrefs();
    S.setActiveNav("court");
  }, setup);
  await page.waitForTimeout(500);
  // A deliberately bad but legal lineup: the solver's best lineup for NEGATED projections
  const worst = (capPick) => page.evaluate(({ earlyIds, capPick }) => {
    const S = window.SCHOOPS, st = S.getState();
    const squad = S.getSquadPlayers();
    const sol = window.SCHOOPS_SOLVER.solveOptimalLineup(squad.map((p) => ({ ...p, proj: -p.proj })), {});
    st.court.slots = { ...sol.slots };
    const starters = Object.entries(sol.slots).filter(([k]) => !k.startsWith("B_")).map(([, id]) => squad.find((p) => p.id === id));
    const pool = starters.filter((p) => (capPick === "locked") === earlyIds.includes(p.id)).sort((a, b) => a.proj - b.proj);
    st.court.captainId = pool[0] ? pool[0].id : starters[0].id;
    st.court.viceCaptainId = starters.find((p) => p.id !== st.court.captainId).id;
    S.savePrefs(); S.render();
    return { slots: { ...st.court.slots }, captainId: st.court.captainId };
  }, { earlyIds: setup.earlyIds, capPick });
  const current = () => page.evaluate(() => { const st = window.SCHOOPS.getState(); return { slots: { ...st.court.slots }, captainId: st.court.captainId }; });

  for (const capPick of ["unlocked", "locked"]) {
    const before = await worst(capPick);
    await page.waitForTimeout(200);
    const btn = page.locator("#courtOptimiseBtn");
    const btnText = (await btn.count()) ? (await btn.innerText()).replace(/\s+/g, " ") : "(no button)";
    console.log(`     captain ${capPick}: button "${btnText}"`);
    ok(await btn.count() === 1, `captain ${capPick}: a bad lineup mid-round offers Optimise`);
    if (!(await btn.count())) continue;
    await btn.click();
    await page.waitForTimeout(300);
    const after = await current();
    const nLockedPlaced = Object.values(before.slots).filter((id) => setup.earlyIds.includes(id)).length;
    const lockedMoved = Object.entries(before.slots).filter(([k, id]) => setup.earlyIds.includes(id) && after.slots[k] !== id);
    const unlockedMoved = Object.entries(before.slots).filter(([k, id]) => !setup.earlyIds.includes(id) && after.slots[k] !== id);
    ok(lockedMoved.length === 0, `captain ${capPick}: all ${nLockedPlaced} locked players kept their slots (${unlockedMoved.length} unlocked moved)`);
    if (capPick === "locked") ok(after.captainId === before.captainId, "a locked captain stays captain");
    else ok(!setup.earlyIds.includes(after.captainId), "a new captain is never a player who has already played");
    const undo = page.locator("#lcUndoRemoveBtn");
    ok(await undo.count() === 1, `captain ${capPick}: Undo appears after Optimise`);
    if (await undo.count()) {
      await undo.click();
      await page.waitForTimeout(300);
      const back = await current();
      ok(JSON.stringify(back.slots) === JSON.stringify(before.slots) && back.captainId === before.captainId, `captain ${capPick}: Undo puts the lineup back exactly`);
    }
    if (capPick === "unlocked") await page.screenshot({ path: ".checks/court-midround@desktop.png" });
  }

  // Locked players use the projection frozen at their tip-off, even when today's projection has moved
  const frozenCheck = await page.evaluate(() => {
    const S = window.SCHOOPS, st = S.getState();
    const moved = Object.values(st.computedById).filter((p) => p.lock && p.projIsOurs && p.lock.proj !== null && Math.round(p.lock.proj) !== p.proj && S.roundLock.isLocked(p));
    return { n: moved.length, bad: moved.filter((p) => S.roundLock.frozen(p).proj !== Math.round(p.lock.proj)).map((p) => p.name) };
  });
  ok(frozenCheck.bad.length === 0, `locked players use their tip-off projection (${frozenCheck.n} whose projection moved since)`);

  // Everyone locked -> "Lineup locked", no button
  await ctx.clock.setFixedTime(setup.mid + 864e5 * 30);
  await page.evaluate(() => window.SCHOOPS.render());
  await page.waitForTimeout(300);
  ok(await page.locator("#courtOptimiseBtn").count() === 0 && (await page.locator(".lc-opt-big.locked").count()) === 1, "after everyone has played: 'Lineup locked', no Optimise");
  await page.screenshot({ path: ".checks/court-locked@desktop.png" });
} finally {
  await browser.close();
  server.close();
}
if (fails.length) { console.error(`\n${fails.length} failure(s):\n- ${fails.join("\n- ")}`); process.exit(1); }
console.log("\nLock check passed.");
