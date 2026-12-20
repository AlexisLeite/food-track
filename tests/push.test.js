import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { generateVAPIDKeys, generateRequestDetails } from 'web-push';
import { randomBytes } from 'node:crypto';
import { pushConfig } from '../server/push.js';
import { sendReminders } from '../server/reminders.js';

test('Web Push generates a signed encrypted request without contacting a device', () => {
  const keys = generateVAPIDKeys();
  const config = pushConfig({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey });
  const request = generateRequestDetails({
    endpoint: 'https://fcm.googleapis.com/fcm/send/example',
    keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') }
  }, 'CalorIA', { vapidDetails: config, TTL: 1800, topic: 'comida-diario' });
  assert.ok(request.headers.Authorization);
  assert.equal(request.body.includes('CalorIA'), false);
});

test('device claims are independent of mail, scoped to active sessions, and expire on logout', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT, email TEXT, reminder_date TEXT);
    CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id TEXT, expires INTEGER);
    CREATE TABLE meals(user_id TEXT, date TEXT);
    INSERT INTO users VALUES ('a','a@example.com','2026-12-20'),('b','b@example.com',NULL),('c',NULL,NULL);
    INSERT INTO sessions VALUES ('1','a',9999999999999),('2','a',9999999999999),('3','b',9999999999999),
      ('4','a',0),('5','c',9999999999999),('6','a',9999999999999);
    INSERT INTO meals VALUES ('b','2026-12-20');`);
  db.exec(readFileSync(new URL('../prisma/migrations/20261220130000_push/migration.sql', import.meta.url), 'utf8'));
  db.exec("INSERT INTO push_subscriptions(endpoint,session_token,p256dh,auth) SELECT token,token,'key','auth' FROM sessions");
  const sent = [];
  const send = async ({endpoint}) => {
    if (endpoint === '6') throw Object.assign(Error(), {statusCode:410});
    sent.push(endpoint);
  };
  const run = time => sendReminders(db, null, new Date(time), send);
  await run('2026-12-20T23:59:59Z');
  assert.deepEqual(sent, []);
  await Promise.all([run('2026-12-21T00:00:00Z'),run('2026-12-21T00:01:00Z')]);
  assert.deepEqual(sent.sort(), ['1','2']);
  assert.equal(db.prepare("SELECT * FROM push_subscriptions WHERE endpoint='6'").get(), undefined);
  db.exec("DELETE FROM sessions WHERE token='1'");
  await run('2026-12-22T00:00:00Z');
  assert.deepEqual(sent.sort(), ['1','2','2','3']);
});

test('push worker displays a reminder and opens or focuses the diary', async () => {
  const events = {};
  const calls = [];
  const windows = [];
  const self = { addEventListener: (type, cb) => events[type] = cb,
    registration: { showNotification: (title, options) => calls.push(title, options.tag) },
    clients: { matchAll: async () => windows, openWindow: path => calls.push(path) } };
  runInNewContext(readFileSync(new URL('../public/push-worker.js',import.meta.url),'utf8'), {self, URL});
  const event = { notification: { close() {} }, waitUntil(promise) { this.pending = promise; } };
  events.push(event);
  events.notificationclick(event);
  await event.pending;
  windows.push({url:'https://caloria.uy/',focus:()=>calls.push('focus'),navigate:path=>calls.push(path)});
  events.notificationclick(event);
  await event.pending;
  assert.deepEqual(calls, ['CalorIA','comida-diario','/#/day','focus','/#/day']);
});
