import base64
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import publish


class Publication(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.access = self.home / 'access.json'
        self.enterContext(patch.multiple(publish, HOME=self.home, TARGET=self.access))
        self.enterContext(patch('publish.grp.getgrnam')).return_value.gr_gid = os.getgid()
        self.enterContext(patch('publish.os.fchown'))
        self.refresh = self.enterContext(patch('publish.refresh'))

    def session(self, lifetime):
        payload = json.dumps(dict(exp=int(time.time()) + lifetime)).encode()
        token = 'test.' + base64.urlsafe_b64encode(payload).decode() + '.sample'
        (self.home / 'auth.json').write_text(json.dumps(dict(tokens=dict(
            account_id='example', access_token=token, refresh_token='secret'))))

    def test_rotation(self):
        self.session(90000)
        publish.publish()
        before = self.access.read_bytes()
        self.assertNotIn(b'secret', before)
        self.assertEqual(self.access.stat().st_mode & 0o777, 0o640)
        self.refresh.assert_not_called()
        self.session(300)
        self.refresh.side_effect = lambda: self.session(180000)
        publish.publish()
        self.refresh.assert_called_once()
        self.assertNotEqual(self.access.read_bytes(), before)

    def test_bad_refresh_preserves_snapshot(self):
        self.session(90000)
        publish.publish()
        before = self.access.read_bytes()
        self.session(-1)
        with self.assertRaises(RuntimeError):
            publish.publish()
        self.assertEqual(self.access.read_bytes(), before)
