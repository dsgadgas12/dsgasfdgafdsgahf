import json
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient
from backend import main, case_odds, case_quotes, game_odds


class CaseQuoteTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = TemporaryDirectory()
        cls.dbpatch = patch.object(main, 'DB_PATH', Path(cls.tmp.name) / 'quotes.sqlite3')
        cls.dbpatch.start()
        cls.adminpatch = patch.object(main, 'ADMIN_IDS', {'99'})
        cls.adminpatch.start()
        main.init_db()
        with main.connect() as con:
            con.executemany('INSERT INTO users(tg_id,username,balance,created_at) VALUES(?,?,?,?)', [(99,'admin',1000000,main.now()),(101,'duplicate',1000000,main.now()),(102,'Duplicate',1000000,main.now()),(103,'unique',1000000,main.now())])
        cls.subpatch=patch.object(main,"get_free_case_subscription",return_value={"configured":True,"subscribed":True,"available":True})
        cls.subpatch.start()
        cls.client = TestClient(main.app)
        cls.admin = {'Authorization': 'Bearer '+main.make_token(99)}
        cls.user = {'Authorization': 'Bearer '+main.make_token(101)}
        cls.other = {'Authorization': 'Bearer '+main.make_token(102)}

    @classmethod
    def tearDownClass(cls):
        cls.client.close()
        cls.subpatch.stop();cls.adminpatch.stop();cls.dbpatch.stop();cls.tmp.cleanup()

    def setUp(self):
        with main.connect() as con:
            con.execute("UPDATE users SET luck_tier='normal' WHERE tg_id=101")
            con.execute('DELETE FROM case_draws');con.execute('DELETE FROM case_quotes')

    def quote(self, case='oblachny', count=1):
        r=self.client.get(f'/api/cases/{case}/quote?count={count}',headers=self.user)
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual(r.headers.get('cache-control'),'no-store, private')
        return r.json()

    def balance(self):
        with main.connect() as con:
            return con.execute('SELECT balance FROM users WHERE tg_id=101').fetchone()[0]

    def test_exact_distributions_and_rounding(self):
        with main.connect() as con:
            for row in con.execute('SELECT id FROM cases WHERE is_active=1'):
                case,outcomes=case_quotes.catalog_case(con,row['id'])
                for tier in case_odds.LuckTier:
                    p=game_odds.CASE_WIN_PROBABILITY
                    weights=case_odds.effective_weights(row['id'],tier,case['price_stars'],outcomes)
                    self.assertEqual(sum(o.weight for o in weights),1)
                    self.assertEqual(sum(o.weight for o in weights if o.payout>case['price_stars']),p)
                    labels=case_odds.percent_labels(weights)
                    self.assertEqual(sum(Decimal(v) for v in labels.values()),Decimal('100.00'))
                    self.assertNotIn('0.00',labels.values())
        self.assertIs(main.effective_weights,case_quotes.effective_weights)
        self.assertIs(main.draw,case_quotes.draw)
        self.assertIs(main.draw,case_odds.draw)

    def test_all_cases_100k_draws_per_tier(self):
        with main.connect() as con:
            cases=[case_quotes.catalog_case(con,r['id']) for r in con.execute('SELECT id FROM cases WHERE is_active=1')]
        for case,outcomes in cases:
            rates=[]
            for tier in case_odds.LuckTier:
                p=float(game_odds.CASE_WIN_PROBABILITY)
                weights=case_odds.effective_weights(case['id'],tier,case['price_stars'],outcomes)
                compiled=case_odds.compile_draw(weights)
                counts=Counter(case_odds.draw(weights,compiled)[0].outcome_id for _ in range(100000))
                for o in weights:
                    self.assertLessEqual(abs(counts[o.outcome_id]/100000-float(o.weight)),.005,(case['id'],tier,o.outcome_id))
                rate=sum(counts[o.outcome_id] for o in weights if o.payout>case['price_stars'])/100000
                self.assertLessEqual(abs(rate-p),.005,(case['id'],tier,rate))
                rates.append(rate)
            self.assertLess(max(rates)-min(rates),.012)

    def test_uniform_multiplier_would_fail(self):
        outcomes=(case_odds.Outcome('loss',90,1),case_odds.Outcome('win',10,20))
        normal=case_odds.effective_weights('test',case_odds.LuckTier.normal,10,outcomes)
        super_=case_odds.effective_weights('test',case_odds.LuckTier.super,10,outcomes)
        self.assertEqual(normal[1].weight,Fraction(17,100))
        self.assertEqual(super_,normal)
        self.assertNotEqual(normal[1].weight,Fraction(1,10))

    def test_legacy_quote_survives_update_and_only_one_debit(self):
        q=self.quote();before=self.balance()
        # Construct an already-issued V16 quote, preserving its original distribution.
        with main.connect() as con:
            case,outcomes=case_quotes.catalog_case(con,'oblachny')
            good=sum(o.base_weight for o in outcomes if o.payout>case['price_stars'])
            bad=sum(o.base_weight for o in outcomes if o.payout<=case['price_stars'])
            old=tuple(case_odds.WeightedOutcome(o.outcome_id,Fraction(35,100)*Fraction(o.base_weight,good) if o.payout>case['price_stars'] else Fraction(65,100)*Fraction(o.base_weight,bad),o.payout) for o in outcomes)
            con.execute('UPDATE case_quotes SET tier=?,weights_json=?,weights_signature=? WHERE quote_id=?',('super',json.dumps(case_odds.serialize_weights(old)),case_odds.signature(old),q['quote_id']))
            con.execute("UPDATE users SET luck_tier='super' WHERE tg_id=101")
        q2=self.quote();self.assertEqual(q2['win_chance_pct'],'17.00');self.assertEqual(q2['tier'],'normal')
        r=self.client.post('/api/cases/oblachny/open',json={'quote_id':q['quote_id']},headers=self.user)
        self.assertEqual(r.status_code,200,r.text);result=r.json()
        self.assertEqual(result['tier'],'super');self.assertEqual(result['weights_signature'],case_odds.signature(old))
        self.assertEqual(result['chance_pct'],case_odds.percent_labels(old)[result['outcome']])
        self.assertEqual(result['new_balance'],before-q['price']+result['star_reward'])
        after=self.balance()
        r=self.client.post('/api/cases/oblachny/open',json={'quote_id':q['quote_id']},headers=self.user)
        self.assertEqual(r.status_code,409);self.assertEqual(after,self.balance())
        with main.connect() as con:
            log=con.execute('SELECT * FROM case_draws WHERE quote_id=?',(q['quote_id'],)).fetchone()
            self.assertEqual(log['p'],'35.00')

    def test_v201_quote_preserved_after_probability_increase(self):
        case_odds.invalidate_weights()
        try:
            with patch.object(case_odds, 'CASE_WIN_PROBABILITY', Fraction(14, 100)):
                old = self.quote()
                self.assertEqual(old['win_chance_pct'], '14.00')
        finally:
            case_odds.invalidate_weights()
        new = self.quote()
        self.assertEqual(new['win_chance_pct'], '17.00')
        self.assertNotEqual(new['quote_id'], old['quote_id'])
        before = self.balance()
        response = self.client.post('/api/cases/oblachny/open', json={'quote_id':old['quote_id']}, headers=self.user)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result['weights_signature'], old['weights_signature'])
        self.assertEqual(result['chance_pct'], next(i['chance_pct'] for i in old['items'] if i['outcome_id']==result['outcome']))
        self.assertEqual(self.balance(), before-old['price']+result['star_reward'])

    def test_batch_and_concurrent_replay(self):
        q=self.quote(count=3);before=self.balance()
        def attempt():
            return self.client.post('/api/cases/oblachny/open-batch',json={'quote_id':q['quote_id'],'count':3},headers=self.user)
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses=list(pool.map(lambda _:attempt(), range(2)))
        self.assertEqual(sorted(r.status_code for r in responses),[200,409])
        data=next(r.json() for r in responses if r.status_code==200)
        self.assertEqual(len(data['results']),3)
        self.assertEqual(self.balance(),before-q['total_cost']+sum(x['star_reward'] for x in data['results']))
        self.assertTrue(all(x['weights_signature']==q['weights_signature'] for x in data['results']))

    def test_expired_wrong_account_and_missing_quote(self):
        q=self.quote();before=self.balance()
        self.assertEqual(self.client.post('/api/cases/oblachny/open',json={'quote_id':q['quote_id']},headers=self.other).status_code,409)
        self.assertEqual(self.client.post('/api/cases/oblachny/open-batch',json={'quote_id':q['quote_id'],'count':2},headers=self.user).status_code,409)
        with main.connect() as con:con.execute('UPDATE case_quotes SET expires_at=0 WHERE quote_id=?',(q['quote_id'],))
        self.assertEqual(self.client.post('/api/cases/oblachny/open',json={'quote_id':q['quote_id']},headers=self.user).status_code,409)
        self.assertEqual(self.client.post('/api/cases/oblachny/open-batch',json={'count':1},headers=self.user).status_code,422)
        self.assertEqual(self.balance(),before)

    def test_resolve_duplicates_permissions_and_invalid_tier(self):
        r=self.client.get('/api/admin/users/resolve?q=%40DuPLiCaTe',headers=self.admin)
        self.assertEqual([x['tg_id'] for x in r.json()],[101,102])
        self.assertEqual([x['tg_id'] for x in self.client.get('/api/admin/users/resolve?q=103',headers=self.admin).json()],[103])
        self.assertEqual(self.client.get('/api/admin/users/resolve?q=dup',headers=self.admin).json(),[])
        self.assertIn(self.client.patch('/api/admin/users/101/luck',json={'tier':'super'},headers=self.user).status_code,(404,405))
        self.assertIn(self.client.patch('/api/admin/users/101/luck',json={'tier':'super'},headers=self.admin).status_code,(404,405))
        self.assertEqual(self.client.get('/api/admin/users/resolve?q=101',headers=self.user).status_code,403)

    def test_simulation_uses_draw_without_debit(self):
        before=self.balance()
        with patch.object(case_odds,'draw',wraps=case_odds.draw) as mocked:
            r=self.client.post('/api/admin/users/101/simulate',json={'case_id':'oblachny'},headers=self.admin)
            self.assertEqual(r.status_code,200,r.text);self.assertEqual(mocked.call_count,10000)
        result=r.json();self.assertEqual(sum(x['count'] for x in result['frequencies']),10000)
        self.assertEqual(result['weights_signature'],self.quote()['weights_signature']);self.assertEqual(before,self.balance())

    def test_reinit_preserves_account_and_audit(self):
        q=self.quote();before=self.balance()
        main.init_db()
        self.assertEqual(before,self.balance())
        self.assertEqual(self.quote()['weights_signature'],q['weights_signature'])
