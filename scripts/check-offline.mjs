// Installable app check: the manifest and icons load, the offline layer (sw.js) installs, and with the
// network cut the site still opens with its players (from the saved copy). Then back online it updates.
//   npm run check:offline
import { chromium } from "playwright";
import { startServer } from "./serve.mjs";

const PORT = 8794;
const server = await startServer(PORT);
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
const fails = [];
const ok = (c, m) => { if (c) console.log(`ok   ${m}`); else fails.push(m); };
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const url = `http://localhost:${PORT}/?sw=1`;
  await page.goto(url);
  await page.waitForSelector(".m-card", { timeout: 30000 });
  const man = await page.evaluate(async () => {
    const r = await fetch(document.querySelector('link[rel="manifest"]').href); const j = await r.json();
    const icons = await Promise.all(j.icons.map((i) => fetch(i.src).then((x) => x.ok)));
    return { name: j.short_name, display: j.display, icons: icons.every(Boolean) };
  });
  // short_name is what sits under the Home Screen icon ("SC Lab" since the 3 Dec rebrand)
  ok(man.name === "SC Lab" && man.display === "standalone" && man.icons, `manifest + icons load (${JSON.stringify(man)})`);
  const ready = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
  ok(ready, "offline layer installed");
  // Let the controlled page fetch the data once through the worker, so it's saved
  await page.reload(); await page.waitForSelector(".m-card", { timeout: 30000 });
  await page.waitForTimeout(500);
  await ctx.setOffline(true);
  await page.reload(); 
  const cards = await page.waitForSelector(".m-card", { timeout: 20000 }).then(() => page.locator(".m-card").count()).catch(() => 0);
  ok(cards > 20, `offline: the site opens with ${cards} players from the saved copy`);
  await ctx.setOffline(false);
  await page.reload(); await page.waitForSelector(".m-card", { timeout: 30000 });
  ok(true, "back online: loads normally");
} finally {
  await browser.close(); server.close();
}
if (fails.length) { console.error(`\nOffline check FAILED:\n- ${fails.join("\n- ")}`); process.exit(1); }
console.log("\nOffline check passed.");
