"""Regression tests with isolated SQLite; never use deployment data."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from fastapi import HTTPException
from fastapi.testclient import TestClient
from backend import main

class SellAndStarsTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup)
        db=patch.object(main,'DB_PATH',Path(temp.name)/'test.sqlite3');db.start();self.addCleanup(db.stop)
        main.init_db();self.u={'tg_id':11};self.other={'tg_id':22}
        with main.connect() as con:
            con.executemany('INSERT INTO users(tg_id,balance,created_at) VALUES(?,?,?)',[(11,20000,main.now()),(22,20000,main.now())])
            self.target=con.execute("SELECT id,price_stars FROM gifts WHERE id NOT LIKE 'stars-%' AND price_stars>=200 ORDER BY price_stars LIMIT 1").fetchone()
            self.target2=con.execute("SELECT id,price_stars FROM gifts WHERE id NOT LIKE 'stars-%' AND price_stars>=200 ORDER BY price_stars DESC LIMIT 1").fetchone()
        self.client=TestClient(main.app);self.headers={'Authorization':'Bearer '+main.make_token(11)}
    def balance(self):
        with main.connect() as con:return con.execute('SELECT balance FROM users WHERE tg_id=11').fetchone()[0]
    def inventory(self,user=11,gift=None):
        with main.connect() as con:return con.execute('INSERT INTO inventory(tg_id,gift_id,acquired_at) VALUES(?,?,?)',(user,gift or self.target['id'],main.now())).lastrowid
    def statuses(self):
        with main.connect() as con:return dict(con.execute('SELECT id,status FROM inventory').fetchall())
    def quote(self,stars=100,target=None):return main.upgrade_chance(target_gift_id=target or self.target['id'],user=self.u,stars=stars)
    def star_body(self,request='a'*32,stars=100,expected=None,target=None):
        target=target or self.target['id'];return main.UpgradeBody(stars=stars,request_id=request,target_gift_id=target,expected_chance_bp=self.quote(stars,target)['chance_bp'] if expected is None else expected)
    def sell(self,ids):return main.sell_inventory_batch(main.InventoryBatchSaleBody(inventory_ids=ids),self.u)
    def test_batch_sells_exact_ids_and_credits_once(self):
        a,b,c=(self.inventory() for _ in range(3));other=self.inventory(22);before=self.balance()
        result=self.sell([a,b]);self.assertEqual(result['sold_for'],2*self.target['price_stars']);self.assertEqual(self.balance(),before+result['sold_for'])
        self.assertEqual(self.statuses(),{a:'sold',b:'sold',c:'owned',other:'owned'})
        with self.assertRaises(HTTPException):self.sell([a,b])
        self.assertEqual(self.balance(),result['balance'])
        with main.connect() as con:self.assertEqual(con.execute("SELECT COUNT(*) FROM transactions WHERE type='inventory_sale'").fetchone()[0],2)
    def test_batch_foreign_or_duplicate_or_missing_id_rolls_back(self):
        a=self.inventory();b=self.inventory(22);before=self.balance()
        for ids in ([a,b],[a,a],[a,999999]):
            with self.assertRaises(HTTPException):self.sell(ids)
            self.assertEqual(self.balance(),before);self.assertEqual(self.statuses()[a],'owned')
    def test_parallel_sale_credits_once(self):
        ids=[self.inventory(),self.inventory()];before=self.balance()
        def run(_):
            try:return self.sell(ids)['sold_for']
            except HTTPException as e:return -e.status_code
        with ThreadPoolExecutor(max_workers=2) as ex:res=list(ex.map(run,[0,1]))
        self.assertCountEqual(res,[2*self.target['price_stars'],-409]);self.assertEqual(self.balance(),before+2*self.target['price_stars'])
    def test_star_minimum_and_single_source_http(self):
        target=self.target['id'];q=self.client.get('/api/upgrades/chance',params={'stars':100,'target_gift_id':target},headers=self.headers)
        self.assertEqual(q.status_code,200);self.assertEqual(q.json()['chance_bp'],100*10000//self.target['price_stars'])
        uid=self.inventory();base={'stars':100,'target_gift_id':target,'expected_chance_bp':q.json()['chance_bp'],'request_id':'a'*32}
        for change in ({'stars':99},{'stars':100.5},{'inventory_id':uid},{'request_id':None},{'expected_chance_bp':10000}):
            res=self.client.post('/api/upgrades',json={**base,**change},headers=self.headers);self.assertIn(res.status_code,[400,409,422])
        self.assertEqual(self.balance(),20000);self.assertEqual(self.statuses()[uid],'owned')
    def test_star_loss_then_guaranteed_win_and_replay(self):
        before=self.balance();body=self.star_body();self.assertLessEqual(body.expected_chance_bp,7500)
        with patch.object(main.secrets,'randbelow',return_value=9999):loss=main.upgrade(body,self.u)
        self.assertFalse(loss['success']);self.assertEqual(self.balance(),before-100);self.assertEqual(self.statuses(),{})
        main.init_db();self.assertEqual(self.quote()['chance'],100)
        with patch.object(main.secrets,'randbelow',side_effect=AssertionError('replay must not roll')):self.assertEqual(main.upgrade(body,self.u),loss)
        self.assertEqual(self.balance(),before-100);self.assertLessEqual(self.quote(target=self.target2['id'])['chance'],75)
        retry=self.star_body(request='b'*32)
        with patch.object(main.secrets,'randbelow',return_value=9999):win=main.upgrade(retry,self.u)
        self.assertTrue(win['success']);self.assertEqual(win['chance'],100);self.assertTrue(win['guaranteed']);self.assertEqual(self.balance(),before-200)
        self.assertEqual(self.statuses(),{win['inventory_id']:'owned'})
        with patch.object(main.secrets,'randbelow',side_effect=AssertionError('replay must not roll')):self.assertEqual(main.upgrade(retry,self.u),win)
        self.assertLessEqual(self.quote()['chance'],75);self.assertEqual(self.balance(),before-200)
        with main.connect() as con:
            self.assertEqual(con.execute("SELECT SUM(amount) FROM transactions WHERE type='upgrade_stars'").fetchone()[0],-200)
    def test_stars_insufficient_or_stale_quote_no_debit(self):
        body=self.star_body(expected=10000);before=self.balance()
        with self.assertRaises(HTTPException) as e:main.upgrade(body,self.u)
        self.assertEqual(e.exception.status_code,409);self.assertEqual(self.balance(),before)
        body=self.star_body();
        with main.connect() as con:con.execute('UPDATE users SET balance=99 WHERE tg_id=11')
        with self.assertRaises(HTTPException):main.upgrade(body,self.u)
        self.assertEqual(self.balance(),99);self.assertEqual(self.statuses(),{})
    def test_concurrent_same_star_request_one_debit(self):
        before=self.balance();body=self.star_body()
        with patch.object(main.secrets,'randbelow',return_value=0) as roll:
            with ThreadPoolExecutor(max_workers=2) as ex:results=list(ex.map(lambda _:main.upgrade(body,self.u),[0,1]))
        self.assertEqual(roll.call_count,1);self.assertEqual(results[0],results[1]);self.assertEqual(self.balance(),before-100);self.assertEqual(len(self.statuses()),1)
    def test_star_request_cannot_be_reused_for_different_target(self):
        body=self.star_body();main.upgrade(body,self.u);before=self.balance()
        with self.assertRaises(HTTPException) as e:main.upgrade(self.star_body(target=self.target2['id']),self.u)
        self.assertEqual(e.exception.status_code,409);self.assertEqual(self.balance(),before)
    def test_real_case_batch_sale_excludes_already_credited_stars(self):
        original=self.inventory()
        with main.connect() as con:con.execute('INSERT INTO case_open_counters(tg_id,case_id,open_count) VALUES(?,?,?)',(11,'zimniy',6))
        case=main.open_case_batch('zimniy',main.CaseOpenBatchBody(count=5),self.u)
        ids=[r['inventory_id'] for r in case['results'] if r['inventory_id']]
        if not ids:self.fail('catalog produced no NFT in five opens')
        before=self.balance()
        with main.connect() as con:
            total=sum(con.execute('SELECT g.price_stars FROM inventory i JOIN gifts g ON g.id=i.gift_id WHERE i.id=?',(uid,)).fetchone()[0] for uid in ids)
        self.assertEqual(self.sell(ids)['sold_for'],total);self.assertEqual(self.balance(),before+total);self.assertEqual(self.statuses()[original],'owned')
