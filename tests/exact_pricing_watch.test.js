import { test } from "node:test";
import assert from "node:assert/strict";
import { compareRuns } from "../scripts/exact_pricing_watch.mjs";

function mkRun(squads, rows, rounds3 = false) {
  return { round: 10, rounds3, squads, rows };
}

test("compareRuns pairs identical squads/questions and flags positive exact-pricing win", () => {
  const squads = [
    { arch: "realistic", i: 0, ids: ["1", "2", "3"] },
    { arch: "realistic", i: 1, ids: ["4", "5", "6"] },
    { arch: "cheap", i: 0, ids: ["7", "8", "9"] }
  ];
  const baseRows = [
    { a: "realistic", i: 0, n: 1, goal: "points", h: 1, g1: 10, c1: 0 },
    { a: "realistic", i: 0, n: 1, goal: "balanced", h: 1, g1: 8, c1: 100000 },
    { a: "realistic", i: 0, n: 1, goal: "cash", h: 1, g1: 0, c1: 200000 },
    { a: "realistic", i: 1, n: 1, goal: "balanced", h: 1, g1: 6, c1: 50000 },
    { a: "cheap", i: 0, n: 1, goal: "balanced", h: 1, g1: 4, c1: 100000 }
  ];
  const exactRows = [
    { a: "realistic", i: 0, n: 1, goal: "points", h: 1, g1: 10, c1: 0 },
    { a: "realistic", i: 0, n: 1, goal: "balanced", h: 1, g1: 10, c1: 150000 }, // +3.0 goal pts
    { a: "realistic", i: 0, n: 1, goal: "cash", h: 1, g1: 0, c1: 300000 },      // +2.0 goal pts
    { a: "realistic", i: 1, n: 1, goal: "balanced", h: 1, g1: 7, c1: 100000 },  // +2.0 goal pts
    { a: "cheap", i: 0, n: 1, goal: "balanced", h: 1, g1: 5, c1: 100000 }       // +1.0 goal pts
  ];
  const res = compareRuns(mkRun(squads, exactRows), mkRun(squads, baseRows));
  assert.ok(res);
  assert.equal(res.squads, 3);
  assert.equal(res.questions, 5);
  assert.equal(res.balanced_delta, 2.0);
  assert.equal(res.cash_delta, 2.0);
  assert.equal(res.points_delta, 0);
  assert.equal(res.goal_delta, 1.6);
  assert.equal(res.passed_positive, true);
  assert.ok(res.se >= 0);
});

test("compareRuns uses 3-round scores when h===3 and final, skips mismatched squads, and detects negative delta", () => {
  const baseSquads = [
    { arch: "realistic", i: 0, ids: ["1", "2"] },
    { arch: "realistic", i: 1, ids: ["3", "4"] }
  ];
  const exactSquads = [
    { arch: "realistic", i: 0, ids: ["1", "2"] },
    { arch: "realistic", i: 1, ids: ["9", "9"] } // mismatched -> ignored
  ];
  const baseRows = [
    { a: "realistic", i: 0, n: 1, goal: "balanced", h: 3, g1: 10, c1: 0, g3: 20, c3: 100000 },
    { a: "realistic", i: 1, n: 1, goal: "balanced", h: 3, g1: 10, c1: 0, g3: 20, c3: 100000 }
  ];
  const exactRows = [
    { a: "realistic", i: 0, n: 1, goal: "balanced", h: 3, g1: 12, c1: 0, g3: 18, c3: 50000 }, // -3.0 on 3-round!
    { a: "realistic", i: 1, n: 1, goal: "balanced", h: 3, g1: 50, c1: 0, g3: 99, c3: 999999 }
  ];
  const res = compareRuns(mkRun(exactSquads, exactRows, true), mkRun(baseSquads, baseRows, true));
  assert.ok(res);
  assert.equal(res.squads, 1);
  assert.equal(res.questions, 1);
  assert.equal(res.rounds3, true);
  assert.equal(res.goal_delta, -3.0);
  assert.equal(res.balanced_delta, -3.0);
  assert.equal(res.passed_positive, false);
});
