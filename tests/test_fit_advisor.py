"""fit_advisor.py: "chance it helps" is judged on each question's own goal (2 Dec 2026), older replays on points."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))

import fit_advisor as fa  # noqa: E402


def row(goal, pts, cash, chance_on="goal", p1=0.7):
    r = {"goal": goal, "gotPts": pts, "gotCash": cash, "p1": p1, "predPts": 3.0, "predCash": 0}
    if chance_on:
        r["chanceOn"] = chance_on
    return r


def test_points_question_judged_on_points():
    assert fa.helped(row("points", 4, -500000)) == 1.0
    assert fa.helped(row("points", -2, 900000)) == 0.0


def test_cash_question_judged_on_price_rise():
    assert fa.helped(row("cash", -10, 30000)) == 1.0   # fewer points, more cash: helped on "Most cash"
    assert fa.helped(row("cash", 12, -20000)) == 0.0


def test_balanced_question_weighs_50k_as_one_point():
    assert fa.helped(row("balanced", -1, 100000)) == 1.0   # -1 + 2 = +1
    assert fa.helped(row("balanced", 3, -200000)) == 0.0   # 3 - 4 = -1
    assert fa.goal_value(row("balanced", 2, 50000)) == 3.0


def test_exact_tie_counts_half_like_simchance():
    assert fa.helped(row("points", 0, 0)) == 0.5
    assert fa.helped(row("balanced", -1, 50000)) == 0.5
    assert fa.helped(row("cash", 5, 0)) == 0.5


def test_legacy_rows_without_chance_on_are_judged_on_points():
    legacy = row("cash", 3, -400000, chance_on=None)
    assert "chanceOn" not in legacy and fa.helped(legacy) == 1
    assert fa.helped(row(None, 0, 0, chance_on=None)) == 0  # old rule: strictly more points
    assert fa.helped(row("cash", 3, -400000, chance_on="points")) == 1


def test_fit_temperature_uses_the_goal_outcome():
    # "Most cash" advice said 90% every time and the price rise came through every time, though points fell:
    # judged on cash the chances were if anything too modest (temperature stays at or below 1); judged on points
    # (the old rule) they would look wildly overconfident and be widened a lot.
    on_goal = [row("cash", -5, 40000, p1=0.9) for _ in range(40)]
    legacy = [row("cash", -5, 40000, chance_on=None, p1=0.9) for _ in range(40)]
    t_goal = fa.fit(on_goal)[2]
    t_legacy = fa.fit(legacy)[2]
    assert t_goal <= 1.0
    assert t_legacy > 3.0
    # Mixed outcomes: ties count half in the log loss rather than as misses
    mixed = [row("points", 0, 0, p1=0.5) for _ in range(20)]
    assert fa.fit(mixed)[6] <= fa.fit(mixed)[5] + 1e-12
