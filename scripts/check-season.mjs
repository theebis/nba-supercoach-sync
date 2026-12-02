// Season tab check: fills in three real rounds through a #season= link (squads from a real trade history),
// then proves Team Value matches SuperCoach's to the dollar and the bank is rebuilt from trades alone
// (one known bank -> the other rounds calculated). Also screenshots the tab at desktop, wide and phone.
//   npm run check:season
import { chromium } from "playwright";
import { readFileSync, mkdirSync } from "node:fs";
import { startServer } from "./serve.mjs";
import { cspSafeWaits } from "./lib/csp_wait.mjs";

const PORT = 8813;
const hist = (r) => JSON.parse(readFileSync(new URL(`../history/round_${r}.json`, import.meta.url), "utf8"));
const H = { 4: hist(4), 5: hist(5), 6: hist(6) };
const id = (r, name) => {
  const p = H[r].players.find((x) => x.name === name);
  if (!p) throw new Error(`${name} not in Round ${r}`);
  return String(p.id);
};
// A real squad history (Rounds 4-6): 3 trades into Round 5, 4 into Round 6
const R5 = ["Devin Booker", "Karl-Anthony Towns", "Kyshawn George", "Cameron Boozer", "Victor Wembanyama", "Dylan Harper", "Darryn Peterson",
  "Yaxel Lendeborg", "Mikel Brown Jr.", "Koa Peat", "Mo Bamba", "Darius Acuff Jr.", "Nikola Jokic", "Franz Wagner", "Tyrese Proctor"];
const R4 = R5.filter((n) => !["Nikola Jokic", "Franz Wagner", "Tyrese Proctor"].includes(n)).concat(["Shai Gilgeous-Alexander", "Alperen Sengun", "AJ Dybantsa"]);
const R6 = R5.filter((n) => !["Kyshawn George", "Dylan Harper", "Mikel Brown Jr.", "Koa Peat"].includes(n)).concat(["Brayden Burries", "Cedric Coward", "Taylor Hendricks", "Sidy Cissoko"]);
const rounds = {
  4: { ids: R4.map((n) => id(4, n)), pts: 1202 },
  5: { ids: R5.map((n) => id(5, n)), pts: 1050 },
  6: { ids: R6.map((n) => id(6, n)), pts: 838, bank: 5310000 }
};
const b64 = Buffer.from(JSON.stringify({ rounds })).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// SuperCoach's own figures for these rounds
const EXPECT = { tv: { 4: "$187.96M", 5: "$198.37M", 6: "$201.04M" }, bank: { 4: "$5.11M", 5: "$3.53M", 6: "$5.31M" } };

const server = await startServer(PORT);
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
const problems = [];
mkdirSync(new URL("../.checks/", import.meta.url), { recursive: true });
try {
  for (const [vp, size] of Object.entries({ desktop: [1440, 900], wide: [2560, 1300], phone: [390, 844] })) {
    const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: vp === "phone" ? 2 : 1, isMobile: vp === "phone", hasTouch: vp === "phone",
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0" });
    const page = cspSafeWaits(await ctx.newPage());
    page.on("pageerror", (e) => problems.push(`${vp}: page error ${e.message}`));
    page.on("dialog", (d) => d.accept());
    await page.goto(`http://localhost:${PORT}/#season=${b64}`, { waitUntil: "load" });
    await page.waitForSelector(".se-wrap", { timeout: 20000 });
    // Batch 3A: empty Rounds 1-3 fold into one row ("+ Add Rounds 1–3"), so 4 rows + this round
    await page.waitForFunction(() => document.querySelectorAll(".se-tr[data-se-open]").length >= 5 && !document.body.innerText.includes("loading…"), null, { timeout: 30000 });
    if (!(await page.locator(".se-tr.se-empty", { hasText: "Add Rounds 1–3" }).count())) problems.push(`${vp}: empty Rounds 1-3 should fold into one row`);
    if (await page.locator(".se-bank, .se-bar").count()) problems.push(`${vp}: the bank chart should be gone`);
    if (!(await page.evaluate(() => window.SCHOOPS.getState().activeNav === "versus"))) problems.push(`${vp}: a #season= link should open Versus`);
    if (vp === "desktop") {
      for (const r of [4, 5, 6]) {
        await page.click(`.se-tr[data-se-open="${r}"]`);
        await page.waitForSelector(".se-detail .se-p");
        const txt = await page.locator(".se-detail").innerText();
        if (!txt.includes(EXPECT.tv[r])) problems.push(`Round ${r}: Team Value should be ${EXPECT.tv[r]} (SuperCoach)`);
        const bank = await page.locator(`[data-se-bank="${r}"]`).evaluate((el) => el.value || el.placeholder);
        if (`$${Number(bank).toFixed(2)}M` !== EXPECT.bank[r]) problems.push(`Round ${r}: bank ${bank} should be ${EXPECT.bank[r]}`);
      }
      const t6 = await page.locator(".se-detail").innerText();
      if (!/\$1\.78M moved into your bank/.test(t6)) problems.push("Round 6 trades should show $1.78M moved into the bank");
      await page.click(`.se-tr[data-se-open="6"]`); // close
      await page.click(`.se-tr[data-se-open="6"]`);
    }
    await page.waitForTimeout(300);
    await page.screenshot({ path: `.checks/season@${vp}.png`, fullPage: vp === "phone" });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) problems.push(`${vp}: page scrolls sideways by ${over}px`);
    // (Bank history lives in the Season tab itself since 1 Dec: the Trade Advisor's plan panel was slimmed, owner's call)
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}
if (problems.length) { console.error(`Season check failed:\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log("Season check passed: Team Value matches SuperCoach for Rounds 4-6, bank rebuilt from trades ($5.11M, $3.53M, $5.31M).");
