from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from backend import main


class LeaderboardStorageTests(TestCase):
    def test_real_spending_and_restart_preserve_2000_accounts(self):
        with TemporaryDirectory() as tmp, patch.object(main, 'DB_PATH', Path(tmp) / 'leaders.sqlite3'):
            main.init_db()
            stamp = main.now()
            with main.connect() as con:
                con.executemany('INSERT INTO users(tg_id,username,balance,created_at) VALUES(?,?,?,?)',
                                ((i, f'player{i}', 15000 + i, stamp) for i in range(1, 2001)))
                gift = con.execute("SELECT id FROM gifts WHERE COALESCE(image_status,'')!='star' AND id NOT LIKE 'stars-%' LIMIT 1").fetchone()[0]
                con.executemany('INSERT INTO inventory(tg_id,gift_id,acquired_at) VALUES(?,?,?)',
                                ((i, gift, stamp) for i in range(1, 2001)))
                con.executemany("INSERT INTO transactions(tg_id,type,amount,currency,status,created_at) VALUES(?,'upgrade_bet',?,'XTR','completed',?)",
                                ((i, -i, stamp) for i in range(1, 2001)))
                con.execute("INSERT INTO transactions(tg_id,type,amount,currency,status,created_at) VALUES(1,'deposit',900000,'XTR','completed',?)", (stamp,))
                con.execute("INSERT INTO transactions(tg_id,type,amount,currency,status,created_at) VALUES(1,'withdrawal_reserve',-800000,'XTR','pending',?)", (stamp,))

            def snapshot():
                with main.connect() as con:
                    return tuple([tuple(r) for r in con.execute(f'SELECT * FROM {table} ORDER BY 1')]
                                 for table in ('users', 'inventory', 'transactions'))

            before = snapshot()
            first = main.leaders(user={'tg_id': 1})
            self.assertEqual(len(first['entries']), 100)
            self.assertEqual(first['entries'][0]['tg_id'], 2000)
            self.assertEqual(first['entries'][-1]['tg_id'], 1901)
            self.assertEqual(first['me']['spent_stars'], 1)
            main.init_db()
            self.assertEqual(main.leaders(user={'tg_id': 1}), first)
            self.assertEqual(snapshot(), before)
