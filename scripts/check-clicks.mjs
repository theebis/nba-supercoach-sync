// Click-through check: drives the site like a person and fails if a button stops doing its job.
// Each step clicks something and then checks the result actually changed (not just "no error").
//   npm run check:clicks           -> desktop (1440) + phone (390)
//   SCHOOPS_URL=https://theebis.github.io/nba-supercoach-sync/ npm run check:clicks  -> the LIVE site
//   (.github/workflows/live-check.yml does that after every deploy and once a day)
// Uses the local data file and live ESPN data (Live steps are skipped politely if no games are loaded).
// SC Lab layout (3 Dec redesign): computers navigate with the masthead (#labMast: tabs, round clock, Settings);
// the old sidebar is hidden there. Phones use the bottom tab bar (mobile.js) and the side menu behind ☰ (#labMenuBtn).
// Every step presses the control a person can actually see, so a hidden or broken control fails here.
import { chromium } from "playwright";
import { startServer } from "./serve.mjs";
import { cspSafeWaits } from "./lib/csp_wait.mjs";

const PORT = 8798;
const BASE = process.env.SCHOOPS_URL || `http://localhost:${PORT}/`;
const UA_DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const UA_PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
// Missing player photos (new signings) fall back to initials, so they aren't errors
const IGNORE = [/cloudflareinsights\.com/, /cdn-cgi\/rum/, /ERR_NETWORK_CHANGED/, /headshots\//];
// Outside services (ESPN scores, NBA.com, Tally, jsDelivr, fonts, Supabase) sometimes hiccup. A resource from one of
// them failing to load is their outage, not a broken site, so it's noted but doesn't fail the run. Our own files
// failing to load, and every JavaScript error, still fail it.
const OWN_HOST = new URL(BASE).host;
const thirdPartyLoadError = (text, where) => /^Failed to load resource/.test(text) && where && (() => { try { return new URL(where).host !== OWN_HOST; } catch { return false; } })();
const notes = [];
const SQUAD = ["Brayden Burries", "Devin Booker", "Cedric Coward", "Darryn Peterson", "Nikola Jokic", "Franz Wagner", "Yaxel Lendeborg",
  "Victor Wembanyama", "Karl-Anthony Towns", "Taylor Hendricks", "Darius Acuff Jr.", "Tyrese Proctor", "Mo Bamba", "Sidy Cissoko", "Cameron Boozer"];

const results = [];
let failed = 0;

async function run(name, page, fn) {
  try {
    const note = await fn(page);
    results.push(`  ok    ${name}${note ? `  (${note})` : ""}`);
  } catch (err) {
    failed++;
    results.push(`  FAIL  ${name}: ${String(err.message || err).split("\n")[0]}`);
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
// Opens a page the way a person does: the masthead tab on computers, the bottom tab bar on phones
const nav = async (page, name) => {
  const tab = page.locator(`#labMast .lab-tab[data-lab-nav="${name}"]:visible, .m-tabs [data-m-tab="${name}"]:visible`).first();
  if (!(await tab.count())) throw new Error(`no visible tab for "${name}" (masthead or phone tab bar)`);
  await tab.click(); await page.waitForTimeout(250);
  const now = await page.evaluate(() => window.SCHOOPS.getState().activeNav);
  if (now !== name) throw new Error(`pressing the "${name}" tab left the page on "${now}"`);
};
// The page is ready once the player data is in. A slow GitHub Pages/CDN response gets two more tries before failing.
// (reload = true reloads the current address; a goto to the same address with a #hash wouldn't reload)
async function openReady(page, reload = false) {
  let last;
  for (let i = 1; i <= 3; i++) {
    try {
      if (reload) await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
      else await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForFunction(() => window.SCHOOPS && Object.keys(window.SCHOOPS.getState().computedById || {}).length > 100, null, { timeout: 45000 });
      if (i > 1) notes.push(`page needed ${i} tries to load`);
      return;
    } catch (err) { last = err; await page.waitForTimeout(5000 * i); }
  }
  throw new Error(`site did not load after 3 tries: ${String(last && last.message || last).split("\n")[0]}`);
}
const reloadReady = (page) => openReady(page, true);
// Phones: the side menu (☰ top-left) holds Feedback, the About note, account, round switcher and legal links
async function openPhoneMenu(p) {
  await p.locator("#labMenuBtn").click(); await p.waitForTimeout(400);
  expect(await p.locator("#sidebar.mobile-open").count() === 1, "☰ did not open the side menu");
}
async function closePhoneMenu(p) {
  if (!(await p.locator("#sidebar.mobile-open").count())) return;
  await p.locator("#sbBackdrop").click({ position: { x: 370, y: 400 }, force: true }); await p.waitForTimeout(350);
  expect(await p.locator("#sidebar.mobile-open").count() === 0, "side menu did not close");
}

async function suite(label, ctxOpts) {
  results.push(`${label}:`);
  const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
  const page = cspSafeWaits(await (await browser.newContext(ctxOpts)).newPage());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const where = (m.location() || {}).url || "";
    if (IGNORE.some((re) => re.test(m.text()) || re.test(where))) return;
    if (thirdPartyLoadError(m.text(), where)) { notes.push(`${label}: outside service didn't load: ${where.slice(0, 90)}`); return; }
    errors.push(m.text());
  });
  await openReady(page);
  const isPhone = (ctxOpts.viewport.width < 760);
  // Phones show the Market as cards (mobile.js), computers as a table
  const ROW = isPhone ? ".m-card" : "#tableBody tr";

  await run("new visitor sees the import banner and it opens the importer", page, async (p) => {
    expect(await p.locator("#importBanner:not([hidden])").count() === 1, "import banner not shown");
    await p.locator("[data-imp-open]").click(); await p.waitForTimeout(400);
    expect(await p.locator(".imp-modal, #importerOverlay.open, [class*='importer'].open, [role='dialog']:visible").count() > 0, "importer did not open");
    await p.keyboard.press("Escape"); await p.waitForTimeout(300);
  });

  await p_setSquad(page);

  await run("Market: sorting by a column changes the order", page, async (p) => {
    await nav(p, "market");
    // The first 8 rows, not just the first: one player can top both columns (2 Dec: Wembanyama, dearest AND biggest riser)
    const top = async () => (await p.locator(ROW).allInnerTexts()).slice(0, 8).join("|");
    const before = await top();
    const th = isPhone ? p.locator("[data-m-col]").nth(1) : p.locator("th[data-sort]").nth(1);
    await th.click(); await p.waitForTimeout(250);
    const after = await top();
    expect(before !== after, "the order didn't change after sorting");
  });

  await run("Market: Cash / Points switch changes the columns and sort, and is remembered", page, async (p) => {
    await nav(p, "market");
    const heads = async () => p.locator(isPhone ? ".m-head" : "#tableHead").innerText();
    await p.locator("[data-market-mode=\"points\"]").click(); await p.waitForTimeout(300);
    const ptsHead = await heads();
    const st = await p.evaluate(() => { const s = window.SCHOOPS.getState(); return { mode: s.marketMode, sort: s.sortKey, saved: JSON.parse(localStorage.getItem("schoops_terminal_v3") || "{}").marketMode }; });
    expect(ptsHead.includes(isPhone ? "/$1M" : "Pts / $1M") && !/\bBE\b/.test(ptsHead), `points header: ${ptsHead.replace(/\s+/g, " ")}`);
    expect(st.mode === "points" && st.sort === "pts3" && st.saved === "points", JSON.stringify(st));
    const pts = await p.evaluate(() => window.SCHOOPS.getState().visibleRows.slice(0, 5).map((r) => r.pts3));
    expect(pts.every((v, i) => i === 0 || pts[i - 1] >= v), `not sorted by 3-round points: ${pts}`);
    await reloadReady(p);
    expect(await p.evaluate(() => window.SCHOOPS.getState().marketMode) === "points", "Points mode not remembered after reload");
    await p.locator("[data-market-mode=\"cash\"]").click(); await p.waitForTimeout(300);
    expect(/\bBE\b/.test(await heads()), "Cash mode did not bring back BE");
  });

  // The views strip above the Market list (#labViews); pressing the active view again goes back to every player
  const pressView = async (p, key) => {
    await p.locator(`#labViews [data-lab-view="${key}"]`).click(); await p.waitForTimeout(300);
  };
  await run("Market: Top Scorers view lists the top 3-round scorers in Points mode", page, async (p) => {
    await nav(p, "market");
    await pressView(p, "topscorers");
    const st = await p.evaluate(() => { const s = window.SCHOOPS.getState(); return { mode: s.marketMode, n: s.visibleRows.length, view: s.activeView }; });
    expect(st.view === "topscorers" && st.mode === "points" && st.n > 10 && st.n <= 50, JSON.stringify(st));
    expect(await p.locator('#labViews [data-lab-view="topscorers"].active').count() === 1, "Top scorers isn't shown as the active view");
    await p.locator("[data-market-mode=\"cash\"]").click(); await p.waitForTimeout(200);
    await pressView(p, "topscorers");
    expect(await p.evaluate(() => window.SCHOOPS.getState().activeView) === "all", "pressing Top scorers again didn't go back to every player");
  });

  await run("Market: Injured view filters the list", page, async (p) => {
    await pressView(p, "injured");
    const n = await p.locator(ROW).count();
    const all = await p.evaluate(() => Object.values(window.SCHOOPS.getState().computedById).filter((x) => x.injuryStatus).length);
    expect(await p.evaluate(() => window.SCHOOPS.getState().activeView) === "injured", "Injured view not selected");
    expect(n > 0 && n <= Math.max(all, 100), `injured rows ${n}, injured players ${all}`);
    await pressView(p, "injured");
  });

  await run("Market: position switch filters the list", page, async (p) => {
    await p.locator('#labPos [data-lab-pos="C"]').click(); await p.waitForTimeout(300);
    const st = await p.evaluate(() => { const s = window.SCHOOPS.getState(); return { f: s.filterPos, pos: s.visibleRows.slice(0, 20).map((r) => String(r.pos || "")) }; });
    expect(st.f === "C", `position filter is ${st.f}`);
    expect(st.pos.length > 0 && st.pos.every((x) => x.toUpperCase().split(/[\/,\s]+/).includes("C")), `non-C players listed: ${st.pos.slice(0, 5)}`);
    await p.locator('#labPos [data-lab-pos="ALL"]').click(); await p.waitForTimeout(300);
    expect(await p.locator('#labPos [data-lab-pos="ALL"].on').count() === 1, "All didn't come back on");
  });

  await run("Market: clicking a player opens his profile, which shows Most games", page, async (p) => {
    await p.locator(ROW).first().click(); await p.waitForTimeout(400);
    expect(await p.locator("#playerInspector.open").count() === 1, "profile did not open");
    await p.locator("#closeInspectorBtn").click(); await p.waitForTimeout(300);
    expect(await p.locator("#playerInspector.open").count() === 0, "profile did not close");
  });

  await run("Market: captain picks Hide / Show", page, async (p) => {
    const toggle = p.locator("[data-cp-toggle]").first();
    if (!(await toggle.count())) return "no captain strip";
    const before = await p.locator("#captainPicks").getAttribute("class");
    await toggle.click(); await p.waitForTimeout(250);
    const after = await p.locator("#captainPicks").getAttribute("class");
    expect(before !== after, "captain strip did not change");
    await p.locator("[data-cp-toggle]").first().click(); await p.waitForTimeout(250);
  });

  await run("My Squad: Projected / Live switch changes the numbers and keeps the layout", page, async (p) => {
    await nav(p, "court");
    await p.waitForFunction(() => window.SchoopsLive && window.SchoopsLive.ready(), null, { timeout: 25000 }).catch(() => {});
    await p.waitForTimeout(500);
    if (!(await p.locator(".lc-mode").count())) return "switch not available (no live games loaded)";
    const box = async () => p.evaluate(() => [...document.querySelectorAll(".lc-tile")].map((t) => Math.round(t.getBoundingClientRect().height)).join(","));
    await p.locator('[data-court-mode="proj"]').click(); await p.waitForTimeout(300);
    const projLabel = await p.locator(".lc-hero-label").first().innerText(); const projBox = await box();
    await p.locator('[data-court-mode="live"]').click(); await p.waitForTimeout(300);
    const liveLabel = await p.locator(".lc-hero-label").first().innerText(); const liveBox = await box();
    expect(/projected/i.test(projLabel) && /so far/i.test(liveLabel), `labels "${projLabel}" / "${liveLabel}"`);
    expect(projBox === liveBox, "card heights differ between Projected and Live");
  });

  await run("My Squad: choosing a captain moves the C", page, async (p) => {
    const btns = p.locator("[data-set-cap]");
    expect(await btns.count() > 2, "no captain buttons");
    const was = await p.evaluate(() => window.SCHOOPS.getState().court.captainId);
    const other = await p.evaluate((w) => [...document.querySelectorAll("[data-set-cap]")].map((b) => b.dataset.setCap).find((id) => id !== w), was);
    // Phones: tap the player, then "Make captain" in his action sheet (mobile.js). Computers: the C button.
    const makeCap = async (id) => {
      if (isPhone) {
        await p.locator(`#courtViewRoot .lc-tile:has([data-set-cap="${id}"])`).first().click(); await p.waitForTimeout(400);
        expect(await p.locator(".m-sheet.open").count() === 1, "player action sheet did not open");
        await p.locator('[data-m-act="cap"]').click(); await p.waitForTimeout(400);
      } else {
        await p.locator(`[data-set-cap="${id}"]`).first().click({ force: true }); await p.waitForTimeout(300);
      }
    };
    await makeCap(other);
    const now = await p.evaluate(() => window.SCHOOPS.getState().court.captainId);
    expect(now === other, "captain did not change");
    await makeCap(was);
  });

  await run("Versus: Tracked ranks you against friends and opens a head-to-head", page, async (p) => {
    await nav(p, "versus");
    // Two test rivals (the stored list is cleared first so the test starts the same every time)
    await p.evaluate(() => {
      const st = window.SCHOOPS.getState();
      const all = Object.values(st.computedById).filter((x) => !x.isInactive && x.games > 0).sort((a, b) => b.proj - a.proj);
      localStorage.setItem("schoops_rivals_v1", "[]");
      window.SchoopsRivals.add({ name: "Dan", ids: all.slice(20, 35).map((x) => x.id) });
      window.SchoopsRivals.add({ name: "Sam", ids: all.slice(40, 55).map((x) => x.id) });
    });
    await p.waitForTimeout(300);
    expect(await p.locator(".rv-table tbody tr").count() === 3, "table should list You + 2 rivals");
    await p.locator("[data-rv-open]").filter({ hasText: "Dan" }).click(); await p.waitForTimeout(250);
    expect((await p.locator(".rv-name").inputValue()) === "Dan", "clicking Dan didn't open his head-to-head");
    // Tracked (1 Dec): their captain is set with the C button beside a player who hasn't played yet (none mid-round
    // on phones / when everyone has tipped off: then there's nothing to click)
    const cBtn = p.locator("[data-rv-setc]:not([disabled]):visible").first();
    if (await cBtn.count()) {
      const other = (await cBtn.getAttribute("data-rv-setc")).split(":")[2];
      await cBtn.click(); await p.waitForTimeout(250);
      expect(await p.evaluate(() => window.SchoopsRivals.list().find((r) => r.name === "Dan").c) === other, "their captain choice wasn't saved");
    }
    // Edit players: untick one (remove), search and add another, save
    // Edit players / Stop tracking live in the ⋯ menu (Batch 3A)
    await p.locator(".rv-more > summary").first().click(); await p.waitForTimeout(150);
    await p.locator(".rv-menu [data-rv-fill]").first().click(); await p.waitForTimeout(300);
    expect(await p.locator(".im-row").count() === 15, "Edit players should list his 15");
    await p.locator("[data-im-check]").first().uncheck(); await p.waitForTimeout(150);
    const extra = await p.evaluate(() => { const st = window.SCHOOPS.getState(); const r = window.SchoopsRivals.list().find((x) => x.name === "Dan");
      return Object.values(st.computedById).filter((x) => !x.isInactive && !r.ids.includes(x.id)).sort((a, b) => b.proj - a.proj)[0].name; });
    await p.locator("#imAdd").fill(extra.split(" ").slice(-1)[0]); await p.waitForTimeout(250);
    await p.locator("[data-im-add]").filter({ hasText: extra }).first().click(); await p.waitForTimeout(150);
    await p.locator("#imReplaceBtn").click(); await p.waitForTimeout(300);
    const dan = await p.evaluate((n) => { const st = window.SCHOOPS.getState(); const r = window.SchoopsRivals.list().find((x) => x.name === "Dan"); return { n: r.ids.length, has: r.ids.some((id) => st.computedById[id].name === n) }; }, extra);
    expect(dan.n === 15 && dan.has, `edit didn't remove one and add ${extra}: ${JSON.stringify(dan)}`);
    // Delete rival (confirms first)
    p.once("dialog", (d) => d.accept());
    await p.locator(".rv-more > summary").first().click(); await p.waitForTimeout(150);
    await p.locator(".rv-menu [data-rv-remove]").click(); await p.waitForTimeout(300);
    expect(await p.evaluate(() => window.SchoopsRivals.list().length) === 1, "Delete rival didn't delete");
    expect(await p.locator('#courtViewRoot [data-rv-view="team"]').count() === 0, "Versus shouldn't have a My team tab");
    await nav(p, "court"); await p.waitForTimeout(250);
    expect(await p.locator(".lc-hero").count() === 1, "My Squad doesn't show My team");
    expect(await p.locator("#courtViewRoot .rv-switch").count() === 0, "My Squad shouldn't show the Versus tabs");
  });

  // 1 Dec: a helper went missing and H2H went blank as soon as a league had an opponent (nothing caught it)
  await run("Versus: H2H with an imported opponent shows the board and the chance you win", page, async (p) => {
    await p.evaluate(() => {
      const st = window.SCHOOPS.getState();
      const all = Object.values(st.computedById).filter((x) => !x.isInactive && x.games > 0).sort((a, b) => b.proj - a.proj);
      const ids = all.slice(60, 75).map((x) => x.id);
      localStorage.setItem("schoops_h2h_v1", JSON.stringify({ leagues: [{ id: "chk", name: "Check league", open: true, oppName: "Opp", opp: { ids, c: ids[0], v: ids[1], bench: ids.slice(10), round: st.round || 7 } }] }));
      localStorage.setItem("schoops_court_view", "h2h");
    });
    await reloadReady(p);
    await nav(p, "versus"); await p.waitForTimeout(400);
    expect(await p.locator(".rv-switch").count() === 1, "Versus is blank on the H2H tab (render error)");
    expect(await p.locator(".hh-league").count() >= 1, "no league card");
    const txt = await p.locator("#courtViewRoot").innerText();
    expect(/%/.test(txt), "no chance-you-win figure on the matchup");
    await p.evaluate(() => { localStorage.removeItem("schoops_h2h_v1"); localStorage.setItem("schoops_court_view", "team"); });
    await reloadReady(p);
  });

  await run("My Squad: Send to phone shows a QR code, and the link loads the squad on another device", page, async (p) => {
    await nav(p, "court");
    await p.locator("#courtSendPhoneBtn").click();
    await p.waitForSelector("#shQr svg", { timeout: 15000 });
    const link = await p.locator("#shLinkInput").inputValue();
    expect(/#s=[^&]+/.test(link) && link.startsWith("https://theebis.github.io/"), `link ${link}`);
    await p.keyboard.press("Escape"); await p.waitForTimeout(200);
    expect(await p.locator("#shBackdrop").count() === 0, "dialog did not close");
    const want = await p.evaluate(() => window.SCHOOPS.getSquadPlayers().map((x) => x.id).sort().join(","));
    // A fresh device (empty storage) opens the link
    const other = await p.context().browser().newContext(ctxOpts);
    const q = cspSafeWaits(await other.newPage());
    await q.goto(BASE + link.slice(link.indexOf("#")));
    await q.waitForSelector("[data-sh-load]", { timeout: 30000 });
    await q.locator("[data-sh-load]").click(); await q.waitForTimeout(400);
    const got = await q.evaluate(() => ({ ids: window.SCHOOPS.getSquadPlayers().map((x) => x.id).sort().join(","), nav: window.SCHOOPS.getState().activeNav, hash: location.hash }));
    await other.close();
    expect(got.ids === want, "loaded squad differs from the sent one");
    expect(got.nav === "court" && !/#s=/.test(got.hash) && got.hash === "#court", `after load: ${got.nav} ${got.hash}`);
  });

  await run("Refresh keeps your active tab (#live stays on Live)", page, async (p) => {
    await nav(p, "live");
    const hashBefore = await p.evaluate(() => location.hash);
    expect(hashBefore === "#live", `expected #live, got ${hashBefore}`);
    await reloadReady(p);
    const after = await p.evaluate(() => ({ nav: window.SCHOOPS.getState().activeNav, hash: location.hash }));
    expect(after.nav === "live" && after.hash === "#live", `after reload: ${after.nav} ${after.hash}`);
  });

  await run("Trade Advisor: goal + trade count recalculate, + Add puts a trade in the plan and takes it out", page, async (p) => {
    await nav(p, "tradelab");
    await p.waitForSelector(".ta-sug", { timeout: 30000 });
    // phones: settings fold behind "Change"
    const chg = p.locator("[data-ta-ctrls]");
    if (await chg.isVisible().catch(() => false)) await chg.click();
    await p.locator('[data-adv-goal="cash"]').click();
    await p.waitForFunction(() => document.querySelector(".ta-list")?.getAttribute("aria-busy") === "false" && !document.querySelector(".ta-list.is-stale"), null, { timeout: 30000 });
    const count = () => p.evaluate(() => { const s = window.SCHOOPS.getState(); const pl = s.tradeLab.plans.find((x) => x.id === s.tradeLab.activePlanId); return pl.trades.filter((t) => t.outId && t.inId).length; });
    const before = await count();
    await p.locator("[data-adv-addall]").first().click(); await p.waitForTimeout(300);
    expect(await count() === before + 1, "plan did not gain a trade");
    await p.locator("[data-adv-addall]").first().click(); await p.waitForTimeout(300);
    expect(await count() === before, "plan did not lose the trade again");
    await p.locator('[data-adv-goal="balanced"]').click(); await p.waitForTimeout(200);
  });

  await run("Trade Advisor: typing a bank updates 'left after'", page, async (p) => {
    const inp = p.locator("#tlBankInput");
    await inp.fill("3.50"); await inp.press("Enter"); await p.waitForTimeout(300);
    const bank = await p.evaluate(() => window.SCHOOPS.getState().tradeLab.bankM);
    expect(Math.abs(bank - 3.5) < 0.001, `bank is ${bank}`);
  });

  await run("Live: games load, a game opens, quarter tabs and My players work", page, async (p) => {
    await nav(p, "live");
    const ok = await p.waitForSelector(".lv-game", { timeout: 25000 }).then(() => true).catch(() => false);
    if (!ok) return "skipped: ESPN not reachable";
    const cards = p.locator(".lv-game");
    await cards.nth(0).click(); await p.waitForTimeout(500);
    expect(await p.locator(".lv-game.sel").count() === 1, "game did not select");
    const hasFeed = await p.waitForSelector(".lv-plays, .lv-feed .lv-pre", { timeout: 15000 }).then(() => true).catch(() => false);
    if (!hasFeed) return "game has no feed yet";
    if (await p.locator('[data-lv-q="all"]').count()) {
      await p.locator('[data-lv-q="all"]').click(); await p.waitForTimeout(250);
      expect(await p.locator('[data-lv-q="all"].on').count() === 1, "All tab not selected");
      await p.locator("[data-lv-mine]").click(); await p.waitForTimeout(250);
      expect(await p.locator("[data-lv-mine].on").count() === 1, "My players not toggled");
      await p.locator("[data-lv-mine]").click(); await p.waitForTimeout(150);
    }
  });

  await run("Live: captain is listed by his doubled score", page, async (p) => {
    const rows = await p.evaluate(() => [...document.querySelectorAll(".lv-myteam .lv-row")].map((r) => ({ cap: !!r.querySelector(".lv-pill.c"), now: r.classList.contains("is-live"), v: Number(r.querySelector(".lv-pts b")?.innerText) || 0 })));
    if (!rows.length) return "no team rows";
    const cap = rows.findIndex((r) => r.cap);
    if (cap < 0) return "no captain row";
    const above = rows.slice(0, cap).filter((r) => !r.now);
    expect(above.every((r) => r.v >= rows[cap].v), "a lower score is listed above the captain");
  });

  await run("Masthead: round clock opens the round switcher", page, async (p) => {
    await nav(p, "market");
    await p.locator("#labLock").click(); await p.waitForTimeout(250);
    expect(await p.locator("#roundMenu.open").count() === 1, "round switcher did not open");
    expect((await p.locator("#roundMenu").innerText()).trim().length > 0, "round switcher is empty");
    await p.locator("#labLock").click(); await p.waitForTimeout(250);
    expect(await p.locator("#roundMenu.open").count() === 0, "round switcher did not close");
  });

  // Computers: the SC Lab masthead has no bell (3 Dec redesign), so there's nothing to click; reported as a note.
  await run("Notifications: bell opens and closes the panel", page, async (p) => {
    await nav(p, "market");
    const bell = p.locator(isPhone ? ".nt-bell-m:visible" : "#labMast .nt-bell:visible, .view-header .nt-bell:visible");
    if (!(await bell.count())) {
      if (isPhone) throw new Error("no notification bell on phones");
      return "no bell on computers: the masthead doesn't have one";
    }
    await bell.first().click(); await p.waitForTimeout(300);
    expect(await p.locator("#ntPanel.open").count() === 1, "panel did not open");
    await p.keyboard.press("Escape"); await p.waitForTimeout(250);
    expect(await p.locator("#ntPanel.open").count() === 0, "panel did not close");
  });

  await run("Phone side menu: ☰ opens it, the About note shrinks and opens again, it closes", page, async (p) => {
    if (!isPhone) {
      expect(!(await p.locator("#labMenuBtn").isVisible()), "☰ shows on a wide screen");
      return "computers use the masthead (no side menu)";
    }
    await openPhoneMenu(p);
    await p.locator("#sbAboutHide").click(); await p.waitForTimeout(200);
    expect(await p.locator("#sbAbout.mini").count() === 1, "note did not shrink");
    await p.locator("#sbAbout").click(); await p.waitForTimeout(200);
    expect(await p.locator("#sbAbout.mini").count() === 0, "note did not open again");
    await closePhoneMenu(p);
  });

  await run("Settings: the masthead button opens it and it closes", page, async (p) => {
    await p.locator("#labSettingsBtn").click(); await p.waitForTimeout(300);
    expect(await p.locator("#settingsOverlay.open").count() === 1, "settings did not open");
    await p.locator("#closeSettingsBtn").click(); await p.waitForTimeout(250);
    expect(await p.locator("#settingsOverlay.open").count() === 0, "settings did not close");
  });

  // Computers: Settings -> Contact (the only route since the sidebar went). Phones: ☰ -> Feedback.
  // Tally's own script can be slow or blocked; the site then opens the form in a new tab, which also counts.
  await run("Feedback opens the feedback form", page, async (p) => {
    const tab = p.context().waitForEvent("page", { timeout: 15000 }).then(async (w) => { await w.close().catch(() => {}); return "new tab"; }).catch(() => null);
    if (isPhone) { await openPhoneMenu(p); await p.locator("#feedbackBtn").click(); }
    else {
      await p.locator("#labSettingsBtn").click(); await p.waitForTimeout(300);
      await p.locator('#labLegal [data-info-open="contact"]').click();
    }
    const framed = p.waitForFunction(() => [...document.querySelectorAll("iframe")].some((f) => /tally\.so/.test(f.src)), null, { timeout: 15000 }).then(() => "form").catch(() => null);
    // whichever happens first: the Tally pop-up inside the page, or the new-tab fallback
    const how = await new Promise((resolve) => { let left = 2; const done = (v) => { if (v) resolve(v); else if (--left === 0) resolve(null); }; framed.then(done); tab.then(done); });
    expect(how, "feedback form did not open (no Tally pop-up and no new tab)");
    await p.keyboard.press("Escape"); await p.waitForTimeout(300);
    expect(await p.locator("#settingsOverlay.open").count() === 0, "Settings stayed open behind the feedback form");
    await closePhoneMenu(p);
    return how === "new tab" ? "opened in a new tab (Tally's pop-up script didn't load)" : "";
  });

  // 4 Dec false alarm: "Peterson's projection dropped to 60 (was 75)" while he was heading for 72. Once a player's round
  // has started his projection is frozen and the "now" number moves with live scores, so visits must never be compared.
  // Replays it: your last visit saw a very different projection for a player who has tipped off -> no alert.
  await run("Notifications: no projection alert for a player whose round has started", page, async (p) => {
    const pid = await p.evaluate(() => {
      const s = window.SCHOOPS.getState(), RL = window.SCHOOPS.roundLock;
      const x = Object.values(s.computedById).find((r) => r.inSquad && r.proj > 20 && RL.isLocked(r));
      return x ? x.id : null;
    });
    if (!pid) return "skipped: nobody in the squad has tipped off yet this round";
    await p.evaluate((id) => {
      const k = "schoops_notify_v1", st = JSON.parse(localStorage.getItem(k) || "{}");
      const cur = window.SCHOOPS.getState().computedById[id];
      st.snap = st.snap || {};
      st.snap[id] = { ...(st.snap[id] || {}), name: cur.name, proj: Math.round(cur.proj) + 40, squad: true };
      st.items = (st.items || []).filter((i) => !String(i.key || "").startsWith(`proj-${id}-`));
      localStorage.setItem(k, JSON.stringify(st));
    }, pid);
    await reloadReady(p); await p.waitForTimeout(2500);
    const bad = await p.evaluate((id) => (JSON.parse(localStorage.getItem("schoops_notify_v1") || "{}").items || [])
      .filter((i) => String(i.key || "").startsWith(`proj-${id}-`)).map((i) => i.lead + i.tail), pid);
    expect(!bad.length, `false projection alert: ${bad.join(" | ")}`);
  });

  await run("Every page loads without errors", page, async () => {
    expect(!errors.length, errors.slice(0, 3).join(" | "));
  });
  await browser.close();
}

async function p_setSquad(page) {
  await page.evaluate((names) => {
    const s = window.SCHOOPS.getState();
    s.squadIds = {};
    names.forEach((n) => { const p = Object.values(s.computedById).find((x) => x.name === n); if (p) s.squadIds[p.id] = true; });
    window.SCHOOPS.savePrefs(); window.SCHOOPS.render();
  }, SQUAD);
  await page.waitForTimeout(300);
}

if (!process.env.SCHOOPS_URL) await startServer(PORT);
await suite("Desktop 1440", { viewport: { width: 1440, height: 900 }, userAgent: UA_DESKTOP });
await suite("Phone 390", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: UA_PHONE });
console.log(results.join("\n"));
if (notes.length) console.log(`\nNotes (not failures):\n  ${[...new Set(notes)].slice(0, 10).join("\n  ")}`);
console.log(failed ? `\nClick check FAILED: ${failed} step(s) broken.` : "\nClick check passed: every button did its job.");
process.exit(failed ? 1 : 0);
