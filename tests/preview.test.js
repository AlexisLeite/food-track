import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createApplication } from './helpers/application.js';

for (const origin of ['https://dcomida.gim.uy', 'https://comida.gim.uy']) {
  test('Private diary snapshot access at ' + origin, async (t) => {
    const dataDir = await mkdtemp(join(tmpdir(), 'preview-'));
    const { app, db } = await createApplication({ dataDir, origin });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      server.close();
      await db.close();
      await rm(dataDir, { force: true, recursive: true });
    });
    const api = 'http://127.0.0.1:' + server.address().port + '/api/';
    async function register(username) {
      const res = await fetch(api + 'register', {
        method: 'POST',
        headers: { 'X-Foodtrack': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'temporary1234' })
      });
      assert.equal(res.status, 201);
      return { cookie: res.headers.get('set-cookie').split(';')[0], id: (await res.json()).user.id };
    }
    const owner = await register('owner');
    const other = await register('other');
    await mkdir(join(dataDir, 'preview'));
    await writeFile(join(dataDir, 'preview', owner.id + '.json'), '{"days":{}}');
    const read = (cookie) => fetch(api + 'preview?user=' + owner.id, { headers: { cookie } });
    assert.equal((await read('')).status, 401);
    assert.equal((await read(other.cookie)).status, 404);
    const response = await read(owner.cookie);
    if (origin === 'https://comida.gim.uy') return assert.equal(response.status, 404);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { days: {} });
  });
}
