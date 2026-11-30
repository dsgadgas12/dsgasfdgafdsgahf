import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from bot.launch import main_app_url, main_app_available

class LaunchTests(unittest.TestCase):
    def test_links(self):
        self.assertEqual(main_app_url('@CloudeCaseBot'), 'https://t.me/CloudeCaseBot?startapp')
        self.assertEqual(main_app_url('CloudeCaseBot', 'ref_123'), 'https://t.me/CloudeCaseBot?startapp=ref_123')
    def test_detection(self):
        self.assertTrue(main_app_available(SimpleNamespace(username='bot',has_main_web_app=True)))
        self.assertFalse(main_app_available(SimpleNamespace(username='bot',has_main_web_app=False),True))
        self.assertFalse(main_app_available(SimpleNamespace(username='bot')))
        self.assertTrue(main_app_available(SimpleNamespace(username='bot'),True))

class SearchTests(unittest.TestCase):
    def test_lookup_and_no_mutation(self):
        from backend import main
        with tempfile.TemporaryDirectory() as tmp, patch.object(main, 'DB_PATH', Path(tmp)/'test.sqlite3'):
            main.init_db()
            with main.connect() as con:
                con.executemany('INSERT INTO users(tg_id,username,first_name,balance,created_at) VALUES(?,?,?,?,?)', [(101,'Alpha_Name','A',300,main.now()),(202,'Alpha_Name_2','B',900,main.now()),(303,'AlphaXName','C',555,main.now())])
                before=[tuple(r) for r in con.execute('SELECT * FROM users ORDER BY tg_id')]
            self.assertEqual([x['tg_id'] for x in main.admin_search(' 101 ')],[101])
            self.assertEqual([x['tg_id'] for x in main.admin_search(' @aLpHa_nAmE ')],[101,202])
            self.assertEqual([x['tg_id'] for x in main.admin_search('AlphaXName')],[303])
            self.assertEqual(main.admin_search('@'),[])
            self.assertEqual(main.admin_search('9'*100),[])
            self.assertEqual(main.admin_search('%'),[])
            with main.connect() as con:
                self.assertEqual(before,[tuple(r) for r in con.execute('SELECT * FROM users ORDER BY tg_id')])
