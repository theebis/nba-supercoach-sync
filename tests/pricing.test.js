// Price model tests: unit behaviour + checks against every real SuperCoach price change we have.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import "../pricing.js";

const P = globalThis.SchoopsPricing;
const { projectPrice, calcBreakeven, estimateRoundScale, DEFAULT_MAGIC_NUMBER } = P;
const ROOT = resolve(import.meta.dirname, "..");

// Jokic going into Round 7: completed rounds [round, points, games, price after]
const jokic = { price: 27390000, r_minus_1: 85, prevGames: 3, games: 3,
  formHistory: [[1, 64, 2, 28070000], [2, 98, 3, 27590000], [3, 119, 3, 27450000], [4, 125, 3, 27690000], [5, 163, 4, 27880000], [6, 85, 3, 27390000]] };

test("no games played means no price change", () => {
  assert.equal(projectPrice(jokic, 0, 0), jokic.price);
  assert.equal(projectPrice(jokic, 999, 0), jokic.price);
  assert.equal(calcBreakeven(jokic, DEFAULT_MAGIC_NUMBER, 0), null);
});

test("scoring the breakeven holds the price (within rounding)", () => {
  const be = calcBreakeven(jokic);
  assert.ok(Math.abs(projectPrice(jokic, be, jokic.games) - jokic.price) <= 20000);
});

test("more points never lowers the projected price", () => {
  let prev = -Infinity;
  for (let s = 0; s <= 300; s += 5) {
    const p = projectPrice(jokic, s, 3);
    assert.ok(p >= prev, `price fell at score ${s}`);
    prev = p;
  }
});

test("prices are whole $10k steps, never below the floor", () => {
  for (const s of [0, 17, 63, 141, 250]) {
    const p = projectPrice({ price: 3810000, r_minus_1: 0, prevGames: 0, formHistory: [[1, 0, 3, 3810000]] }, s, 4);
    assert.equal(p % 10000, 0);
    assert.ok(p >= 3750000);
  }
});

test("window walks back over rounds with no games until 6 games (Capela, Round 6: 1 + 4 + 2 games)", () => {
  const capela = { price: 6380000, formHistory: [[1, 7, 2, 6130000], [2, 60, 4, 6380000], [3, 0, 0, 6380000], [4, 0, 0, 6380000], [5, 0, 0, 6380000]] };
  assert.deepEqual(P.priorWindow(capela, 1), { pts: 67, games: 6 });
  assert.equal(projectPrice(capela, 9, 1, undefined, 1.01118), 6570000); // SuperCoach: $6.57M
});

test("a likely-to-miss player: expected price over 0-3 games played, not a fractional game count", () => {
  const P2 = globalThis.SchoopsPricing;
  // full availability = the plain formula
  assert.equal(P2.expectedPrice(jokic, 110, 3, 3), projectPrice(jokic, 110, 3));
  // 0 expected games = no change
  assert.equal(P2.expectedPrice(jokic, 0, 0, 3), jokic.price);
  // 2.8 of 3 games: between "plays 2" and "plays 3", never the fractional-window number
  const e = P2.expectedPrice(jokic, 37 * 2.8, 2.8, 3);
  const lo = Math.min(projectPrice(jokic, 74, 2), projectPrice(jokic, 111, 3)), hi = Math.max(projectPrice(jokic, 74, 2), projectPrice(jokic, 111, 3));
  assert.ok(e >= lo - 10000 && e <= hi + 10000, `expected ${e} outside ${lo}-${hi}`);
});

test("price can't move until 3 games this season", () => {
  const rookie = { price: 5000000, r_minus_1: 0, prevGames: 0, formHistory: [[5, 0, 0, 5000000], [6, 30, 1, 5000000]] };
  assert.equal(projectPrice(rookie, 40, 1), rookie.price);           // 1 + 1 = 2 games: frozen
  assert.equal(calcBreakeven(rookie, DEFAULT_MAGIC_NUMBER, 1), null);
  assert.notEqual(projectPrice(rookie, 60, 2), rookie.price);        // 1 + 2 = 3 games: moves
});

// Every player in every finished round, from the saved snapshots (history/round_N.json)
async function rounds() {
  const out = {};
  for (let r = 1; r <= 30; r++) {
    const f = resolve(ROOT, `history/round_${r}.json`);
    if (!existsSync(f)) break;
    out[r] = Object.fromEntries(JSON.parse(await readFile(f, "utf8")).players.map((p) => [String(p.id), p]));
  }
  return out;
}
function inputs(snaps, r) {
  return Object.entries(snaps[r]).filter(([, p]) => p.price_after !== undefined && p.price_after !== null).map(([id, p]) => {
    const hist = [];
    for (let k = 1; k < r; k++) { const q = snaps[k][id]; if (q) hist.push([k, Number(q.actual_points) || 0, Number(q.games_played) || 0, q.price_after]); }
    return { id, real: p.price_after, roundPts: Number(p.actual_points) || 0, roundGames: Number(p.games_played) || 0,
      p: { price: p.price, formHistory: hist, seasonGames: hist.reduce((s, h) => s + h[2], 0) } };
  });
}

test("exact on every real price change, Rounds 2-6 (with each round's real scale)", async () => {
  const snaps = await rounds();
  let n = 0, exact = 0;
  for (let r = 2; r <= 6; r++) {
    if (!snaps[r]) continue;
    const rows = inputs(snaps, r);
    const A = estimateRoundScale(rows.map((x) => ({ ...x.p, roundPts: x.roundPts, roundGames: x.roundGames })));
    for (const x of rows) {
      if (x.roundGames <= 0 || P.priceFrozen(x.p, x.roundGames)) continue;
      n++;
      if (projectPrice(x.p, x.roundPts, x.roundGames, undefined, A) === x.real) exact++;
    }
  }
  console.log(`exact pricing: ${exact}/${n}`);
  assert.ok(n > 1500, "expected 1,500+ price changes");
  assert.equal(exact, n, `${n - exact} price changes not exact`);
});

test("before the round (fixed BASE_SCALE, real scores): close and right direction", async () => {
  const snaps = await rounds();
  const errs = [];
  let dirOk = 0, dirN = 0;
  for (let r = 3; r <= 6; r++) {
    if (!snaps[r]) continue;
    for (const x of inputs(snaps, r)) {
      if (x.roundGames <= 0 || P.priceFrozen(x.p, x.roundGames)) continue;
      const pred = projectPrice(x.p, x.roundPts, x.roundGames);
      errs.push(Math.abs(pred - x.real));
      if (Math.abs(x.real - x.p.price) >= 50000) { dirN++; if (Math.sign(pred - x.p.price) === Math.sign(x.real - x.p.price)) dirOk++; }
    }
  }
  errs.sort((a, b) => a - b);
  const median = errs[errs.length >> 1], mean = errs.reduce((s, e) => s + e, 0) / errs.length;
  console.log(`fixed-scale: n=${errs.length} median $${median} mean $${Math.round(mean)} direction ${(100 * dirOk / dirN).toFixed(1)}%`);
  assert.ok(median <= 10000, `median $${median}`);
  assert.ok(mean <= 25000, `mean $${mean}`);
  assert.ok(dirOk / dirN >= 0.98);
});

test("3-game rule on real data: no price change while under 3 season games", async () => {
  const snaps = await rounds();
  let ok = 0, n = 0;
  for (let r = 2; r <= 6; r++) {
    if (!snaps[r]) continue;
    for (const x of inputs(snaps, r)) {
      if (!x.roundGames || !P.priceFrozen(x.p, x.roundGames)) continue;
      n++; if (x.real === x.p.price) ok++;
    }
  }
  console.log(`3-game rule: ${ok}/${n} frozen cases had no real change`);
  assert.ok(n > 30 && ok === n);
});

// cashSlope: price change per extra point this round (the Trade Advisor's "chance it helps" moves cash with it).
// It must agree with the price change the site shows (expectedPrice over the games he's expected to play).
test("cashSlope: a normal player moves ~$15.8K a point", () => {
  const perPt = (P.BASE_MAGIC / P.SMOOTHING_GAMES) * P.BASE_SCALE;
  const s = P.cashSlope(jokic, 120, 3, 3);
  assert.ok(Math.abs(s - perPt) / perPt < 0.03, `slope ${s} vs ${perPt}`);
});

test("cashSlope: no slope when his price can't move", () => {
  // under 3 season games even after this round (SuperCoach freezes his price)
  const rookie = { price: 5000000, games: 2, seasonGames: 0, formHistory: [] };
  assert.ok(P.priceFrozen(rookie, 2));
  assert.equal(P.cashSlope(rookie, 40, 2, 2), 0);
  // ruled out / likely DNP: expected to play 0 games (his shown price change is 0, so no cash swing either)
  assert.equal(P.cashSlope(jokic, 0, 0, 3), 0);
  assert.equal(P.cashSlope(jokic, 150, 0, 3), 0);
  // no games scheduled
  assert.equal(P.cashSlope(jokic, 150, 3, 0), 0);
});

test("cashSlope: a doubtful player (fewer expected games) matches the expected-price formula", () => {
  const m = 90, eg = 2.2, g = 3;
  const s = P.cashSlope(jokic, m, eg, g);
  const fd = (P.expectedPrice(jokic, m + 20, eg, g) - P.expectedPrice(jokic, m - 20, eg, g)) / 40;
  assert.equal(s, Math.max(0, fd));
  assert.ok(s > 0);
  // not measured on the full-schedule price (the old slope): the expected price itself differs
  assert.notEqual(P.expectedPrice(jokic, m, eg, g), P.projectPrice(jokic, m, g));
});

test("cashSlope: a player stuck on the $3.75M floor has no slope; above it he does", () => {
  const cheap = { price: 3800000, games: 3, seasonGames: 9, formHistory: [[5, 0, 3, 3800000]] };
  assert.equal(P.projectPrice(cheap, 20, 3), P.projectPrice(cheap, 0, 3)); // floor binds across the whole range
  assert.equal(P.cashSlope(cheap, 0, 3, 3), 0);
  assert.ok(P.cashSlope(cheap, 150, 3, 3) > 0);
});

test("expectedPriceMid: matches expectedPrice to the dollar when gp=0 and odds are uniform", () => {
  for (const [g, a, ppg] of [[3, 0.9, 45], [4, 0.75, 32], [2, 1.0, 50], [3, 0.0, 40]]) {
    const odds = Array.from({ length: g }, () => a);
    const mid = P.expectedPriceMid(jokic, { pts: 0, gp: 0, odds, ppg });
    const pre = P.expectedPrice(jokic, ppg * g * a, g * a, g);
    assert.equal(mid, pre, `g=${g} a=${a} ppg=${ppg}: mid=${mid} vs pre=${pre}`);
  }
});

test("expectedPriceMid: matches brute-force enumeration over arbitrary per-game odds", () => {
  const odds = [0.25, 0.9, 0.65];
  const pts = 38, gp = 1, ppg = 44.8;
  let brute = 0;
  for (let mask = 0; mask < (1 << odds.length); mask++) {
    let prob = 1, k = 0;
    for (let i = 0; i < odds.length; i++) {
      if (mask & (1 << i)) { prob *= odds[i]; k++; }
      else prob *= (1 - odds[i]);
    }
    brute += prob * projectPrice(jokic, pts + k * ppg, gp + k);
  }
  const expected = Math.round(brute / 10000) * 10000;
  assert.equal(P.expectedPriceMid(jokic, { pts, gp, odds, ppg }), expected);
});

test("expectedPriceMid: mid-round cases (Castle Out after 35, Wemby 2 left, finished 0 games)", () => {
  // Castle: banked 35 in 1 game, now Out for remaining 2 games -> exact 1-game price
  const castle = { price: 14230000, games: 3, formHistory: [[5, 80, 3, 13800000], [6, 95, 3, 14230000]] };
  assert.equal(P.expectedPriceMid(castle, { pts: 35, gp: 1, odds: [0, 0], ppg: 28 }), projectPrice(castle, 35, 1));
  // Finished all games with 0 played -> price unchanged
  assert.equal(P.expectedPriceMid(jokic, { pts: 0, gp: 0, odds: [], ppg: 45 }), jokic.price);
  // Wemby: missed game 1, healthy for 2 left (odds [0.93, 0.93]) -> strictly between 0-game and 2-game outcomes
  const wemby = { price: 28050000, games: 3, formHistory: [[5, 144, 3, 27190000], [6, 141, 3, 28050000]] };
  const wp = P.expectedPriceMid(wemby, { pts: 0, gp: 0, odds: [0.93, 0.93], ppg: 44.8 });
  assert.ok(wp > wemby.price && wp <= projectPrice(wemby, 89.6, 2) + 10000, `wemby mid price ${wp}`);
});

test("cashSlopeMid: matches cashSlope when gp=0 and returns 0 when no active games remain", () => {
  const odds = [0.8, 0.8, 0.8];
  const ppg = 40;
  assert.equal(
    P.cashSlopeMid(jokic, { pts: 0, gp: 0, odds, ppg }),
    P.cashSlope(jokic, ppg * 2.4, 2.4, 3)
  );
  assert.equal(P.cashSlopeMid(jokic, { pts: 35, gp: 1, odds: [0, 0], ppg: 30 }), 0);
  assert.equal(P.cashSlopeMid(jokic, { pts: 90, gp: 3, odds: [], ppg: 30 }), 0);
});

test("priceWeather: identifies dropped round and forecasts next-round breakeven accurately", () => {
  // Player with a low R5 (40 in 3G) and a huge R6 (110 in 3G) heading into R7 (3G) -> R8 (3G)
  const p = {
    price: 12000000,
    games: 3,
    gamesNext: 3,
    formHistory: [[5, 40, 3, 11500000], [6, 110, 3, 12000000]]
  };
  // In R7 (3G), window uses R6 (110 in 3G) + R7 (3G) = 6G. In R8 (3G), window uses R7 (proj 80 in 3G) + R8 (3G) -> R6 drops out!
  const w = P.priceWeather(p, { round: 7, proj: 80, games: 3, nextGames: 3 });
  assert.ok(w);
  assert.equal(w.dropped.length, 1);
  assert.equal(w.dropped[0].round, 6);
  assert.equal(w.dropped[0].pts, 110);
  // Dropping a 110-pt round and replacing with 80 raises next round's breakeven
  assert.ok(w.nextBe > w.curBe, `expected nextBe (${w.nextBe}) > curBe (${w.curBe})`);
  assert.equal(w.delta, w.nextBe - w.curBe);
});
