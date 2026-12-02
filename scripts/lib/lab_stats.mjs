// Statistics for the advisor lab's A/B gate (scripts/advisor_lab.mjs), kept separate so tests can import them.
//
// Paired differences on identical questions are NOT independent: the 24 questions asked of one squad share its
// players, bank and round, so they rise and fall together. Error bars are clustered by squad (round x type x number:
// 1,150 squads at --scale 1, not 27,600 questions). Before 2 Dec 2026 the gate treated every question as independent,
// which made its t-values several times too big.

export const mean = (v) => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : null);
export const sd = (v) => { const m = mean(v); return v.length > 1 ? Math.sqrt(v.reduce((t, x) => t + (x - m) ** 2, 0) / (v.length - 1)) : 0; };

// Cluster-robust (CR1) standard error of a mean over clusters of any size:
//   SE = sqrt( G/(G-1) x sum over clusters of (sum of that cluster's (d - mean))^2 ) / (number of items)
// items: [{ c: clusterKey, d: value }]. With one item per cluster it is the usual sd / sqrt(n).
export function clusteredMean(items) {
  const n = items.length;
  if (!n) return { mean: null, se: Infinity, n: 0, clusters: 0, naiveSe: Infinity, t: 0 };
  const m = items.reduce((t, x) => t + x.d, 0) / n;
  const by = new Map();
  items.forEach((x) => by.set(x.c, (by.get(x.c) || 0) + (x.d - m)));
  const G = by.size;
  let ss = 0;
  by.forEach((s) => { ss += s * s; });
  const se = G > 1 ? Math.sqrt((G / (G - 1)) * ss) / n : Infinity;
  const naiveSe = n > 1 ? sd(items.map((x) => x.d)) / Math.sqrt(n) : Infinity;
  return { mean: m, se, n, clusters: G, naiveSe, t: se > 0 && Number.isFinite(se) ? m / se : 0 };
}
