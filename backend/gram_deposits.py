"""Server-side native TON/Gram deposits. No wallet private keys are required.

Only masterchain-confirmed inbound native transfers with an exact server-issued
comment are credited. SQLite is the source of truth for both memo and ledger.
"""
import asyncio
import base64
import binascii
import logging
import os
import re
import secrets
import time
from typing import Callable

import httpx

log = logging.getLogger(__name__)
NANO = 1_000_000_000
MAX_SAFE = 9_007_199_254_740_991
API_URL = "https://toncenter.com/api/v3/transactions"


def raw_address(value):
    """Normalize mainnet raw/user-friendly TON addresses; reject bad CRC/testnet."""
    if not isinstance(value, str):
        return None
    if re.fullmatch(r"(?:0|-1):[0-9a-fA-F]{64}", value):
        return value.lower()
    try:
        data = base64.b64decode(value.replace('-', '+').replace('_', '/') + '=' * (-len(value) % 4), validate=True)
        if len(data) != 36 or data[0] not in (0x11, 0x51):
            return None
        if binascii.crc_hqx(data[:-2], 0).to_bytes(2, 'big') != data[-2:]:
            return None
        wc = int.from_bytes(data[1:2], 'big', signed=True)
        return f'{wc}:{data[2:34].hex()}' if wc in (0, -1) else None
    except (ValueError, TypeError):
        return None


def tx_hash(value):
    if not isinstance(value, str):
        return None
    if re.fullmatch(r'[0-9a-fA-F]{64}', value):
        return value.lower()
    try:
        decoded = base64.b64decode(value.replace('-', '+').replace('_', '/') + '=' * (-len(value) % 4), validate=True)
        return decoded.hex() if len(decoded) == 32 else None
    except (ValueError, TypeError):
        return None


def parse_transfer(tx, wallet):
    """Return verified payment fields or None. Caller supplies trusted indexer data."""
    if not isinstance(tx, dict) or raw_address(tx.get('account')) != wallet:
        return None
    try:
        if tx.get('emulated') or int(tx.get('mc_block_seqno') or 0) <= 0:
            return None
        desc = tx.get('description') or {}
        if desc.get('aborted') is not False or desc.get('destroyed') or tx.get('out_msgs') != []:
            return None
        if tx.get('end_status') != 'active':
            return None
        msg = tx.get('in_msg') or {}
        sender = raw_address(msg.get('source'))
        if not sender or sender == wallet or raw_address(msg.get('destination')) != wallet or msg.get('bounced') is not False:
            return None
        if msg.get('opcode') not in (0, '0', '0x00000000', '0x0'):
            return None
        decoded = (msg.get('message_content') or {}).get('decoded') or {}
        memo = decoded.get('comment')
        if (decoded.get('type') or decoded.get('@type')) != 'text_comment' or not isinstance(memo, str) or not re.fullmatch(r'CG-[A-F0-9]{24}', memo):
            return None
        # Amount is in nano native coins, never an attached jetton amount.
        value = msg.get('value')
        if isinstance(value, bool) or not re.fullmatch(r'[0-9]{1,22}', str(value)):
            return None
        amount = int(value)
        hash_id = tx_hash(tx.get('hash'))
        message_id = tx_hash(msg.get('hash'))
        timestamp = int(tx['now'])
        if amount <= 0 or not hash_id or not message_id or timestamp <= 0:
            return None
        return hash_id, message_id, memo, amount, sender, timestamp
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        return None


class GramDeposits:
    def __init__(self, connect: Callable, wallet_address: str):
        self.connect = connect
        self.address = wallet_address
        self.wallet = raw_address(wallet_address)
        try:
            self.rate = int(os.getenv('GRAM_STARS_PER_GRAM', '0') or '0')
        except ValueError:
            self.rate = 0
        self.enabled = os.getenv('GRAM_DEPOSITS_ENABLED', '0').strip() == '1' and bool(self.wallet) and 1 <= self.rate <= 1_000_000
        self.key = os.getenv('TONCENTER_API_KEY', '').strip()
        self.last_ok = 0.0
        self.task = None

    def init_db(self):
        with self.connect() as con:
            con.executescript('''
            CREATE TABLE IF NOT EXISTS gram_deposit_memos (
                memo TEXT PRIMARY KEY, tg_id INTEGER NOT NULL REFERENCES users(tg_id),
                wallet TEXT NOT NULL, rate INTEGER NOT NULL, created_at INTEGER NOT NULL,
                UNIQUE(tg_id,wallet,rate)
            );
            CREATE TABLE IF NOT EXISTS gram_deposits (
                tx_hash TEXT PRIMARY KEY, message_hash TEXT NOT NULL UNIQUE,
                memo TEXT NOT NULL REFERENCES gram_deposit_memos(memo),
                tg_id INTEGER NOT NULL REFERENCES users(tg_id),
                sender TEXT NOT NULL, amount_nano TEXT NOT NULL, stars INTEGER NOT NULL,
                status TEXT NOT NULL, tx_time INTEGER NOT NULL, created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_gram_deposits_user ON gram_deposits(tg_id,tx_time DESC);
            CREATE TABLE IF NOT EXISTS gram_scan_state (
                wallet TEXT PRIMARY KEY, scanned_until INTEGER NOT NULL
            );
            ''')

    def ready(self):
        return self.enabled and time.monotonic() - self.last_ok < 150 and self.last_ok > 0

    def info(self, tg_id):
        with self.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            row = None
            if self.enabled:
                row = con.execute('SELECT memo FROM gram_deposit_memos WHERE tg_id=? AND wallet=? AND rate=?', (tg_id, self.wallet, self.rate)).fetchone()
                if not row:
                    memo = 'CG-' + secrets.token_hex(12).upper()
                    con.execute('INSERT INTO gram_deposit_memos(memo,tg_id,wallet,rate,created_at) VALUES(?,?,?,?,?)', (memo,tg_id,self.wallet,self.rate,int(time.time())))
                    row = {'memo': memo}
            history = con.execute('SELECT tx_hash,amount_nano,stars,status,tx_time FROM gram_deposits WHERE tg_id=? ORDER BY tx_time DESC,tx_hash DESC LIMIT 10', (tg_id,)).fetchall()
        return {'wallet_address': self.address if self.wallet else '', 'memo': row['memo'] if row else '',
                'stars_per_gram': self.rate if self.enabled else None, 'enabled': bool(self.enabled),
                'ready': bool(self.ready()), 'asset': 'native', 'history': [dict(x) for x in history]}

    def credit(self, tx):
        payment = parse_transfer(tx, self.wallet)
        if payment is None:
            return False
        hash_id, msg_id, memo, nano, sender, ts = payment
        with self.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            row = con.execute('SELECT m.*,u.balance FROM gram_deposit_memos m JOIN users u ON u.tg_id=m.tg_id WHERE m.memo=? AND m.wallet=?', (memo,self.wallet)).fetchone()
            if not row or ts < row['created_at']:
                return False
            stars = nano * row['rate'] // NANO
            status = 'credited' if 0 < stars <= MAX_SAFE - row['balance'] else 'review'
            if status != 'credited':
                stars = 0
            inserted = con.execute('INSERT OR IGNORE INTO gram_deposits(tx_hash,message_hash,memo,tg_id,sender,amount_nano,stars,status,tx_time,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
                                   (hash_id,msg_id,memo,row['tg_id'],sender,str(nano),stars,status,ts,int(time.time()))).rowcount
            if not inserted:
                return False
            if status == 'credited':
                from datetime import datetime, timezone
                now = datetime.now(timezone.utc).isoformat()
                con.execute('UPDATE users SET balance=balance+? WHERE tg_id=?', (stars,row['tg_id']))
                con.execute('INSERT INTO transactions(tg_id,type,amount,currency,status,reference,note,created_at) VALUES(?,?,?,?,?,?,?,?)',
                            (row['tg_id'],'gram_deposit',stars,'XTR','completed',hash_id,f'Native TON/Gram: {nano} nano; {row["rate"]} stars/coin',now))
                con.execute('INSERT INTO action_logs(actor_id,target_id,action,details,created_at) VALUES(?,?,?,?,?)', (None,row['tg_id'],'gram_deposit',f'{hash_id};{stars}',now))
                return True
            log.warning('Native payment requires manual review: %s', hash_id)
            return False

    async def scan(self, client):
        # Fixed time window, keyset pagination (one account has unique LT).
        # Re-read an overlapping hour to tolerate late indexing and retries.
        end = int(time.time()) - 45
        with self.connect() as con:
            first = con.execute('SELECT MIN(created_at) FROM gram_deposit_memos WHERE wallet=?', (self.wallet,)).fetchone()[0]
            saved = con.execute('SELECT scanned_until FROM gram_scan_state WHERE wallet=?', (self.wallet,)).fetchone()
        if first is None:
            start = end - 120
        else:
            start = max(first, min(end, saved[0]) - 3600) if saved else first
        if start > end:
            # A newly issued memo can be younger than the finality delay.
            start = end - 120
        last_lt = None
        for _ in range(500):
            params = {'account': self.wallet, 'start_utime': start, 'end_utime': end, 'sort': 'asc', 'limit': 100}
            if last_lt is not None:
                params['start_lt'] = last_lt + 1
            response = await client.get(API_URL, params=params)
            response.raise_for_status()
            rows = response.json().get('transactions')
            if not isinstance(rows, list):
                raise ValueError('TON Center invalid transactions response')
            for tx in rows:
                lt = int(tx['lt'])
                if last_lt is not None and lt <= last_lt:
                    raise ValueError('TON Center pagination did not advance')
                if raw_address(tx.get('account')) != self.wallet:
                    raise ValueError('TON Center returned wrong account')
                # Never advance past a non-finalized response; retry later.
                if tx.get('emulated') or int(tx.get('mc_block_seqno') or 0) <= 0:
                    raise ValueError('Waiting for masterchain finality')
                self.credit(tx)
                last_lt = lt
            if len(rows) < 100:
                break
        else:
            raise RuntimeError('Deposit scan page limit exceeded; reconciliation required')
        # Do not set a cursor before the first memo exists.
        if first is not None:
            with self.connect() as con:
                con.execute('INSERT INTO gram_scan_state(wallet,scanned_until) VALUES(?,?) ON CONFLICT(wallet) DO UPDATE SET scanned_until=MAX(scanned_until,excluded.scanned_until)', (self.wallet,end))
        self.last_ok = time.monotonic()

    async def run(self):
        headers = {'X-API-Key': self.key} if self.key else {}
        async with httpx.AsyncClient(timeout=15.0, headers=headers) as client:
            while True:
                try:
                    await self.scan(client)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    log.warning('Native deposit scan failed: %s', type(exc).__name__)
                await asyncio.sleep(20)

    def start(self):
        if self.enabled and not self.task:
            self.task = asyncio.create_task(self.run(), name='gram-deposits')

    async def stop(self):
        if self.task:
            self.task.cancel()
            try:
                await self.task
            except asyncio.CancelledError:
                pass
            self.task = None
