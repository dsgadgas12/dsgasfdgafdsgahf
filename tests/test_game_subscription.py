"""Subscription enforcement must not consume a quote or debit a non-member."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from fastapi import HTTPException
from fastapi.testclient import TestClient
from backend import main, game_odds

class SubscriptionTests(TestCase):
    def setUp(self):
        tmp=TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        for name,value in [('DB_PATH',Path(tmp.name)/'test.sqlite3'),('BOT_TOKEN','123:local-test'),('FREE_CASE_CHANNEL','@CloudeCaseNews')]:
            p=patch.object(main,name,value); p.start(); self.addCleanup(p.stop)
        main.init_db()
        with main.connect() as con:
            con.execute('INSERT INTO users(tg_id,username,balance,created_at) VALUES(?,?,?,?)',(101,'player',1000000,main.now()))
        self.client=TestClient(main.app);self.addCleanup(self.client.close)
        self.headers={'Authorization':'Bearer '+main.make_token(101)}

    def snapshot(self):
        with main.connect() as con:
            return tuple(con.execute('SELECT balance FROM users WHERE tg_id=101').fetchone()),con.execute('SELECT count(*) FROM transactions').fetchone()[0],con.execute('SELECT count(*) FROM inventory').fetchone()[0]

    def test_membership_states(self):
        for member,expected in [({'status':'member'},True),({'status':'administrator'},True),({'status':'creator'},True),({'status':'restricted','is_member':True},True),({'status':'restricted','is_member':False},False),({'status':'left'},False),({'status':'kicked'},False)]:
            with patch.object(main,'telegram_api',return_value=member) as api:
                self.assertEqual(main.get_free_case_subscription(101)['subscribed'],expected)
                api.assert_called_once_with('getChatMember',{'chat_id':'@CloudeCaseNews','user_id':101})

    def test_block_all_new_games_without_debit_then_reuse_quote(self):
        q=self.client.get('/api/cases/oblachny/quote?count=1',headers=self.headers).json()
        self.assertEqual(q['win_chance_pct'],'14.00')
        before=self.snapshot()
        paths=[('/api/cases/oblachny/open',{'quote_id':q['quote_id']}),('/api/cases/oblachny/open-batch',{'quote_id':q['quote_id'],'count':1}),('/api/free-case/open',{}),('/api/slots/spin',{'bet':25,'expected_win_bp':game_odds.SLOTS_WIN_BP}),('/api/upgrades',{'inventory_id':1,'target_gift_id':'gift','expected_chance_bp':5000}),('/api/mines/start',{'bet':25,'grid_size':5,'mine_count':3}),('/api/crash/bet',{'amount':25})]
        with patch.object(main,'telegram_api',return_value={'status':'left'}):
            for path,body in paths:
                result=self.client.post(path,json=body,headers=self.headers)
                self.assertEqual(result.status_code,403,(path,result.text))
                self.assertIn('Подписка:',result.json()['detail'])
        self.assertEqual(self.snapshot(),before)
        with main.connect() as con:self.assertIsNone(con.execute('SELECT consumed_at FROM case_quotes WHERE quote_id=?',(q['quote_id'],)).fetchone()[0])
        with patch.object(main,'telegram_api',return_value={'status':'member'}):
            r=self.client.post('/api/cases/oblachny/open',json={'quote_id':q['quote_id']},headers=self.headers)
            self.assertEqual(r.status_code,200,r.text)
            self.assertEqual(r.json()['weights_signature'],q['weights_signature'])

    def test_network_failure_does_not_debit(self):
        before=self.snapshot()
        with patch.object(main,'telegram_api',side_effect=HTTPException(502,'network')):
            r=self.client.post('/api/slots/spin',json={'bet':25,'expected_win_bp':game_odds.SLOTS_WIN_BP},headers=self.headers)
            self.assertEqual(r.status_code,503,r.text)
        self.assertEqual(before,self.snapshot())

    def test_started_mines_round_can_finish_after_leaving_channel(self):
        with patch.object(main,'telegram_api',return_value={'status':'member'}):
            start=self.client.post('/api/mines/start',json={'bet':25,'grid_size':5,'mine_count':3},headers=self.headers)
            self.assertEqual(start.status_code,200,start.text)
        game_id=start.json()['game_id']
        with main.connect() as con:
            import json
            mines=json.loads(con.execute('SELECT mines_json FROM mines_games WHERE id=?',(game_id,)).fetchone()[0])
        safe=next(i for i in range(25) if i not in mines)
        with patch.object(main,'telegram_api',return_value={'status':'left'}):
            reveal=self.client.post(f'/api/mines/{game_id}/reveal',json={'cell_index':safe},headers=self.headers)
            self.assertEqual(reveal.status_code,200,reveal.text)
            cashout=self.client.post(f'/api/mines/{game_id}/cashout',json={},headers=self.headers)
            self.assertEqual(cashout.status_code,200,cashout.text)
