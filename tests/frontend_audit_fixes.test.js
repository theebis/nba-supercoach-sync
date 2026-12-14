import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import "../pricing.js";

const P = globalThis.SchoopsPricing;
const ROOT = path.resolve(import.meta.dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("usDay converts NBA tip-off UTC timestamps to US Eastern calendar dates (fixes Sydney +11h flip)", () => {
  // Dec 16 01:00 UTC = Dec 15 20:00 EST (US game day is Dec 15), while in Sydney (+11h) it is Dec 16 12:00!
  const usDay = (ms) => new Date(ms - 5 * 3600000).toISOString().slice(0, 10);
  const tipMs = Date.parse("2026-12-16T01:00:00Z");
  assert.equal(usDay(tipMs), "2026-12-15");
  // Return date Dec 16 should NOT count a Dec 15 EST game as available
  assert.equal(usDay(tipMs) >= "2026-12-16", false);
  // Dec 17 00:30 UTC = Dec 16 19:30 EST -> DOES count on or after Dec 16
  assert.equal(usDay(Date.parse("2026-12-17T00:30:00Z")), "2026-12-16");
  assert.equal(usDay(Date.parse("2026-12-17T00:30:00Z")) >= "2026-12-16", true);

  const html = read("index.html");
  assert.match(html, /const usDay = \(ms\) => new Date\(ms - 5 \* 3600000\)\.toISOString\(\)\.slice\(0, 10\);/);
  assert.match(html, /map\(\(g\) => usDay\(Date\.parse\(g\.t\)\)\)/);
});

test("BE likely-games rule with fallback aligns dist with expectedPriceMid and keeps <50% players visible", () => {
  // Player with 3 scheduled games, odds [0.9, 0.9, 0.9], ppg 25, price $16M -> likelyGames=3
  const p = { price: 16000000, games: 3, seasonGames: 15, formHistory: [[5, 70, 3, 15800000], [6, 75, 3, 16000000]] };
  const odds = [0.9, 0.9, 0.9];
  const ppg = 25;
  const likelyLeft = odds.filter((c) => c >= 0.5).length;
  const be = P.calcBreakeven(p, P.DEFAULT_MAGIC_NUMBER, likelyLeft);
  const distAligned = Math.round(likelyLeft * ppg - be);
  const newPrice = P.expectedPriceMid(p, { pts: 0, gp: 0, odds, ppg });
  assert.equal(Math.sign(distAligned), Math.sign(newPrice - p.price));

  // Low-chance player (all odds 0.35 < 0.5): likelyGames = 0, falls back to activeGames = 3 so BE is NOT hidden
  const lowOdds = [0.35, 0.35, 0.35];
  const likely0 = lowOdds.filter((c) => c >= 0.5).length;
  const active3 = lowOdds.filter((c) => c > 0.01).length;
  const beGames = likely0 > 0 ? likely0 : active3;
  assert.equal(likely0, 0);
  assert.equal(beGames, 3);
  assert.ok(P.calcBreakeven(p, P.DEFAULT_MAGIC_NUMBER, beGames) !== null);
});

test("index.html and mobile.js implement likely-games BE fallback, at-floor tag, Out-all-round gap suppression, and Suspension handling", () => {
  const html = read("index.html");
  assert.match(html, /const likelyLeft = odds\.filter\(\(c\) => c >= 0\.5\)\.length;/);
  assert.match(html, /const atFloor = base\.price >= P\.RAW_FLOOR && base\.price <= 3810000;/);
  assert.match(html, /st\.startsWith\("out"\) \|\| st\.startsWith\("susp"\)/);
  assert.match(html, /at floor/);

  const mob = read("mobile.js");
  assert.match(mob, /rf\.atFloor && p\.priceChange >= 0/);
  assert.match(mob, /if \(d === null \|\| d === undefined\) return `<span class="\$\{cls\}">\$\{p\.be\}<\/span>`;/);
});

test("tradelab.js uses official-NBA 3-season injury miss rates, missed-streak split, and shared isOutNow", () => {
  const tl = read("tradelab.js");
  assert.match(tl, /if \(S && typeof S\.isOutNow === "function"\) return S\.isOutNow\(p\);/);
  assert.match(tl, /if \(off\) return off === "out";/);
  assert.match(tl, /return \/\^\(out\|susp\)\/i\.test\(String\(p\.injuryStatus \|\| ""\)\);/);
  assert.match(tl, /function questionableMiss\(p\)/);
  assert.match(tl, /if \(ms <= 0\) return 0\.50;/);
  assert.match(tl, /if \(ms <= 4\) return 0\.37;/);
  assert.match(tl, /return 0\.26;/);
  assert.match(tl, /if \(off === "available"\) return st \? \{ miss: 0\.02, tax: 0 \} : null;/);
  assert.match(tl, /doubtful\|not expected to play\|won't play\|will not play\|ruled out\/\.test\(d\) \? \{ miss: 0\.98/);
  assert.match(tl, /questionable\|game-time\/\.test\(d\) \? \{ miss: questionableMiss\(p\)/);
  assert.match(tl, /probable\|expected to play\/\.test\(d\) \? \{ miss: 0\.05/);
  assert.match(tl, /Math\.round\(\(best\.pHold \?\? best\.pBetter\) \* 100\)/);
  assert.match(tl, /S && typeof S\.cashCowPeak === "function"/);
  assert.match(tl, /S && typeof S\.scheduleJump === "function"/);
});

test("live.js and h2h.js expose THIS GAME pills, liveOut detection, official NBA badges, and Live H2H strip", () => {
  const lv = read("live.js");
  assert.match(lv, /\.lv-myteam \{ container-type: inline-size; \}/);
  assert.match(lv, /@container \(max-width: 519px\)/);
  assert.match(lv, /window\.SchoopsH2H && window\.SchoopsH2H\.primarySummary/);
  assert.match(lv, /liveOut: s\.liveOut, absentReason: s\.absentReason, gameSc: s\.gameSc/);
  assert.match(lv, /st\[p\.id\]\.now && !st\[p\.id\]\.liveOut/);
  const hh = read("h2h.js");
  assert.match(hh, /function gamePillOf\(p, t, side\)/);
  assert.match(hh, /function primarySummary\(\)/);
  assert.match(hh, /function injuryPillOf\(cur, lp\)/);
  assert.match(hh, /function pinLeague\(id\)/);
  assert.match(hh, /function cyclePinned\(dir = 1\)/);
  assert.match(hh, /!isWatch\(x\) && x\.opp/);
  assert.match(lv, /data-lv-h2h-cycle/);
});

test("Wave 2 shared isOutNow, unified PEAK/4G cues, and mobile standalone inspector + rivals polish", () => {
  const html = read("index.html");
  assert.match(html, /function isOutNow\(p\)/);
  assert.match(html, /if \(off\) return off === "out";/);
  assert.match(html, /function cashCowPeak\(p, st = state\)/);
  assert.match(html, /function scheduleJump\(p\)/);
  assert.match(html, /row\.cashPeak = !!peak;/);
  assert.match(html, /row\.schedJump4 = !!jump;/);
  const mob = read("mobile.js");
  assert.match(mob, /\.inspector\.open \{ padding-top: max\(env\(safe-area-inset-top\), 16px\) !important; \}/);
  assert.doesNotMatch(mob, /\.inspector-panel/);
  assert.match(mob, /if \(p\.cashPeak\) return `<span class="m-tag dtd">PEAK<\/span>`;/);
  const rv = read("rivals.js");
  assert.match(rv, /\.rv-val-desk \{ display: none; \}/);
  assert.match(rv, /Number\(cur\.expGames \?\? 1\) > 0/);
});

test("rivals.js uses linear mid-round spread shrink (not sqrt) and Suspension Out handling", () => {
  const rv = read("rivals.js");
  assert.match(rv, /sigmaOf\(f\) \* Math\.min\(1, remExp \/ exp\)/);
  assert.doesNotMatch(rv, /sigmaOf\(f\) \* Math\.sqrt\(Math\.min\(1, left \/ exp\)\)/);
  assert.match(rv, /\/\^\(out\|susp\)\/i\.test\(String\(cur\.injuryStatus \|\| ""\)\)/);
});

test("Batch A: unified chips, pace bar removed from Live & My Squad, official NBA late-out alerts + one-tap swap", () => {
  const lv = read("live.js");
  assert.match(lv, /shortClock/);
  assert.match(lv, /statusChip/);
  assert.match(lv, /pipCls/);
  assert.doesNotMatch(lv, /class="lv-pace"/);
  const ct = read("court.js");
  assert.match(ct, /window\.SchoopsCourt = \{/);
  assert.match(ct, /swapSlots\(slotA, slotB, label\)/);
  assert.doesNotMatch(ct, /class="lc-pace"/);
  const nt = read("notify.js");
  assert.match(nt, /function effectiveInj\(p\)/);
  assert.match(nt, /function activeLateOuts\(state\)/);
  assert.match(nt, /data-nt-swap=/);
});

test("Batch B: Player Compare (compare.js) and Monday Round Recap (recap.js) are wired cleanly", () => {
  const html = read("index.html");
  assert.match(html, /data-insp-compare=/);
  assert.match(html, /compare\.js\?v=\d+/);
  assert.match(html, /recap\.js\?v=\d+/);
  const cmp = read("compare.js");
  assert.match(cmp, /window\.SchoopsCompare = \{/);
  assert.match(cmp, /data-insp-compare/);
  const se = read("season.js");
  assert.match(se, /data-se-recap=/);
  const rc = read("recap.js");
  assert.match(rc, /window\.SchoopsRecap = \{/);
  assert.match(rc, /drawShareCard/);
});

test("Light Mode: dark by default, set before first paint, saved with prefs, dark values kept as token fallbacks", () => {
  const html = read("index.html");
  const head = html.slice(0, html.indexOf("<style>"));
  // boot script runs before the stylesheet and only ever adds the light attribute
  assert.match(head, /schoops_terminal_v3[\s\S]*dataset\.theme = "light"/);
  assert.match(html, /theme: "dark", \/\/ "dark" \| "light" \| "system"/);
  assert.match(html, /theme: state\.theme,/);
  assert.match(html, /id="themeSeg"[\s\S]*data-theme-pick="dark"[\s\S]*data-theme-pick="light"[\s\S]*data-theme-pick="system"/);
  assert.match(html, /:root\[data-theme="light"\] \{/);
  // the dark :root block holds the SC Lab Night palette and maps the app's tokens onto it
  assert.match(html, /--ground: #060708;[\s\S]*--surface: #111216;[\s\S]*--ink: #F2F3F5;[\s\S]*--bg-shell: var\(--ground\);[\s\S]*--text-primary: var\(--ink\);/);
  // module colours are tokens that fall back to their dark value; none is defined outside the light block
  for (const f of ["court.js", "live.js", "h2h.js", "tradelab.js", "mobile.js"]) {
    const src = read(f);
    assert.match(src, /var\(--th-[a-z0-9-]+, /, `${f} uses theme tokens`);
    assert.doesNotMatch(src, /^\s*--th-[a-z0-9-]+:/m, `${f} must not define --th-* (dark relies on the fallbacks)`);
  }
});

test("Private-repo readiness and URL hash persistence on tab switch", () => {
  const html = read("index.html");
  const tl = read("tradelab.js");
  assert.doesNotMatch(html, /raw\.githubusercontent\.com\/theebis/);
  assert.doesNotMatch(tl, /raw\.githubusercontent\.com\/theebis/);
  assert.match(html, /const DATA_URL = new URL\("supercoach_data\.json", location\.href\)\.href;/);
  assert.match(tl, /const url = new URL\("data\/player_signals\.json", location\.href\)\.href;/);
  assert.match(html, /function syncUrlHash\(\)/);
  assert.match(html, /NAV_HASH_RE = \/\^#\?\(market\|court\|tradelab\|live\|versus\|h2h\|tracked\|season\|schedule\|week\|track\)\?\$\//);
  assert.match(read(".github/workflows/checks.yml"), /paths-ignore:[\s\S]*supercoach_data\.json/);
  assert.match(read(".github/workflows/live-check.yml"), /paths-ignore:[\s\S]*supercoach_data\.json/);
  assert.doesNotMatch(read(".github/workflows/ui-preview.yml"), /branches-ignore:/);
});

test("DNP finished-game tagging and BE hold reasons for 0-game / <3-game players", () => {
  const html = read("index.html");
  const lv = read("live.js");
  assert.match(lv, /dnp: !!\(l && l\.row\.dnp\) \|\| \(g\.state === "post" && !l\)/);
  assert.match(html, /function beHoldReason\(p, rf\)/);
  assert.match(html, /beGames = likelyGames > 0 \? likelyGames : activeGames;/);
  assert.match(html, /be = beGames > 0 \? calcBreakeven\(base, magic, beGames\) : null;/);
  assert.match(html, /allDone && !started \? "DNP" : Math\.round\(finish\)/);
  assert.match(html, /allDone \? "didn't play" : "if he plays"/);
});
