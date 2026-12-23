"""Publish only short-lived Codex access to the production service."""
import base64
import grp
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

HOME = Path('/root/.codex')
TARGET = Path('/run/foodtrack-auth/access.json')


def refresh():
    # Codex owns refresh-token rotation and its auth.json lock.
    messages = [
        dict(id=1, method='initialize', params=dict(clientInfo=dict(name='caloria_auth', version='1.0.0'))),
        dict(method='initialized'),
        dict(id=2, method='account/read', params=dict(refreshToken=True)),
    ]
    with subprocess.Popen(['/usr/local/bin/codex', 'app-server', '--listen', 'stdio://'],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, text=True) as proc:
        try:
            for message in messages:
                proc.stdin.write(json.dumps(message) + '\n')
                proc.stdin.flush()
                if 'id' in message:
                    for line in proc.stdout:
                        reply = json.loads(line)
                        if reply.get('id') == message['id']:
                            if 'error' in reply:
                                raise RuntimeError('Codex RPC failed')
                            break
                    else:
                        raise RuntimeError('Codex disconnected')
        finally:
            proc.terminate()


def read_session():
    tokens = json.loads((HOME / 'auth.json').read_bytes())['tokens']
    token = tokens['access_token']
    claims = json.loads(base64.urlsafe_b64decode(token.split('.')[1] + '==='))
    if not tokens['account_id'] or not isinstance(claims['exp'], int):
        raise ValueError('Invalid account')
    return dict(accessToken=token, chatgptAccountId=tokens['account_id']), claims['exp']


def publish():
    data, expiry = read_session()
    if expiry <= time.time() + 86400:
        refresh()
        data, expiry = read_session()
        if expiry <= time.time() + 900:
            raise RuntimeError('No fresh session')
    payload = json.dumps(data).encode()
    if TARGET.exists() and TARGET.read_bytes() == payload:
        return
    group = grp.getgrnam('ft-master-app').gr_gid
    with tempfile.NamedTemporaryFile(dir=TARGET.parent, delete=False) as output:
        try:
            output.write(payload)
            output.flush()
            os.fchown(output.fileno(), 0, group)
            os.fchmod(output.fileno(), 0o640)
            os.replace(output.name, TARGET)
        finally:
            Path(output.name).unlink(missing_ok=True)
    print('CalorIA: acceso de Codex actualizado.')


if __name__ == '__main__':
    try:
        publish()
    except Exception:
        sys.exit('CalorIA: no se pudo renovar Codex. Revisar la sesión de origen.')
