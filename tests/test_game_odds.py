from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from fastapi.testclient import TestClient
from backend import main, game_odds

class PublicGameOddsTests(TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        p=patch.object(main,'DB_PATH',Path(self.tmp.name)/'test.sqlite3')
        p.start(); self.addCleanup(p.stop)
        sub=patch.object(main,"get_free_case_subscription",return_value={"configured":True,"subscribed":True,"available":True})
        sub.start(); self.addCleanup(sub.stop)
        main.init_db()
        with main.connect() as con:
            con.execute('INSERT INTO users(tg_id,username,balance,created_at) VALUES(?,?,?,?)',(101,'player',1000000,main.now()))
        self.client=TestClient(main.app)
        self.addCleanup(self.client.close)
        self.headers={'Authorization':'Bearer '+main.make_token(101)}

    def test_public_upgrade_limit_and_chance(self):
        self.assertEqual(game_odds.upgrade_chance_bp(50,100),5250)
        self.assertEqual(game_odds.upgrade_chance_bp(70,100),7350)
        self.assertEqual(game_odds.upgrade_chance_bp(75,100),7500)
        with self.assertRaises(ValueError):game_odds.upgrade_chance_bp(76,100)
        with main.connect() as con:
            gifts=con.execute("SELECT id,price_stars FROM gifts WHERE image_status!='star' ORDER BY price_stars").fetchall()
            src=gifts[0];target=next(g for g in gifts if g['price_stars']>=src['price_stars']*2)
            inv=con.execute('INSERT INTO inventory(tg_id,gift_id,acquired_at) VALUES(?,?,?)',(101,src['id'],main.now())).lastrowid
        chance=game_odds.upgrade_chance_bp(src['price_stars'],target['price_stars'])
        body={'inventory_id':inv,'target_gift_id':target['id'],'expected_chance_bp':chance}
        r=self.client.post('/api/upgrades',json={**body,'expected_chance_bp':chance-1},headers=self.headers)
        self.assertEqual(r.status_code,409,r.text)
        with main.connect() as con:self.assertEqual(con.execute('SELECT status FROM inventory WHERE id=?',(inv,)).fetchone()[0],'owned')
        with patch.object(main.secrets,'randbelow',return_value=chance-1):
            r=self.client.post('/api/upgrades',json=body,headers=self.headers)
        self.assertEqual(r.status_code,200,r.text)
        self.assertTrue(r.json()['success']);self.assertEqual(r.json()['chance'],chance/100)

    def test_slots_public_rules_and_boundary(self):
        rules=self.client.get('/api/game-odds').json()
        self.assertEqual(rules['slots_win_bp'],1200)
        self.assertEqual(self.client.post('/api/slots/spin',json={'bet':25,'expected_win_bp':1000},headers=self.headers).status_code,409)
        with patch.object(main.secrets,'randbelow',side_effect=[1199,0]):
            r=self.client.post('/api/slots/spin',json={'bet':25,'expected_win_bp':1200},headers=self.headers)
        self.assertEqual(r.status_code,200,r.text);self.assertTrue(r.json()['won'])
        self.assertEqual(r.json()['win_probability'],12)
        with patch.object(main.secrets,'randbelow',return_value=1200):
            r=self.client.post('/api/slots/spin',json={'bet':25,'expected_win_bp':1200},headers=self.headers)
        self.assertEqual(r.status_code,200,r.text);self.assertFalse(r.json()['won'])

    def test_min_mines(self):
        r=self.client.post('/api/mines/start',json={'bet':25,'grid_size':5,'mine_count':2},headers=self.headers)
        self.assertEqual(r.status_code,422)
        r=self.client.post('/api/mines/start',json={'bet':25,'grid_size':5,'mine_count':3},headers=self.headers)
        self.assertEqual(r.status_code,200,r.text);self.assertEqual(r.json()['mine_count'],3)
