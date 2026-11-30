from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from fastapi.testclient import TestClient
from backend import main, game_odds

class StarUpgradeTests(TestCase):
    def setUp(self):
        tmp=TemporaryDirectory();self.addCleanup(tmp.cleanup)
        for name,value in [('DB_PATH',Path(tmp.name)/'upgrade.sqlite3')]:
            p=patch.object(main,name,value);p.start();self.addCleanup(p.stop)
        p=patch.object(main,'get_free_case_subscription',return_value={'configured':True,'subscribed':True,'available':True});p.start();self.addCleanup(p.stop)
        main.init_db()
        with main.connect() as con:
            con.execute('INSERT INTO users(tg_id,username,balance,created_at) VALUES(?,?,?,?)',(101,'test',1000,main.now()))
            self.target=dict(con.execute("SELECT id,price_stars FROM gifts WHERE price_stars>=200 AND COALESCE(image_status,'')!='star' AND id NOT LIKE 'stars-%' ORDER BY price_stars LIMIT 1").fetchone())
        self.client=TestClient(main.app);self.addCleanup(self.client.close)
        self.headers={'Authorization':'Bearer '+main.make_token(101)}
        self.body={'stars':150,'target_gift_id':self.target['id'],'expected_chance_bp':game_odds.upgrade_chance_bp(150,self.target['price_stars']),'request_id':'a'*32}
    def request(self,body=None):return self.client.post('/api/upgrades',json=self.body if body is None else body,headers=self.headers)
    def snapshot(self):
        with main.connect() as con:
            return (con.execute('SELECT balance FROM users WHERE tg_id=101').fetchone()[0],con.execute("SELECT count(*) FROM transactions WHERE type='upgrade_bet'").fetchone()[0],con.execute("SELECT count(*) FROM inventory WHERE status='owned'").fetchone()[0])
    def test_win_and_repeated_request(self):
        with patch.object(main.secrets,'randbelow',return_value=0) as rng:
            res=self.request();self.assertEqual(res.status_code,200,res.text);self.assertTrue(res.json()['success']);self.assertIsNotNone(res.json()['inventory_id'])
            replay=self.request();self.assertEqual(replay.status_code,200,replay.text);self.assertEqual(replay.json()['inventory_id'],res.json()['inventory_id']);rng.assert_called_once()
        self.assertEqual(self.snapshot(),(850,1,1))
        stats=self.client.get('/api/player-stats',headers=self.headers).json();self.assertEqual(stats['spent_stars'],150);self.assertEqual(stats['winning_bets'],1)
    def test_loss(self):
        with patch.object(main.secrets,'randbelow',return_value=9999):
            res=self.request();self.assertEqual(res.status_code,200,res.text);self.assertFalse(res.json()['success']);self.assertEqual(res.json()['balance'],850)
        self.assertEqual(self.snapshot(),(850,1,0))
    def test_invalid_requests_never_debit(self):
        for body,code in [({**self.body,'stars':149},422),({**self.body,'inventory_id':1},422),({**self.body,'stars':None},422),({**self.body,'request_id':None},422),({**self.body,'expected_chance_bp':1},409),({**self.body,'stars':150.5},422)]:
            r=self.request(body);self.assertEqual(r.status_code,code,r.text)
        self.assertEqual(self.snapshot(),(1000,0,0))
    def test_insufficient_balance(self):
        with main.connect() as con:con.execute('UPDATE users SET balance=149 WHERE tg_id=101')
        r=self.request();self.assertEqual(r.status_code,400,r.text);self.assertEqual(self.snapshot(),(149,0,0))
    def test_concurrent_replay(self):
        with patch.object(main.secrets,'randbelow',return_value=0):
            with ThreadPoolExecutor(max_workers=2) as pool: responses=list(pool.map(lambda _:self.request(),range(2)))
        self.assertEqual([r.status_code for r in responses],[200,200]);self.assertEqual(responses[0].json()['inventory_id'],responses[1].json()['inventory_id']);self.assertEqual(self.snapshot(),(850,1,1))
