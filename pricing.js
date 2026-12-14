// SCHOOPS price model, shared by the site (index.html, court.js, tradelab.js, rivals.js, planner.js) and the tests.
//
// SuperCoach NBA's own pricing, worked out from the data (outside audit, 2 Dec 2026, checked independently here:
// 1,916 of 1,916 price changes in Rounds 2-6 exact to the dollar; any constant changed even slightly breaks it):
//   window = this round + earlier COMPLETED rounds walked back (rounds with 0 games skipped) until it holds 6+ games
//   step1  = round to $10k of  max($3.75M, price x (1 - G/42) + ($653,444 / 42) x P)   (G games, P points in the window)
//   new    = round to $10k of  step1 x A        A = the round's scale that keeps the total of all moving prices fixed
//            (sum of their old prices / sum of their step1 prices; Rounds 1-6: 1.0058 to 1.0160)
// A player who plays 0 games keeps his price, and nobody moves before 3 games this season (both true in every case).
// Before a round is played A is unknown: BASE_SCALE (the Rounds 2-6 average) is used, so projections are within
// ~$15k on average given the real scores; estimateRoundScale() gives the real A once the round's scores are in.
// The old one-round model (rate 0.0415 x games, magic 712,000) was exact only ~44% of the time.
(function (root) {
  const DEFAULT_MAGIC_NUMBER = 712000; // kept so saved settings and old callers still work; the new formula doesn't use it
  const PER_GAME_RATE = 0.0415;        // old model, kept for compatibility
  const SMOOTHING_GAMES = 42;
  const BASE_MAGIC = 653444;
  const BASE_SCALE = 1.0128;
  const RAW_FLOOR = 3750000;
  const MIN_WINDOW_GAMES = 6;
  const MIN_SEASON_GAMES = 3;
  const r10k = (v) => Math.round(v / 10000) * 10000;

  // Games the player played last round; when unknown (older data files), assume a normal 3-game week
  function prevRoundGames(p) {
    const g = p.prevGames ?? p.r_minus_1_games;
    if (g !== null && g !== undefined && !Number.isNaN(Number(g))) return Number(g);
    return p.r_minus_1 > 0 ? 3 : 0;
  }
  // Completed rounds before this one: [round, points, games, price] (formHistory on the site, trend in the data)
  const historyRows = (p) => (Array.isArray(p.formHistory) && p.formHistory.length ? p.formHistory : Array.isArray(p.trend) && p.trend.length ? p.trend : null);

  // Games he played this season BEFORE this round; null when unknown (then the 3-game rule isn't applied)
  function seasonGamesBefore(p) {
    if (p.seasonGames !== undefined && p.seasonGames !== null) return Number(p.seasonGames);
    const t = historyRows(p);
    return t ? t.reduce((s, r) => s + (Number(r[2]) || 0), 0) : null;
  }
  // True when his price can't move this round yet: fewer than 3 games this season even after this round's
  const priceFrozen = (p, games) => { const b = seasonGamesBefore(p); return b !== null && b + (Number(games) || 0) < MIN_SEASON_GAMES; };

  // Earlier rounds in the window: walk back until this round's games + theirs reach 6 (0-game rounds add nothing)
  function priorWindow(p, currentGames) {
    const gCur = Number(currentGames) || 0;
    const t = historyRows(p);
    if (t) {
      let pts = 0, games = 0;
      for (let i = t.length - 1; i >= 0 && games + gCur < MIN_WINDOW_GAMES; i--) {
        pts += Number(t[i][1]) || 0;
        games += Number(t[i][2]) || 0;
      }
      return { pts, games };
    }
    return { pts: Number(p.r_minus_1 || 0), games: prevRoundGames(p) }; // no history: last round only
  }
  function step1Price(p, roundScore, games) {
    if (!p || !Number.isFinite(Number(p.price))) return NaN;
    const gCur = Number(games) || 0;
    const w = priorWindow(p, gCur);
    const G = w.games + gCur, P = w.pts + (Number(roundScore) || 0);
    return r10k(Math.max(RAW_FLOOR, Number(p.price) * (1 - G / SMOOTHING_GAMES) + (BASE_MAGIC / SMOOTHING_GAMES) * P));
  }
  // The round's real scale once its scores are known: every moving player's old prices over their step1 prices
  function estimateRoundScale(players, getScore = (p) => p.roundPts ?? 0, getGames = (p) => p.roundGames ?? 0) {
    let before = 0, step1 = 0;
    for (const p of players) {
      if (!p || !p.price) continue;
      const g = Number(getGames(p)) || 0;
      if (g <= 0 || priceFrozen(p, g)) continue;
      before += p.price;
      step1 += step1Price(p, getScore(p), g);
    }
    return step1 > 0 ? before / step1 : BASE_SCALE;
  }

  // Projected price after this round if the player scores `roundScore` in total over `games` games
  function projectPrice(p, roundScore, games, _magic = DEFAULT_MAGIC_NUMBER, scale = BASE_SCALE) {
    if (!p || !Number.isFinite(Number(p.price))) return null;
    const g = Number(games) || 0;
    if (g <= 0 || priceFrozen(p, g)) return Number(p.price);
    return Math.max(0, r10k(step1Price(p, roundScore, g) * scale));
  }

  // Expected price after the round when he may not play every game (outside audit, 2 Dec 2026: feeding the formula
  // a fractional game count like 2.8 shrank the 6-game window and invented price rises, +$1.45M on one squad).
  // Each scheduled game is played with chance expGames / games at his per-game projection, and SuperCoach's formula
  // is applied to every outcome (0, 1, 2, 3... games; 0 = no change), weighted by its chance.
  function expectedPrice(p, roundScore, expGames, games, magic = DEFAULT_MAGIC_NUMBER, scale = BASE_SCALE) {
    const g = Math.round(Number(games) || 0), eg = Math.min(g, Number(expGames) || 0);
    if (g <= 0 || eg <= 0) return p.price;
    if (eg >= g - 1e-9) return projectPrice(p, roundScore, g, magic, scale);
    const a = eg / g, ppg = (Number(roundScore) || 0) / eg;
    let e = 0, c = 1;
    for (let k = 0; k <= g; k++) {
      if (k > 0) c = (c * (g - k + 1)) / k; // g choose k
      e += c * a ** k * (1 - a) ** (g - k) * projectPrice(p, ppg * k, k, magic, scale);
    }
    return r10k(e);
  }

  // Price change per extra point he scores this round, on the same expected-price formula the site shows (expectedPrice
  // over his expected games): measured +-20 pts around `roundScore`, so the $3.75M floor, the under-3-season-games freeze,
  // no games and a doubtful player's missed games (eg < games) all come out exactly as the displayed price change does.
  // The Trade Advisor's "chance it helps" moves each traded player's cash with his drawn score by this slope.
  function cashSlope(p, roundScore, expGames, games, scale = BASE_SCALE) {
    const g = Math.round(Number(games) || 0), eg = Math.min(g, Number(expGames) || 0);
    if (!p || g <= 0 || eg <= 0) return 0;
    const m = Math.max(0, Number(roundScore) || 0), hi = m + 20, lo = Math.max(0, m - 20);
    const d = expectedPrice(p, hi, eg, g, DEFAULT_MAGIC_NUMBER, scale) - expectedPrice(p, lo, eg, g, DEFAULT_MAGIC_NUMBER, scale);
    return Math.max(0, d / (hi - lo));
  }

  // Expected price mid-round: he has already banked `pts` across `gp` games, and each remaining unplayed game i
  // has its own play chance `odds[i]` at `ppg` points per game. Exact Poisson-binomial distribution over k = 0..m
  // additional games played, applying SuperCoach's exact price formula to each integer outcome (gp + k).
  // When gp = 0, pts = 0 and all odds equal a, this matches expectedPrice() to the dollar.
  function expectedPriceMid(p, { pts = 0, gp = 0, odds = [], ppg = 0 } = {}, magic = DEFAULT_MAGIC_NUMBER, scale = BASE_SCALE) {
    if (!p) return 0;
    const basePts = Number(pts) || 0;
    const baseGp = Math.max(0, Math.round(Number(gp) || 0));
    const rate = Math.max(0, Number(ppg) || 0);
    const list = Array.isArray(odds) ? odds : [];
    let dp = [1];
    for (let i = 0; i < list.length; i++) {
      const c = Math.max(0, Math.min(1, Number(list[i]) || 0));
      const next = new Array(dp.length + 1).fill(0);
      for (let k = 0; k < dp.length; k++) {
        next[k] += dp[k] * (1 - c);
        next[k + 1] += dp[k] * c;
      }
      dp = next;
    }
    let e = 0;
    for (let k = 0; k < dp.length; k++) {
      if (dp[k] <= 0) continue;
      e += dp[k] * projectPrice(p, basePts + rate * k, baseGp + k, magic, scale);
    }
    return r10k(e);
  }

  // Price change per extra point scored over remaining games (mid-round version of cashSlope).
  // Matches cashSlope() identically when gp = 0, pts = 0 and odds are uniform.
  function cashSlopeMid(p, { pts = 0, gp = 0, odds = [], ppg = 0 } = {}, scale = BASE_SCALE) {
    if (!p) return 0;
    const list = Array.isArray(odds) ? odds : [];
    const rem = list.reduce((s, c) => s + Math.max(0, Math.min(1, Number(c) || 0)), 0);
    if (rem <= 1e-9) return 0;
    const m = Math.max(0, (Number(ppg) || 0) * rem), hi = m + 20, lo = Math.max(0, m - 20);
    if (hi <= lo) return 0;
    const pHi = expectedPriceMid(p, { pts, gp, odds: list, ppg: hi / rem }, DEFAULT_MAGIC_NUMBER, scale);
    const pLo = expectedPriceMid(p, { pts, gp, odds: list, ppg: lo / rem }, DEFAULT_MAGIC_NUMBER, scale);
    return Math.max(0, (pHi - pLo) / (hi - lo));
  }

  // The OLD one-round model, kept ONLY for the Trade Advisor's trade picking (2 Dec 2026). The advisor lab showed the
  // exact formula fed with our projections picks worse cash trades (-4.6 goal pts a question on Balanced / Most cash,
  // Rounds 2-6): our projections under-rate breakout players on 4-game weeks, and the old model's "x games this round"
  // happened to make up for it. Switch the advisor over once projections are fixed and the lab passes.
  function projectPriceLegacy(p, roundScore, games, magic = DEFAULT_MAGIC_NUMBER) {
    const g = Number(games) || 0;
    if (g <= 0 || priceFrozen(p, g)) return p.price;
    const gPrev = prevRoundGames(p);
    const avg = (Number(p.r_minus_1 || 0) + Number(roundScore || 0)) / (gPrev + g);
    return Math.max(0, r10k(p.price + PER_GAME_RATE * g * (magic * avg - p.price)));
  }

  // Breakeven: round total (over this round's games) that leaves the price unchanged
  function calcBreakeven(p, _magic = DEFAULT_MAGIC_NUMBER, games = p.games, scale = BASE_SCALE) {
    const g = Number(games) || 0;
    if (!p || !Number.isFinite(Number(p.price)) || g <= 0 || priceFrozen(p, g)) return null;
    const w = priorWindow(p, g);
    const G = w.games + g;
    return Math.round((Number(p.price) * (G / SMOOTHING_GAMES - (1 - 1 / scale))) / (BASE_MAGIC / SMOOTHING_GAMES) - w.pts);
  }

  // Price Weather (6 Dec 2026): which completed round(s) drop out of the 6-game price window next round, and what the
  // player's breakeven moves to if he hits his projection this round. Uses the exact window walk-back above.
  function windowRounds(hist, currentGames) {
    if (!Array.isArray(hist) || !hist.length) return [];
    const gCur = Number(currentGames) || 0;
    let games = 0;
    const used = [];
    for (let i = hist.length - 1; i >= 0 && games + gCur < MIN_WINDOW_GAMES; i--) {
      const g = Number(hist[i][2]) || 0;
      if (g <= 0) continue;
      games += g;
      used.push({ round: Number(hist[i][0]), pts: Number(hist[i][1]) || 0, games: g });
    }
    return used;
  }

  function priceWeather(p, { round = 0, proj = 0, games = p && p.games, expGames = null, nextGames = p && p.gamesNext, scale = BASE_SCALE } = {}) {
    if (!p || !p.price) return null;
    const gCur = Math.round(Number(games) || 0);
    const gNext = Math.round(Number(nextGames) || 0);
    if (gNext <= 0) return null;
    const eg = expGames !== null && expGames !== undefined ? Math.min(gCur, Number(expGames) || 0) : gCur;
    const curBe = gCur > 0 ? calcBreakeven(p, DEFAULT_MAGIC_NUMBER, gCur, scale) : null;
    const hist = historyRows(p) || [];
    const curIn = gCur > 0 ? windowRounds(hist, gCur) : [];
    const nextPrice = gCur > 0 ? expectedPrice(p, proj, eg, gCur, DEFAULT_MAGIC_NUMBER, scale) : p.price;
    const projGamesThis = gCur > 0 ? Math.max(0, Math.round(eg)) : 0;
    const ppgThis = eg > 0 ? (Number(proj) || 0) / eg : (gCur > 0 ? (Number(proj) || 0) / gCur : 0);
    const histPtsThis = Math.round(ppgThis * projGamesThis);
    const nextHist = projGamesThis > 0 ? hist.concat([[Number(round) || 0, histPtsThis, projGamesThis, nextPrice]]) : hist;
    const sb = seasonGamesBefore(p);
    const pNext = {
      ...p,
      price: nextPrice,
      games: gNext,
      formHistory: nextHist,
      trend: nextHist,
      seasonGames: sb !== null ? sb + projGamesThis : undefined
    };
    const nextBe = calcBreakeven(pNext, DEFAULT_MAGIC_NUMBER, gNext, scale);
    if (nextBe === null) return null;
    const nextIn = windowRounds(nextHist, gNext);
    const nextSet = new Set(nextIn.map((x) => x.round));
    const dropped = curIn.filter((x) => !nextSet.has(x.round));
    return {
      curBe,
      nextBe,
      delta: curBe !== null ? nextBe - curBe : null,
      dropped,
      nextPrice,
      nextGames: gNext
    };
  }

  root.SchoopsPricing = { DEFAULT_MAGIC_NUMBER, PER_GAME_RATE, SMOOTHING_GAMES, BASE_MAGIC, BASE_SCALE, RAW_FLOOR, MIN_WINDOW_GAMES,
    MIN_SEASON_GAMES, prevRoundGames, seasonGamesBefore, priceFrozen, priorWindow, step1Price, estimateRoundScale, projectPrice, expectedPrice, expectedPriceMid, cashSlope, cashSlopeMid, projectPriceLegacy, calcBreakeven, priceWeather };
})(typeof window !== "undefined" ? window : globalThis);
