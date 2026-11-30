"""Public, account-independent game rules. No per-user overrides."""
from fractions import Fraction

CASE_WIN_PROBABILITY = Fraction(14, 100)
UPGRADE_BOOST_NUMERATOR = 110
UPGRADE_BOOST_DENOMINATOR = 100
UPGRADE_CAP_BP = 7500
SLOTS_WIN_BP = 1400
MIN_MINES = 3
UPGRADE_MIN_STARS = 150
UPGRADE_MAX_STARS = 1000000


def upgrade_chance_bp(stake: int, target: int) -> int:
    if stake <= 0 or target <= 0 or stake * 4 > target * 3:
        raise ValueError("Invalid upgrade target")
    return min(UPGRADE_CAP_BP, stake * 10000 * UPGRADE_BOOST_NUMERATOR // (target * UPGRADE_BOOST_DENOMINATOR))


def public_rules():
    return {"upgrade_boost_numerator": UPGRADE_BOOST_NUMERATOR,
            "upgrade_boost_denominator": UPGRADE_BOOST_DENOMINATOR,
            "upgrade_cap_bp": UPGRADE_CAP_BP, "slots_win_bp": SLOTS_WIN_BP,
            "min_mines": MIN_MINES, "upgrade_min_stars": UPGRADE_MIN_STARS,
            "upgrade_max_stars": UPGRADE_MAX_STARS}
