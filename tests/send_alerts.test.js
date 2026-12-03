import { test } from "node:test";
import assert from "node:assert/strict";
import { lateOutStatus, bestBenchSwap, canFillSlot } from "../scripts/send_alerts.mjs";

test("lateOutStatus prioritizes 15-min official NBA injury report over ESPN", () => {
  // Official NBA Out catches a player not listed on ESPN yet
  assert.equal(lateOutStatus({ injury_official: "Out", injury_status: "" }), "out");
  assert.equal(lateOutStatus({ injury_official: "Doubtful", injury_status: "" }), "doubtful");
  // Official NBA Available / Probable / Questionable clears a stale ESPN Out
  assert.equal(lateOutStatus({ injury_official: "Available", injury_status: "Out" }), null);
  assert.equal(lateOutStatus({ injury_official: "Probable", injury_status: "Out" }), null);
  assert.equal(lateOutStatus({ injury_official: "Questionable", injury_status: "Out" }), null);
  // Falls back to ESPN when not on the official NBA report
  assert.equal(lateOutStatus({ injury_status: "Out", games: 3, exp_games: 0 }), "out");
  assert.equal(lateOutStatus({ injury_status: "Suspension", games: 3, exp_games: 0 }), "out");
  assert.equal(lateOutStatus({ injury_status: "Day-To-Day", injury_detail: "Doubtful for Friday", games: 3, exp_games: 1.5 }), "doubtful");
  assert.equal(lateOutStatus({ injury_status: "Day-To-Day", injury_note: "past", injury_detail: "Doubtful", games: 3, exp_games: 2 }), null);
});

test("bestBenchSwap enforces legal two-way slot compatibility and picks highest unlocked projection", () => {
  const starterPgFlx = { id: "s1", name: "Starter PG", pos: "PG", team: "LAL" };
  const benchCenter = { id: "b1", name: "Big Center", pos: "C", team: "BOS", proj_v2: 80 };
  const benchPg = { id: "b2", name: "Backup PG", pos: "PG/SG", team: "MIA", proj_v2: 55 };
  const benchLockedPg = { id: "b3", name: "Locked PG", pos: "PG", team: "DEN", proj_v2: 90 };
  const benchOutPg = { id: "b4", name: "Out PG", pos: "PG", team: "CHI", proj_v2: 70, injury_official: "Out" };

  assert.equal(canFillSlot(starterPgFlx, "B_C"), false);
  assert.equal(canFillSlot(starterPgFlx, "B_PG"), true);
  assert.equal(canFillSlot(benchCenter, "FLX"), true);

  // FLX starter (PG) CANNOT swap with B_C (C) because PG cannot move into B_C! Must pick B_PG instead.
  const entries = [
    ["B_C", benchCenter],
    ["B_PG", benchPg],
    ["B_PG2", benchLockedPg],
    ["B_SG", benchOutPg]
  ];
  const unlocked = (p) => p.team !== "DEN";
  const best = bestBenchSwap("FLX", starterPgFlx, entries, unlocked);
  assert.ok(best);
  assert.equal(best.slot, "B_PG");
  assert.equal(best.player.id, "b2");
});
