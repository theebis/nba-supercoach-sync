"""SuperCoach NBA's price formula in Python, the same as pricing.js (used by the private reports and checks).

window = this round + earlier completed rounds walked back (0-game rounds add nothing) until it holds 6+ games
step1  = round to $10k of max($3.75M, price x (1 - G/42) + ($653,444/42) x P)
new    = round to $10k of step1 x A, A = sum(old prices) / sum(step1) over every player whose price moves this round
No games = no change; no change before a player's 3rd game of the season. Exact on 1,916 of 1,916 changes, Rounds 2-6.
history = completed rounds before this one, oldest first: [(points, games), ...]
"""
K, BASE_MAGIC, BASE_SCALE, FLOOR, WINDOW, MIN_SEASON = 42, 653444, 1.0128, 3750000, 6, 3


def r10k(v):
    return int(round(v / 10000.0)) * 10000


def frozen(history, games):
    return sum(g for _, g in history) + games < MIN_SEASON


def window(history, games):
    pts, g = 0, 0
    for p, gg in reversed(history):
        if g + games >= WINDOW:
            break
        pts += p
        g += gg
    return pts, g


def step1(price, history, pts, games):
    wp, wg = window(history, games)
    G, P = wg + games, wp + pts
    return r10k(max(FLOOR, price * (1 - G / K) + BASE_MAGIC / K * P))


def round_scale(players):
    """players: iterable of (price, history, pts, games). The round's real scale A."""
    before = s1 = 0
    for price, history, pts, games in players:
        if games <= 0 or frozen(history, games):
            continue
        before += price
        s1 += step1(price, history, pts, games)
    return before / s1 if s1 else BASE_SCALE


def project(price, history, pts, games, scale=BASE_SCALE):
    if games <= 0 or frozen(history, games):
        return price
    return max(0, r10k(step1(price, history, pts, games) * scale))


def breakeven(price, history, games, scale=BASE_SCALE):
    if games <= 0 or frozen(history, games):
        return None
    wp, wg = window(history, games)
    G = wg + games
    return round(price * (G / K - (1 - 1 / scale)) / (BASE_MAGIC / K) - wp)
