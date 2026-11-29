"""Offline regression tests for memo attribution, replay safety, and account snapshots.
Run from the project root: python -m unittest discover -s tests -v
No external requests or real transfers are made.
"""
import asyncio
import copy
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

WALLET = 'UQD2v-fRnsSr8Jov3dp4hRa7vxZbtJVqJaZKrw0EhpEgo0Os'


class DepositTests(unittest.TestCase):
    def setUp(self):
        from backend import main
        from backend.gram_deposits import GramDeposits
        self.main = main
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path_patch = patch.object(main, 'DB_PATH', Path(self.temp.name) / 'test.sqlite3')
        self.path_patch.start()
        self.addCleanup(self.path_patch.stop)
        main.init_db()
        with main.connect() as con:
            con.executemany('INSERT INTO users(tg_id,first_name,balance,created_at) VALUES(?,?,?,?)', [(101,'One',10,main.now()),(202,'Two',25,main.now())])
        with patch.dict(os.environ, {'GRAM_DEPOSITS_ENABLED':'1','GRAM_STARS_PER_GRAM':'100','TONCENTER_API_KEY':''}):
            self.deposits = GramDeposits(main.connect,WALLET)
        self.deposits.init_db()
        self.a=self.deposits.info(101)['memo']
        self.b=self.deposits.info(202)['memo']

    def tx(self, memo=None, n=1, nano='1500000000'):
        return {'hash':f'{n:064x}', 'account':self.deposits.wallet, 'lt':str(n), 'now':int(time.time()), 'mc_block_seqno':1000,
            'description':{'aborted':False,'destroyed':False}, 'out_msgs':[], 'end_status':'active',
            'in_msg':{'hash':f'{n+100:064x}', 'source':'0:'+'a'*64, 'destination':self.deposits.wallet, 'bounced':False,
                'opcode':'0x00000000','value':nano,'message_content':{'decoded':{'type':'text_comment','comment':memo or self.a}}}}

    def balance(self, user_id):
        with self.main.connect() as con:
            return con.execute('SELECT balance FROM users WHERE tg_id=?',(user_id,)).fetchone()[0]

    def test_persistent_distinct_memos(self):
        self.assertNotEqual(self.a,self.b)
        self.assertEqual(self.a,self.deposits.info(101)['memo'])
        self.assertEqual(self.b,self.deposits.info(202)['memo'])

    def test_credit_correct_account_once_and_snapshot(self):
        tx=self.tx()
        self.assertTrue(self.deposits.credit(tx))
        self.assertFalse(self.deposits.credit(tx))
        duplicate_message=copy.deepcopy(tx); duplicate_message['hash']='f'*64
        self.assertFalse(self.deposits.credit(duplicate_message))
        self.assertEqual(self.balance(101),160)
        self.assertEqual(self.balance(202),25)
        self.assertTrue(self.deposits.credit(self.tx(self.b,2,'1000000000')))
        self.assertEqual(self.balance(202),125)
        snapshot=self.main.me({'tg_id':101,'balance':10})
        self.assertEqual(snapshot['user']['balance'],160)
        self.assertEqual(snapshot['recent_deposits'][0]['amount'],150)
        self.assertGreater(snapshot['deposit_cursor'],0)
        self.assertEqual(len(self.deposits.info(101)['history']),1)

    def test_untrusted_or_invalid_transfers_not_credited(self):
        for n in range(1,9):
            tx=self.tx(n=n)
            if n==1: tx['mc_block_seqno']=0
            elif n==2: tx['description']['aborted']=True
            elif n==3: tx['in_msg']['bounced']=True
            elif n==4: tx['in_msg']['destination']='0:'+'b'*64
            elif n==5: tx['in_msg']['message_content']['decoded']['comment']='CG-'+'0'*24
            elif n==6: tx['in_msg']['opcode']='0x7362d09c'
            elif n==7: tx['in_msg']['source']=None
            elif n==8: tx['now']=1
            self.assertFalse(self.deposits.credit(tx))
        self.assertEqual(self.balance(101),10)
        self.assertEqual(self.balance(202),25)

    def test_exact_integer_rounding_and_review(self):
        self.assertTrue(self.deposits.credit(self.tx(n=1,nano='1099999999')))
        self.assertEqual(self.balance(101),119)
        self.assertFalse(self.deposits.credit(self.tx(n=2,nano='1')))
        self.assertEqual(self.balance(101),119)
        self.assertEqual({row['status'] for row in self.deposits.info(101)['history']},{'credited','review'})

    def test_scan_replay(self):
        tx=self.tx();tx['now']=int(time.time())-60
        with self.main.connect() as con:
            con.execute('UPDATE gram_deposit_memos SET created_at=?',(tx['now']-1,))
        class Result:
            def raise_for_status(self):pass
            def json(self):return {'transactions':[tx]}
        class Client:
            async def get(self,url,params):
                assert params['account']==tx['account']
                return Result()
        asyncio.run(self.deposits.scan(Client()))
        asyncio.run(self.deposits.scan(Client()))
        self.assertTrue(self.deposits.ready())
        self.assertEqual(self.balance(101),160)


if __name__=='__main__':
    unittest.main()
