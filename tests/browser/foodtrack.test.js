import { invite } from '../../server/invitation.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { chromium } from 'playwright';
import { createApplication } from '../helpers/application.js';
import { dateOffset } from '../../server/history.js';
import { today } from '../../server/nutrition.js';

const analyzeMeal = async (description, instructions) => ({
  description: 'Omelete',
  options: [
    {
      name: 'Omelete',
      portion: '2 huevos',
      details: 'Con aceite',
      calories: new Map([
        ['250 calorías de omelete', 250], ['300 kcal', 300],
        ['350 kcal', 350], ['425 calorías de omelete', 425]
      ]).get(instructions || description) ?? 200,
      protein: 14,
      fat: 15,
      carbs: 2
    }
  ]
});
const analyzeWorkout = async () => ({
  options: [30, 45, 60].map((minutes) => ({
    name: 'Fuerza',
    details: 'Moderada',
    activities: [{ name: 'Fuerza', minutes, met: 4 }]
  }))
});

// Chromium reports HTTP URLs. Give c8 the same source paths it sees in Node.
async function collectCoverage(page, baseURL) {
  const directory = process.env.NODE_V8_COVERAGE;
  if (!directory) return async () => {};
  // Flush the current document before Chromium destroys its execution context.
  let documentIndex = 0;
  await page.coverage.startJSCoverage();
  return async (restart = false) => {
    const entries = await page.coverage.stopJSCoverage();
    const result = [];
    for (const entry of entries) {
      if (!entry.url.startsWith(baseURL + '/')) continue;
      const { pathname } = new URL(entry.url);
      if (!/^\/[\w-]+\.js$/.test(pathname)) continue;
      const url = new URL('../../public' + pathname, import.meta.url).href;
      result.push({ ...entry, url });
    }
    assert.ok(result.some((entry) => entry.url.endsWith('/public/app.js')));
    const file = join(directory, `coverage-browser-${process.pid}-${documentIndex++}.json`);
    await writeFile(file, JSON.stringify({ result }));
    if (restart) await page.coverage.startJSCoverage();
  };
}

test('Foodtrack browser workflows', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'foodtrack-browser-'));
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const deliveries = [];
  const { app, db, periodicFood } = await createApplication({
    dataDir,
    origin: baseURL,
    publicDir: process.env.TEST_PRODUCTION_WEB === '1'
      ? fileURLToPath(new URL('../../dist/web/', import.meta.url)) : undefined,
    requireEmail: true,
    push: { publicKey: 'browser-test-key' },
    sendRecovery: async (email, username, code) => deliveries.push({ email, username, code }),
    analyzer: analyzeMeal,
    descriptionAnalyzer: analyzeMeal,
    workoutAnalyzer: analyzeWorkout,
    assistantRunner: async ({ onText }) => {
      onText('Registro revisado');
      return 'Registro revisado';
    }
  });
  db.exec(
    await readFile(
      new URL('../../prisma/migrations/20261124120000_periodic_food/migration.sql', import.meta.url),
      'utf8'
    )
  );
  server.on('request', app);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await db.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  });
  t.after(() => browser.close());
  const context = await browser.newContext({ baseURL, reducedMotion: 'reduce' });
  const api = context.request;
  const headers = { 'X-Foodtrack': '1' };
  const password = 'browser-test-password';
  // Registration signs the browser in. Start with the statistics-enabled account last.
  for (const username of ['bobby', 'alexis']) {
    const registration = await api.post('/api/register', { headers, data: { username, password } });
    assert.ok(registration.ok(), await registration.text());
    db.prepare('UPDATE users SET email=? WHERE username=?').run(username + '@example.com', username);
    const response = await api.put('/api/profile', {
      headers,
      data: {
        height: 175,
        age: 30,
        weight: 80,
        waist: 86,
        targetWeight: 75,
        gender: 'male',
        activity: 'moderate',
        expenditureMode: 'workouts',
        dailyActivity: 'sedentary',
        targetDate: dateOffset(today(), 60)
      }
    });
    assert.ok(response.ok(), await response.text());
  }
  // Reproduce sessions created before verification was introduced.
  db.exec('UPDATE users SET email=NULL; UPDATE sessions SET require_email=0');
  db.prepare("UPDATE users SET enable_codex_extraction=1 WHERE username='alexis'").run();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { get: () => localStorage.getItem('mockPermission') || 'default' });
    Notification.requestPermission = async () => {
      localStorage.setItem('mockPermission', 'granted');
      return 'granted';
    };
    PushManager.prototype.getSubscription = async () => null;
    PushManager.prototype.subscribe = async () => ({ toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) }
    }) });
  });
  const saveCoverage = await collectCoverage(page, baseURL);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const go = (section) => page.locator(`.bottom-nav [data-action="${section}"]`).click();
  async function check(hash, selector) {
    await page.waitForURL(url => url.hash === "#/" + hash);
    await page.locator(selector).waitFor();
    assert.equal(new URL(page.url()).hash, '#/' + hash);
  }
  async function reload(hash, selector) {
    await check(hash, selector);
    await saveCoverage(true);
    await page.reload();
    await check(hash, selector);
  }
  await page.route('**/api/transcribe', (route) =>
    route.fulfill({ json: { text: '425 calorías de omelete' } })
  );
  async function testRecovery() {
    await saveCoverage(true);
    await context.clearCookies();
    await page.reload();
    await page.click('#forgot');
    await page.fill('#recover-user', 'Alexis');
    await page.click('form [type=submit]');
    await page.locator('#code').waitFor();
    assert.equal(deliveries[0].email, 'alexis@example.com');
    const { code, username } = deliveries[0];
    const password = 'recovered-test-password';
    await page.fill('#code', code);
    await page.fill('#new-password', password);
    await page.fill('#repeat-password', password);
    await page.click('form [type=submit]');
    await page.locator('#auth-form').waitFor();
    assert.equal(db.prepare("SELECT count(*) n FROM sessions JOIN users ON users.id=sessions.user_id WHERE username='alexis'").get().n, 0);
    const replay = await api.post('/api/recovery/reset', { headers, data: { code, username, password } });
    assert.equal(replay.status(), 400);
    await page.fill('#username', username);
    await page.fill('#password', password);
    await page.click('#auth-form [type=submit]');
    await page.locator('.bottom-nav').waitFor();
    assert.equal(await page.locator('#email').count(), 0);
  }
  await page.goto('/');
  if (process.env.TEST_PRODUCTION_WEB === '1') {
    assert.match(await page.locator('script[type=module]').getAttribute('src'), /^\/app-[A-Z0-9]+\.js$/);
    for (const url of ['/app.js', '/watch.js', '/prototipo/']) assert.equal((await api.get(url)).status(), 404);
  }
  async function verifyEmail(email) {
    await page.locator('#email').waitFor();
    assert.equal((await api.get('/api/usage')).status(), 403);
    await page.fill('#email', email);
    await page.click('form button[type=submit]');
    await page.locator('#resend').waitFor();
    const delivery = deliveries.shift();
    assert.equal(delivery.email, email);
    const link = new URL(delivery.code);
    assert.equal(link.origin, baseURL);
    assert.match(link.hash, /^#\/activar\/[a-f0-9]{64}$/);
    const token = link.hash.split('/').at(-1);
    assert.equal((await api.post('/api/email/verify', { headers, data: { token: 'a'.repeat(64) } })).status(), 400);
    assert.equal((await api.get('/api/usage')).status(), 403);
    await saveCoverage(true);
    await page.reload();
    await page.locator('#resend').waitFor();
    assert.equal(await page.innerText('.auth strong'), email);
    if (email.startsWith('alexis')) {
      await page.click('#resend');
      await page.getByText('Esperá un minuto', { exact: false }).waitFor();
      db.prepare('UPDATE users SET email_expires=email_expires-61000 WHERE pending_email=?').run(email);
      await page.click('#resend');
      await page.getByText('Enlace reenviado').waitFor();
      assert.equal((await api.post('/api/email/verify', { headers, data: { token } })).status(), 400);
      const device = await browser.newContext({ baseURL });
      try {
        const tab = await device.newPage();
        await tab.goto(deliveries.shift().code);
        await tab.getByText('Correo verificado.', { exact: false }).waitFor();
        assert.equal(new URL(tab.url()).hash, '');
        assert.equal((await device.request.get('/api/me')).status(), 401);
      } finally { await device.close(); }
      await page.bringToFront();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    } else {
      const tab = await context.newPage();
      await tab.goto(delivery.code);
      await tab.locator('.bottom-nav').waitFor();
      await tab.close();
      await page.bringToFront();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      assert.equal((await api.post('/api/email/verify', { headers, data: { token } })).status(), 400);
    }
  }
  await page.locator('#email').waitFor();
  await saveCoverage(true);
  await page.reload();
  await verifyEmail('alexis@example.com');

  await check('day', '#day-date');
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.locator('#app-dock').evaluate(el => el.offsetHeight), 93);
    assert.equal(await page.locator('.energy').evaluate(el => el.getBoundingClientRect().top), width <= 480 ? 58 : 70);
    assert.ok(await page.locator('#app-scroll').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await page.locator('.bottom-nav-button').count(), 6);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.locator('script[src*="watch"]').count(), 0);
  const action = (name) => page.click(`[data-action="${name}"]`);
  async function describe(text) {
    await action('write-food');
    await page.fill('dialog textarea', text);
    await page.click('dialog button[type=submit]');
  }

  await t.test('horizontal swipe changes day and reverse swipe restores it', async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const day = page.locator('#day-date');
    const original = await day.inputValue();
    for (const delta of [100, -100]) {
      await page.locator('.daily-section').first().evaluate((node, dx) => {
        const touch = (type, x) => {
          const point = new Touch({ target: node, identifier: 1, clientX: x, clientY: 100 });
          node.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true,
            touches: type === 'touchend' ? [] : [point], changedTouches: [point] }));
        };
        touch('touchstart', 160);
        touch('touchmove', 160 - dx / 3);
        touch('touchmove', 160 + dx);
        touch('touchend', 160 + dx);
      }, delta);
      const expected = delta > 0 ? dateOffset(original, -1) : original;
      await page.waitForFunction(date => document.querySelector('#day-date')?.value === date, expected);
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await reload('day', '#day-date');
  });

  await t.test('meal selection, search and repetition', async () => {
    await action('describe');
    await describe('250 calorías de omelete');
    const option = page.locator('[data-analysis]').first();
    assert.match(await option.innerText(), /250/);
    await option.click();
    await page.click('[data-meal]');
    await describe('300 kcal');
    await page.locator('[data-analysis]').filter({ hasText: '300' }).first().click();
    await page.locator('[data-meal]').filter({ hasText: '300 kcal' }).waitFor();
    await action('describe');
    await action('search-meals');
    await page.fill('#meal-search-query', 'omelete');
    await page.click('[data-search-result="0"]');
    await page.click('[data-search-cancel]');
    await page.click('[data-search-result="0"]');
    await page.click('[data-search-repeat]');
    await page.locator('[data-meal]').nth(1).waitFor();
    assert.equal(await page.locator('[data-meal]').count(), 2);
  });

  await t.test('photo upload and daily copies survive deleting the original', async () => {
    const buffer = await sharp({ create: { width: 1800, height: 200, channels: 3, background: 'green' } })
      .png()
      .toBuffer();
    await page.setInputFiles('#photo-input', { name: 'meal.png', mimeType: 'image/png', buffer });
    await page.fill('#photo-instructions', '350 kcal');
    await page.click('#photo-review-form button[type=submit]');
    await page.locator('[data-analysis]').filter({ hasText: '350' }).click();
    const meal = page.locator('[data-meal]').filter({ hasText: '350' });
    await meal.click();
    page.once('dialog', (dialog) => dialog.accept());
    const enabled = page.waitForResponse((r) => r.url().endsWith('/periodic'));
    await action('start-periodic-meal');
    assert.ok((await enabled).ok());
    await saveCoverage(true);
    await page.reload();
    await meal.click();
    page.once('dialog', (dialog) => dialog.accept());
    await action('delete-meal');
    await meal.waitFor({ state: 'detached' });
    const tomorrow = dateOffset(today(), 1);
    await periodicFood.materialize(tomorrow);
    await periodicFood.materialize(tomorrow);
    await page.fill('#day-date', tomorrow);
    await meal.click();
    assert.equal(await meal.count(), 1);
    page.once('dialog', (dialog) => dialog.accept());
    const disabled = page.waitForResponse((r) => r.url().endsWith('/periodic'));
    await action('stop-periodic-meal');
    assert.ok((await disabled).ok());
    assert.equal(db.prepare('SELECT count(*) AS n FROM periodic_food').get().n, 0);
  });

  await t.test('recorded meal reaches analysis through transcription', async () => {
    await action('describe');
    await action('record-audio');
    await page.getByText(/Grabando… 0:0[1-9]/).waitFor();
    await action('record-audio');
    await page.locator('[data-analysis]').filter({ hasText: '425' }).click();
    await page.locator('[data-meal]').filter({ hasText: '425' }).waitFor();
  });

  const yesterday = dateOffset(today(), -1);
  await page.locator('#day-date').fill(yesterday);
  await reload('day/' + yesterday, '#day-date');
  assert.equal(await page.inputValue('#day-date'), yesterday);
  await t.test('custom meals save directly and animate entry and removal', async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await action('describe');
    const buttons = page.locator('#description-form .voice-control button');
    assert.equal(await buttons.count(), 5);
    assert.equal(await buttons.locator('svg').count(), 5);
    const positions = await buttons.evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top };
    }));
    assert.equal(positions[0].y, positions[1].y);
    assert.equal(positions[2].y, positions[3].y);
    assert.ok(positions[4].y > positions[3].y && positions[2].y > positions[0].y);
    assert.equal(positions[4].x, positions[0].x);
    await action('custom-meal');
    await page.click('#custom-meal [data-back]');
    await action('custom-meal');
    const fields = { name: 'Yogur natural', calories: '122', protein: '10.5', fat: '4', carbs: '11', grams: '180' };
    for (const [name, value] of Object.entries(fields)) await page.fill(`#custom-meal [name="${name}"]`, value);
    await page.click('#custom-meal [type=submit]');
    const row = page.locator('.food-row').filter({ hasText: 'Yogur natural' });
    await row.waitFor();
    assert.match(await row.innerText(), /180 g/);
    const day = await (await api.get('/api/day?date=' + yesterday)).json();
    assert.equal(day.total, 122);
    assert.equal(day.macros.protein, 10.5);
    await row.click();
    page.once('dialog', dialog => dialog.accept());
    await action('delete-meal');
    await row.waitFor({ state: 'detached' });
    await page.locator('.meal-ghost').waitFor({ state: 'detached' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
  });
  await t.test('adjacent days render synchronously from the preload in both directions', async () => {
    const dates = [dateOffset(yesterday, -1), today()];
    const ready = dates.map(date => page.waitForResponse(r => r.url().endsWith('/api/day?date=' + date)));
    await saveCoverage(true);
    await page.reload();
    await Promise.all(ready);
    await page.waitForFunction(dates => dates.every(date =>
      performance.getEntriesByType('resource').some(e => e.name.endsWith('/api/day?date=' + date))
    ), dates);
    const visited = await page.evaluate(() => ['prev', 'next', 'next', 'prev'].map(action => {
      document.querySelector(`[data-action="${action}"]`).click();
      return document.querySelector('#day-date').value;
    }));
    assert.deepEqual(visited, [dates[0], yesterday, dates[1], yesterday]);
  });
  await t.test('long press opens contextual actions', async () => {
    assert.equal(await page.locator('.bottom-nav').evaluate(el => el.offsetHeight), 48);
    await action('next');
    await check('day', '#day-date');
    await page.locator('[data-meal]').first().waitFor();
    await action('describe');
    await action('write-food');
    await page.fill('dialog textarea', 'Prueba');
    await action('close');
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await page.locator('[data-meal]').first().scrollIntoViewIfNeeded();
    await page.locator('[data-meal]').first().hover();
    await page.mouse.down();
    const actions = page.locator('.quick-meal button[data-action]');
    await actions.first().waitFor();
    assert.equal(await actions.evaluateAll(buttons => new Set(buttons.map(b => getComputedStyle(b).color)).size), 1);
    assert.equal(await page.locator('.quick-meal svg').count(), 0);
    assert.equal(await actions.first().evaluate(el => getComputedStyle(el).userSelect), 'none');
    assert.equal(await actions.filter({ hasText: /Repetir desde hoy|Dejar de repetir/ }).isVisible(), true);
    await page.mouse.up();
    await action('close');
    await page.goBack();
    await check('day/' + yesterday, '#day-date');
  });
  await go('workouts');
  await page.locator('#workout-date').fill(yesterday);
  await reload('workouts/' + yesterday, '#workout-date');
  assert.equal(await page.inputValue('#workout-date'), yesterday);
  await t.test('workout confirmation and deletion', async () => {
    await page.fill('#workout-date', today());
    await action('describe-workout');
    await describe('500 calorías de fuerza');
    const option = page.locator('[data-workout-option="1"]');
    assert.match(await option.innerText(), /500/);
    await option.click();
    await page.locator('[data-workout]').filter({ hasText: '500' }).click();
    await page.click('#delete-workout');
    await page.locator('[data-workout]').waitFor({ state: 'detached' });
  });
  await t.test('custom workout saves the declared burn without an estimate', async () => {
    await action('describe-workout');
    await action('custom-workout');
    await page.click('#custom-workout [data-back]');
    await action('custom-workout');
    await page.selectOption('#custom-workout select', 'Otro');
    await page.locator('#custom-workout [name=activity]').fill('Escalada');
    await page.fill('#custom-workout [name=minutes]', '45');
    await page.fill('#custom-workout [name=calories]', '321');
    await page.click('#custom-workout button[type=submit]');
    const row = page.locator('[data-workout]').filter({ hasText: 'Escalada' });
    await row.waitFor();
    assert.match(await row.innerText(), /45 min/);
    assert.match(await row.innerText(), /321/);
    await row.click();
    assert.doesNotMatch(await page.locator('dialog').innerText(), /MET|NaN/);
    await page.click('#delete-workout');
    await row.waitFor({ state: 'detached' });
  });
  await t.test('history periods and routes survive reloads', async () => {
    await go('history');
    await page.selectOption('#history-range', '90');
    await reload('history', '.history-chart');
    assert.equal(await page.locator('.history-chart input[type=range]').count(), 0);
    const chart = page.locator('.history-chart svg');
    const link = page.locator('button.daily-readout');
    const box = await chart.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    assert.equal(await link.getAttribute('data-history-date'), dateOffset(today(), -89));
    await page.mouse.up();
    await chart.press('End');
    assert.equal(await link.getAttribute('data-history-date'), today());
    assert.equal(await page.inputValue('#history-range'), '90');
    await page.getByRole('button', { name: 'Evolución corporal' }).click();
    await page.selectOption('#history-range', '0');
    await reload('history/body', '.body-plot');
    assert.equal(await page.locator('.body-plot input, .body-plot button, .body-plot a').count(), 0);
    await page.locator('.body-plot svg').click();
    assert.match(await page.innerText('.body-plot output'), /kg/);
    assert.equal(await page.inputValue('#history-range'), '0');
  });
  await t.test('settings, password validation and browser navigation', async () => {
    await go('settings');
    await page.click('[data-settings-section=objetivo]');
    await page.locator('#goal-progress svg').waitFor();
    await page.fill('#targetWeight', '85');
    await page.getByText('Subir de peso', { exact: true }).waitFor();
    await page.fill('#targetWeight', '75');
    await page.getByText('Bajar de peso', { exact: true }).waitFor();
    await page.goBack();
    await check('settings/persona', '#settings-persona');
    await page.locator('[data-settings-section=sistema]').click();
    await reload('settings/sistema', '#settings-sistema');
    assert.equal(await page.innerText('#account-email dd'), 'alexis@example.com');
    await page.locator('.usage-budget-row').first().waitFor();
    assert.equal(await page.locator('.usage-budget-row').count(), 4);
    const push = page.locator('#push-settings');
    await push.getByText('Permitir avisos').click();
    await push.getByText('Activados', { exact: true }).waitFor();
    const countDevices = () => db.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n;
    assert.equal(countDevices(), 1);
    await push.getByText('Desactivar', { exact: true }).click();
    await push.getByText('Desactivados', { exact: true }).waitFor();
    assert.equal(countDevices(), 0);
    await reload('settings/sistema', '#settings-sistema');
    await push.getByText('Activar', { exact: true }).click();
    await push.getByText('Activados', { exact: true }).waitFor();
    assert.equal(countDevices(), 1);
    const bad = await api.put('/api/push', { headers, data: { endpoint: 'http://localhost/' } });
    assert.equal(bad.status(), 400);
    await page.selectOption('#theme-select', 'light');
    await page.locator('html[data-theme=light]').waitFor();
    await action('change-password');
    await page.fill('#current-password', password);
    await page.fill('#new-password', 'new-password-123');
    await page.fill('#confirm-password', 'another-password');
    await page.click('#password-form button[type=submit]');
    assert.match(await page.innerText('#password-error'), /no coinciden/);
    await page.fill('#confirm-password', 'new-password-123');
    await page.click('#password-form button[type=submit]');
    await page.locator('#password-form').waitFor({ state: 'hidden' });
    await page.goBack();
    await check('settings/persona', '#settings-persona');
    await page.goBack();
    await check('history/body', '.body-plot');
    await page.goForward();
    await check('settings/persona', '#settings-persona');
  });
  await t.test('statistics and text and audio chat', async () => {
    await go('statistics');
    await page.selectOption('#statistics-period', '30');
    await reload('statistics?days=30', '.statistics-view');
    await go('chat');
    await reload('chat', '.assistant-view');
    await page.locator('.assistant-intro button').first().click();
    await page.getByText('Registro revisado').waitFor();
    await page.click('.assistant-send');
    await page.getByText('Grabando… Tocá detener para enviar.').waitFor();
    // Give the fake microphone time to produce audio frames.
    await page.waitForTimeout(500);
    await page.click('.assistant-send');
    await page.getByText('Registro revisado').nth(1).waitFor();
  });
  await t.test('login restores authorized routes and rejects restricted ones', async () => {
    await go('settings');
    await page.locator('[data-settings-section=sistema]').click();
    await page.locator('[data-action=logout]').click();
    await page.locator('#auth-form').waitFor();
    assert.equal(new URL(page.url()).hash, '');
    await page.goto('/#/history/body');
    await page.fill('#username', 'bobby');
    await page.fill('#password', password);
    await page.click('#auth-form [type=submit]');
    await verifyEmail('bobby@example.com');
    await check('history/body', '.body-plot');
    for (const route of ['chat', 'statistics', 'unknown', 'day/2026-02-31']) {
      await page.goto('/#/' + route);
      await check('day', '#day-date');
    }
  });
  await testRecovery();
  await t.test('private invitation sets a first password once before email verification', async () => {
    const username = 'invited';
    const original = await invite(db, baseURL, username, { create: true });
    const { link } = await invite(db, baseURL, username);
    const redeem = url => api.post('/api/invitation', { headers, data: {
      token: new URL(url).hash.split('/').at(-1), password, confirmPassword: password
    } });
    assert.equal((await redeem(original.link)).status(), 400);
    await saveCoverage(true);
    await context.clearCookies();
    await page.goto(link);
    await page.locator('#first-password').waitFor();
    assert.equal(new URL(page.url()).hash, '');
    await page.fill('#first-password', password);
    await page.fill('#first-confirm', 'different-password');
    await page.click('form [type=submit]');
    await page.getByText('Las contraseñas no coinciden.').waitFor();
    await page.fill('#first-confirm', password);
    await saveCoverage(true);
    await page.click('form [type=submit]');
    await page.locator('#email').waitFor();
    assert.equal((await (await api.get('/api/me')).json()).user.username, username);
    assert.equal((await redeem(link)).status(), 400);
    assert.equal((await api.post('/api/login', { headers, data: { username, password } })).status(), 200);
  });
  assert.deepEqual(errors, []);
  await saveCoverage();
});
