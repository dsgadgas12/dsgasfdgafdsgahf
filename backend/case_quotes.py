"""Persistent, one-use quotes. The caller supplies an open SQLite transaction."""
import json
import secrets
import time
from fastapi import HTTPException
from backend.case_odds import (LuckTier, TIER_LABELS, QUOTE_TTL, Outcome, effective_weights,
    serialize_weights, deserialize_weights, signature, disclosure, draw, simulate, invalidate_weights)


def migrate(con):
    cols = {r['name'] for r in con.execute('PRAGMA table_info(users)')}
    if 'luck_tier' not in cols:
        con.execute("ALTER TABLE users ADD COLUMN luck_tier TEXT NOT NULL DEFAULT 'normal' CHECK(luck_tier IN ('normal','boosted','super'))")
    # Individual CREATE statements: executescript would implicitly commit the surrounding transaction.
    for stmt in (
        '''CREATE TABLE IF NOT EXISTS luck_changes(id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL, old_tier TEXT NOT NULL, new_tier TEXT NOT NULL, created_at TEXT NOT NULL)''',
        '''CREATE TABLE IF NOT EXISTS case_quotes(quote_id TEXT PRIMARY KEY, tg_id INTEGER NOT NULL, case_id TEXT NOT NULL,
            tier TEXT NOT NULL, count INTEGER NOT NULL CHECK(count BETWEEN 1 AND 5), price INTEGER NOT NULL,
            weights_json TEXT NOT NULL, weights_signature TEXT NOT NULL, expires_at REAL NOT NULL, consumed_at TEXT,
            FOREIGN KEY(tg_id) REFERENCES users(tg_id), FOREIGN KEY(case_id) REFERENCES cases(id))''',
        '''CREATE INDEX IF NOT EXISTS idx_case_quotes_user ON case_quotes(tg_id,expires_at,consumed_at)''',
        '''CREATE TABLE IF NOT EXISTS case_draws(id INTEGER PRIMARY KEY AUTOINCREMENT, quote_id TEXT NOT NULL,
            draw_index INTEGER NOT NULL, transaction_id INTEGER NOT NULL UNIQUE, tg_id INTEGER NOT NULL,
            case_id TEXT NOT NULL, tier TEXT NOT NULL, p TEXT NOT NULL, favorable INTEGER NOT NULL,
            outcome_id TEXT NOT NULL, chance_pct TEXT NOT NULL, payout INTEGER NOT NULL,
            weights_signature TEXT NOT NULL, roll TEXT NOT NULL, created_at TEXT NOT NULL,
            UNIQUE(quote_id,draw_index), FOREIGN KEY(quote_id) REFERENCES case_quotes(quote_id))''',
    ):
        con.execute(stmt)


def catalog_case(con, case_id):
    case = con.execute('SELECT * FROM cases WHERE id=? AND is_active=1', (case_id,)).fetchone()
    if not case:
        raise HTTPException(404, 'Кейс не найден')
    outcomes = tuple(Outcome(r['gift_id'], int(r['weight_bp']), int(r['price_stars'])) for r in con.execute(
        'SELECT ci.gift_id,ci.weight_bp,g.price_stars FROM case_items ci JOIN gifts g ON g.id=ci.gift_id WHERE ci.case_id=? ORDER BY ci.gift_id', (case_id,)))
    return case, outcomes


def validate_catalog(con):
    for r in con.execute('SELECT id FROM cases WHERE is_active=1 AND price_stars>0'):
        case, outcomes = catalog_case(con, r['id'])
        for tier in LuckTier:
            effective_weights(case['id'], tier, case['price_stars'], outcomes)


def account(con, tg_id):
    row = con.execute('SELECT * FROM users WHERE tg_id=?', (tg_id,)).fetchone()
    if not row:
        raise HTTPException(401, 'Сначала откройте Mini App через Telegram')
    if row['is_banned']:
        raise HTTPException(403, 'Аккаунт заблокирован')
    return row


def issue_quote(con, tg_id, case_id, count=1):
    user = account(con, tg_id)
    case, outcomes = catalog_case(con, case_id)
    tier = LuckTier(user['luck_tier'])
    weights = effective_weights(case_id, tier, case['price_stars'], outcomes)
    sig = signature(weights)
    t = time.time()
    # Keep consumed snapshots for audit. Delete expired unused snapshots only.
    con.execute('DELETE FROM case_quotes WHERE tg_id=? AND consumed_at IS NULL AND expires_at<=?', (tg_id, t))
    row = con.execute('''SELECT * FROM case_quotes WHERE tg_id=? AND case_id=? AND count=? AND tier=? AND price=?
          AND weights_signature=? AND consumed_at IS NULL AND expires_at>? ORDER BY expires_at DESC LIMIT 1''',
          (tg_id, case_id, count, tier.value, case['price_stars'], sig, t+10)).fetchone()
    if row:
        quote_id, expires_at = row['quote_id'], row['expires_at']
    else:
        if con.execute('SELECT count(*) FROM case_quotes WHERE tg_id=? AND consumed_at IS NULL AND expires_at>?', (tg_id,t)).fetchone()[0] >= 60:
            raise HTTPException(429, 'Слишком много активных квот. Повторите после их истечения.')
        quote_id, expires_at = secrets.token_hex(16), t + QUOTE_TTL
        con.execute('''INSERT INTO case_quotes(quote_id,tg_id,case_id,tier,count,price,weights_json,weights_signature,expires_at)
            VALUES(?,?,?,?,?,?,?,?,?)''', (quote_id,tg_id,case_id,tier.value,count,case['price_stars'],json.dumps(serialize_weights(weights)),sig,expires_at))
    return {'quote_id': quote_id,'case_id': case_id,'case_name': case['name'],'tier': tier.value,'tier_label': TIER_LABELS[tier],
            'count': count,'price': case['price_stars'],'total_cost': count*case['price_stars'],'expires_at': expires_at,
            **disclosure(weights, case['price_stars'])}


def get_quote(con, tg_id, case_id, quote_id, count):
    row = con.execute('SELECT * FROM case_quotes WHERE quote_id=? AND tg_id=? AND case_id=?', (quote_id,tg_id,case_id)).fetchone()
    if not row or row['consumed_at'] is not None or row['expires_at'] <= time.time() or row['count'] != count:
        raise HTTPException(409, 'Квота истекла, уже использована или не соответствует открытию. Обновите шансы.')
    return row


def user_summary(con, row):
    tier = LuckTier(row['luck_tier'])
    cases = []
    for c in con.execute('SELECT id FROM cases WHERE is_active=1 AND price_stars>0 ORDER BY price_stars,id').fetchall():
        case, outcomes = catalog_case(con,c['id'])
        d = disclosure(effective_weights(c['id'],tier,case['price_stars'],outcomes),case['price_stars'])
        cases.append({'case_id':c['id'],'name':case['name'],'win_chance_pct':d['win_chance_pct'],'rtp_pct':d['rtp_pct']})
    quotes = []
    for q in con.execute('SELECT * FROM case_quotes WHERE tg_id=? AND consumed_at IS NULL AND expires_at>? ORDER BY expires_at DESC',(row['tg_id'],time.time())):
        weights = deserialize_weights(json.loads(q['weights_json']))
        d = disclosure(weights,q['price'])
        quotes.append({'quote_id':q['quote_id'],'case_id':q['case_id'],'tier':q['tier'],'expires_at':q['expires_at'],
                       'count':q['count'],'win_chance_pct':d['win_chance_pct'],'weights_signature':d['weights_signature']})
    return {'tg_id':row['tg_id'],'username':row['username'],'first_name':row['first_name'],'photo_url':row['photo_url'],
            'tier':tier.value,'tier_label':TIER_LABELS[tier],'cases':cases,'active_quotes':quotes}
