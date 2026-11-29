import os
import time
import unittest
from unittest.mock import patch
from backend.gram_deposits import GramDeposits, deposit_env

WALLET = 'UQD2v-fRnsSr8Jov3dp4hRa7vxZbtJVqJaZKrw0EhpEgo0Os'

class TonConfigurationTests(unittest.TestCase):
    def service(self, env, wallet=WALLET):
        with patch.dict(os.environ, env, clear=True):
            return GramDeposits(None, wallet)

    def test_existing_settings(self):
        service = self.service({'GRAM_DEPOSITS_ENABLED':'1','GRAM_STARS_PER_GRAM':'100'})
        self.assertTrue(service.enabled)
        self.assertEqual(service.status(), 'connecting')
        service.last_ok = time.monotonic()
        self.assertEqual(service.status(), 'ready')
        service.last_error = 'indexer_network'
        self.assertFalse(service.ready())
        self.assertEqual(service.status(), 'indexer_network')
        service.last_error = ''
        self.assertTrue(service.ready())

    def test_config_aliases(self):
        service = self.service({'TON_DEPOSITS_ENABLED':'true','TON_STARS_PER_TON':'120'})
        self.assertTrue(service.enabled)
        self.assertEqual(service.rate,120)

    def test_disabled_stays_disabled(self):
        service = self.service({'GRAM_DEPOSITS_ENABLED':'0','TON_DEPOSITS_ENABLED':'1','TON_STARS_PER_TON':'120'})
        self.assertFalse(service.enabled)
        self.assertEqual(service.status(),'disabled')

    def test_missing_rate_never_enables(self):
        service = self.service({'GRAM_DEPOSITS_ENABLED':'1'})
        self.assertFalse(service.enabled)
        self.assertEqual(service.status(),'invalid_rate')
        service = self.service({'GRAM_DEPOSITS_ENABLED':'1','GRAM_STARS_PER_GRAM':'invalid'})
        self.assertEqual(service.status(),'invalid_rate')

    def test_wrong_wallet(self):
        service = self.service({'TON_DEPOSITS_ENABLED':'1','TON_STARS_PER_TON':'120'}, 'invalid')
        self.assertEqual(service.status(),'invalid_wallet')
