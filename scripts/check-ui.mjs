// UI check: serves the site locally, opens each main view at desktop and phone width,
// saves screenshots to .checks/ and fails on console errors or broken requests.
//   npm run check:ui            -> all views
//   npm run check:ui -- court   -> only views whose name contains "court"
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "./serve.mjs";
import { cspSafeWaits } from "./lib/csp_wait.mjs";

const OUT = resolve(import.meta.dirname, "..", ".checks");
const PORT = 8799;
const BASE = `http://localhost:${PORT}/`;
const filter = process.argv[2] || "";
// Outside traffic (ESPN scores + photos, jsDelivr, fonts) can be recorded and replayed:
//   SCHOOPS_HAR=record  -> save it to .checks/har/<view>@<width>.zip (GitHub Actions does this)
//   SCHOOPS_HAR=replay  -> answer it from those files (cloud sessions that can't reach ESPN)
// Replays also freeze the clock at the recording time, so "live" games look live.
const HAR_MODE = process.env.SCHOOPS_HAR || "";
const HAR_DIR = resolve(OUT, "har");
const EXTERNAL = /^https:\/\/(?!localhost)[^/]*(espn|espncdn|jsdelivr|googleapis|gstatic|nba)\.(com|net)\//;

// Third-party noise that can't work from localhost (Cloudflare analytics beacon on GitHub Pages)
// Player photos ESPN/NBA don't have (new signings) fall back to initials on the page, so a missing headshot isn't an error
const IGNORE = [/cloudflareinsights\.com/, /cdn-cgi\/rum/, /headshots\//];
const ignored = (text) => IGNORE.some((re) => re.test(text));

const VIEWPORTS = {
  xwide: { width: 2560, height: 1300 },
  wide: { width: 2000, height: 1050 },
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

// Each view: how to get there from a fresh load (runs in the page)
const VIEWS = {
  market: async (page) => {},
  // Market in Points mode (Cash / Points switch at the top)
  "market-points": async (page) => {
    await page.locator('[data-market-mode="points"]').click();
    await page.waitForTimeout(300);
  },
  // A first-time visitor (empty squad): the big Import box, then shrunk to one line with its ×
  "market-empty": async (page) => emptySquad(page),
  "market-empty-slim": async (page) => {
    await emptySquad(page);
    await page.locator("[data-imp-hide]").click();
    await page.waitForTimeout(300);
  },
  // Captain picks opened (phones start with them shrunk to one line)
  "market-captains": async (page) => {
    const line = page.locator(".cp-line");
    if (await line.count()) await line.click();
    await page.waitForTimeout(300);
  },
  inspector: async (page) => {
    await page.locator("#tableBody tr:visible, .m-card").first().click();
    await page.waitForTimeout(400);
  },
  court: async (page) => openNav(page, "court"),
  // Court with a deliberately worse captain, so the green "Optimise lineup" button shows
  "court-optimise": async (page) => {
    await openNav(page, "court");
    await page.evaluate(() => {
      const s = window.SCHOOPS.getState();
      const starters = Object.entries(s.court.slots).filter(([k]) => !k.startsWith("B_")).map(([, id]) => s.computedById[id]).filter(Boolean);
      starters.sort((a, b) => a.proj - b.proj);
      s.court.captainId = starters[0]?.id;
      window.SCHOOPS.render();
    });
    await page.waitForTimeout(300);
  },
  // "How it works" (the ? next to the title): must fit on screen, incl. phones (ran off the right edge on iPhones)
  guide: async (page) => {
    await page.locator("#guideBtn").click();
    await page.waitForTimeout(400);
    const box = await page.locator("#guidePopover").boundingBox();
    const vw = page.viewportSize().width;
    if (box && (box.x < 0 || box.x + box.width > vw + 1)) throw new Error(`How it works box runs off screen (${Math.round(box.x)}..${Math.round(box.x + box.width)} of ${vw})`);
  },
  // Phones: ☰ top-left opens the side menu (views, settings, Install SCHOOPS, About/Privacy/Terms); Batch 3A moved it
  // off the tab bar (5th tab = Versus). The old sidebar brag box must be gone.
  more: async (page) => {
    if (await page.locator("#sbAboutBrag").count()) throw new Error("#sbAboutBrag should be removed");
    // SC Lab (3 Dec): the ☰ in the masthead (#labMenuBtn) opens the side menu; wide screens have no menu
    const t = page.locator("#labMenuBtn");
    if (await t.isVisible().catch(() => false)) { await t.click(); await page.waitForTimeout(450); }
  },
  // Versus (Batch 3A): its own page, H2H Matchups first; My Squad shows only your team
  versus: async (page) => {
    await openNav(page, "versus");
    await page.evaluate(() => window.SchoopsRivals.setView("h2h"));
    await page.waitForTimeout(400);
    if (await page.locator('#courtViewRoot [data-rv-view="team"]').count()) throw new Error("Versus still shows a My team tab");
  },
  "versus-season": async (page) => {
    await openNav(page, "versus");
    await page.evaluate(() => window.SchoopsRivals.setView("season"));
    await page.waitForTimeout(600);
  },
  // Phones: tapping a player on My Squad opens his action sheet (mobile.js)
  "court-sheet": async (page) => {
    await openNav(page, "court");
    const tile = page.locator("#courtViewRoot .lc-tile[data-slot-key]:not(.is-empty)").first();
    await tile.click();
    await page.waitForTimeout(450);
  },
  // My Squad -> Rivals: two friends' teams in the mini-league + the head-to-head
  rivals: async (page) => {
    await openNav(page, "versus");
    await page.evaluate(() => {
      const st = window.SCHOOPS.getState();
      const all = Object.values(st.computedById).filter((p) => !p.isInactive && p.games > 0).sort((a, b) => b.proj - a.proj);
      try { localStorage.removeItem("schoops_rivals_v1"); } catch (e) {}
      window.SchoopsRivals.add({ name: "Dan", ids: [...all.slice(2, 6), ...all.slice(30, 41)].map((p) => p.id) });
      window.SchoopsRivals.add({ name: "Sam", ids: [...all.slice(0, 3), ...all.slice(60, 72)].map((p) => p.id) });
    });
    // Give the live scores (ESPN) time to arrive, so the table shows "so far -> heading for" when games have started
    await page.waitForFunction(() => window.SchoopsLive && window.SchoopsLive.ready && window.SchoopsLive.ready(), null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1200);
  },
  // Send to phone: QR code dialog from My Squad
  "court-share": async (page) => {
    await openNav(page, "court");
    await page.locator("#courtSendPhoneBtn").click();
    await page.waitForSelector("#shQr svg", { timeout: 15000 });
    await page.waitForTimeout(300);
  },
  tradelab: async (page) => {
    await openNav(page, "tradelab");
    // Phones: the plan tray only shows once a trade is in the plan (Batch 3A)
    const n = await page.evaluate(() => { const s = window.SCHOOPS.getState(); const pl = s.tradeLab.plans.find((x) => x.id === s.tradeLab.activePlanId) || s.tradeLab.plans[0]; return pl.trades.filter((t) => t.outId && t.inId).length; });
    if (!n && (await page.locator(".ta-tray").count())) throw new Error("Plan tray shows with no trades in the plan");
  },
  // "Chance it helps" tooltip in the goal's own units: Most cash = price rise + cash swing, Balanced = points + cash
  "tradelab-tip-cash": async (page) => chanceTip(page, "cash"),
  "tradelab-tip-balanced": async (page) => chanceTip(page, "balanced"),
  "tradelab-tip-points": async (page) => chanceTip(page, "points"),
  // Live round tracker: waits for ESPN scores to load
  live: async (page) => {
    await openNav(page, "live");
    await page.waitForSelector(".lv-grid", { timeout: 30000 }).catch(() => {});
    // Then the opened game's play-by-play
    await page.waitForSelector(".lv-plays, .lv-feed .lv-pre:not(:empty)", { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
  },
  // Trade Advisor settings opened (phones: the "Change" button)
  "tradelab-ctrls": async (page) => { await openNav(page, "tradelab"); await openAdvCtrls(page); },
  // Round recap popup (recap.js), Round 6 with an example squad put into Season; one H2H result, then three
  recap: async (page) => openRecap(page, 1),
  "recap-multi": async (page) => openRecap(page, 3),
  // Track record (hidden, #track only)
  track: async (page) => {
    await page.evaluate(() => { location.hash = "#track"; });
    await page.waitForSelector(".tr-card", { timeout: 10000 });
    await page.waitForTimeout(800);
  },
  // This week (side menu, #week)
  week: async (page) => {
    await page.evaluate(() => { location.hash = "#week"; });
    await page.waitForSelector(".wk-step", { timeout: 10000 });
    await page.waitForTimeout(2500); // the Trade Advisor's top idea
  },
  // Schedule (side menu / masthead): squad rows, then All teams, then a cell tapped open
  schedule: async (page) => {
    await openNav(page, "tradelab"); await page.click('[data-tsw="schedule"]'); await page.waitForTimeout(500);
    await page.waitForSelector(".sch-row", { timeout: 10000 });
  },
  "schedule-teams": async (page) => {
    await openNav(page, "tradelab"); await page.click('[data-tsw="schedule"]'); await page.waitForTimeout(500);
    await page.locator('[data-sch-mode="teams"]').click();
    await page.waitForTimeout(200);
    await page.locator(".sch-c.g4").first().click();
    await page.waitForTimeout(200);
  },
  // Trade Lab after clicking "Choose who leaves" and picking the first player: the IN suggestions open
  "tradelab-picker": async (page) => {
    await openNav(page, "tradelab");
    await page.locator('[data-open-picker="out"]').first().click();
    await page.waitForTimeout(200);
    await page.locator("[data-pick-out]:not([disabled])").first().click();
    await page.waitForTimeout(300);
  },
  // Trade Lab with one complete trade and a second plan, so the summary and comparison show
  "tradelab-plan": async (page) => {
    await openNav(page, "tradelab");
    await page.locator('[data-open-picker="out"]').first().click();
    await page.locator("[data-pick-out]:not([disabled])").first().click();
    await page.waitForTimeout(200);
    await page.locator("[data-pick-in]").nth(1).click();
    await page.waitForTimeout(200);
    await page.locator("#tlClonePlanBtn").click();
    await page.waitForTimeout(300);
  },
  import: async (page) => {
    await page.evaluate(() => window.SchoopsImporter.open());
    await page.waitForTimeout(300);
  },
  // Type-ahead: "wemb" + Enter, "jok" + Enter, then leave "max" typed so the suggestions show
  "import-search": async (page) => {
    await page.evaluate(() => window.SchoopsImporter.open());
    const q = page.locator("#imQuery");
    for (const term of ["wemb", "jok"]) {
      await q.click();
      await q.pressSequentially(term, { delay: 20 });
      await page.keyboard.press("Enter");
    }
    await q.click();
    await q.pressSequentially("max", { delay: 20 });
    await page.waitForTimeout(200);
  },
  settings: async (page) => {
    await page.evaluate(() => openSettingsModal());
    await page.waitForTimeout(300);
  },
};

// Phones fold the Trade Advisor's settings behind "Change": open them first
async function openAdvCtrls(page) {
  const b = page.locator("[data-ta-ctrls]");
  if (await b.isVisible().catch(() => false) && (await b.getAttribute("aria-expanded")) !== "true") { await b.click(); await page.waitForTimeout(200); }
}

async function chanceTip(page, goal) {
  await openNav(page, "tradelab");
  await openAdvCtrls(page);
  await page.locator(`[data-adv-goal="${goal}"]`).first().click();
  await page.waitForSelector(".ta-chance", { timeout: 30000 });
  await page.waitForTimeout(400);
  const pill = page.locator(".ta-chance").first();
  await pill.scrollIntoViewIfNeeded();
  // phones have no hover: a tap shows the same box
  if ((page.viewportSize() || {}).width <= 760) await pill.tap().catch(() => pill.click());
  else await pill.hover();
  await page.waitForTimeout(400);
}

async function emptySquad(page) {
  await page.evaluate(() => {
    const s = window.SCHOOPS.getState();
    s.squadIds = {};
    s.dismissedTips.importBox = false;
    window.SCHOOPS.render();
  });
  await page.waitForTimeout(300);
}

async function openRecap(page, nMatch) {
  await page.evaluate(async (nMatch) => {
    const S = window.SCHOOPS, st = S.getState(), SOL = window.SCHOOPS_SOLVER;
    const byName = (n) => Object.values(st.computedById).find((p) => p.name === n);
    const names = ["Luka Doncic", "Darius Acuff Jr.", "Tyrese Maxey", "Darryn Peterson", "Yaxel Lendeborg", "Cooper Flagg", "Jaden McDaniels", "AJ Dybantsa",
      "Nikola Jokic", "Victor Wembanyama", "Khaman Maluach", "Brayden Burries", "Mikel Brown Jr.", "Cameron Boozer", "Caleb Martin"];
    const ps = names.map(byName).filter(Boolean);
    const bench = ps.slice(10).map((p) => String(p.id));
    const slots = SOL.lineupFrom(ps, bench) || {};
    const ids = ps.map((p) => String(p.id));
    const d = window.SchoopsSeason.data();
    d.rounds[6] = { ids, c: String(byName("Nikola Jokic").id), v: String(byName("Victor Wembanyama").id), slots };
    const cow = byName("Cedric Coward");
    d.rounds[5] = { ids: ids.map((id) => (id === String(byName("Jaden McDaniels").id) && cow ? String(cow.id) : id)) };
    const rec = await window.SchoopsRecap.build(6);
    // made-up opponents' scores (the real ones come from imported matchups)
    rec.matchups = [36, 25, -37].slice(0, nMatch).map((x) => ({ mine: rec.totalPts, theirs: rec.totalPts - x }));
    window.SchoopsRecap.openWithData(rec);
  }, nMatch);
  await page.waitForSelector("#recapOverlay.open", { timeout: 10000 });
  await page.waitForTimeout(600);
}

async function openNav(page, key) {
  // phone: the main pages are on the bottom tab bar (mobile.js); tap it like a person would
  const tab = page.locator(`[data-m-tab="${key}"]`);
  if (await tab.isVisible().catch(() => false)) {
    await tab.click();
    await page.waitForTimeout(500);
    return;
  }
  // computers: the SC Lab masthead tabs (the old sidebar is hidden since the 3 Dec redesign)
  const mast = page.locator(`#labMast .lab-tab[data-lab-nav="${key}"]`);
  if (await mast.isVisible().catch(() => false)) {
    await mast.click();
    await page.waitForTimeout(500);
    return;
  }
  // in-between widths (761-920px): the masthead ☰ opens the side menu
  const toggle = page.locator("#labMenuBtn");
  if (await toggle.isVisible().catch(() => false)) {
    await toggle.click();
    await page.waitForTimeout(450);
  }
  await page.locator(`#sidebar [data-nav="${key}"]`).click();
  await page.waitForTimeout(500);
}

const server = await startServer(PORT);
await mkdir(OUT, { recursive: true });
if (HAR_MODE === "record") {
  await mkdir(HAR_DIR, { recursive: true });
  await writeFile(resolve(HAR_DIR, "recorded-at.txt"), String(Date.now()));
}
// Use the system Edge (Chromium) so no browser download is needed; fall back to Playwright's Chromium
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
const problems = [];

try {
  // SCHOOPS_VP=phone (or xwide,phone ...) limits the screen sizes
  const onlyVp = (process.env.SCHOOPS_VP || "").split(",").filter(Boolean);
  for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
    if (onlyVp.length && !onlyVp.includes(vpName)) continue;
    for (const [viewName, go] of Object.entries(VIEWS)) {
      if (filter && !viewName.includes(filter)) continue;
      // ESPN (live scores) refuses the "HeadlessChrome" browser name, so present as a normal Edge
      const userAgent = vp.isMobile
        ? "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"
        : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, ...vp, userAgent });
      // Seed a small demo squad so My Court / Trade Lab render with content
      await context.addInitScript(() => {
        if (!localStorage.getItem("schoops_terminal_v3") && window.__seedDemo !== false) {
          localStorage.setItem("schoops_check_seed", "1");
        }
      });
      const tag = `${viewName}@${vpName}`;
      if (HAR_MODE) {
        const har = resolve(HAR_DIR, `${tag}.zip`);
        if (HAR_MODE === "record") {
          await context.routeFromHAR(har, { url: EXTERNAL, update: true, updateContent: "embed" });
        } else if (existsSync(har)) {
          await context.routeFromHAR(har, { url: EXTERNAL, notFound: "fallback" });
          const at = Number(readFileSync(resolve(HAR_DIR, "recorded-at.txt"), "utf8"));
          if (at) await context.clock.setFixedTime(at);
        }
      }
      const page = cspSafeWaits(await context.newPage());
      page.on("console", (m) => {
        const where = m.location()?.url || "";
        if (m.type() === "error" && !ignored(m.text()) && !ignored(where)) problems.push(`${tag} console: ${m.text()} ${where}`);
      });
      page.on("pageerror", (e) => problems.push(`${tag} page error: ${e.message}`));
      page.on("requestfailed", (r) => { if (!ignored(r.url())) problems.push(`${tag} request failed: ${r.url()} (${r.failure()?.errorText})`); });
      page.on("response", (r) => { if (r.status() >= 400 && !ignored(r.url())) problems.push(`${tag} HTTP ${r.status()}: ${r.url()}`); });

      // "load", not "networkidle": while NBA games are live the Live scores refresh every 30 s, so the page
      // never goes quiet (30 Nov: the whole run failed on that). A view that fails is noted and the run carries on.
      try {
        await page.goto(BASE, { waitUntil: "load" });
        await page.waitForSelector("#tableBody tr", { timeout: 20000, state: "attached" });
      } catch (err) {
        problems.push(`${tag} page didn't load: ${err.message.split("\n")[0]}`);
        await context.close();
        continue;
      }
      await seedSquad(page);
      try {
        await go(page);
      } catch (err) {
        problems.push(`${tag} could not open view: ${err.message.split("\n")[0]}`);
      }
      // horizontal overflow check (page itself must not scroll sideways)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 1) problems.push(`${tag} page scrolls sideways by ${overflow}px`);
      const file = resolve(OUT, `${tag}.png`);
      await page.screenshot({ path: file });
      console.log(`saved ${file}`);
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

// Put 10 sensible players in the squad (cheapest-first mix) the first time, so court/trade views have content
async function seedSquad(page) {
  await page.evaluate(() => {
    if (!localStorage.getItem("schoops_check_seed") || typeof state === "undefined") return;
    localStorage.removeItem("schoops_check_seed");
    const rows = Object.values(state.computedById || {}).filter((p) => !p.isInactive && p.games > 0);
    rows.sort((a, b) => b.proj - a.proj);
    // 4 stars + players from further down, filled to a squad that can field all 15 spots (a 12-player squad left every
    // trade illegal after the Round 7 data, so the advisor views had nothing to show)
    const pick = [...rows.slice(0, 4)];
    const SOL = window.SCHOOPS_SOLVER;
    for (const p of rows.slice(40).concat(rows.slice(4, 40))) {
      if (pick.length >= 15) break;
      pick.push(p);
      if (SOL && !SOL.isLegalSquad(pick)) pick.pop(); // every step must still fit the 15 slots
    }
    state.squadIds = {};
    pick.forEach((p) => { state.squadIds[p.id] = true; });
    if (typeof savePrefs === "function") savePrefs();
    if (typeof render === "function") render();
  });
  await page.waitForTimeout(300);
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("\nUI check passed: no console errors, failed requests or sideways scrolling.");
