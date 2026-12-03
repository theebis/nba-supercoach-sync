import { test } from "node:test";
import assert from "node:assert/strict";
import "../recap.js";

const { computeRecap } = globalThis.SchoopsRecapCore;

test("computeRecap calculates best-9+C total, captain hindsight, hero/flop, cash gen, and trade delta", () => {
  const byId = {
    "1": { id: "1", name: "Nikola Jokic", team: "DEN", price: 25000000, price_after: 25500000, actual_points: 120, games_played: 3 },
    "2": { id: "2", name: "Victor Wembanyama", team: "SAS", price: 24000000, price_after: 24800000, actual_points: 140, games_played: 3 },
    "3": { id: "3", name: "Devin Booker", team: "PHX", price: 15000000, price_after: 15200000, actual_points: 80, games_played: 3 },
    "4": { id: "4", name: "Player Four", team: "LAL", price: 12000000, price_after: 12100000, actual_points: 70, games_played: 3 },
    "5": { id: "5", name: "Player Five", team: "BOS", price: 11000000, price_after: 10800000, actual_points: 60, games_played: 3 },
    "6": { id: "6", name: "Player Six", team: "NYK", price: 10000000, price_after: 10000000, actual_points: 55, games_played: 3 },
    "7": { id: "7", name: "Player Seven", team: "OKC", price: 9000000, price_after: 9300000, actual_points: 50, games_played: 3 },
    "8": { id: "8", name: "Player Eight", team: "ORL", price: 8000000, price_after: 8000000, actual_points: 45, games_played: 3 },
    "9": { id: "9", name: "Player Nine", team: "MIA", price: 7000000, price_after: 7200000, actual_points: 40, games_played: 3 },
    "10": { id: "10", name: "Dropped Low", team: "UTA", price: 5000000, price_after: 5000000, actual_points: 15, games_played: 2 },
    "11": { id: "11", name: "Sold Bust", team: "WAS", price: 14000000, price_after: 13600000, actual_points: 30, games_played: 3 }
  };
  const entry = {
    ids: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
    c: "1",
    v: "2",
    slots: { PG1: "3", PG2: "4", SG1: "5", SG2: "6", SF1: "7", SF2: "8", PF1: "2", PF2: "9", C1: "1", FLX: "10" }
  };
  const prev = { ids: ["1", "2", "11", "4", "5", "6", "7", "8", "9", "10"] }; // traded 11 -> 3

  const rec = computeRecap(6, entry, byId, prev);
  assert.ok(rec);
  // Best 9 of 10 drops #10 (15 pts), adds 120+140+80+70+60+55+50+45+40 = 660, plus C (120) = 780
  assert.equal(rec.totalPts, 780);
  assert.equal(rec.dropped.id, "10");
  assert.equal(rec.captain.id, "1");
  assert.equal(rec.captain.doubled, 240);
  assert.equal(rec.nailedCap, false);
  assert.equal(rec.capDiff, -20); // Jokic 120 vs Wemby 140
  assert.equal(rec.hero.id, "2");
  assert.equal(rec.flop.id, "9"); // lowest counting starter is #9 (40 pts)
  assert.equal(rec.topRiser.id, "2"); // +$800K
  assert.equal(rec.cashGen, 1900000);
  assert.equal(rec.trades.netPts, 50); // Booker 80 - Sold Bust 30
  assert.equal(rec.trades.netCash, 600000); // +200K - (-400K)
});

test("computeRecap stands VC in when captain played 0 games and flags nailed captain", () => {
  const byId = {
    "1": { id: "1", name: "Out Cap", team: "DEN", price: 20000000, price_after: 20000000, actual_points: 0, games_played: 0 },
    "2": { id: "2", name: "Hero VC", team: "SAS", price: 20000000, price_after: 21000000, actual_points: 110, games_played: 3 },
    "3": { id: "3", name: "Third Guy", team: "PHX", price: 10000000, price_after: 10000000, actual_points: 75, games_played: 3 }
  };
  const rec = computeRecap(6, { ids: ["1", "2", "3"], c: "1", v: "2" }, byId, null);
  assert.equal(rec.captain.id, "2");
  assert.equal(rec.captain.vcStoodIn, true);
  assert.equal(rec.nailedCap, true);
  assert.equal(rec.capBeatNextBy, 35);
});
