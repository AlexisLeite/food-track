import test from 'node:test';
import assert from 'node:assert/strict';
import { brevoSender } from '../server/recovery.js';

test('Brevo requires both settings, sends a transactional code and rejects provider failures', async () => {
  assert.equal(brevoSender({}), null);
  const config = { BREVO_API_KEY: 'test', BREVO_FROM_EMAIL: 'sender@example.com' };
  const send = brevoSender(config, async (url, options) => {
    assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(options.headers['api-key'], 'test');
    const body = JSON.parse(options.body);
    assert.equal(body.sender.email, config.BREVO_FROM_EMAIL);
    assert.deepEqual(body.to, [{ email: 'recipient@example.com' }]);
    assert.match(body.textContent, /alice.*abc123.*15 minutos/);
    return { ok: true };
  });
  await send('recipient@example.com', 'alice', 'abc123');
  const reject = brevoSender(config, async () => ({ ok: false, status: 401 }));
  await assert.rejects(reject('recipient@example.com', 'alice', 'abc123'), /401/);
});

import { DatabaseSync } from 'node:sqlite';
import { sendReminders } from '../server/reminders.js';

test('Montevideo reminders skip meals and unverified addresses and only run once per local date', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE users(id TEXT,email TEXT,reminder_date TEXT);
    CREATE TABLE meals(user_id TEXT,date TEXT);
    INSERT INTO users VALUES ('a','a@example.com',NULL),('b','b@example.com',NULL),('c',NULL,NULL);
    INSERT INTO meals VALUES ('a','2026-12-19'),('b','2026-12-20');`);
  const sent = [];
  const run = time => sendReminders(db, async (email, user, code, purpose) => {
    assert.equal(purpose, 'reminder');
    sent.push(email);
  }, new Date(time));
  await run('2026-12-20T23:59:59Z');
  assert.deepEqual(sent, []);
  await Promise.all([run('2026-12-21T00:00:00Z'), run('2026-12-21T00:00:00Z')]);
  await run('2026-12-21T00:01:00Z');
  assert.deepEqual(sent, ['a@example.com']);
  await run('2026-12-22T00:00:00Z');
  assert.deepEqual(sent, ['a@example.com','a@example.com','b@example.com']);
});

test('activation mail includes the same 30 minute link in HTML and plain text', async () => {
  const link = 'https://example.com/#/activar/' + 'a'.repeat(64);
  const send = brevoSender({ BREVO_API_KEY: 'test', BREVO_FROM_EMAIL: 'sender@example.com' }, async (_, options) => {
    const body = JSON.parse(options.body);
    assert.ok(body.textContent.includes(link));
    assert.ok(body.htmlContent.includes('href="' + link + '"'));
    assert.match(body.htmlContent, /Verificar mi correo/);
    assert.match(body.textContent, /30 minutos/);
    return { ok: true };
  });
  await send('recipient@example.com', 'alice', link, 'verification');
});
