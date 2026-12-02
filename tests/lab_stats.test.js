// The advisor lab gate's error bars: clustered by squad, not question by question.
import test from "node:test";
import assert from "node:assert/strict";
import { clusteredMean, sd } from "../scripts/lib/lab_stats.mjs";

test("one item per cluster: clustered SE is the ordinary sd / sqrt(n) (up to the G/(G-1) factor)", () => {
  const items = [1, 3, 2, 5, 4, 6, 2, 3].map((d, k) => ({ c: k, d }));
  const s = clusteredMean(items);
  const n = items.length;
  // CR1 with singleton clusters = sqrt(n/(n-1) * sum((d-m)^2)) / n = population-free sample sd / sqrt(n)
  assert.ok(Math.abs(s.se - sd(items.map((x) => x.d)) / Math.sqrt(n)) < 1e-12);
  assert.equal(s.clusters, n);
});

test("questions that move together within a squad give a much bigger error bar than the naive one", () => {
  // 40 squads x 24 questions; every question of a squad has the same difference (perfectly correlated)
  const items = [];
  for (let c = 0; c < 40; c++) for (let q = 0; q < 24; q++) items.push({ c, d: c % 2 ? 1 : -0.8 });
  const s = clusteredMean(items);
  assert.ok(Math.abs(s.mean - 0.1) < 1e-12);
  // the honest error bar is about sqrt(24) ~ 4.9x the naive one
  assert.ok(s.se / s.naiveSe > 4.5 && s.se / s.naiveSe < 5.2, `${s.se / s.naiveSe}`);
  // and equals the squad-level sd / sqrt(squads)
  const squadMeans = Array.from({ length: 40 }, (_, c) => (c % 2 ? 1 : -0.8));
  assert.ok(Math.abs(s.se - sd(squadMeans) / Math.sqrt(40)) < 1e-12);
});

test("independent noise within squads: clustered and naive error bars agree", () => {
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const items = [];
  for (let c = 0; c < 300; c++) for (let q = 0; q < 24; q++) items.push({ c, d: rnd() });
  const s = clusteredMean(items);
  assert.ok(s.se / s.naiveSe > 0.85 && s.se / s.naiveSe < 1.15, `${s.se / s.naiveSe}`);
});

test("empty and single-cluster inputs don't claim certainty", () => {
  assert.equal(clusteredMean([]).se, Infinity);
  assert.equal(clusteredMean([{ c: "a", d: 1 }, { c: "a", d: 2 }]).se, Infinity);
});
