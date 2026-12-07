import assert from 'node:assert/strict';
import test from 'node:test';
import { createMobileActivity } from '../public/mobile-activity.js';

function mobileSession(storage = new Map(), supported = true) {
  const requests = [];
  const browser = new EventTarget();
  Object.assign(browser, {
    comidaActivityBridge: { provider: 'health-connect', supported },
    ReactNativeWebView: { postMessage: data => requests.push(JSON.parse(data)) },
    localStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    setTimeout,
    clearTimeout,
  });
  const activity = createMobileActivity(browser, () => {});
  return {
    activity,
    requests,
    resume: () => browser.dispatchEvent(new Event('comida:activity-ready')),
    respond: (id, result) => browser.dispatchEvent(new CustomEvent('comida:activity-result', {
      detail: { id, result },
    })),
  };
}

const reading = () => ({ status: 'ready', steps: 0, activeKcal: null, readAt: new Date().toISOString() });

test('activity is opt-in, restores the connection after reopening and reads again on resume', t => {
  const storage = new Map();
  const first = mobileSession(storage);
  const reopened = mobileSession(storage);
  t.after(() => { first.activity.setUser(null); reopened.activity.setUser(null); });

  first.activity.setUser('ana');
  assert.equal(first.activity.state().connected, false);
  assert.deepEqual(first.requests, []);
  first.activity.connect();
  assert.equal(first.requests[0].action, 'connect');
  first.respond(first.requests[0].id, reading());
  assert.equal(first.activity.state().connected, true);
  assert.equal(first.activity.state().result.steps, 0);
  assert.equal(first.activity.state().result.activeKcal, null);

  reopened.activity.setUser('ana');
  assert.equal(reopened.activity.state().connected, true);
  assert.equal(reopened.activity.state().loading, true);
  assert.equal(reopened.requests[0].action, 'read');
  reopened.respond(reopened.requests[0].id, reading());
  reopened.resume();
  assert.equal(reopened.requests[1].action, 'read');
});

test('a stale health read cannot cross an account switch or reconnect after disconnecting', t => {
  const session = mobileSession();
  const { activity, requests, respond } = session;
  t.after(() => activity.setUser(null));
  activity.setUser('ana');
  activity.connect();
  respond(requests[0].id, reading());
  activity.refresh();

  activity.setUser('beto');
  assert.equal(activity.state().connected, false);
  respond(requests[1].id, reading());
  assert.equal(activity.state().result, null);
  activity.setUser('ana');
  assert.equal(activity.state().connected, true);
  activity.disconnect();
  respond(requests[2].id, reading());
  session.resume();
  assert.equal(activity.state().connected, false);
  assert.equal(activity.state().result, null);
  assert.equal(requests.length, 3);
});

test('denied access and Expo Go leave the connection disabled', t => {
  const native = mobileSession();
  const expoGo = mobileSession(new Map(), false);
  t.after(() => { native.activity.setUser(null); expoGo.activity.setUser(null); });
  native.activity.setUser('ana');
  native.activity.connect();
  native.respond(native.requests[0].id, { status: 'access-needed' });
  assert.equal(native.activity.state().connected, false);
  assert.equal(native.activity.state().result.status, 'access-needed');
  native.resume();
  assert.equal(native.requests.length, 1);

  expoGo.activity.setUser('ana');
  expoGo.activity.connect();
  assert.deepEqual(expoGo.requests, []);
  assert.equal(expoGo.activity.state().connected, false);
});
