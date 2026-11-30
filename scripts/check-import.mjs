// End-to-end check of screenshot import: draws fake team screenshots (light + dark, names written
// SuperCoach-style with initials, prices and scores), uploads them through the real import window,
// lets Tesseract read them in the browser, and reports how many of the 15 players were found.
// Three layouts: a plain light list, a dark list, and one drawn like the SuperCoach app (orange board, white names
// on coloured bars for C/VC, position headings, names cut short) — the real app beat the plain ones on 30 Nov.
//   npm run check:import
//   SCHOOPS_OCR_DIR=<folder with tesseract.js, tesseract.js-core, @tesseract.js-data> npm run check:import
//     (serves the text reader from disk where jsDelivr is blocked, e.g. cloud sessions)
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "./serve.mjs";

const OUT = resolve(import.meta.dirname, "..", ".checks");
const PORT = 8796;
const SQUAD = [
  ["Nikola Jokic", "DEN", "C", "27.88"], ["Victor Wembanyama", "SAS", "PF/C", "27.19"], ["Tyrese Maxey", "PHI", "PG/SG", "18.96"],
  ["Devin Booker", "PHX", "SG/PG", "15.79"], ["Jaden McDaniels", "MIN", "PF/SF", "14.11"], ["Jalen Smith", "CHI", "PF/C", "12.51"],
  ["Darius Acuff Jr.", "SAC", "PG", "9.71"], ["Aday Mara", "OKC", "C", "8.75"], ["AJ Dybantsa", "WAS", "SF/PF", "7.83"],
  ["Jaylen Brown", "PHI", "SF/SG", "17.37"], ["Mike Conley", "BOS", "PG", "5.12"], ["Dyson Daniels", "ATL", "SG/PG", "15.31"],
  ["Karl-Anthony Towns", "NYK", "PF/C", "20.38"], ["Brayden Burries", "MIL", "SG/PG", "7.40"], ["Svi Mykhailiuk", "UTA", "SG/SF", "5.52"]
];
const short = (n) => { const [f, ...r] = n.split(" "); return `${f[0]}. ${r.join(" ")}`; };

// The SuperCoach app's team board: position headings, two cards per row, bench column, white names on
// black bars, the captain's bar orange and the VC's blue, long names cut short with "...".
// A real opponent for each team this round (the app card shows who he plays, never his own team)
const DATA = JSON.parse(readFileSync(resolve(import.meta.dirname, "..", "supercoach_data.json"), "utf8"));
const OPP = {};
((DATA.fixtures || {})[String(DATA.round)] || []).forEach((g) => { OPP[g.home] ||= `v ${g.away}`; OPP[g.away] ||= `@ ${g.home}`; });

function scAppHtml() {
  const cut = (n) => { const s = short(n); return s.length > 12 ? `${s.slice(0, 10)}...` : s; };
  const card = ([n, t], i) => {
    const bar = i === 0 ? "#F6A31B" : i === 1 ? "#2D7FF9" : "#111";
    return `<div style="width:126px;border-radius:6px;overflow:hidden;background:#f9dcc4;margin:0 4px 8px 0;display:inline-block;vertical-align:top">
      <div style="background:${bar};color:#fff;font-weight:700;font-size:13px;padding:4px 6px;display:flex;justify-content:space-between">${cut(n)}<span style="background:#2c3;color:#fff;font-size:9px;padding:1px 3px;border-radius:3px">FINAL</span></div>
      <div style="display:flex;justify-content:space-between;padding:6px;font-size:12px;color:#333"><span>${OPP[t] || "v ---"}</span><b style="color:#a0522d;font-size:17px">${40 + ((i * 17) % 70)}</b></div></div>`;
  };
  const head = (h) => `<div style="margin:6px auto;width:140px;text-align:center;background:#d84a1b;color:#fff;font-weight:700;font-size:13px;border-radius:6px;padding:4px">${h}</div>`;
  const starters = [[0, 1, "Point Guards"], [2, 3, "Shooting Guards"], [4, null, "Centre"], [5, 6, "Small Forwards"], [7, 8, "Power Forwards"], [9, null, "Flex"]];
  const left = starters.map(([a, b, h]) => head(h) + `<div style="text-align:center">${card(SQUAD[a], a)}${b !== null ? card(SQUAD[b], b) : ""}</div>`).join("");
  const bench = SQUAD.slice(10).map((p, k) => card(p, 10 + k)).join("");
  return `<html><body style="margin:0;background:#f07a1a;font-family:Arial,Helvetica,sans-serif;width:430px;padding:10px;display:flex;gap:6px">
    <div style="flex:2">${left}</div><div style="flex:1"><div style="color:#7a3b10;font-weight:700;font-size:15px;margin:8px 0">Bench</div>${bench}</div></body></html>`;
}

// The SuperCoach WEBSITE list view (30 Nov, a rival's team): one row per player, initial without a full stop
// ("B Burries"), a circled C/VC letter, "PG | MIL v OKC", status and score; captain/VC rows tinted; often a small crop.
function scWebHtml() {
  const games = {};
  ((DATA.fixtures || {})[String(DATA.round)] || []).forEach((g) => { games[g.home] ||= `${g.home} v ${g.away}`; games[g.away] ||= `${g.home} v ${g.away}`; });
  const row = ([n, t, pos], i) => {
    const [f, ...rest] = n.split(" ");
    const bg = i === 0 ? "#fbe9d9" : i === 1 ? "#e3ecf7" : i % 2 ? "#ececec" : "#fff";
    const badge = i === 0 ? "C" : i === 1 ? "V" : "";
    return `<div style="display:flex;align-items:center;gap:8px;padding:5px 8px;background:${bg};border-bottom:1px solid #ddd">
      <div style="width:28px;height:28px;border-radius:50%;background:#1d428a;flex-shrink:0"></div>
      <div style="flex:1;min-width:0"><div style="font-size:12.5px;color:#222">${f[0]} ${rest.join(" ")}${badge ? ` <span style="display:inline-block;width:12px;height:12px;border:1px solid #555;border-radius:50%;font-size:8px;text-align:center;line-height:12px">${badge}</span>` : ""}</div>
      <div style="font-size:10.5px;color:#666">${pos.split("/")[0]} | ${(games[t] || `${t} v ---`).replace(t, `<b>${t}</b>`)}</div></div>
      <div style="font-size:12px;color:#555;width:46px">Final</div>
      <div style="text-align:right;width:34px"><div style="font-size:17px;color:#6aa632">${40 + ((i * 17) % 70)}</div><div style="font-size:9px;color:#999">${30 + ((i * 13) % 60)}</div></div></div>`;
  };
  return `<html><body style="margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;width:345px">
    <div style="font-size:10px;color:#e66b00;padding:3px 8px;background:#f4f4f4">1 Live | 0 / 1 Completed</div>${SQUAD.map(row).join("")}</body></html>`;
}

function teamHtml(dark) {
  const bg = dark ? "#121417" : "#f4f5f7", fg = dark ? "#f2f2f2" : "#16181c", sub = dark ? "#8b9099" : "#6b7280", card = dark ? "#1c1f24" : "#ffffff";
  const rows = SQUAD.map(([n, t, p, $], i) => `
    <div style="display:flex;align-items:center;gap:12px;padding:10px 14px;background:${card};border-radius:10px;margin-bottom:8px">
      <div style="width:34px;height:34px;border-radius:50%;background:${dark ? "#2a2e35" : "#dfe3ea"}"></div>
      <div style="flex:1"><div style="font-weight:700;font-size:15px">${i % 3 === 0 ? n : short(n)}</div>
      <div style="font-size:12px;color:${sub}">${t} · ${p}</div></div>
      <div style="text-align:right;font-size:13px">$${$}M<div style="color:${sub};font-size:12px">${40 + ((i * 17) % 70)} pts</div></div>
    </div>`).join("");
  return `<html><body style="margin:0;background:${bg};color:${fg};font-family:Arial,Helvetica,sans-serif;width:430px;padding:16px">
    <div style="font-weight:800;font-size:20px;margin-bottom:4px">MY TEAM</div>
    <div style="color:${sub};font-size:13px;margin-bottom:12px">Round 6 · Bank $0.40M · Trades 2</div>${rows}</body></html>`;
}

const OCR_DIR = process.env.SCHOOPS_OCR_DIR || "";
async function serveOcrFromDisk(page) {
  await page.route(/cdn\.jsdelivr\.net\/npm\//, (r) => {
    const p = decodeURIComponent(new URL(r.request().url()).pathname.replace(/^\/npm\//, "")).replace(/^(@[^/]+\/[^/@]+|[^/@]+)@[^/]+/, "$1");
    const f = resolve(OCR_DIR, p);
    if (!existsSync(f)) return r.fulfill({ status: 404 });
    const type = f.endsWith(".wasm") ? "application/wasm" : f.endsWith(".js") ? "text/javascript" : "application/octet-stream";
    return r.fulfill({ status: 200, body: readFileSync(f), contentType: type, headers: { "access-control-allow-origin": "*" } });
  });
}

await mkdir(OUT, { recursive: true });
const server = await startServer(PORT);
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
let failed = false;
try {
  for (const layout of ["light", "dark", "scapp", "scweb"]) {
    const label = layout;
    const shot = resolve(OUT, `fake-team-${label}.png`);
    // the website crop is small (1x, 345px wide), like the screenshot that came out 11/15
    const drawer = await browser.newPage(layout === "scweb" ? { viewport: { width: 345, height: 700 }, deviceScaleFactor: 1 } : { viewport: { width: 462, height: 900 }, deviceScaleFactor: 2 });
    await drawer.setContent(layout === "scweb" ? scWebHtml() : layout === "scapp" ? scAppHtml() : teamHtml(layout === "dark"));
    await drawer.screenshot({ path: shot, fullPage: true });
    await drawer.close();

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    if (OCR_DIR) await serveOcrFromDisk(page);
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
    await page.waitForSelector("#tableBody tr", { state: "attached" });
    await page.evaluate(() => window.SchoopsImporter.open());
    await page.setInputFiles("#imFile", shot);
    await page.waitForSelector(".im-section", { timeout: 120000 });
    const found = await page.$$eval(".im-row .im-name", (els) => els.map((e) => e.textContent.trim()));
    await page.screenshot({ path: resolve(OUT, `import-review-${label}.png`) });
    const want = SQUAD.map((s) => s[0].replace(" Jr.", ""));
    const hits = want.filter((n) => found.some((f) => f.replace(" Jr.", "") === n));
    const extra = found.filter((f) => !want.includes(f.replace(" Jr.", "")));
    console.log(`${label}: found ${hits.length}/15${extra.length ? `, wrong extras: ${extra.join(", ")}` : ""}${hits.length < 15 ? `, missed: ${want.filter((n) => !hits.includes(n)).join(", ")}` : ""}`);
    // The owner's rule: import must not make mistakes. Every layout must find all 15 with no wrong extras.
    if (hits.length < 15 || extra.length > 0) failed = true;
    await page.close();
  }
  // Real screenshots people have sent (kept private in .private/import-fixtures, never published):
  // each must give exactly its 15 players, all sure ("Matched"), nothing extra
  const FIX = resolve(import.meta.dirname, "..", ".private", "import-fixtures");
  if (existsSync(resolve(FIX, "expected.json"))) {
    const expected = JSON.parse(readFileSync(resolve(FIX, "expected.json"), "utf8"));
    for (const [file, want] of Object.entries(expected)) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      if (OCR_DIR) await serveOcrFromDisk(page);
      await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
      await page.waitForSelector("#tableBody tr", { state: "attached" });
      await page.evaluate(() => window.SchoopsImporter.open());
      await page.setInputFiles("#imFile", resolve(FIX, file));
      await page.waitForSelector(".im-section", { timeout: 180000 });
      const rows = await page.$$eval(".im-row", (els) => els.map((e) => ({ name: e.querySelector(".im-name").textContent.trim(), sure: /Matched/.test(e.textContent) })));
      const got = rows.map((r) => r.name);
      const missed = want.filter((n) => !got.includes(n)), extra = got.filter((n) => !want.includes(n)), unsure = rows.filter((r) => !r.sure).map((r) => r.name);
      console.log(`real ${file}: found ${want.length - missed.length}/${want.length}${extra.length ? `, wrong extras: ${extra.join(", ")}` : ""}${missed.length ? `, missed: ${missed.join(", ")}` : ""}${unsure.length ? `, to confirm: ${unsure.join(", ")}` : ", all sure"}`);
      if (missed.length || extra.length) failed = true;
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (failed) { console.error("Import check FAILED (every layout must find 15/15 with no wrong extras)"); process.exit(1); }
console.log("Import check passed.");
