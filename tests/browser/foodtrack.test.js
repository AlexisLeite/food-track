import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
async function collectCoverage(page, baseURL, path) {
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
      if (!/^\/(?:prototipo\/)?[\w-]+\.js$/.test(pathname)) continue;
      const url = new URL('../../public' + pathname, import.meta.url).href;
      result.push({ ...entry, url });
    }
    assert.ok(result.some((entry) => entry.url.endsWith('/public' + path + 'app.js')));
    const file = join(directory, `coverage-browser-${path.length}-${process.pid}-${documentIndex++}.json`);
    await writeFile(file, JSON.stringify({ result }));
    if (restart) await page.coverage.startJSCoverage();
  };
}

for (const entry of ['/', '/prototipo/']) test('Foodtrack browser workflows ' + entry, async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'foodtrack-browser-'));
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const { app, db, periodicFood } = await createApplication({
    dataDir,
    origin: baseURL,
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
  db.prepare("UPDATE users SET enable_codex_extraction=1 WHERE username='alexis'").run();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const saveCoverage = await collectCoverage(page, baseURL, entry);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const go = (section) => page.locator(`.bottom-nav [data-action="${section}"]`).click();
  async function check(hash, selector) {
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
  await page.goto(entry);
  await check('day', '#day-date');
  if (entry === '/prototipo/') {
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.locator('#app-dock').evaluate(el => el.offsetHeight <= 93));
      assert.ok(await page.locator('#app-scroll').evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.equal(await page.locator('.bottom-nav-button').count(), 6);
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }
  const action = (name) => page.click(`[data-action="${name}"]`);
  async function describe(text) {
    await action('write-food');
    await page.fill('dialog textarea', text);
    await page.click('dialog button[type=submit]');
  }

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
    if (entry === '/prototipo/') {
      await page.locator('.chart-daily').waitFor({state:'attached'});
      const slider = page.locator('.day-scrubber');
      await slider.press('Home');
      assert.equal(await page.locator('.daily-readout').getAttribute('data-history-date'), dateOffset(today(), -89));
      await slider.press('End');
    }
    assert.equal(await page.inputValue('#history-range'), '90');
    await page.getByRole('button', { name: 'Evolución corporal' }).click();
    await page.selectOption('#history-range', '0');
    await reload('history/body', '.body-plot');
    assert.equal(await page.inputValue('#history-range'), '0');
  });
  await t.test('settings, password validation and browser navigation', async () => {
    await go('settings');
    await page.locator('[data-settings-section=sistema]').click();
    await reload('settings/sistema', '#settings-sistema');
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
    await check('settings/alimentacion', '#settings-alimentacion');
    await page.goBack();
    await check('history/body', '.body-plot');
    await page.goForward();
    await check('settings/alimentacion', '#settings-alimentacion');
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
  if (entry === '/prototipo/') {
    await t.test('prototype motion, mobile activity and complete profile', async () => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.evaluate(() => {
        window.comidaActivityBridge = { provider: 'health-connect', supported: true };
        window.ReactNativeWebView = {
          postMessage(message) {
            const { id } = JSON.parse(message);
            const result = { status: 'ready', steps: 4321, activeKcal: 179, readAt: new Date().toISOString() };
            dispatchEvent(new CustomEvent('comida:activity-result', { detail: { id, result } }));
          }
        };
        dispatchEvent(new Event('comida:activity-ready'));
      });
      await go('settings');
      await page.click('[data-settings-section=conexiones]');
      await action('activity-connect');
      await action('day');
      await page.locator('#device-activity .activity-metrics').waitFor();
      await action('activity-refresh');
      await action('describe');
      await action('close');
      await page.locator('dialog').waitFor({ state: 'hidden' });
      await go('settings');
      await action('activity-disconnect');
      await page.click('[data-settings-section=alimentacion]');
      await page.selectOption('#expenditureMode', 'custom');
      await page.selectOption('#expenditureMode', 'estimated');
      await page.selectOption('#expenditureMode', 'workouts');
      await page.fill('#weight', '79');
      await page.click('#profile-form [type=submit]');
      await check('day', '#day-date');
      await page.emulateMedia({ reducedMotion: 'reduce' });
    });

    await t.test('body series, readings and statistics drill-down', async () => {
      await go('history');
      await page.getByRole('button', { name: 'Evolución corporal' }).click();
      await page.locator('.body-plot svg').click();
      await page.selectOption('#history-metric', 'fat');
      await page.locator('.chart-point-fat').first().waitFor();
      await page.selectOption('#history-metric', 'weight');
      await page.locator('.history-data summary').click();
      await page.locator('[data-reading]').first().click();
      await action('profile-settings');
      await check('settings/alimentacion', '#profile-form');
      db.prepare(`INSERT INTO token_usage(id,user_id,date,source,status,total_tokens,created_at)
        SELECT 'fixture',id,?,'food','completed',125,? FROM users WHERE username='bobby'`).run(today(),new Date().toISOString());
      await go('statistics');
      await page.click('[data-statistics-user=bobby]');
      await page.locator('#statistics-all').click();
      await page.locator('[data-statistics-user=bobby]').waitFor();
    });
  }
  await t.test('login restores authorized routes and rejects restricted ones', async () => {
    await go('settings');
    await page.locator('[data-settings-section=sistema]').click();
    await page.locator('[data-action=logout]').click();
    await page.locator('#auth-form').waitFor();
    assert.equal(new URL(page.url()).hash, '');
    await page.goto(entry + '#/history/body');
    await page.fill('#username', 'bobby');
    await page.fill('#password', password);
    await page.click('#auth-form [type=submit]');
    await check('history/body', '.body-plot');
    for (const route of ['chat', 'statistics', 'unknown', 'day/2026-02-31']) {
      await page.goto(entry + '#/' + route);
      await check('day', '#day-date');
    }
  });
  assert.deepEqual(errors, []);
  await saveCoverage();
});
