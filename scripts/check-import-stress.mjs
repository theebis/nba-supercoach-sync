// Import stress test: random squads built to be hard (shared surnames with the same initial, Jr./II/III,
// hyphenated names, initials that look like roman numerals or C/VC badges), drawn in four layouts like the
// real SuperCoach screens, read by the real importer, and scored:
//   right  = the player he is,  wrong = a player who isn't in the squad,  missed = not found,
//   asked  = marked "Check" (fine when two players really can't be told apart from the screenshot)
//   npm run check:import-stress [-- squads]     (SCHOOPS_OCR_DIR as for check:import where jsDelivr is blocked)
import { chromium } from "playwright";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "./serve.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".checks", "stress");
mkdirSync(OUT, { recursive: true });
const N = Number(process.argv[2]) || 6;
const DATA = JSON.parse(readFileSync(resolve(ROOT, "supercoach_data.json"), "utf8"));
const OCR_DIR = process.env.SCHOOPS_OCR_DIR || "";

// ---- squads designed to be hard ----
let seed = 20261130;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pickFrom = (arr) => arr[Math.floor(rnd() * arr.length)];
const surname = (n) => n.replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/, "").split(" ").slice(-1)[0];
const players = DATA.players.filter((p) => p.games > 0);
const groups = {};
players.forEach((p) => { (groups[surname(p.name)] ||= []).push(p); });
const shared = Object.values(groups).filter((g) => g.length > 1).flat();
const suffix = players.filter((p) => /(Jr\.?|II|III|IV)$/.test(p.name));
const hyphen = players.filter((p) => p.name.includes("-"));
const vic = players.filter((p) => /^[VIC]/.test(p.name));
function squad() {
  const s = new Map();
  const add = (p) => { if (p && s.size < 15) s.set(p.id, p); };
  for (let i = 0; i < 6; i++) add(pickFrom(shared));
  for (let i = 0; i < 2; i++) add(pickFrom(suffix));
  for (let i = 0; i < 2; i++) add(pickFrom(hyphen));
  add(pickFrom(vic));
  const byOwn = [...players].sort((a, b) => (b.owned || 0) - (a.owned || 0)).slice(0, 120);
  while (s.size < 15) add(pickFrom(byOwn));
  return [...s.values()];
}

// ---- layouts ----
const games = {};
((DATA.fixtures || {})[String(DATA.round)] || []).forEach((g) => { games[g.home] ||= g; games[g.away] ||= g; });
const short = (n, dot) => { const [f, ...r] = n.split(" "); return `${f[0]}${dot ? "." : ""} ${r.join(" ")}`; };
const opp = (t) => { const g = games[t]; return g ? (g.home === t ? `v ${g.away}` : `@ ${g.home}`) : "v ---"; };
const game = (t) => { const g = games[t]; return g ? `${g.home} v ${g.away}`.replace(t, `<b>${t}</b>`) : `<b>${t}</b> v ---`; };
const badge = (i) => (i === 0 ? "C" : i === 1 ? "V" : "");
const circ = (b) => (b ? `<span style="display:inline-block;width:12px;height:12px;border:1px solid #555;border-radius:50%;font-size:8px;text-align:center;line-height:12px">${b}</span>` : "");
const pos = (p) => String(p.pos || "UTIL").split("/")[0];

const LAYOUTS = {
  // SuperCoach website list, name on the left, badge after the name, small crop
  web: (sq) => ({ w: 345, dpr: 1, html: `<body style="margin:0;background:#fff;font-family:Arial;width:345px">${sq.map((p, i) => `
    <div style="display:flex;align-items:center;gap:8px;padding:5px 8px;background:${i === 0 ? "#fbe9d9" : i === 1 ? "#e3ecf7" : i % 2 ? "#ececec" : "#fff"};border-bottom:1px solid #ddd">
      <div style="width:28px;height:28px;border-radius:50%;background:#1d428a"></div>
      <div style="flex:1"><div style="font-size:12.5px;color:#222">${short(p.name, false)} ${circ(badge(i))}</div><div style="font-size:10.5px;color:#666">${pos(p)} | ${game(p.team)}</div></div>
      <div style="font-size:12px;color:#555;width:46px">Final</div><div style="font-size:17px;color:#6aa632;width:34px;text-align:right">${40 + ((i * 17) % 70)}</div></div>`).join("")}</body>` }),
  // Website list mirrored (score left, name right, badge BEFORE the name), like a rival's view
  mirror: (sq) => ({ w: 342, dpr: 1, html: `<body style="margin:0;background:#fff;font-family:Arial;width:342px">${sq.map((p, i) => `
    <div style="display:flex;align-items:center;gap:8px;padding:5px 8px;background:${i === 0 ? "#fbe9d9" : i === 1 ? "#e3ecf7" : "#fff"};border-bottom:1px solid #ddd">
      <div style="font-size:17px;color:#6aa632;width:34px">${40 + ((i * 17) % 70)}</div><div style="font-size:12px;color:#555;flex:1">Final</div>
      <div style="text-align:right"><div style="font-size:12.5px;color:#222">${circ(badge(i))} ${short(p.name, false)}</div><div style="font-size:10.5px;color:#666">${pos(p)} | ${game(p.team)}</div></div>
      <div style="width:28px;height:28px;border-radius:50%;background:#1d428a"></div></div>`).join("")}</body>` }),
  // SuperCoach app board: white names on black bars (orange for C, blue for VC), opponent under, names cut short
  app: (sq) => {
    const cut = (n) => { const s = short(n, true); return s.length > 12 ? `${s.slice(0, 10)}...` : s; };
    const card = (p, i) => `<div style="width:126px;border-radius:6px;overflow:hidden;background:#f9dcc4;margin:0 4px 8px 0;display:inline-block;vertical-align:top">
      <div style="background:${i === 0 ? "#F6A31B" : i === 1 ? "#2D7FF9" : "#111"};color:#fff;font-weight:700;font-size:13px;padding:4px 6px;display:flex;justify-content:space-between">${cut(p.name)}<span style="background:#2c3;font-size:9px;padding:1px 3px;border-radius:3px">FINAL</span></div>
      <div style="display:flex;justify-content:space-between;padding:6px;font-size:12px;color:#333"><span>${opp(p.team)}</span><b style="color:#a0522d;font-size:17px">${40 + ((i * 17) % 70)}</b></div></div>`;
    const rows = [[0, 1], [2, 3], [4], [5, 6], [7, 8], [9]];
    const left = rows.map((r) => `<div style="margin:6px auto;width:140px;text-align:center;background:#d84a1b;color:#fff;font-weight:700;font-size:13px;border-radius:6px;padding:4px">${["Point Guards", "Shooting Guards", "Centre", "Small Forwards", "Power Forwards", "Flex"][rows.indexOf(r)]}</div><div style="text-align:center">${r.map((k) => card(sq[k], k)).join("")}</div>`).join("");
    return { w: 462, dpr: 2, html: `<body style="margin:0;background:#f07a1a;font-family:Arial;width:430px;padding:10px;display:flex;gap:6px"><div style="flex:2">${left}</div><div style="flex:1"><div style="color:#7a3b10;font-weight:700;font-size:15px;margin:8px 0">Bench</div>${sq.slice(10).map((p, k) => card(p, 10 + k)).join("")}</div></body>` };
  },
  // Plain dark list with full names and prices (a typed or other app's list)
  dark: (sq) => ({ w: 430, dpr: 2, html: `<body style="margin:0;background:#121417;color:#eee;font-family:Arial;width:430px;padding:12px">${sq.map((p, i) => `
    <div style="display:flex;justify-content:space-between;padding:9px 12px;background:#1c1f24;border-radius:9px;margin-bottom:6px"><div><b style="font-size:14px">${i % 2 ? p.name : short(p.name, true)}</b>${i === 0 ? " (C)" : ""}<div style="font-size:11px;color:#8b9099">${p.team} · ${p.pos}</div></div><div style="font-size:13px">$${(p.price / 1e6).toFixed(2)}M</div></div>`).join("")}</body>` })
};

// ---- run ----
const server = await startServer(8788);
const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
const tally = {};
const notes = [];
try {
  for (let s = 0; s < N; s++) {
    const sq = squad();
    for (const [name, make] of Object.entries(LAYOUTS)) {
      // SCHOOPS_STRESS_ONLY="0:app,1:web": rerun just those squad/layout pairs (squads are still drawn in order)
      const only = process.env.SCHOOPS_STRESS_ONLY;
      if (only && !only.split(",").includes(`${s}:${name}`)) continue;
      const { w, dpr, html } = make(sq);
      const shot = resolve(OUT, `s${s}-${name}.png`);
      const d = await browser.newPage({ viewport: { width: w, height: 900 }, deviceScaleFactor: dpr });
      await d.setContent(`<html>${html}</html>`);
      await d.screenshot({ path: shot, fullPage: true });
      await d.close();
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      if (OCR_DIR) {
        await page.route(/cdn\.jsdelivr\.net\/npm\//, (r) => {
          const p = decodeURIComponent(new URL(r.request().url()).pathname.replace(/^\/npm\//, "")).replace(/^(@[^/]+\/[^/@]+|[^/@]+)@[^/]+/, "$1");
          const f = resolve(OCR_DIR, p);
          if (!existsSync(f)) return r.fulfill({ status: 404 });
          return r.fulfill({ status: 200, body: readFileSync(f), contentType: f.endsWith(".wasm") ? "application/wasm" : f.endsWith(".js") ? "text/javascript" : "application/octet-stream", headers: { "access-control-allow-origin": "*" } });
        });
      }
      await page.goto("http://localhost:8788/", { waitUntil: "load" });
      await page.waitForSelector("#tableBody tr", { state: "attached" });
      await page.evaluate(() => window.SchoopsImporter.open());
      await page.setInputFiles("#imFile", shot);
      await page.waitForSelector(".im-section", { timeout: 240000 });
      const rows = await page.$$eval(".im-row", (els) => els.map((e) => ({ name: e.querySelector(".im-name").textContent.trim(), sure: /Matched/.test(e.textContent), alts: [...e.querySelectorAll("[data-pid]")].map((a) => a.textContent.trim()) })));
      const ocr = await page.evaluate(() => window.__lastOcrText || "");
      await page.close();
      const want = new Set(sq.map((p) => p.name));
      const t = (tally[name] ||= { squads: 0, right: 0, wrong: 0, missed: 0, askedFair: 0, askedWrong: 0, perfect: 0 });
      t.squads++;
      let right = 0, wrong = 0;
      rows.forEach((r) => {
        if (want.has(r.name)) { right++; if (!r.sure) t.askedFair++; }
        else if (!r.sure && r.alts.some((a) => want.has(a))) { t.askedWrong++; notes.push(`${name} s${s}: asked "${r.name}?" (right one, ${r.alts.find((a) => want.has(a))}, offered)`); }
        else {
          wrong++;
          const sur = r.name.replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/, "").split(" ").slice(-1)[0];
          const seen = ocr.split("\n").filter((l) => l.toLowerCase().includes(sur.toLowerCase().slice(0, 5))).slice(0, 3).join(" ‖ ");
          notes.push(`${name} s${s}: WRONG ${r.name}${r.sure ? " (sure!)" : " (asked)"}${seen ? `  [read: ${seen}]` : ""}`);
        }
      });
      const missed = [...want].filter((n) => !rows.some((r) => r.name === n) && !rows.some((r) => !r.sure && r.alts.includes(n)));
      missed.forEach((n) => {
        const sur = n.replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/, "").split(" ").slice(-1)[0].toLowerCase().slice(0, 4);
        const seen = ocr.split("\n").filter((l) => l.toLowerCase().includes(sur)).slice(0, 3).join(" ‖ ");
        notes.push(`${name} s${s}: missed ${n}${seen ? `  [read: ${seen}]` : ""}`);
      });
      t.right += right; t.wrong += wrong; t.missed += missed.length;
      if (right === 15 && !wrong) t.perfect++;
      console.log(`squad ${s} ${name.padEnd(6)} right ${right}/15  wrong ${wrong}  missed ${missed.length}`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
console.log("\nLayout  | perfect squads | players right | wrong | missed | asked (right one listed)");
for (const [k, t] of Object.entries(tally)) {
  const n = t.squads * 15;
  console.log(`${k.padEnd(7)} | ${t.perfect}/${t.squads} | ${((t.right / n) * 100).toFixed(1)}% | ${t.wrong} | ${t.missed} | ${t.askedFair + t.askedWrong}`);
}
if (notes.length) console.log("\nDetails:\n- " + notes.join("\n- "));
