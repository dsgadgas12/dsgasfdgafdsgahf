"""Offline regression tests for the two V15 guarantee changes."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from fastapi import HTTPException
from fastapi.testclient import TestClient
from backend import main

class GuaranteesTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db=patch.object(main,'DB_PATH',Path(temp.name)/'test.sqlite3')
        db.start(); self.addCleanup(db.stop)
        main.init_db()
        self.u={'tg_id':101}; self.other={'tg_id':202}
        with main.connect() as con:
            con.executemany('INSERT INTO users(tg_id,balance,created_at) VALUES(?,?,?)',[(101,10**7,main.now()),(202,10**7,main.now())])
            self.prices={r['id']:r['price_stars'] for r in con.execute('SELECT id,price_stars FROM gifts')}
            choices=sorted((p,g) for g,p in self.prices.items() if not g.startswith('stars-') and p>0)
            self.source=choices[0][1]
            self.targets=[g for p,g in choices if p*3>=self.prices[self.source]*4]
            self.target=self.targets[0];self.target2=self.targets[-1]
            self.costlier_source=next(g for p,g in choices if p>self.prices[self.source] and p*4<=self.prices[self.target2]*3)
    def inventory(self,gift=None,user=101):
        with main.connect() as con:
            return con.execute('INSERT INTO inventory(tg_id,gift_id,acquired_at) VALUES(?,?,?)',(user,gift or self.source,main.now())).lastrowid
    def quote(self,uid,target=None,user=None):
        return main.upgrade_chance(uid,target or self.target,user or self.u)
    def attempt(self,uid,target=None,user=None,expected=None,roll=9999):
        user=user or self.u;target=target or self.target
        if expected is None: expected=self.quote(uid,target,user)['chance_bp']
        with patch.object(main.secrets,'randbelow',return_value=roll):
            return main.upgrade(main.UpgradeBody(inventory_id=uid,target_gift_id=target,expected_chance_bp=expected),user)
    def test_every_seventh_all_cases(self):
        with main.connect() as con:
            for case in con.execute('SELECT id,price_stars FROM cases WHERE is_active=1').fetchall():
                items=con.execute('SELECT * FROM case_items WHERE case_id=?',(case['id'],)).fetchall()
                for i in range(1,22):
                    for endpoint in (0,-1):
                        with patch.object(main.secrets,'randbelow',side_effect=lambda n:0 if endpoint==0 else n-1):
                            gift,_,guarantee=main.select_case_prize(con,items,case['price_stars'],i)
                        self.assertEqual(guarantee,i%7==0)
                        if guarantee:
                            self.assertFalse(gift.startswith('stars-'))
                            self.assertGreaterEqual(self.prices[gift],case['price_stars'])
                        else:
                            self.assertTrue(gift in ('stars-100','stars-300') or self.prices[gift]<case['price_stars'])
    def test_single_and_batch_share_existing_counter(self):
        case='zimniy'
        with main.connect() as con:
            con.execute('INSERT INTO case_open_counters(tg_id,case_id,open_count) VALUES(?,?,?)',(101,case,5))
        a=main.open_case(case,self.u)
        self.assertEqual(a['opening_number'],6);self.assertEqual(a['opens_until_guarantee'],1)
        b=main.open_case_batch(case,main.CaseOpenBatchBody(count=5),self.u)['results']
        self.assertEqual([r['opening_number'] for r in b],[7,8,9,10,11])
        self.assertEqual([r['rare_guaranteed'] for r in b],[True,False,False,False,False])
        self.assertEqual(b[0]['opens_until_guarantee'],7)
        main.init_db()
        c=main.open_case(case,self.u);self.assertEqual(c['opening_number'],12)
        self.assertEqual(main.open_case(case,self.other)['opening_number'],1)
    def test_upgrade_second_matching_attempt_and_reset(self):
        a,b,c=(self.inventory() for _ in range(3))
        before=self.quote(a)
        self.assertLessEqual(before['chance'],75)
        self.assertFalse(self.attempt(a)['success'])
        main.init_db()
        self.assertEqual(self.quote(b)['chance'],100)
        result=self.attempt(b)
        self.assertTrue(result['success']);self.assertTrue(result['guaranteed']);self.assertEqual(result['gift_id'],self.target)
        self.assertEqual(self.quote(c),before)
        with main.connect() as con:
            self.assertEqual(con.execute('SELECT status FROM inventory WHERE id=?',(a,)).fetchone()[0],'burned')
            self.assertEqual(con.execute('SELECT status FROM inventory WHERE id=?',(b,)).fetchone()[0],'upgraded')
            self.assertEqual(con.execute('SELECT gift_id FROM inventory WHERE id=?',(result['inventory_id'],)).fetchone()[0],self.target)
    def test_retry_not_transferable_or_escalated(self):
        a,b=(self.inventory() for _ in range(2));other=self.inventory(user=202)
        self.assertFalse(self.attempt(a,target=self.target2)['success'])
        self.assertEqual(self.quote(b,self.target2)['chance'],100)
        self.assertLessEqual(self.quote(other,self.target2,self.other)['chance'],75)
        self.assertLessEqual(self.quote(b,self.target)['chance'],75)
        self.assertLessEqual(self.quote(self.inventory(self.costlier_source),self.target2)['chance'],75)
    def test_success_first_attempt_does_not_create_retry(self):
        a,b=self.inventory(),self.inventory()
        self.assertTrue(self.attempt(a,roll=0)['success'])
        self.assertFalse(self.quote(b)['guaranteed'])
    def test_concurrent_retry_only_once(self):
        a,b,c=self.inventory(),self.inventory(),self.inventory()
        self.attempt(a)
        def attempt(uid):
            try:
                return main.upgrade(main.UpgradeBody(inventory_id=uid,target_gift_id=self.target,expected_chance_bp=10000),self.u)['success']
            except HTTPException as e:
                return e.status_code
        with ThreadPoolExecutor(max_workers=2) as ex: results=list(ex.map(attempt,[b,c]))
        self.assertCountEqual(results,[True,409])
        with main.connect() as con:
            self.assertEqual(con.execute('SELECT COUNT(*) FROM inventory WHERE id IN (?,?) AND status=\'owned\'',(b,c)).fetchone()[0],1)
    def test_http_quote_enforces_owner_and_expected_chance(self):
        uid=self.inventory();client=TestClient(main.app);headers={'Authorization':'Bearer '+main.make_token(101)}
        q=client.get('/api/upgrades/chance',params={'inventory_id':uid,'target_gift_id':self.target},headers=headers)
        self.assertEqual(q.status_code,200);self.assertLessEqual(q.json()['chance_bp'],7500)
        denied=client.get('/api/upgrades/chance',params={'inventory_id':uid,'target_gift_id':self.target},headers={'Authorization':'Bearer '+main.make_token(202)})
        self.assertEqual(denied.status_code,404)
        body={'inventory_id':uid,'target_gift_id':self.target}
        self.assertEqual(client.post('/api/upgrades',json=body,headers=headers).status_code,422)
        self.assertEqual(client.post('/api/upgrades',json={**body,'expected_chance_bp':10000},headers=headers).status_code,409)
        with main.connect() as con: self.assertEqual(con.execute('SELECT status FROM inventory WHERE id=?',(uid,)).fetchone()[0],'owned')

if __name__=='__main__': unittest.main()
