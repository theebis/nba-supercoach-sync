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
// Prices and teams change every round: draw today's (stale hand-typed prices broke the check after the Round 7 rollover)
SQUAD.forEach((s) => { const p = (DATA.players || []).find((x) => x.name === s[0]); if (p) { s[1] = p.team; s[3] = (p.price / 1e6).toFixed(2); } });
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

// The SuperCoach WEBSITE list for a PAST round, drawn like the owner's Round 1 screenshot (30 Nov, came out 4/15):
// two-colour team logos, filled C/VC circles, "Final" + big green scores or "DNP", section bars between starters /
// flex / bench, bench rows grey, a 340px-wide crop, and that round's games (not this round's).
const WEB_R1 = [
  ["Jalen Johnson", "PF", "ATL v HOU", "ATL", 97, "v"], ["Alperen Sengun", "C", "ATL v HOU", "HOU", 83], ["Amen Thompson", "PG", "ATL v HOU", "HOU", 83],
  ["Kevin Durant", "SF", "ATL v HOU", "HOU", 76], ["Yaxel Lendeborg", "FLX", "PHX v GSW", "GSW", 67], ["Shai Gilgeous-Alexander", "PG", "OKC v LAC", "OKC", 166, "c"],
  ["Cameron Boozer", "PF", "SAC v MEM", "MEM", 62], "bar:0 Live | 2 / 2 Completed",
  ["Jayson Tatum", "SF", "BOS v NYK", "BOS", 53], ["Tyrese Haliburton", "SG", "BKN v IND", "IND", 88], "bar:0 Live | 6 / 6 Completed",
  ["AJ Dybantsa", "SF", "CHI v WAS", "WAS", "DNP"], ["Koa Peat", "PF", "PHX v GSW", "PHX", 3], ["Darryn Peterson", "SG", "UTA v LAL", "UTA", 34],
  ["Mo Bamba", "C", "UTA v LAL", "UTA", "DNP"], ["Mikel Brown Jr.", "SG", "BKN v IND", "BKN", 15], ["Darius Acuff Jr.", "PG", "SAC v MEM", "SAC", 36]
];
const LOGO = { ATL: ["#E03A3E", "#C1D32F"], HOU: ["#CE1141", "#000"], GSW: ["#1D428A", "#FFC72C"], OKC: ["#007AC1", "#EF3B24"], MEM: ["#5D76A9", "#12173F"],
  BOS: ["#007A33", "#fff"], IND: ["#002D62", "#FDBB30"], WAS: ["#002B5C", "#E31837"], PHX: ["#1D1160", "#E56020"], UTA: ["#002B5C", "#F9A01B"], BKN: ["#000", "#fff"], SAC: ["#5A2D81", "#63727A"] };
function scWebR1Html() {
  let bench = false;
  const rows = WEB_R1.map((r, i) => {
    if (typeof r === "string") {
      const [live, ...rest] = r.slice(4).split(" | ");
      if (r.includes("6 / 6")) bench = true;
      return `<div style="display:flex;justify-content:space-between;padding:3px 6px;background:#d9d9d9;font-size:9.5px;font-weight:700;color:#555"><span><span style="color:#e66b00">${live}</span> | ${rest.join(" | ")}</span><span>${bench ? "NON S" : "COM"}</span></div>`;
    }
    const [n, pos, game, team, score, badge] = r;
    const [f, ...last] = n.split(" ");
    const [c1, c2] = LOGO[team] || ["#333", "#999"];
    const bg = badge === "c" ? "#fbeee0" : badge === "v" ? "#e7eef8" : bench ? "#e6e6e6" : "#fff";
    const b = badge ? ` <span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${badge === "c" ? "#f39c12" : "#2f6fd6"};color:#fff;font-size:8px;text-align:center;line-height:12px;vertical-align:1px">${badge}</span>` : "";
    return `<div style="display:flex;align-items:center;gap:7px;padding:4px 6px;height:28px;background:${bg};border-bottom:1px solid #e2e2e2">
      <div style="width:26px;height:26px;border-radius:50%;background:conic-gradient(${c1} 0 50%, ${c2} 0 100%);border:1px solid #ccc;flex-shrink:0;position:relative"><div style="position:absolute;inset:7px;border-radius:50%;background:#fff;opacity:.85"></div></div>
      <div style="flex:1;min-width:0"><div style="font-size:12px;color:#222">${f[0]} ${last.join(" ")}${b}</div>
      <div style="font-size:9.5px;color:#777">${pos} | ${game.replace(team, `<b style="color:#444">${team}</b>`)}</div></div>
      <div style="font-size:11.5px;color:#444;width:60px">Final</div>
      <div style="width:44px;text-align:right;font-size:${score === "DNP" ? 14 : 17}px;color:#6aa632">${score}</div></div>`;
  }).join("");
  return `<html><body style="margin:0;background:#fff;font-family:Roboto,Arial,Helvetica,sans-serif;width:340px">${rows}</body></html>`;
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
  const ONLY = process.env.SCHOOPS_IMPORT_ONLY || ""; // e.g. scweb-r1: just that layout (no real fixtures), for quick tries
  for (const layout of ["light", "dark", "scapp", "scweb", "scweb-r1"]) {
    if (ONLY && layout !== ONLY) continue;
    const label = layout;
    const shot = resolve(OUT, `fake-team-${label}.png`);
    // the website crop is small (1x, 345px wide), like the screenshot that came out 11/15
    const small = layout.startsWith("scweb");
    const drawer = await browser.newPage(small ? { viewport: { width: layout === "scweb" ? 345 : 340, height: 600 }, deviceScaleFactor: 1 } : { viewport: { width: 462, height: 900 }, deviceScaleFactor: 2 });
    await drawer.setContent(layout === "scweb-r1" ? scWebR1Html() : layout === "scweb" ? scWebHtml() : layout === "scapp" ? scAppHtml() : teamHtml(layout === "dark"));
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
    if (process.env.SCHOOPS_IMPORT_DEBUG) console.log(`--- text read from ${label}:\n${await page.evaluate(() => window.__lastOcrText)}\n---`);
    await page.screenshot({ path: resolve(OUT, `import-review-${label}.png`) });
    const want = (layout === "scweb-r1" ? WEB_R1.filter((r) => typeof r !== "string") : SQUAD).map((s) => s[0].replace(" Jr.", ""));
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
  if ((!ONLY || ONLY === "real") && existsSync(resolve(FIX, "expected.json"))) {
    const expected = JSON.parse(readFileSync(resolve(FIX, "expected.json"), "utf8"));
    for (const [file, want] of Object.entries(expected)) {
      if (process.env.SCHOOPS_IMPORT_FILE && !file.includes(process.env.SCHOOPS_IMPORT_FILE)) continue;
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      if (OCR_DIR) await serveOcrFromDisk(page);
      await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
      await page.waitForSelector("#tableBody tr", { state: "attached" });
      await page.evaluate(() => window.SchoopsImporter.open());
      await page.setInputFiles("#imFile", resolve(FIX, file));
      await page.waitForSelector(".im-section", { timeout: 180000 });
      const rows = await page.$$eval(".im-row", (els) => els.map((e) => ({ name: e.querySelector(".im-name").textContent.trim(), sure: /Matched/.test(e.textContent), bench: !!e.querySelector(".im-lu.bench"), c: !!e.querySelector(".im-role.c"), v: !!e.querySelector(".im-role.vc") })));
      if (process.env.SCHOOPS_IMPORT_DEBUG) console.log(`--- text read from ${file}:\n${await page.evaluate(() => window.__lastOcrText)}\n---`);
      if (process.env.SCHOOPS_IMPORT_DEBUG) console.log((await page.evaluate(() => window.SchoopsImportMatch.matchText(window.__lastOcrText, Object.values(window.SCHOOPS.getState().computedById)).matches.map((m) => `MATCH ${m.player.name} ${m.confidence}${m.captain ? " C" : ""}${m.vice ? " V" : ""} | ${m.line}`))).join(String.fromCharCode(10)));
      const got = rows.map((r) => r.name);
      const missed = want.filter((n) => !got.includes(n)), extra = got.filter((n) => !want.includes(n)), unsure = rows.filter((r) => !r.sure).map((r) => r.name);
      console.log(`real ${file}: found ${want.length - missed.length}/${want.length}${extra.length ? `, wrong extras: ${extra.join(", ")}` : ""}${missed.length ? `, missed: ${missed.join(", ")}` : ""}${unsure.length ? `, to confirm: ${unsure.join(", ")}` : ", all sure"}${rows.some((r) => r.bench) ? ` · bench read: ${rows.filter((r) => r.bench).map((r) => r.name).join(", ")}` : ""}`);
      // Rivals v2: the bench as shown in the screenshot (private expected_bench.json, when listed)
      const benchFile = resolve(FIX, "expected_bench.json");
      const wantBench = existsSync(benchFile) ? JSON.parse(readFileSync(benchFile, "utf8"))[file] : null;
      if (wantBench) {
        const gotBench = rows.filter((r) => r.bench).map((r) => r.name);
        const bad = wantBench.filter((n) => !gotBench.includes(n)).concat(gotBench.filter((n) => !wantBench.includes(n)));
        console.log(`   bench ${bad.length ? `WRONG (${bad.join(", ")})` : "right"}`);
        if (bad.length) failed = true;
      }
      // Captain / vice-captain as shown (private expected_roles.json: { file: { c, v } }, when listed)
      const rolesFile = resolve(FIX, "expected_roles.json");
      const wantRoles = existsSync(rolesFile) ? JSON.parse(readFileSync(rolesFile, "utf8"))[file] : null;
      if (wantRoles) {
        const gc = rows.filter((r) => r.c).map((r) => r.name), gv = rows.filter((r) => r.v).map((r) => r.name);
        const ok = gc.length === 1 && gc[0] === wantRoles.c && (!wantRoles.v || (gv.length === 1 && gv[0] === wantRoles.v));
        console.log(`   captain ${gc.join("+") || "none"}, VC ${gv.join("+") || "none"}: ${ok ? "right" : `WRONG (want C ${wantRoles.c}${wantRoles.v ? `, VC ${wantRoles.v}` : ""})`}`);
        if (!ok) failed = true;
      }
      if (missed.length || extra.length) failed = true;
      await page.close();
    }
  }
  // Whole H2H matchup screenshots (both teams side by side; private expected_matchup.json: { file: { left, right } }
  // with ids = 15 names, c, v, nonScoring = the 6 in the bottom group). Opened as the H2H opponent import with your
  // squad = one side: it must keep exactly the OTHER side, with its captain, VC and non-scoring group. Both ways round.
  const mFile = resolve(FIX, "expected_matchup.json");
  if ((!ONLY || ONLY === "real" || ONLY === "matchup") && existsSync(mFile)) {
    for (const [file, M] of Object.entries(JSON.parse(readFileSync(mFile, "utf8")))) {
      for (const [mine, theirs] of [["left", "right"], ["right", "left"]]) {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        if (OCR_DIR) await serveOcrFromDisk(page);
        await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
        await page.waitForSelector("#tableBody tr", { state: "attached" });
        await page.evaluate((names) => {
          const st = window.SCHOOPS.getState();
          const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
          st.squadIds = {};
          names.forEach((n) => { const p = Object.values(st.computedById).find((x) => norm(x.name) === norm(n)); if (p) st.squadIds[p.id] = true; });
          window.__probeDebug = [];
          window.SchoopsImporter.open({ target: "rival", matchup: true, title: "Opponent", onSave() {} });
        }, M[mine].ids);
        await page.setInputFiles("#imFile", resolve(FIX, file));
        await page.waitForSelector(".im-section", { timeout: 300000 });
        const rows = await page.$$eval(".im-row", (els) => els.map((e) => ({ name: e.querySelector(".im-name").textContent.trim(), sure: /Matched/.test(e.textContent), bench: !!e.querySelector(".im-lu.bench"), c: !!e.querySelector(".im-role.c"), v: !!e.querySelector(".im-role.vc") })));
        if (process.env.SCHOOPS_IMPORT_DEBUG) console.log((await page.evaluate(() => window.__probeDebug)).join(String.fromCharCode(10)));
        if (process.env.SCHOOPS_IMPORT_DEBUG) console.log(`--- text read from ${file} (you = ${mine}):\n${await page.evaluate(() => window.__lastOcrText)}\n---`);
        const want = M[theirs];
        const got = rows.map((r) => r.name);
        const missed = want.ids.filter((n) => !got.includes(n)), extra = got.filter((n) => !want.ids.includes(n)), unsure = rows.filter((r) => !r.sure).map((r) => r.name);
        const gc = rows.filter((r) => r.c).map((r) => r.name), gv = rows.filter((r) => r.v).map((r) => r.name);
        const gb = rows.filter((r) => r.bench).map((r) => r.name);
        const roleOk = gc.length === 1 && gc[0] === want.c && gv.length === 1 && gv[0] === want.v;
        const benchBad = (want.nonScoring || []).filter((n) => !gb.includes(n)).concat(gb.filter((n) => !(want.nonScoring || []).includes(n)));
        console.log(`matchup ${file} (you = ${mine}): opponent ${want.ids.length - missed.length}/${want.ids.length}${extra.length ? `, wrong extras: ${extra.join(", ")}` : ""}${missed.length ? `, missed: ${missed.join(", ")}` : ""}${unsure.length ? `, to confirm: ${unsure.join(", ")}` : ", all sure"}; C ${gc.join("+") || "none"}, VC ${gv.join("+") || "none"} ${roleOk ? "right" : "WRONG"}; non-scoring ${benchBad.length ? `WRONG (${benchBad.join(", ")})` : "right"}`);
        if (missed.length || extra.length || !roleOk || benchBad.length) failed = true;
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (failed) { console.error("Import check FAILED (every layout must find 15/15 with no wrong extras)"); process.exit(1); }
console.log("Import check passed.");
