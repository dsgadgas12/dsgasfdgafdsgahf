from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient
from backend import main


class BatchSaleTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        db = patch.object(main, 'DB_PATH', Path(tmp.name) / 'sale.sqlite3')
        db.start()
        self.addCleanup(db.stop)
        subscription = patch.object(main, 'get_free_case_subscription', return_value={'configured': True, 'subscribed': True, 'available': True})
        subscription.start()
        self.addCleanup(subscription.stop)
        main.init_db()
        with main.connect() as con:
            con.executemany('INSERT INTO users(tg_id,username,balance,created_at) VALUES(?,?,?,?)', [(101,'buyer',100000,main.now()),(102,'other',1234,main.now())])
            self.gift = dict(con.execute("SELECT id,price_stars FROM gifts WHERE price_stars>0 AND COALESCE(image_status,'')!='star' AND id NOT LIKE 'stars-%' LIMIT 1").fetchone())
            self.star = dict(con.execute("SELECT id,price_stars FROM gifts WHERE id LIKE 'stars-%' AND price_stars>0 LIMIT 1").fetchone())
            self.ids = [con.execute('INSERT INTO inventory(tg_id,gift_id,acquired_at) VALUES(?,?,?)',(101,self.gift['id'],main.now())).lastrowid for _ in range(3)]
            self.other_id = con.execute('INSERT INTO inventory(tg_id,gift_id,acquired_at) VALUES(?,?,?)',(102,self.gift['id'],main.now())).lastrowid
            self.star_id = con.execute('INSERT INTO inventory(tg_id,gift_id,acquired_at) VALUES(?,?,?)',(101,self.star['id'],main.now())).lastrowid
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        self.headers = {'Authorization': 'Bearer '+main.make_token(101)}
        self.price = self.gift['price_stars']
        self.body = {'inventory_ids': self.ids[:2], 'expected_total': 2*self.price}

    def sell(self, body=None, headers=None):
        return self.client.post('/api/inventory/sell-batch',json=self.body if body is None else body,headers=self.headers if headers is None else headers)

    def snapshot(self):
        with main.connect() as con:
            return (tuple(tuple(r) for r in con.execute('SELECT tg_id,balance FROM users ORDER BY tg_id')),
                    tuple(tuple(r) for r in con.execute('SELECT id,tg_id,status FROM inventory ORDER BY id')),
                    tuple(tuple(r) for r in con.execute('SELECT * FROM transactions ORDER BY id')))

    def test_exact_sale_and_replay(self):
        response = self.sell()
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json(), {'ok':True,'balance':100000+2*self.price,'sold_for':2*self.price,'inventory_ids':self.ids[:2]})
        with main.connect() as con:
            self.assertEqual([r[0] for r in con.execute("SELECT id FROM inventory WHERE status='sold' ORDER BY id")],self.ids[:2])
            self.assertEqual(con.execute("SELECT SUM(amount) FROM transactions WHERE type='inventory_sale'").fetchone()[0],2*self.price)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM transactions WHERE type='inventory_sale'").fetchone()[0],2)
        before=self.snapshot()
        self.assertEqual(self.sell().status_code,409)
        self.assertEqual(self.snapshot(),before)

    def test_validation_does_not_change_anything(self):
        before=self.snapshot()
        bad=[({'inventory_ids':[self.ids[0],self.ids[0]],'expected_total':2*self.price},422),
             ({'inventory_ids':[self.ids[0],self.other_id],'expected_total':2*self.price},409),
             ({'inventory_ids':[self.ids[0],999999],'expected_total':2*self.price},409),
             ({'inventory_ids':[self.ids[0],self.star_id],'expected_total':self.price+self.star['price_stars']},409),
             ({'inventory_ids':self.ids[:2],'expected_total':2*self.price+1},409),
             ({'inventory_ids':[],'expected_total':1},422),
             ({'inventory_ids':[1]*6,'expected_total':1},422),
             ({'inventory_ids':[True],'expected_total':1},422),
             ({'inventory_ids':[2**63],'expected_total':1},422),
             ({'inventory_ids':[self.ids[0]],'expected_total':1.5},422)]
        for body,code in bad:
            response=self.sell(body)
            self.assertEqual(response.status_code,code,response.text)
            self.assertEqual(self.snapshot(),before)
        self.assertEqual(self.sell(headers={}).status_code,401)
        self.assertEqual(self.snapshot(),before)

    def test_concurrent_sale_only_credits_once(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses=list(pool.map(lambda _:self.sell(),range(2)))
        self.assertEqual(sorted(r.status_code for r in responses),[200,409])
        with main.connect() as con:
            self.assertEqual(con.execute('SELECT balance FROM users WHERE tg_id=101').fetchone()[0],100000+2*self.price)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM transactions WHERE type='inventory_sale'").fetchone()[0],2)

    def test_individual_sale_blocks_entire_batch(self):
        response=self.client.post(f'/api/inventory/{self.ids[0]}/sell',headers=self.headers,json={})
        self.assertEqual(response.status_code,200,response.text)
        before=self.snapshot()
        self.assertEqual(self.sell().status_code,409)
        self.assertEqual(self.snapshot(),before)

    def test_mixed_case_rewards_credit_stars_once(self):
        quote=self.client.get('/api/cases/oblachny/quote?count=3',headers=self.headers)
        self.assertEqual(quote.status_code,200,quote.text)
        q=quote.json()
        def draw_test(weights,compiled):
            index=draw_test.calls
            draw_test.calls+=1
            return next(o for o in weights if o.outcome_id.startswith('stars-')==(index==1)),0
        draw_test.calls=0
        with patch.object(main,'draw',side_effect=draw_test):
            response=self.client.post('/api/cases/oblachny/open-batch',json={'count':3,'quote_id':q['quote_id']},headers=self.headers)
        self.assertEqual(response.status_code,200,response.text)
        data=response.json()
        gifts=[r for r in data['results'] if r['inventory_id'] is not None]
        stars=[r for r in data['results'] if r['inventory_id'] is None]
        self.assertEqual(len(gifts),2)
        self.assertEqual(len(stars),1)
        self.assertEqual(data['balance'],100000-q['total_cost']+stars[0]['payout'])
        total=sum(r['payout'] for r in gifts)
        res=self.sell({'inventory_ids':[r['inventory_id'] for r in gifts],'expected_total':total})
        self.assertEqual(res.status_code,200,res.text)
        self.assertEqual(res.json()['balance'],data['balance']+total)
        with main.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM inventory WHERE status='owned' AND tg_id=101").fetchone()[0],4)
