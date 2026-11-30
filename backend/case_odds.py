"""One authoritative probability engine for disclosed paid-case odds.
Weights are exact rational numbers; no floating-point RNG or undisclosed overrides.
"""
from collections import Counter
from dataclasses import dataclass
from enum import Enum
from fractions import Fraction
from functools import reduce
from math import lcm
from secrets import randbelow
import hashlib
import json
from time import monotonic
from collections import OrderedDict
from threading import RLock


class LuckTier(str, Enum):
    normal = 'normal'
    boosted = 'boosted'
    super = 'super'


# The only tier configuration. Normal uses the unmodified catalog distribution.
TARGETS = {LuckTier.normal: None, LuckTier.boosted: Fraction(18, 100), LuckTier.super: Fraction(35, 100)}
TIER_LABELS = {LuckTier.normal: 'Обычный', LuckTier.boosted: 'Партнёрский · улучшенный', LuckTier.super: 'Партнёрский · супер'}
QUOTE_TTL = 120


@dataclass(frozen=True)
class Outcome:
    outcome_id: str
    base_weight: int
    payout: int


@dataclass(frozen=True)
class WeightedOutcome:
    outcome_id: str
    weight: Fraction
    payout: int


_cache = OrderedDict()
_lock = RLock()


def invalidate_weights():
    with _lock:
        _cache.clear()


def effective_weights(case_id: str, tier: LuckTier, price: int, outcomes: tuple[Outcome, ...]) -> tuple[WeightedOutcome, ...]:
    """The case's payout > price defines a favorable outcome. Cache immutable catalog snapshots, never stale user tiers."""
    tier = LuckTier(tier)
    key = (case_id, tier, price, outcomes)
    with _lock:
        hit = _cache.get(key)
        if hit and monotonic() - hit[0] < 60:
            _cache.move_to_end(key)
            return hit[1]
        _cache.pop(key, None)
    if price <= 0 or not outcomes or len({o.outcome_id for o in outcomes}) != len(outcomes) or any(o.base_weight <= 0 or o.payout < 0 for o in outcomes):
        raise ValueError(f'Invalid catalog: {case_id}')
    total = sum(o.base_weight for o in outcomes)
    favorable = sum(o.base_weight for o in outcomes if o.payout > price)
    base_p = Fraction(favorable, total)
    boosted, super_p = TARGETS[LuckTier.boosted], TARGETS[LuckTier.super]
    if not 0 < base_p < boosted < super_p < 1:
        raise ValueError(f'Invalid tier probabilities for {case_id}: {base_p}, {boosted}, {super_p}')
    p = base_p if TARGETS[tier] is None else TARGETS[tier]
    result = tuple(WeightedOutcome(o.outcome_id,
        p * Fraction(o.base_weight, favorable) if o.payout > price else
        (1 - p) * Fraction(o.base_weight, total - favorable), o.payout) for o in outcomes)
    if sum(o.weight for o in result) != 1:
        raise ValueError('Probability mass must equal 1')
    with _lock:
        _cache[key] = (monotonic(), result)
        _cache.move_to_end(key)
        while len(_cache) > 256:
            _cache.popitem(last=False)
    return result


def serialize_weights(weights):
    return [{'outcome_id': o.outcome_id, 'numerator': o.weight.numerator,
             'denominator': o.weight.denominator, 'payout': o.payout} for o in weights]


def deserialize_weights(items):
    result = tuple(WeightedOutcome(o['outcome_id'], Fraction(o['numerator'], o['denominator']), o['payout']) for o in items)
    if not result or any(o.weight <= 0 for o in result) or sum(o.weight for o in result) != 1:
        raise ValueError('Invalid frozen weights')
    return result


def signature(weights):
    return hashlib.sha256(json.dumps(serialize_weights(weights), sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def percent_allocation(weights):
    """Largest remainder allocates exactly 10000 display basis points.
    A genuinely sub-basis-point outcome is displayed as <0.01, never zero.
    Its exact rational probability is still included in the quote.
    """
    exact = [o.weight * 10000 for o in weights]
    floors = [x.numerator // x.denominator for x in exact]
    left = 10000 - sum(floors)
    order = sorted(range(len(weights)), key=lambda i: (-(exact[i] - floors[i]), weights[i].outcome_id))
    for i in order[:left]:
        floors[i] += 1
    return {o.outcome_id: (floors[i], '<0.01' if exact[i] < 1 else f'{floors[i] // 100}.{floors[i] % 100:02d}') for i, o in enumerate(weights)}

def percent_labels(weights):
    return {k:v[1] for k,v in percent_allocation(weights).items()}


def disclosure(weights, price):
    labels = percent_allocation(weights)
    win = sum((o.weight for o in weights if o.payout > price), Fraction())
    rtp = sum((o.weight * o.payout for o in weights), Fraction()) / price
    return {'items': [{'outcome_id': o.outcome_id, 'chance_pct': labels[o.outcome_id][1], 'chance_bp': labels[o.outcome_id][0], 'payout': o.payout,
                       'weight_numerator': o.weight.numerator, 'weight_denominator': o.weight.denominator} for o in weights],
            'win_chance_pct': f'{float(win * 100):.2f}', 'rtp_pct': f'{float(rtp * 100):.2f}',
            'weights_signature': signature(weights)}


def compile_draw(weights):
    denominator = reduce(lcm, (o.weight.denominator for o in weights), 1)
    total = 0
    bounds = []
    for o in weights:
        total += o.weight.numerator * (denominator // o.weight.denominator)
        bounds.append(total)
    if total != denominator:
        raise ValueError('Invalid probability mass')
    return tuple(bounds), total


def draw(weights, compiled=None):
    """Used by real opens and simulations. Draws from precisely the quoted rational probabilities."""
    from bisect import bisect_right
    bounds, total = compiled if compiled is not None else compile_draw(weights)
    roll = randbelow(total)
    return weights[bisect_right(bounds, roll)], roll


def simulate(weights, count=10000):
    compiled = compile_draw(weights)
    counts = Counter(draw(weights, compiled)[0].outcome_id for _ in range(count))
    return [{'outcome_id': o.outcome_id, 'count': counts[o.outcome_id],
             'frequency_pct': 100 * counts[o.outcome_id] / count} for o in weights]
