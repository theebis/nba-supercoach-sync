// SCHOOPS price model, shared by the site (index.html, court.js, tradelab.js) and the tests.
//
// Fitted to 1,231 real SuperCoach NBA price changes (2026-27 Rounds 3-5, see debug/price_history.json):
//   avg       = points per game over last round + this round (total points / total games)
//   new price = price + PER_GAME_RATE x games played this round x (MAGIC x avg - price), rounded to $10k
// A player who plays 0 games in a round keeps his price (true in all 925 such cases).
// SuperCoach doesn't move a price until the player has played 3 games this season: with 1-2 games so far the price
// held in 68 of 68 cases (first round with 3-4 games: changed in 12 of 12). Checked 1 Dec 2026 on price_history.
// Backtest: median error ~$50k, up/down direction right ~95% (old 0.75/0.25 model: $600k, 71%).
(function (root) {
  const DEFAULT_MAGIC_NUMBER = 712000;
  const PER_GAME_RATE = 0.0415;

  // Games the player played last round; when unknown (older data files), assume a normal 3-game week
  function prevRoundGames(p) {
    const g = p.prevGames;
    if (g !== null && g !== undefined && !Number.isNaN(Number(g))) return Number(g);
    return p.r_minus_1 > 0 ? 3 : 0;
  }

  // Games he played this season BEFORE this round (seasonGames, or summed from the per-round history `formHistory` /
  // `trend` = [round, points, games, price]); null when unknown (then the 3-game rule isn't applied)
  function seasonGamesBefore(p) {
    if (p.seasonGames !== undefined && p.seasonGames !== null) return Number(p.seasonGames);
    const t = Array.isArray(p.formHistory) ? p.formHistory : Array.isArray(p.trend) ? p.trend : null;
    return t && t.length ? t.reduce((s, r) => s + (Number(r[2]) || 0), 0) : null;
  }
  const MIN_SEASON_GAMES = 3;
  // True when his price can't move this round yet: fewer than 3 games this season even after this round's
  const priceFrozen = (p, games) => { const b = seasonGamesBefore(p); return b !== null && b + (Number(games) || 0) < MIN_SEASON_GAMES; };

  // Projected price after this round if the player scores `roundScore` in total over `games` games
  function projectPrice(p, roundScore, games, magic = DEFAULT_MAGIC_NUMBER) {
    const g = Number(games) || 0;
    if (g <= 0 || priceFrozen(p, g)) return p.price;
    const gPrev = prevRoundGames(p);
    const avg = (Number(p.r_minus_1 || 0) + Number(roundScore || 0)) / (gPrev + g);
    const next = p.price + PER_GAME_RATE * g * (magic * avg - p.price);
    return Math.max(0, Math.round(next / 10000) * 10000);
  }

  // Breakeven: round total (over this round's games) that leaves the price unchanged
  function calcBreakeven(p, magic = DEFAULT_MAGIC_NUMBER, games = p.games) {
    const g = Number(games) || 0;
    if (g <= 0 || priceFrozen(p, g)) return null;
    return Math.round((p.price / magic) * (prevRoundGames(p) + g) - Number(p.r_minus_1 || 0));
  }

  root.SchoopsPricing = { DEFAULT_MAGIC_NUMBER, PER_GAME_RATE, MIN_SEASON_GAMES, prevRoundGames, seasonGamesBefore, priceFrozen, projectPrice, calcBreakeven };
})(typeof window !== "undefined" ? window : globalThis);
