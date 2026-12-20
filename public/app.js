import { createAssistant } from './assistant.js';
import { bindPush } from './push.js';
import { usageBudgetMarkup } from './usage-budget.js';
import { historyControls, readHistoryPeriod, saveHistoryPeriod } from './history-controls.js';
import { mountBody, mountGoalProgress } from './body.js';
import { bindDailyReadout, historyChart } from './history.js';
import { getGoalProjection, getCalorieLimits, getEstimatedExpenditure, defaultMaxDailyDeficitPercent, maxDailyDeficitPercent } from './nutrition.js';
import { bindCustomWorkout } from './custom-workout.js';
import { acceptInvitation, activateEmail, collectEmail, recover } from './recovery.js';
import { workoutRows, workoutScreen } from './workouts.js';
import { bindCustomMeal } from './custom-meal.js';
import * as menu from './diario.js';
import { REQUEST_ERROR_MESSAGE } from './errors.js';
import { pollExtraction } from './extractions.js';
import { dateSelectorMarkup } from './daily-view.js';
import { createMobileActivity } from './mobile-activity.js';
import { createOutbox, processFoodSubmission, submissionHash } from './outbox.js';
import { animateProgress, calorieProgressMarkup } from './calorie-progress.js';
import './dock-offset.js';
import { dayMotion, captureRows, animateRows } from './meal-motion.js';
import { readApiResponse } from './api-response.js';
import { processingMarkup } from './processing.js';
import { getMacroPlan, hasMacros, summarizeMeals } from './nutrition.js';
import { createVoiceInput } from './voice.js';
import { createUserCache, isCancelledError } from './cache.js';

function mount(signal) {
  function listen(target, type, handler, options = {}) {
    target.addEventListener(type, handler, {
      ...(options === true ? { capture: true } : options), signal
    });
  }
  function applyTheme(theme = 'dark') {
    document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
    document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#ffffff' : '#161616';
  }
  const outbox = createOutbox({ notify: toast });
  const assistant = createAssistant({ notify: toast, outbox });
  const root = document.querySelector('#app');
  const scroll = document.querySelector('#app-scroll');
  const dock = document.querySelector('#app-dock');
  const mobileActivity = createMobileActivity(window, renderActivity);
  function syncDock() {
    outbox.setUser(user?.id || null);
    outbox.mount(root);
    const navigation = root.querySelector('.bottom-nav');
    const dateSelector = root.querySelector('.date-nav');
    dock.replaceChildren(...[dateSelector, navigation].filter(Boolean));
    dock.hidden = !navigation;
    assistant.setUser(user);
    const slot = root.querySelector('#assistant-slot');
    document.body.classList.toggle('chat-section-active', !!slot);
    assistant.mount(slot);
  }
  const dialog = document.querySelector('#meal-dialog');
  const notice = document.querySelector('#notice');
  const sectionCache = createUserCache();
  listen(window, 'pagehide', () => sectionCache.persist());
  // Safari anterior a 15.4 no implementa el elemento dialog.
  if (typeof dialog.showModal !== 'function') {
    Object.defineProperty(dialog, 'open', { get: () => dialog.hasAttribute('open') });
    dialog.showModal = () => {
      dialog.setAttribute('open', '');
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
    };
    dialog.close = () => {
      dialog.removeAttribute('open');
      dialog.dispatchEvent(new Event('close'));
    };
  }

  // Safari can pan the visual viewport while the keyboard opens.
  const viewport = window.visualViewport;
  let keyboardFrame;
  function resetEditorBounds() {
    cancelAnimationFrame(keyboardFrame);
    dialog.style.removeProperty('--editor-top');
    dialog.style.removeProperty('--editor-height');
    dialog.classList.remove('keyboard-visible');
  }
  function fitEditor() {
    cancelAnimationFrame(keyboardFrame);
    keyboardFrame = requestAnimationFrame(() => {
      const field = document.activeElement;
      const searching = dialog.querySelector('.meal-search:not([hidden])');
      if (!dialog.open || (!searching && (!dialog.contains(field) || !field.matches('textarea[data-meal-text]'))) ||
          viewport.height >= window.innerHeight - 80) {
        resetEditorBounds();
        return;
      }
      const height = viewport.height - (searching ? 0 : 16);
      dialog.classList.add('keyboard-visible');
      dialog.style.setProperty('--editor-height', height + 'px');
      dialog.style.setProperty('--editor-top',
        (viewport.offsetTop + (viewport.height - dialog.offsetHeight) / 2) + 'px');
      if (searching) return;
      const bounds = dialog.getBoundingClientRect();
      const header = dialog.querySelector('.dialog-head').offsetHeight;
      const editor = field.closest('.composer').getBoundingClientRect();
      const bottom = editor.bottom - bounds.bottom + 12;
      const top = editor.top - bounds.top - header - 12;
      if (bottom > 0 || top < 0) dialog.scrollTop += bottom > 0 ? bottom : top;
    });
  }
  if (viewport) {
    listen(viewport, 'resize', fitEditor);
    listen(viewport, 'scroll', fitEditor);
    listen(dialog, 'focusin', fitEditor);
    listen(dialog, 'focusout', fitEditor);
    listen(dialog, 'close', resetEditorBounds);
    signal.addEventListener('abort', resetEditorBounds);
  }

  let modalMotion = null,
    modalGeneration = 0;
  function showModal() {
    const reopening = dialog.classList.contains('closing');
    if (dialog.open && !reopening) return;
    ++modalGeneration;
    modalMotion?.cancel();
    dialog.classList.remove('closing');
    dialog.classList.remove('opening');
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    if (!dialog.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    dialog.classList.add('opening');
    modalMotion = dialog.animate(
      [
        { opacity: 0, transform: 'translateY(14px) scale(.98)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' }
      ],
      { duration: 180, easing: 'ease-out' }
    );
    const motion = modalMotion;
    motion.finished
      .then(() => {
        if (modalMotion === motion) dialog.classList.remove('opening');
      })
      .catch(() => {});
  }
  async function closeModal() {
    voice.cancel({ restore: false });
    if (!dialog.open || dialog.classList.contains('closing')) return;
    const generation = ++modalGeneration;
    modalMotion?.cancel();
    dialog.classList.remove('opening');
    if (dialog.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      dialog.classList.add('closing');
      modalMotion = dialog.animate(
        [
          { opacity: 1, transform: 'translateY(0) scale(1)' },
          { opacity: 0, transform: 'translateY(10px) scale(.98)' }
        ],
        { duration: 150, easing: 'ease-in', fill: 'forwards' }
      );
      await modalMotion.finished.catch(() => {});
    }
    if (generation !== modalGeneration) return;
    dialog.close();
    modalMotion?.cancel();
    modalMotion = null;
    dialog.classList.remove('closing');
  }
  listen(dialog, 'cancel', (event) => {
    event.preventDefault();
    closeModal();
  });

  let user = null,
    meals = [],
    currentDate = localDate(),
    view = 'day',
    workoutsData = null,
    authMode = 'login';
  let activeMeal = null,
    analysisBusy = false,
    loadingDay = false,
    uploading = false;
  let noticeTimer,
    dayRequest = 0;
  let audioBusy = false,
    analysisSource = 'text';
  const voice = createVoiceInput({
    toast,
    onBusyChange: (value) => {
      audioBusy = value;
    }
  });
  let navigationRequest = 0,
    pendingDate = null,
    transitionAnimations = [];
  let week = null;
  let dayError = '';
  function localDate() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Montevideo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }
  function esc(s) {
    return String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  }
  const fmt = (value) => new Intl.NumberFormat('es-UY').format(value);
  function toast(message, error = false) {
    clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.classList.toggle('error-notice', error);
    notice.setAttribute('role', error ? 'alert' : 'status');
    notice.setAttribute('aria-live', error ? 'assertive' : 'polite');
    notice.style.setProperty(
      '--toast-bottom',
      `${dock.hidden ? 16 : dock.getBoundingClientRect().height + 12}px`
    );
    notice.hidden = false;
    // A popover remains above modal dialogs; z-index alone cannot cross the top layer.
    if (notice.showPopover && !notice.matches(':popover-open')) notice.showPopover();
    noticeTimer = setTimeout(
      () => {
        if (notice.hidePopover && notice.matches(':popover-open')) notice.hidePopover();
        notice.hidden = true;
      },
      error ? 8000 : 3500
    );
  }
  let requests = 0;
  async function requestApi(...args) {
    requests++;
    try { return await performRequest(...args); }
    finally { requests--; }
  }
  async function performRequest(url, options = {}) {
    const { known, includeRevision, ...requestOptions } = options;
    options = requestOptions;
    const headers = { 'X-Foodtrack': '1', ...options.headers };
    if (options.method === 'POST' && (url === '/api/workouts' || /\/analyze$/.test(url)))
      headers.Prefer = 'respond-async';
    if (known?.etag) headers['If-None-Match'] = known.etag;
    if (options.body && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.body);
    }
    let res;
    try {
      res = await fetch(url, { ...options, headers });
    } catch {
      throw new Error(REQUEST_ERROR_MESSAGE);
    }
    if (res.status === 304 && known) return { data: known.data, etag: known.etag };
    let data;
    try {
      data = await readApiResponse(res);
    } catch (error) {
      if (error.code === 'INVALID_API_RESPONSE')
        console.warn('api_response_error', {
          path: url,
          method: options.method || 'GET',
          status: res.status,
          contentType: res.headers.get('Content-Type'),
          requestId: res.headers.get('X-Request-ID'),
          proxyRequestId: res.headers.get('CF-Ray')
        });
      throw error;
    }
    if (!res.ok) {
      if (res.status === 401 && user) {
        sectionCache.clear(true);
        user = null;
        meals = [];
        week = null;
        closeModal();
        render();
      }
      throw Object.assign(new Error(data.error || 'No se pudo completar la acción.'), {
        status: res.status,
        code: data.code
      });
    }
    if (res.status === 202 && data.job) {
      const identity = user?.id;
      data = await pollExtraction(data, {
        request: (path) => requestApi(path),
        isCurrent: () => user?.id === identity
      });
    }
    return includeRevision ? { data, etag: res.headers.get('ETag') } : data;
  }
  // Avoid redundant preloads. Visible days are always revalidated in the background.
  const freshDays = new Map();
  let dayRevision = 0;
  function resetDays() {
    ++dayRevision;
    freshDays.clear();
  }
  function isFresh(url) {
    return Date.now() - freshDays.get(url) < 30000;
  }
  const dailyUrl = date => `/api/${view}?date=${date}`;
  function setDailyData(data) {
    if (view === 'workouts') workoutsData = data || null;
    else {
      meals = data?.meals || [];
      week = data?.week || null;
    }
  }
  function preloadNeighbors() {
    if (!user || loadingDay || dayError || !currentDate) return;
    for (const offset of [-1, 1]) {
      const date = shiftDate(currentDate, offset);
      if (view === 'workouts' && date > localDate()) continue;
      const url = dailyUrl(date);
      if (isFresh(url) && sectionCache.peek(url)) continue;
      // QueryClient shares the pending request if the user navigates immediately.
      void api(url, { priority: 'low' }).catch(() => {
        // A failed preload is retried on navigation without interrupting this day.
      });
    }
  }
  async function api(url, options = {}) {
    const method = options.method || 'GET';
    const cached = method === 'GET' && user && (url.startsWith('/api/day?') || url.startsWith('/api/history?') || url.startsWith('/api/workouts?'));
    if (cached) {
      const identity = user.id;
      const load = async ({ signal, known }) => {
        const result = await requestApi(url, { ...options, signal, known, includeRevision: true });
        if (!signal?.aborted && user?.id === identity) freshDays.set(url, Date.now());
        return result;
      };
      try {
        return await sectionCache.fetch(url, load);
      } catch (error) {
        if (options.priority !== 'low' && isCancelledError(error) && user?.id === identity) return sectionCache.fetch(url, load);
        throw error;
      }
    }
    const data = await requestApi(url, options);
    if (data.user && ['/api/me', '/api/login', '/api/register'].includes(url)) {
      bodySelected = false;
      historyMetric = 'calories';
      historyEnd = localDate();
      historyRange = readHistoryPeriod(data.user.id, 'consumption');
      applyTheme(data.user.theme);
      resetDays();
      sectionCache.setUser(data.user.id);
      sectionCache.setProfile(data.user.profile);
    }
    if (method !== 'GET' && url === '/api/profile') {
      resetDays();
      sectionCache.invalidate();
      sectionCache.setProfile(data.profile);
      week = historyData = workoutsData = null;
    }
    if (method !== 'GET' && (url.startsWith('/api/meals') || url.startsWith('/api/workouts'))) {
      resetDays();
      sectionCache.invalidate('day');
      if (url.startsWith('/api/workouts')) sectionCache.invalidate('workouts');
      sectionCache.invalidate('history');
      historyData = null;
    }
    if (url === '/api/logout') {
      sectionCache.clear(true);
      applyTheme();
    }
    return data;
  }

  function navigationSections() {
    const sections = [['day', 'Comida']];
    if (user.profile?.expenditureMode === 'workouts') sections.push(['workouts', 'Entrenamientos']);
    sections.push(['history', 'Historia'], ['settings', 'Configuración']);
    if (user.canChat) sections.push(['chat', 'Asistente']);
    if (user.canViewStatistics) sections.push(['statistics', 'Estadísticas']);
    return sections;
  }

  function snapshotPanel(selector = '.view-panel') {
    for (const animation of transitionAnimations) animation.cancel();
    transitionAnimations = [];
    root.querySelectorAll('.view-snapshot').forEach(node => node.remove());
    root.classList.remove('transitioning');
    const source = root.querySelector(selector);
    if (!source) return null;
    const snapshot = source.cloneNode(true);
    snapshot.removeAttribute('id');
    const selects = snapshot.querySelectorAll('select');
    source.querySelectorAll('select').forEach((select, i) => {
      selects[i].selectedIndex = select.selectedIndex;
    });
    if (source.classList.contains('assistant-view')) snapshot.style.height = `${source.getBoundingClientRect().height}px`;
    snapshot.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    snapshot.querySelectorAll('button,input,select,textarea').forEach(node => { node.disabled = true; node.tabIndex = -1; });
    snapshot.setAttribute('aria-hidden', 'true'); snapshot.inert = true;
    return snapshot;
  }
  function animatePanel(snapshot, direction, selector = '.view-panel') {
    const panel = root.querySelector(selector);
    if (!snapshot || !panel?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
    snapshot.classList.add('view-snapshot');
    const rect = panel.getBoundingClientRect(), origin = root.getBoundingClientRect();
    snapshot.style.top = `${rect.top - origin.top + root.scrollTop}px`; snapshot.style.left = `${rect.left - origin.left + root.scrollLeft}px`; snapshot.style.width = `${rect.width}px`;
    root.append(snapshot); root.classList.add('transitioning');
    const options = { duration: 235, easing: 'cubic-bezier(.22,.61,.36,1)' };
    const outgoing = snapshot.animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(${-direction*100}%)`, opacity: 0 }], options);
    const incoming = panel.animate([{ transform: `translateX(${direction*100}%)`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], options);
    transitionAnimations = [outgoing, incoming];
    return Promise.allSettled(transitionAnimations.map(a => a.finished)).then(() => { snapshot.remove(); if (transitionAnimations[0] === outgoing) { transitionAnimations = []; root.classList.remove('transitioning'); } });
  }
  function syncRoute(replace = false) {
    let path = view;
    if (view === 'day' && currentDate !== localDate()) path += '/' + currentDate;
    if (view === 'workouts' && currentDate !== localDate()) path += '/' + currentDate;
    if (view === 'history' && bodySelected) path += '/body';
    if (view === 'settings') path += '/' + settingsSection;
    if (view === 'statistics') {
      if (statisticsUsername) path += '/' + encodeURIComponent(statisticsUsername);
      if (statisticsDays !== 7) path += '?days=' + statisticsDays;
    }
    const hash = '#/' + path;
    if (location.hash === hash) return;
    if (replace) history.replaceState(null, '', hash);
    else history.pushState(null, '', hash);
  }

  function restoreRoute() {
    if (user?.needsEmail) return render();
    if (!user) return;
    const [path, query] = location.hash.slice(1).split('?');
    const [, section, detail] = path.split('/');
    let next = navigationSections().some(([id]) => id === section) ? section : 'day';
    if (!user.profile) next = 'settings';

    let date = currentDate;
    if (next === 'day' || next === 'workouts') {
      date = localDate();
      if (/^\d{4}-\d{2}-\d{2}$/.test(detail) && Number.isFinite(Date.parse(detail))
          && new Date(detail).toISOString().slice(0, 10) === detail) date = detail;

    }
    if (next === 'history') bodySelected = detail === 'body';
    if (next === 'settings') {
      const tab = settingsSections.some(([id]) => id === detail) ? detail : detail === 'conexiones' ? 'sistema' : 'persona';
      if (view === 'settings' && root.querySelector('.settings-nav')) {
        selectSettingsSection(tab);
        syncRoute(true);
        return;
      }
      settingsSection = tab;
    }
    if (next === 'statistics') {
      statisticsUsername = detail && /^[a-zA-Z0-9_.-]{3,32}$/.test(detail) ? detail : '';
      const days = Number(new URLSearchParams(query).get('days'));
      statisticsDays = [7, 30, 90].includes(days) ? days : 7;
    }
    return switchView(next, date, true);
  }

  function header() {
    return menu.navigation(navigationSections(), view, !!user.profile);
  }
  let historyData = null, historyRange = 7, historyEnd = localDate(), historyMetric = 'calories', historyError = '';
  async function switchView(next, date = currentDate, replace = false) {
    if (!user || !navigationSections().some(([id]) => id === next)) return;
    if (!user.profile && next !== 'settings') return;
    const previous = view;
    const identity = user.id;
    const request = ++navigationRequest;
    ++dayRequest;
    pendingDate = null;
    loadingDay = false;
    const snapshot = previous !== next ? snapshotPanel() : null;
    if (previous !== next) {
      scroll.scrollTop = 0;
      renderedDay = null;
    }
    view = next;
    const sections = navigationSections().map(([key]) => key);
    const animate = () => animatePanel(snapshot, sections.indexOf(next) > sections.indexOf(previous) ? 1 : -1);
    if (next === 'day' || next === 'workouts') {
      currentDate = next === 'workouts' && date > localDate() ? localDate() : date;
      syncRoute(replace);
      if (next === 'day') mobileActivity.refresh();
      return loadDay(animate);
    }
    const url = `/api/history?days=${historyRange}&end=${historyEnd}`;
    if (next === 'history') {
      historyData = sectionCache.peek(url) || null;
      historyError = '';
    }
    render();
    syncRoute(replace);
    const transition = animate();
    if (next === 'statistics') return loadStatistics(transition);
    if (next !== 'history') return transition;
    try {
      const [data] = await Promise.all([api(url), transition]);
      if (request !== navigationRequest || user?.id !== identity || signal.aborted) return;
      historyData = data;
    } catch (error) {
      await transition;
      if (request !== navigationRequest || user?.id !== identity || signal.aborted) return;
      historyError = error.message;
    }
    if (!bodySelected) renderHistory();
  }
  let bodySelected = false;
  function switchHistoryTab() {
    const selector = '.history-panel';
    const snapshot = snapshotPanel(selector);
    bodySelected = !bodySelected;
    syncRoute();
    renderHistory();
    animatePanel(snapshot, bodySelected ? 1 : -1, selector);
  }
  function renderHistory() {
    const tabs = `<div class="section-tabs body-tabs">
      <button aria-pressed="${!bodySelected}">Consumo</button>
      <button aria-pressed="${bodySelected}">Evolución corporal</button>
    </div>`;
    if (bodySelected) {
      root.innerHTML = `${header('Historia')}<div class="view-panel">${tabs}<section class="history-panel" id="body-history"></section></div>`;
      root.querySelector('.body-tabs button').onclick = switchHistoryTab;
      mountBody(root.querySelector('#body-history'), { api, toast, userId: user.id });
      syncDock();
      return;
    }
    const metrics = [
      ['calories', 'Calorías'],
      ['protein', 'Proteínas'],
      ['fat', 'Grasas'],
      ['carbs', 'Carbohidratos']
    ];
    root.innerHTML = `${header('Historia')}<div class="view-panel">${tabs}<section class="history-panel" aria-label="Historia de consumo">${historyControls(metrics, historyMetric, historyRange, historyEnd)}${historyData ? historyChart(historyData, historyMetric, { asOf: localDate() }) : historyError ? `<p class="error">${esc(historyError)}</p><button class="text" data-action="history">Reintentar</button>` : '<p class="empty history-loading" role="status">Cargando historia…</p>'}</section></div>`;
    syncDock();
    if (historyData?.days.length)
      bindDailyReadout(root.querySelector('.history-chart'), historyData.days, historyMetric);
    root.querySelector('.body-tabs button:last-child').onclick = switchHistoryTab;
    document.querySelector('#history-metric').onchange = (e) => {
      historyMetric = e.target.value;
      renderHistory();
    };
    document.querySelector('#history-range').onchange = (event) => {
      historyRange = Number(event.target.value);
      saveHistoryPeriod(user.id, 'consumption', historyRange);
      void switchView('history');
    };
    document.querySelector('#history-end').onchange = (event) => {
      if (!event.target.value) return;
      historyEnd = event.target.value;
      void switchView('history');
    };
  }

  let statistics = null, statisticsError = '', statisticsDays = 7, statisticsRequest = 0, statisticsUsername = '';
  function renderStatistics() {
    const data = statistics?.userId === user.id && statistics.days === statisticsDays && (statistics.selectedUser || '') === statisticsUsername ? statistics : null;
    const percent = value => `${new Intl.NumberFormat('es-UY',{minimumFractionDigits:2,maximumFractionDigits:4}).format(value)} %`;
    const dateText = date => new Intl.DateTimeFormat('es-UY',{day:'numeric',month:'short'}).format(new Date(`${date}T12:00:00`));
    root.innerHTML = `${header('Estadísticas')}<div class="view-panel statistics-view"><h2>${statisticsUsername ? `Consumo de ${esc(statisticsUsername)}` : 'Consumo semanal estimado'}</h2>${statisticsUsername ? '<button type="button" class="text" id="statistics-all">← Ver todos los usuarios</button>' : ''}<div class="history-controls"><div><label for="statistics-period">Período</label><select id="statistics-period">${[7,30,90].map(days => `<option value="${days}" ${statisticsDays === days ? 'selected' : ''}>Últimos ${days} días</option>`).join('')}</select></div></div>${data ? `<div class="calories"><div class="daily-counter"><strong>${percent(data.totals.weeklyPercent)}</strong></div><small>de una cuota semanal · últimos ${statisticsDays} días</small></div><h2>Los 10 usuarios que más consumen</h2><div class="statistics-ranking">${data.topUsers.length ? data.topUsers.map((u,index) => `<button type="button" class="statistics-user" data-statistics-user="${esc(u.username)}" aria-pressed="${u.username === statisticsUsername}" aria-label="Ver consumo por día de ${esc(u.username)}"><span>${index+1}. ${esc(u.username)}</span><strong>${percent(u.weeklyPercent)}</strong></button>`).join('') : '<p class="empty">Todavía no hay consumo registrado.</p>'}</div><h2>Consumo por día${statisticsUsername ? ` · ${esc(statisticsUsername)}` : ''}</h2><div class="statistics-table"><table><thead><tr><th scope="col">Día</th><th scope="col">Cuota semanal</th><th scope="col">Tokens</th></tr></thead><tbody>${data.daily.slice().reverse().map(day => `<tr><th scope="row">${dateText(day.date)}</th><td>${percent(day.weeklyPercent)}${day.unreported ? ' *' : ''}</td><td>${fmt(day.total)}</td></tr>`).join('')}</tbody></table></div>${data.totals.unreported ? `<p class="hint">* ${fmt(data.totals.unreported)} ejecuciones sin conteo informado. Sus tokens no se estiman ni se suman como cero.</p>` : ''}<p class="hint">Registro desde ${dateText(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Montevideo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(data.startedAt)))}. Días según la hora de Uruguay. El ranking usa el mismo período. Los porcentajes de cada día se suman.</p><p class="hint">Estimación de CalorIA sobre una cuota de Pro US$200, ponderada por entrada, caché, salida, modelo y velocidad. No representa el saldo global de tu cuenta. En períodos mayores a 7 días puede superar el 100 %.</p>` : statisticsError ? `<p class="error">${esc(statisticsError)}</p><button class="text" data-action="statistics">Reintentar</button>` : '<p class="empty" role="status">Cargando estadísticas…</p>'}</div>`;
    syncDock();
    const selectStatisticsUser = async username => { statisticsUsername = username; syncRoute(); statisticsError = ''; renderStatistics(); await loadStatistics(); };
    root.querySelectorAll('[data-statistics-user]').forEach(button => { button.onclick = () => selectStatisticsUser(button.dataset.statisticsUser); });
    const allUsers = root.querySelector('#statistics-all'); if (allUsers) allUsers.onclick = () => selectStatisticsUser('');
    document.querySelector('#statistics-period').onchange = async e => { statisticsDays = Number(e.target.value); syncRoute(true); statisticsError = ''; renderStatistics(); await loadStatistics(); };
  }
  async function loadStatistics(motion = Promise.resolve()) {
    const identity = user.id, request = ++statisticsRequest, days = statisticsDays, username = statisticsUsername;
    statisticsError = '';
    try {
      const [data] = await Promise.all([api(`/api/statistics?days=${days}${username ? `&username=${encodeURIComponent(username)}` : ''}`), motion]);
      if (request !== statisticsRequest || user?.id !== identity) return;
      statistics = { ...data, userId: identity };
      if (view === 'statistics') renderStatistics();
    } catch (error) {
      await motion;
      if (request === statisticsRequest && user?.id === identity && view === 'statistics') { statisticsError = error.message; renderStatistics(); toast(error.message, true); }
    }
  }
  function renderAssistant() {
    root.innerHTML = `${header('Asistente')}<div class="view-panel assistant-view"><div id="assistant-slot"></div></div>`;
    syncDock();
  }
  function openPasswordChange() {
    dialog.innerHTML = `${modalHeader('Cambiar contraseña')}<div class="dialog-body"><form id="password-form" class="stack"><div><label for="current-password">Contraseña actual</label><input id="current-password" name="currentPassword" type="password" autocomplete="current-password" maxlength="128" required></div><div><label for="new-password">Nueva contraseña</label><input id="new-password" name="newPassword" type="password" autocomplete="new-password" minlength="10" maxlength="128" required><small>Al menos 10 caracteres.</small></div><div><label for="confirm-password">Confirmar nueva contraseña</label><input id="confirm-password" name="confirmPassword" type="password" autocomplete="new-password" minlength="10" maxlength="128" required></div><p class="error" id="password-error" role="alert" hidden></p><button class="primary" type="submit">Cambiar contraseña</button></form></div>`;
    showModal();
    const form = dialog.querySelector('#password-form'), error = form.querySelector('#password-error');
    form.onsubmit = async event => {
      event.preventDefault(); error.hidden = true;
      const body = Object.fromEntries(new FormData(form));
      if (body.newPassword !== body.confirmPassword) { error.textContent = 'La nueva contraseña y la confirmación no coinciden.'; error.hidden = false; return; }
      const button = form.querySelector('[type=submit]'); button.disabled = true;
      try { await api('/api/password', { method:'PUT', body }); form.reset(); await closeModal(); toast('Contraseña actualizada'); }
      catch (e) { error.textContent = e.message; error.hidden = false; button.disabled = false; }
    };
  }

  let budgetRefreshTimer, budgetRequest = 0;
  async function refreshUsageBudget(host = root.querySelector('#usage-budget')) {
    clearTimeout(budgetRefreshTimer);
    if (!host || !user || !host.isConnected || host.closest('[hidden]')) return;
    const identity = user.id, request = ++budgetRequest;
    try {
      const data = await api('/api/usage');
      if (request !== budgetRequest || user?.id !== identity || root.querySelector('#usage-budget') !== host) return;
      host.innerHTML = usageBudgetMarkup(data, user.canChat);
    } catch (error) {
      if (request !== budgetRequest || user?.id !== identity || root.querySelector('#usage-budget') !== host) return;
      const message = document.createElement('p'); message.className = 'hint'; message.textContent = error.message;
      const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'text'; retry.textContent = 'Reintentar'; retry.onclick = () => refreshUsageBudget(host);
      host.replaceChildren(message, retry);
    }
    if (root.querySelector('#usage-budget') === host && !host.closest('[hidden]')) {
      budgetRefreshTimer = setTimeout(() => { if (document.visibilityState === 'visible') refreshUsageBudget(host); }, 60000);
    }
  }
  listen(document, 'visibilitychange', () => { if (document.visibilityState === 'visible') refreshUsageBudget(); });

  const settingsSections = [['persona', 'Persona'], ['objetivo', 'Objetivo'], ['sistema', 'Sistema']];
  let settingsSection = 'persona';

  function selectSettingsSection(section, animate = false) {
    if (!settingsSections.some(([id]) => id === section)) return;
    const previous = settingsSection;
    const selector = '[data-settings-panel]:not([hidden])';
    const snapshot = animate && previous !== section ? snapshotPanel(selector) : null;
    settingsSection = section;
    root.querySelector('#profile-form').hidden = section === 'sistema';
    if (animate) syncRoute();
    for (const button of root.querySelectorAll('.settings-nav button')) {
      button.setAttribute('aria-pressed', String(button.dataset.settingsSection === settingsSection));
    }
    for (const panel of root.querySelectorAll('[data-settings-panel]')) {
      panel.hidden = panel.dataset.settingsPanel !== settingsSection;
    }
    if (section === 'objetivo') void mountGoalProgress(root.querySelector('#goal-progress'), api);
    if (snapshot) {
      const index = key => settingsSections.findIndex(([id]) => id === key);
      animatePanel(snapshot, index(settingsSection) > index(previous) ? 1 : -1, selector);
    }
    refreshUsageBudget();
  }

  function profileSettingsMarkup(p) {
    const numberField = (name, label, min, max, step = '1', required = true) => `
      <div class="field">
        <label for="${name}">${label}</label>
        <input id="${name}" name="${name}" type="number" inputmode="${step === '1' ? 'numeric' : 'decimal'}" min="${min}" max="${max}" step="${step}" value="${p[name] ?? ''}" ${required ? 'required' : ''}>
      </div>`;

    return `<form id="profile-form" class="stack">
      <section id="settings-persona" class="stack" data-settings-panel="persona" aria-label="Persona">
      <div class="settings-card stack">
        <h3>Datos personales</h3>
        <small class="hint">La cintura es opcional. Medila al borde superior del hueso de la cadera, con la cinta horizontal, al terminar de exhalar.</small>
        <div class="grid">
          ${numberField('height', 'Altura (cm)', 100, 250)}
          ${numberField('age', 'Edad', 18, 100)}
          ${numberField('weight', 'Peso actual (kg)', 30, 350, '0.1')}
          ${numberField('waist', 'Cintura (cm)', 30, 300, '0.1', false)}
          <div class="field">
            <label for="gender">Género</label>
            <select id="gender" name="gender" required>
              <option value="">Seleccionar</option>
              <option value="female" ${p.gender === 'female' ? 'selected' : ''}>Mujer</option>
              <option value="male" ${p.gender === 'male' ? 'selected' : ''}>Hombre</option>
            </select>
          </div>
        </div>
      </div>
      <div class="settings-card stack">
        <h3>Gasto y actividad</h3>
        <div class="field">
          <label for="expenditureMode">Perfil de gasto</label>
          <select id="expenditureMode" name="expenditureMode">
            <option value="estimated" ${(p.expenditureMode ?? 'estimated') === 'estimated' ? 'selected' : ''}>Estimado</option>
            <option value="workouts" ${p.expenditureMode === 'workouts' ? 'selected' : ''}>Por entrenamientos</option>
            <option value="custom" ${p.expenditureMode === 'custom' ? 'selected' : ''}>Personalizado</option>
          </select>
          <small id="expenditure-help"></small>
        </div>
        <div class="field" id="daily-activity-field">
          <label for="dailyActivity">Actividad cotidiana, sin entrenamientos</label>
          <select id="dailyActivity" name="dailyActivity">
            ${[['sedentary', 'Mayormente sentado'], ['standing', 'De pie y caminando con frecuencia'], ['physical', 'Trabajo físico moderado']].map(([value, label]) =>
              `<option value="${value}" ${(p.dailyActivity || 'sedentary') === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
        <div class="field" id="estimated-activity-field">
          <label for="activity">Nivel de actividad semanal, incluidos entrenamientos</label>
          <select id="activity" name="activity" required>
            ${[['', 'Seleccionar'], ['sedentary', 'Sedentario · poco o ningún ejercicio'], ['light', 'Ligero · 1–3 días por semana'], ['moderate', 'Moderado · 3–5 días por semana'], ['active', 'Alto · 6–7 días por semana'], ['very_active', 'Muy alto · trabajo físico y ejercicio']].map(([value, label]) =>
              `<option value="${value}" ${p.activity === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
        <div class="field" id="custom-exercise-field" hidden>
          <label for="dailyExerciseCalories">Calorías de ejercicio por día (kcal)</label>
          <input id="dailyExerciseCalories" name="dailyExerciseCalories" type="number" inputmode="decimal" min="0" step="any" value="${esc(p.dailyExerciseCalories ?? '')}">
        </div>
      </div>
      </section>
      <section id="settings-objetivo" class="stack" data-settings-panel="objetivo" aria-label="Objetivo" hidden>
      <div class="settings-card stack">
        <h3>Tu objetivo</h3>
        <div class="grid goal-fields">
          ${numberField('targetWeight', 'Peso objetivo (kg)', 30, 350, '0.1')}
          <div class="field">
            <label for="targetDate">Fecha objetivo</label>
            <input id="targetDate" name="targetDate" type="date" min="${shiftDate(localDate(), 1)}" value="${esc(p.targetDate || '')}" required>
          </div>
        </div>
        <div class="field">
          <label for="maxDailyDeficitPercent">Déficit máximo diario (%)</label>
          <input id="maxDailyDeficitPercent" name="maxDailyDeficitPercent" type="number" min="0" max="${maxDailyDeficitPercent}" step="1" value="${p.maxDailyDeficitPercent ?? defaultMaxDailyDeficitPercent}" required>
          <small>Hasta ${maxDailyDeficitPercent} % del mantenimiento. Es un límite de la aplicación, no un máximo médico universal.</small>
        </div>
      </div>
      ${p.targetDate ? '<div class="settings-card stack" id="goal-progress"></div>' : ''}
      <div id="estimate" class="estimate" ${p.dailyCalories ? '' : 'hidden'}>${p.dailyCalories ? estimateMarkup(p) : ''}</div>
      </section>
      <p id="profile-error" class="error" role="alert" hidden></p>
      <button class="primary" type="submit">Guardar configuración</button>
    </form>`;
  }

  function renderSettings() {
    root.innerHTML = `${header()}<div class="view-panel settings-view">
      <nav class="section-tabs settings-nav" aria-label="Secciones de configuración">
        ${settingsSections.map(([id, label]) => `
          <button type="button" data-action="settings-section" data-settings-section="${id}" aria-controls="settings-${id}">${label}</button>
        `).join('')}
      </nav>
      ${profileSettingsMarkup(user.profile || {})}
      <section id="settings-sistema" data-settings-panel="sistema" aria-label="Sistema">
        <div class="settings-card stack">
          <div class="field">
            <h3><label for="theme-select">Tema</label></h3>
            <select id="theme-select">
              <option value="dark" ${user.theme !== 'light' ? 'selected' : ''}>Oscuro</option>
              <option value="light" ${user.theme === 'light' ? 'selected' : ''}>Claro</option>
            </select>
          </div>
        </div>
        <div id="activity-connection" class="settings-card stack" aria-live="polite" hidden></div>
        <div id="push-settings"></div>
        <section id="usage-budget" class="settings-card usage-budget" aria-label="Presupuesto disponible" aria-live="polite">
          <h2>Presupuesto disponible</h2><p class="hint">Cargando…</p>
        </section>
        <section class="settings-card stack settings-account" aria-labelledby="settings-account-title">
          <h3 id="settings-account-title">Cuenta</h3>
          <dl class="account-identity">
            <div><dt>Usuario</dt><dd>${esc(user.username)}</dd></div>
            <div id="account-email"><dt>Correo electrónico</dt><dd dir="auto">${user.email ? esc(user.email) : 'Sin registrar'}</dd></div>
          </dl>
          <button type="button" class="wide" data-action="change-password">Cambiar contraseña</button>
          <button type="button" class="wide" data-action="logout">Salir</button>
        </section>
      </section>
    </div>`;
    syncDock();
    selectSettingsSection(settingsSection);
    renderActivity(mobileActivity.state());
    bindPush(root.querySelector('#push-settings'), user, api, true);
    document.querySelector('#theme-select').onchange = async event => {
      const select = event.target, previous = user.theme || 'dark';
      select.disabled = true;
      applyTheme(select.value);
      try {
        const data = await api('/api/preferences', { method: 'PUT', body: { theme: select.value } });
        user.theme = data.theme;
      } catch (error) { applyTheme(previous); select.value = previous; toast(error.message, true); }
      finally { select.disabled = false; }
    };
    const form = document.querySelector('#profile-form');
    form.addEventListener('invalid', () => {
      const panel = form.querySelector(':invalid')?.closest('[data-settings-panel]');
      if (panel?.hidden) {
        selectSettingsSection(panel.dataset.settingsPanel);
        syncRoute();
      }
    }, true);
    const recorded = new Set();
    for (const field of ['weight', 'waist']) {
      form.elements[field].addEventListener('input', () => recorded.add(field));
    }
    const profileInput = () => {
      const value = Object.fromEntries(new FormData(form));
      for (const key of ['height', 'age', 'weight', 'targetWeight', 'maxDailyDeficitPercent']) value[key] = Number(value[key]);
      value.waist = value.waist ? Number(value.waist) : null;
      value.recordWeight = recorded.has('weight');
      value.recordWaist = recorded.has('waist');
      if (value.expenditureMode !== 'estimated' && !value.activity) value.activity = 'sedentary';
      if (value.expenditureMode === 'custom') value.dailyExerciseCalories = form.dailyExerciseCalories.valueAsNumber;
      return value;
    };
    const syncExpenditureFields = () => {
      const mode = form.expenditureMode.value;
      const estimated = mode === 'estimated', custom = mode === 'custom';
      document.querySelector('#daily-activity-field').hidden = estimated;
      document.querySelector('#estimated-activity-field').hidden = !estimated;
      document.querySelector('#custom-exercise-field').hidden = !custom;
      form.activity.required = estimated;
      form.dailyExerciseCalories.required = custom;
      form.dailyExerciseCalories.disabled = !custom;
      document.querySelector('#expenditure-help').textContent = {
        estimated: 'El nivel semanal ya incluye tus entrenamientos habituales.',
        workouts: 'El gasto base excluye entrenamientos. Registrá cada sesión: el promedio de los últimos 7 días se suma al gasto base y al objetivo.',
        custom: 'Las calorías de ejercicio que ingreses se suman cada día al gasto de tu actividad cotidiana.',
      }[mode];
    };
    syncExpenditureFields();
    form.oninput = event => {
      if (event?.target?.closest('#goal-progress')) return;
      syncExpenditureFields();
      const v = profileInput(), el = document.querySelector('#estimate');
      const startDate = localDate(), expenditure = getEstimatedExpenditure(v);
      if (!v.height || !v.age || !v.weight || !v.targetWeight || !v.gender || expenditure === null || v.targetDate <= startDate) { el.hidden = true; return; }
      const days = Math.round((Date.parse(v.targetDate) - Date.parse(startDate)) / 86400000);
      const requested = Math.round(expenditure + (v.targetWeight - v.weight) * 7700 / days);
      const { minimum, maximum } = getCalorieLimits({ ...v, expenditure });
      const dailyCalories = Math.round(Math.max(minimum, Math.min(maximum, requested)));
      el.innerHTML = estimateMarkup({ ...v, startDate, expenditure, dailyCalories, requestedCalories: requested, limited: dailyCalories !== requested }); el.hidden = false;
    };
    form.onsubmit = async e => {
      e.preventDefault(); const button = form.querySelector('[type=submit]'); button.disabled = true; const error = document.querySelector('#profile-error'); error.hidden = true;
      try { const data = await api('/api/profile', { method: 'PUT', body: profileInput() }); user.profile = data.profile; await switchView('day'); toast('Configuración guardada'); }
      catch (e) { error.textContent = e.message; error.hidden = false; button.disabled = false; }
    };
  }
  function estimateMarkup(p) {
    const plan = getMacroPlan(p), projection = getGoalProjection(p);
    const goal = { lose: 'Bajar de peso', gain: 'Subir de peso', maintain: 'Mantener el peso' }[plan.goal];
    const date = value => new Intl.DateTimeFormat('es-UY', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`));
    const metric = (label, value, unit) =>
      `<div><dt>${label}</dt><dd>${fmt(value)} <small>${unit}</small></dd></div>`;
    return `<section class="settings-card stack">
      <h3>${goal}</h3>
      <dl class="plan-energy">
        ${metric('Objetivo diario base', p.dailyCalories, 'kcal')}
        ${metric('Gasto diario estimado', p.expenditure, 'kcal')}
      </dl>
      <dl class="plan-macros">
        ${metric('Proteínas', plan.protein, 'g')}
        ${metric('Grasas', plan.fat, 'g')}
        ${metric('Carbohidratos', plan.carbs, 'g')}
      </dl>
      ${p.limited ? `<small>${p.requestedCalories < 0 || plan.goal === 'lose'
        ? `Se aplica el déficit máximo del ${fmt(p.maxDailyDeficitPercent ?? 0)} %.`
        : 'Se aplica el superávit máximo de 500 kcal/día.'}</small>` : ''}
    </section>
    ${projection ? `<section class="settings-card stack">
      <h3>Proyección</h3>
      <dl class="plan-projection">
        <div><dt>Peso al ${date(p.targetDate)}</dt><dd>${fmt(projection.projectedWeight)} kg</dd></div>
        ${projection.estimatedTargetDate ? `<div><dt>Para llegar a ${fmt(p.targetWeight)} kg</dt><dd>${date(projection.estimatedTargetDate)}</dd></div>` : ''}
      </dl>
      ${projection.estimatedTargetDate ? '' : '<small>Con este ajuste no se proyecta alcanzar el peso objetivo.</small>'}
    </section>` : ''}
    <details>
      <summary>Cómo se calcula</summary>
      ${projection ? `<p>La proyección parte del ${date(p.startDate)} y supone un gasto constante y el cumplimiento del objetivo diario base.</p>` : ''}
      <p>El objetivo diario y los macros dependen de tu configuración, sin compensar el consumo de otros días. En el perfil con entrenamientos se suma el promedio diario de las sesiones confirmadas de los últimos 7 días, incluidos los días sin entrenamiento.</p>
      <p>El gasto, las calorías y los macros son estimaciones para adultos.</p>
    </details>`;
  }

  listen(window, 'popstate', () => {
    if (/^#\/(activar|invitacion)\//.test(location.hash)) return location.reload();
    if (dialog.open) void closeModal();
    void restoreRoute();
  });

  function readCounters() {
    return new Map([...root.querySelectorAll('[data-counter]')].map(el=>[el.dataset.counter,Number(el.dataset.value)]));
  }

  async function changeDay(date, force = false) {
    if (view === 'workouts' && date > localDate()) return;
    if (!date || (!force && date === (pendingDate || currentDate))) return;
    const request = ++navigationRequest;
    ++dayRequest;
    pendingDate = date;
    const identity = user?.id;
    root.setAttribute('aria-busy','true');
    try {
      const url = dailyUrl(date);
      const cached = !force && sectionCache.peek(url);
      const data = cached || await api(url);
      if (request !== navigationRequest || user?.id !== identity) return;
      const previous = currentDate;
      const slide = date !== currentDate && motion.finish(date > currentDate ? 1 : -1);
      const counters = readCounters();
      currentDate = date;
      setDailyData(data);
      loadingDay = false;
      dayError = '';
      render();
      syncRoute();
      if (date !== previous) {
        menu.animateCounters(root,counters);
        const animations = transitionAnimations = slide();
        Promise.allSettled(animations.map(a => a.finished)).then(() => {
          if (transitionAnimations === animations) transitionAnimations = [];
        });
      }
      if (cached) {
        const revision = dayRevision;
        void api(url).then(fresh => {
          if (request !== navigationRequest || revision !== dayRevision || user?.id !== identity ||
              signal.aborted || JSON.stringify(fresh) === JSON.stringify(cached)) return;
          setDailyData(fresh);
          render();
        }).catch(() => {
          if (request === navigationRequest && user?.id === identity && !signal.aborted)
            toast('No se pudo actualizar el día. Se muestran los datos guardados.', true);
        });
      }
    } catch(error) {
      if(request !== navigationRequest || user?.id !== identity)return;
      if (date === currentDate) {
        loadingDay = false;
        dayError = error.message;
        render();
      }
      dock.querySelector('input[type=date]').value = currentDate;
      toast(error.message,true);
    } finally {
      if (request===navigationRequest) {
        pendingDate=null;
        root.setAttribute('aria-busy','false');
      }
    }
  }

  function render() {
    outbox.setUser(user?.id || null);
    mobileActivity.setUser(user?.id ?? null);
    root.setAttribute('aria-busy', 'false');
    if (!user) {
      statistics = historyData = workoutsData = null;
      statisticsUsername = '';
      statisticsDays = 7;
      settingsSection = 'persona';
      return renderAuth();
    }
    if (user.needsEmail) {
      syncDock();
      const account = user;
      return collectEmail(root, api, account, async () => {
        const current = await requestApi('/api/me', { cache: 'no-store' });
        if (user !== account) return true;
        if (current.user.id !== account.id) {
          location.reload();
          return true;
        }
        if (current.user.needsEmail) return false;
        user = current.user;
        currentDate = current.today;
        sectionCache.setProfile(user.profile);
        await restoreRoute();
        return true;
      });
    }
    if (view === 'settings' || !user.profile) return renderSettings();
    if (view === 'history') return renderHistory();
    if (view === 'statistics' && user.canViewStatistics) return renderStatistics();
    if (view === 'chat' && user.canChat) return renderAssistant();
    renderDay();
  }
  function renderAuth() {
    root.innerHTML = `<section class="auth"><h1><span class="sprout" aria-hidden="true"></span>CalorIA</h1><form id="auth-form" class="stack"><h2>${authMode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}</h2><div><label for="username">Usuario</label><input id="username" name="username" autocomplete="username" required minlength="3" maxlength="32" pattern="[a-zA-Z0-9_.-]+" autocapitalize="none" spellcheck="false"></div><div><label for="password">Contraseña</label><input id="password" name="password" type="password" autocomplete="${authMode === 'login' ? 'current-password' : 'new-password'}" required minlength="${authMode === 'register' ? 10 : 1}" maxlength="128">${authMode === 'register' ? '<small>Al menos 10 caracteres.</small>' : ''}</div><p class="error" id="auth-error" role="alert" hidden></p><button class="primary" type="submit">${authMode === 'login' ? 'Entrar' : 'Crear cuenta'}</button></form><div class="auth-switch"><button class="text" data-action="auth-switch">${authMode === 'login' ? 'Crear una cuenta' : 'Ya tengo una cuenta'}</button></div></section>`;
    syncDock();
    if (authMode === 'login') {
      const form = root.querySelector('#auth-form');
      form.insertAdjacentHTML('beforeend', '<button type="button" class="text" id="forgot">¿Olvidaste tu contraseña?</button>');
      form.querySelector('#forgot').onclick = () => recover(root, api, renderAuth);
    }
    if (authMode === 'register') {
      root.querySelector('#auth-error').insertAdjacentHTML('beforebegin', `
        <div><label for="confirm-register">Repetí la contraseña</label>
        <input id="confirm-register" type="password" autocomplete="new-password" minlength="10" maxlength="128" required></div>`);
    }
    const usernameInput = document.querySelector('#username');
    const trimUsername = () => {
      const trimmed = usernameInput.value.trim();
      if (trimmed !== usernameInput.value) usernameInput.value = trimmed;
    };
    usernameInput.addEventListener('input', trimUsername);
    usernameInput.addEventListener('change', trimUsername);
    document.querySelector('#auth-form').onsubmit = async (e) => {
      e.preventDefault();
      const form = e.currentTarget,
        button = form.querySelector('[type=submit]');
      button.disabled = true;
      const error = document.querySelector('#auth-error');
      error.hidden = true;
      try {
        if (authMode === 'register' && form.querySelector('#confirm-register').value !== form.elements.password.value)
          throw Error('Las contraseñas no coinciden.');
        const data = await api(`/api/${authMode}`, {
          method: 'POST',
          body: Object.fromEntries(new FormData(form))
        });
        user = data.user;
        currentDate = localDate();
        meals = [];
        week = null;
        await restoreRoute();
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
        button.disabled = false;
      }
    };
  }
  function calorieProgress(total, target, maintenance) {
    return calorieProgressMarkup({
      total,
      target,
      maintenance,
      unavailable: loadingDay || !!dayError || target === null
    });
  }

  const photoFormats = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
  function activityIssue(result) {
    if (result?.status === 'access-needed')
      return 'Autorizá la lectura de pasos o calorías activas en el servicio de salud.';
    if (result?.status === 'unavailable') return result.message || 'El servicio de salud no está disponible.';
    if (result?.status === 'error') return 'No se pudo leer la actividad. Volvé a intentarlo.';
    if (result?.status === 'ready' && result.steps === null && result.activeKcal === null) {
      return 'Revisá los permisos y los registros de hoy en el servicio de salud.';
    }
    return '';
  }

  function replaceActivityContent(host, markup) {
    const action = host.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    host.innerHTML = markup;
    if (!action) return;
    const button = Array.from(host.querySelectorAll('button')).find(
      (candidate) => candidate.dataset.action === action
    );
    button?.focus({ preventScroll: true });
  }

  const activityReadTime = new Intl.DateTimeFormat('es-UY', { hour: '2-digit', minute: '2-digit' });

  function renderActivity({ bridge, connected, loading, result }) {
    const issue = activityIssue(result);
    const busy = loading ? 'aria-disabled="true"' : '';
    const summary = root.querySelector('#device-activity');
    if (summary) {
      summary.hidden = !connected;
      const metric = value => {
        if (value != null) return fmt(Math.round(value));
        return loading ? '…' : 'Sin datos';
      };
      const updated = result?.status === 'ready' && result.readAt;
      replaceActivityContent(summary, connected ? `
        <div class="activity-summary-head">
          <h2>Actividad de hoy</h2>
          <button type="button" class="text" data-action="activity-refresh" ${busy}>Actualizar</button>
        </div>
        <dl class="activity-metrics">
          <div><dt>Pasos</dt><dd>${metric(result?.steps)}</dd></div>
          <div><dt>Calorías activas</dt><dd>${metric(result?.activeKcal)}${result?.activeKcal == null ? '' : ' <span>kcal</span>'}</dd></div>
        </dl>
        ${issue ? `<p class="hint">${esc(issue)}</p>` : ''}
        ${updated ? `<small>Última lectura <time datetime="${esc(updated)}">${activityReadTime.format(new Date(updated))}</time></small>` : ''}` : '');
    }

    const connection = root.querySelector('#activity-connection');
    if (!connection) return;
    connection.hidden = !bridge;
    if (!bridge) return;
    const label = bridge.provider === 'apple-health' ? 'Salud de Apple' : 'Health Connect';
    const details = bridge.provider === 'health-connect'
      ? 'Si usás Google Fit, activá el intercambio de datos con Health Connect para verlos en CalorIA.'
      : 'Autorizá a CalorIA a leer tus pasos y calorías activas de Salud.';
    const status = loading ? 'Leyendo actividad…' : connected ? 'Conexión activa' : '';
    const action = !connected ? 'Conectar' : result?.status === 'access-needed' ? 'Volver a conectar' : 'Actualizar';
    replaceActivityContent(connection, `
      <div class="activity-connection-head"><h2>${label}</h2>${status ? `<small>${status}</small>` : ''}</div>
      <p class="hint">${details}</p>
      ${bridge.supported ? `
        ${issue ? `<p class="hint">${esc(issue)}</p>` : ''}
        <div class="activity-connection-actions">
          <button type="button" class="primary" data-action="activity-connect" ${busy}>${action}</button>
          ${connected ? '<button type="button" data-action="activity-disconnect">Desconectar</button>' : ''}
        </div>` : '<p class="hint">Instalá una versión de CalorIA con acceso a los datos de salud para conectar.</p>'}
    `);
  }

  const calorieModes = new Map();
  function availableMode(){
   const key = 'foodtrack:calorie-mode:'+user.id;
   if(!calorieModes.has(key)){
     try {calorieModes.set(key,localStorage.getItem(key)==='available');} catch {}
   }
   return calorieModes.get(key)??false;
  }
  let renderedDay = null;
  function renderDay() {
    const previousMeter = renderedDay ? root.querySelector('.calorie-meter') : null;
    const key = dailyUrl(currentDate);
    const previousRows = renderedDay === key && !loadingDay && !dayError
      ? captureRows(root.querySelector('.meals')) : null;
    renderedDay = loadingDay || dayError ? null : key;
    if (view === 'workouts') {
      root.innerHTML = menu.navigation(navigationSections(), view) +
        workoutScreen(workoutsData, currentDate, localDate(), dayError);
      animateRows(root.querySelector('.meals'), previousRows);
      syncDock();
      dock.querySelector('#workout-date').onchange = event => changeDay(event.target.value);
      root.querySelectorAll('[data-workout]').forEach(row => {
        row.onclick = () => openWorkout(workoutsData.workouts.find(entry => entry.id === row.dataset.workout));
      });
      preloadNeighbors();
      return;
    }
    const profile = week && 'profile' in week ? week.profile : user.profile;
    const maintenance = profile
      ? profile.expenditure + (week?.exerciseAverageCalories ?? week?.exerciseCalories ?? 0)
      : null;
    const totals = summarizeMeals(meals),
      total = totals.calories,
      target = profile ? (week?.dailyCalories ?? profile.dailyCalories) : null;
    const exerciseSummary =
      profile?.expenditureMode === 'custom'
        ? `Ejercicio personalizado · +${fmt(profile.dailyExerciseCalories)} kcal/día`
        : week?.exerciseAverageCalories
          ? `Entrenamientos · promedio de 7 días: +${fmt(week.exerciseAverageCalories)} kcal/día`
          : '';
    root.innerHTML =
      menu.navigation(navigationSections()) +
      '<div class="view-panel"><section class="daily-section" aria-label="Registro diario">' +
      dateSelectorMarkup({ date: currentDate, today: localDate(), id: 'day-date' }) +
      menu.diary({
        available:availableMode(),
        totals,
        plan: profile ? getMacroPlan({ ...profile, dailyCalories: target }) : null,
        target,
        maintenance,
        week,
        meals,
        loading: loadingDay,
        error: dayError,
        uploading,
        photoFormats,
        progress: calorieProgress(total, target, maintenance),
        exerciseSummary
      }) +
      '</section></div>';
    animateProgress(previousMeter, root.querySelector('.calorie-meter'));
    animateRows(root.querySelector('.meals'), previousRows);
    syncDock();
    root
      .querySelector('.calories')
      .insertAdjacentHTML(
        'beforeend',
        '<div id="device-activity" class="activity-summary" aria-live="polite" hidden></div>'
      );
    renderActivity(mobileActivity.state());
    document.querySelector('#day-date').onchange = (e) => {
      changeDay(e.target.value).catch((e) => toast(e.message, true));
    };
    document.querySelector('#photo-input').onchange = reviewPhoto;
    preloadNeighbors();
  }
  async function loadDay(animate = () => Promise.resolve()) {
    if (!['day','workouts'].includes(view)) return;
    const request = ++dayRequest;
    const url = dailyUrl(currentDate);
    const cached = sectionCache.peek(url);
    loadingDay = !cached;
    dayError = '';
    setDailyData(cached);
    if (user) render();
    const transition = animate();
    try {
      const [data] = await Promise.all([api(url), transition]);
      if (request === dayRequest) setDailyData(data);
    } catch (error) {
      if (request === dayRequest && !cached) dayError = error.message;
      throw error;
    } finally {
      if (request === dayRequest) {
        loadingDay = false;
        if (user) render();
      }
    }
  }
  function changeSelectedDay(direction) {
    return changeDay(shiftDate(pendingDate || currentDate, direction));
  }
  function macroText(option) {
    return hasMacros(option)
      ? `Proteínas ${fmt(option.protein)} g · Grasas ${fmt(option.fat)} g · Carbohidratos ${fmt(option.carbs)} g`
      : 'Sin datos de macronutrientes';
  }
  function shiftDate(date, days) {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
  async function preparePhoto(file) {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('El navegador no pudo abrir la foto. Usá JPG, PNG o WebP.'));
        image.src = url;
      });
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      let width = Math.max(1, Math.round(image.naturalWidth * scale));
      let height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No se pudo preparar la foto en este navegador.');
      for (let size = 0; size < 6; size++) {
        canvas.width = width;
        canvas.height = height;
        context.fillStyle = '#fff';
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);
        for (const quality of [0.82, 0.72, 0.6]) {
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
          if (!blob || blob.type !== 'image/jpeg')
            throw new Error('No se pudo comprimir la foto. Probá con otra imagen.');
          if (blob.size <= 500 * 1024) return blob;
        }
        width = Math.max(1, Math.round(width * 0.8));
        height = Math.max(1, Math.round(height * 0.8));
      }
      throw new Error('No se pudo reducir la foto. Probá con otra imagen.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function selectedPhoto(input) {
    const file = input.files[0];
    input.value = '';
    if (file?.size > 40 * 1024 * 1024) {
      toast('La foto supera los 40 MB.', true);
      return null;
    }
    return file;
  }

  function reviewPhoto(event, date = currentDate) {
    let photo = selectedPhoto(event.currentTarget);
    if (!photo || !user || uploading || analysisBusy || audioBusy) return;
    const identity = user.id;
    voice.cancel({ restore: false });
    dialog.innerHTML = `${modalHeader('Revisar foto')}<div class="dialog-body">
      <form id="photo-review-form" class="stack photo-review">
        <img class="meal-photo" alt="Foto de la comida seleccionada">
        <p class="hint" data-photo-status role="status" hidden>No se pudo abrir la foto. Elegí otra de la biblioteca.</p>
        <div class="field">
          <label for="photo-instructions">Descripción (opcional)</label>
          <textarea id="photo-instructions" name="instructions" maxlength="1500" placeholder="Porción, ingredientes o preparación…"></textarea>
        </div>
        <button type="submit" class="primary wide" disabled>Analizar foto</button>
        <button type="button" class="text wide" data-action="upload-photo">Elegir de la biblioteca</button>
        <input type="file" id="upload-photo-input" accept="image/*" hidden>
      </form>
    </div>`;
    const form = dialog.querySelector('#photo-review-form');
    const picture = form.querySelector('img'),
      status = form.querySelector('[data-photo-status]');
    const submit = form.querySelector('[type="submit"]');
    let previewUrl;
    const releasePreview = () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    };
    const showPreview = (file) => {
      releasePreview();
      photo = file;
      previewUrl = URL.createObjectURL(file);
      picture.hidden = false;
      status.hidden = true;
      submit.disabled = true;
      picture.src = previewUrl;
    };
    picture.onload = () => {
      submit.disabled = false;
    };
    picture.onerror = () => {
      picture.hidden = true;
      status.hidden = false;
    };
    form.querySelector('#upload-photo-input').onchange = (e) => {
      const file = selectedPhoto(e.currentTarget);
      if (file) showPreview(file);
    };
    listen(dialog, 'close', releasePreview, { once: true });
    showPreview(photo);
    showModal();
    dialog.querySelector('[data-action="close"]').focus({ preventScroll: true });

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (submit.disabled || user?.id !== identity) return;
      if (analysisBusy || uploading || audioBusy) return toast('Esperá a que termine el análisis actual.');
      submit.disabled = true;
      form.querySelector('[data-action="upload-photo"]').disabled = true;
      const item = {
        kind: 'photo',
        date,
        blob: photo,
        source: 'photo',
        text: form.elements.instructions.value.trim()
      };
      await closeModal();
      if (user?.id === identity) await submitFood(item).catch(() => {});
    };
  }
  for (const kind of ['photo', 'meal', 'reevaluate'])
    outbox.register(kind, async (item, checkpoint, checkUser) => {
      if (analysisBusy || uploading) throw new Error('Esperá a que termine el análisis actual.');
      analysisBusy = true;
      analysisSource = item.source || 'text';
      dialog.innerHTML = `${modalHeader('Analizar comida')}<div class="dialog-body">${processingMarkup(analysisSource)}</div>`;
      showModal();
      let succeeded = false;
      try {
        const data = await processFoodSubmission(item, checkpoint, checkUser, { request: api, preparePhoto });
        checkUser();
        const existing = meals.some((meal) => meal.id === data.meal.id);
        if (existing) updateMeal(data.meal);
        else if (data.meal.date === currentDate) meals.push(data.meal);
        activeMeal = data.meal;
        succeeded = true;
        if (!dialog.open) toast('Análisis listo. Abrí la comida para elegir una opción.');
        return data;
      } finally {
        analysisBusy = false;
        if (user?.id === item.userId) {
          if (view === 'day') render();
          if (dialog.open) {
            if (succeeded) openMeal();
            else closeModal();
          }
        }
      }
    });
  async function submitFood(item) {
    return outbox.submit(item);
  }
  function modalHeader(title) {
    return `<div class="dialog-head"><h2 id="meal-title">${esc(title)}</h2><button type="button" class="modal-close" data-action="close" aria-label="Cerrar" title="Cerrar">×</button></div>`;
  }
  function openWorkoutDescription() {
    if (analysisBusy || audioBusy) return toast('Esperá a que termine el análisis actual.');
    if (!user.canChat)
      return toast('No tenés autorización para usar esta función. Contactá con el administrador.', true);
    const date = currentDate;
    dialog.innerHTML = `${modalHeader('Describir entrenamiento')}<div class="dialog-body"><p class="hint">Describí lo que hiciste. Si faltan datos, te proponemos tres opciones para elegir.</p><form id="workout-form">${voice.button()}</form></div>`;
    showModal();
    const form = document.querySelector('#workout-form');
    const identity = user.id;
    bindCustomWorkout(form, date, async (body, receipt, editor) => {
      if (user?.id !== identity) return;
      await api('/api/workouts/custom', { method: 'POST', body, headers: { 'X-Submission-ID': receipt } });
      if (user?.id !== identity) return;
      if (dialog.contains(editor)) await closeModal();
      if (view === 'workouts') await loadDay();
      toast('Entrenamiento guardado');
    });
    form.dataset.processingLabel = 'Estimando entrenamiento…';
    const text = form.querySelector('textarea');
    text.placeholder = 'Describí el entrenamiento, su duración e intensidad…';
    text.setAttribute('aria-label', 'Descripción del entrenamiento');
    voice.bind(
      form,
      (text, source) => outbox.submit({ kind: 'workout', date, text, source }),
      (blob) => outbox.submit({ kind: 'workout', date, blob, source: 'audio' }),
    );
  }
  function openWorkout(w) {
    if (!w) return;
    const options = w.estimate.options;
    dialog.innerHTML = w.estimate.custom
    ? `${modalHeader('Entrenamiento personalizado')}<div class="dialog-body stack">
      <strong>${esc(w.description)}</strong>
      <p>${fmt(w.estimate.activities[0].minutes)} min · ${fmt(w.calories)} kcal</p>
      <button class="wide delete-meal-button" id="delete-workout">Eliminar entrenamiento</button>
    </div>`
    : `${modalHeader('Entrenamiento')}<div class="dialog-body"><div class="meal-actions"><button class="wide delete-meal-button" id="delete-workout">Eliminar entrenamiento</button></div><p>${esc(w.description)}</p>${options ? `<p class="hint">Elegí la opción que mejor representa tu entrenamiento.</p><div class="options">${options.map((option, index) => `<button type="button" class="option${w.confirmed && w.estimate.selectedIndex === index ? ' chosen' : ''}" data-workout-option="${index}" aria-pressed="${w.confirmed && w.estimate.selectedIndex === index}"><span class="option-label"><strong>${esc(option.name)}</strong><small>${esc(option.activities.map((a) => `${a.name}: ${fmt(a.minutes)} min`).join(' · '))}</small><small>${esc(option.details)}</small></span><span class="kcal">${fmt(option.calories)} kcal</span></button>`).join('')}</div>` : `<div class="stack">${w.estimate.activities.map((a) => `<div><strong>${esc(a.name)}</strong><small class="workout-activity">${fmt(a.minutes)} min · ${fmt(a.met)} MET · ${fmt(a.calories)} kcal adicionales</small></div>`).join('')}<p>${fmt(w.estimate.calories)} kcal de gasto estimado</p><small>${esc(w.estimate.details)}</small>${!w.confirmed ? '<button class="primary wide" id="confirm-workout">Confirmar entrenamiento</button>' : '<small>Entrenamiento confirmado</small>'}</div>`}<small>${options?.[0]?.caloriesDeclared ? 'Calorías declaradas por vos.' : `Gasto adicional estimado, sin contar el reposo. Peso usado: ${fmt(w.estimate.weight)} kg.`}</small><form id="workout-clarification-form">${voice.button()}</form></div>`;
    showModal();
    if (!w.estimate.custom) {
      const form = dialog.querySelector('#workout-clarification-form');
      form.dataset.processingLabel = 'Reevaluando entrenamiento…';
      const textarea = form.querySelector('textarea');
      textarea.setAttribute('aria-label', 'Aclaraciones del entrenamiento');
      textarea.placeholder = 'Aclaraciones sobre el entrenamiento…';
      voice.bind(
        form,
        (text, source) => outbox.submit({ kind: 'workout', workoutId: w.id, date: w.date, text, source }),
        (blob) => outbox.submit({ kind: 'workout', workoutId: w.id, date: w.date, blob, source: 'audio' }),
      );
    }
    const buttons = [...dialog.querySelectorAll('[data-workout-option], #confirm-workout, #delete-workout')];
    for (const button of buttons) {
      button.onclick = async () => {
        const deleting = button.id === 'delete-workout';
        const identity = user.id;
        buttons.forEach((b) => {
          b.disabled = true;
        });
        try {
          await api(`/api/workouts/${w.id}${deleting ? '' : '/confirm'}`, {
            method: deleting ? 'DELETE' : 'PUT',
            body: button.hasAttribute('data-workout-option')
              ? { optionIndex: Number(button.dataset.workoutOption) }
              : {},
          });
          if (user?.id !== identity) return;
          await closeModal();
          await loadDay();
          toast(deleting ? 'Entrenamiento eliminado' : 'Entrenamiento guardado');
        } catch (error) {
          toast(error.message, true);
          buttons.forEach((b) => {
            b.disabled = false;
          });
        }
      };
    }
  }

  outbox.register('workout', async (item, checkpoint, checkUser) => {
    if (analysisBusy || uploading) throw new Error('Esperá a que termine el análisis actual.');
    analysisBusy = true;
    dialog.innerHTML = `${modalHeader('Estimar entrenamiento')}<div class="dialog-body">${processingMarkup(item.source, 'Estimando entrenamiento…')}</div>`;
    showModal();
    try {
      const send = async (url, body, step) => {
        checkUser();
        const data = await api(url, {
          method: 'POST',
          body,
          headers: { 'X-Submission-ID': await submissionHash(`${item.id}:${step}`) },
        });
        checkUser();
        return data;
      };
      if (item.blob && !item.text) {
        const payload = new FormData();
        payload.append('audio', item.blob, 'workout.audio');
        const data = await send('/api/transcribe', payload, 'transcribe');
        await checkpoint({ text: data.text });
      }
      const data = item.workoutId
        ? await send(`/api/workouts/${item.workoutId}/analyze`, { instructions: item.text }, 'estimate')
        : await send('/api/workouts', { date: item.date, description: item.text }, 'estimate');
      if (view === 'workouts') await loadDay();
      checkUser();
      if (dialog.open) openWorkout(data.workout);
      else toast('Entrenamiento estimado. Abrilo para confirmar.');
      return data;
    } catch (error) {
      if (user?.id === item.userId && dialog.open) closeModal();
      throw error;
    } finally {
      analysisBusy = false;
    }
  });

  function openDescription() {
    if (analysisBusy || audioBusy || uploading) return toast('Esperá a que termine el análisis actual.');
    const date = currentDate;
    dialog.innerHTML = `${modalHeader('Describir comida')}<div class="dialog-body"><form id="description-form">${voice.button({ photo: true, search: true })}<input type="file" id="upload-photo-input" accept="image/*" hidden></form>
      <section class="meal-search" aria-label="Buscar comidas" hidden>
        <div class="search-header">
        <button type="button" class="text" data-search-back>Volver</button>
        <label class="sr-only" for="meal-search-query">Buscar comidas registradas</label>
        <input type="search" id="meal-search-query" maxlength="100" placeholder="Nombre o descripción" autocomplete="off"></div>
        <p class="hint" data-search-status role="status"></p>
        <ul class="meal-search-results"></ul>
        <div class="repeat-confirmation" data-search-confirmation hidden>
          <p id="meal-search-confirmation-label"></p>
          <div><button type="button" class="primary" data-search-repeat aria-describedby="meal-search-confirmation-label">Confirmar</button><button type="button" data-search-cancel>Cancelar</button></div>
        </div>
      </section></div>`;
    showModal();
    const form = dialog.querySelector('#description-form');
    bindMealSearch(form, date);
    const identity = user.id;
    bindCustomMeal(form, date, async (body, receipt, editor) => {
      const { meal } = await api('/api/meals/custom', {
        method: 'POST', body, headers: { 'X-Submission-ID': receipt }
      });
      if (user?.id !== identity) return;
      if (editor.isConnected && dialog.open) await closeModal();
      if (currentDate === date && !meals.some(item => item.id === meal.id)) {
        meals.push(meal);
        if (week) week.total += meal.selected.calories;
        render();
      }
      toast('Comida guardada');
    });
    form.querySelector('#upload-photo-input').onchange = (event) => reviewPhoto(event, date);
    voice.bind(
      form,
      (text, source) => submitFood({ kind: 'meal', date, text, source }),
      (blob) => submitFood({ kind: 'meal', date, blob, source: 'audio' })
    );
    form.querySelector('[data-action=record-audio]').focus({ preventScroll: true });
  }

  function bindMealSearch(form, date) {
    const panel = dialog.querySelector('.meal-search');
    const toggle = form.querySelector('[data-action=search-meals]');
    const back = panel.querySelector('[data-search-back]');
    const input = panel.querySelector('input');
    const status = panel.querySelector('[data-search-status]');
    const results = panel.querySelector('ul');
    const confirmation = panel.querySelector('[data-search-confirmation]');
    const label = panel.querySelector('#meal-search-confirmation-label');
    const repeat = panel.querySelector('[data-search-repeat]');
    const cancel = panel.querySelector('[data-search-cancel]');
    const formatDate = new Intl.DateTimeFormat('es-UY', { dateStyle: 'short' });
    const dateLabel = (value) => formatDate.format(new Date(`${value}T12:00:00Z`));
    const identity = user.id;
    let resultScroll = 0, timer,
      search,
      matches = [],
      selection = null,
      busy = false;

    function setBusy(value) {
      busy = value;
      back.disabled = input.disabled = repeat.disabled = cancel.disabled = busy;
      results.inert = busy;
    }
    function clearSelection() {
      selection = null;
      confirmation.hidden = true;
      results.hidden = false;
    }
    async function load() {
      if (signal.aborted) return;
      const request = new AbortController();
      search = request;
      const current = () =>
        !request.signal.aborted && panel.isConnected && !panel.hidden && dialog.open && user?.id === identity;
      try {
        const data = await api(`/api/meals/search?q=${encodeURIComponent(input.value.trim())}`, {
          signal: request.signal
        });
        if (!current()) return;
        matches = data.meals;
        results.innerHTML = matches
          .map(
            (meal, index) => `<li><button type="button" class="option" data-search-result="${index}">
          <span class="option-label"><strong>${esc(meal.name)}</strong><small>${esc([meal.portion, dateLabel(meal.date)].filter(Boolean).join(' · '))}</small></span>
          <span class="kcal">${meal.canRepeat ? `${fmt(meal.calories)} kcal` : 'Ver registro'}</span></button></li>`
          )
          .join('');
        status.textContent = matches.length
          ? ''
          : input.value.trim()
            ? 'No encontramos comidas con esa búsqueda.'
            : 'Todavía no registraste comidas.';
      } catch (error) {
        if (current()) status.textContent = error.message;
      }
    }
    function schedule() {
      search?.abort();
      clearTimeout(timer);
      clearSelection();
      panel.closest('.dialog-body').scrollTop = 0;
      results.replaceChildren();
      status.textContent = 'Buscando…';
      timer = setTimeout(load, 200);
    }
    toggle.onclick = () => {
      if (audioBusy || uploading || analysisBusy) return;
      form.hidden = true;
      panel.hidden = false;
      dialog.scrollTop = 0;
      input.focus({ preventScroll: true });
      schedule();
    };
    back.onclick = () => {
      clearTimeout(timer);
      search?.abort();
      panel.hidden = true;
      form.hidden = false;
      toggle.focus({ preventScroll: true });
    };
    input.oninput = schedule;
    input.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) input.blur();
    };
    cancel.onclick = () => {
      const index = matches.indexOf(selection);
      clearSelection();
      panel.closest('.dialog-body').scrollTop = resultScroll;
      results.querySelector(`[data-search-result="${index}"]`)?.focus({ preventScroll: true });
    };
    results.onclick = async (event) => {
      const button = event.target.closest('[data-search-result]');
      if (!button || busy) return;
      const meal = matches[Number(button.dataset.searchResult)];
      if (meal.canRepeat) {
        resultScroll = panel.closest('.dialog-body').scrollTop;
        selection = meal;
        label.textContent = `¿Registrar ${meal.name} el ${dateLabel(date)}?`;
        confirmation.hidden = false;
        results.hidden = true;
        repeat.focus({ preventScroll: true });
      } else {
        setBusy(true);
        await closeModal();
        if (user?.id !== identity) return;
        await changeDay(meal.date, true);
        if (user?.id !== identity || view !== 'day' || currentDate !== meal.date || dialog.open) return;
        activeMeal = meals.find((entry) => entry.id === meal.id);
        if (activeMeal) openMeal();
        else if (!dayError) toast('No se encontró esa comida.', true);
      }
    };
    repeat.onclick = async () => {
      if (!selection || busy || user?.id !== identity) return;
      setBusy(true);
      try {
        await repeatRegisteredMeal(selection.id, date, () => panel.isConnected && !panel.hidden);
      } catch (error) {
        if (user?.id === identity) toast(error.message, true);
      } finally {
        setBusy(false);
      }
    };
  }

  function optionMarkup(analysis, selected) {
    return `<div class="options">${analysis.options
      .map((o, i) => {
        const chosen = selected?.analysisId === analysis.id && selected?.optionIndex === i;
        return `<button class="option ${chosen ? 'chosen' : ''}" data-analysis="${analysis.id}" data-option="${i}" aria-pressed="${chosen}" ${analysisBusy ? 'disabled' : ''}><span class="option-label"><span class="variant-label">Variante ${i + 1}${chosen ? ' · Elegida' : ''}</span><strong>${esc(o.name)}</strong><small>${esc(o.portion)}</small><small class="option-macros">${macroText(o)}</small><small>${esc(o.details)}</small></span><span class="kcal">${fmt(o.calories)} kcal${chosen ? ' ✓' : ''}</span></button>`;
      })
      .join('')}</div>`;
  }
  function repeatMealActions(meal, quick = false) {
    return `<div class="meal-actions"><div class="repeat-control"><button type="button" class="wide repeat-button ${quick ? '' : 'primary capture'}" data-action="repeat-meal">${quick ? '' : `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M8 15h2M14 15h2"/></svg>`}Repetir comida</button><input type="date" id="repeat-date" aria-label="Fecha para repetir comida" tabindex="-1"></div><div class="repeat-confirmation" id="repeat-confirmation" hidden><p id="repeat-confirmation-label" aria-live="polite"></p><div><button type="button" class="primary" id="confirm-repeat">Confirmar</button><button type="button" id="cancel-repeat">Cancelar</button></div></div>${meal.selected ? `<button type="button" class="wide" data-action="${meal.repeatsDaily ? 'stop-periodic-meal' : 'start-periodic-meal'}">${meal.repeatsDaily ? 'Dejar de repetir' : 'Repetir desde hoy'}</button>` : ''}<button type="button" class="wide ${quick ? '' : 'delete-meal-button'}" data-action="delete-meal">Eliminar comida</button></div>`;
  }
  function bindHistory(details) {
    if (!details?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const content = details.querySelector('.history-options');
    let animation;
    let expanding = details.open;
    details.querySelector('summary').onclick = event => {
      event.preventDefault();
      const start = details.open ? content.getBoundingClientRect().height : 0;
      animation?.cancel();
      expanding = !expanding;
      details.open = true;
      const end = expanding ? content.scrollHeight : 0;
      animation = content.animate(
        [{ height: start + 'px' }, { height: end + 'px' }],
        { duration: 220, easing: 'cubic-bezier(.22,.61,.36,1)' }
      );
      animation.onfinish = () => {
        details.open = expanding;
        animation = null;
      };
    };
  }
  function openMeal(historyOpen = false) {
    const m = activeMeal;
    if (!m) return;
    const latest = m.analyses[0];
    if (analysisBusy) {
      voice.cancel({ restore: false });
      dialog.innerHTML = `${modalHeader('Analizar comida')}<div class="dialog-body">${processingMarkup(analysisSource)}</div>`;
      showModal();
      return;
    }
    dialog.innerHTML = `${modalHeader(m.selected ? 'Editar comida' : 'Elegir comida')}<div class="dialog-body">${m.selected ? repeatMealActions(m) : ''}${m.selected && !hasMacros(m.selected) ? '<p class="description">La opción elegida no tiene macros. Reevaluá la comida y elegí una nueva opción para completarlos.</p>' : ''}${m.photoUrl ? `<img class="meal-photo" src="${m.photoUrl}" alt="Foto de tu comida">` : `<p class="description">${esc(m.description)}</p>`}${latest ? `<p class="description">${esc(latest.description)}</p>${optionMarkup(latest, m.selected)}${!latest.options.length ? '<p class="description">Añadí detalles para ajustar el análisis.</p>' : '<small>Elegí una opción para guardar sus calorías. Son estimaciones.</small>'}` : `<p class="description">La comida está guardada. Analizala para recibir opciones.</p>`}${
      m.analyses.length > 1
        ? `<details class="history" ${historyOpen ? 'open' : ''}><summary>Opciones anteriores</summary><div class="history-options">${m.analyses
            .slice(1)
            .map(
              (a) =>
                `<p class="hint">${esc(a.instructions || 'Análisis inicial')}</p>${optionMarkup(a, m.selected)}`
            )
            .join('')}</div></details>`
        : ''
    }<form id="reevaluate" class="reevaluate"><p class="description">${latest ? '¿Querés ajustar el análisis?' : 'Detalles de la comida (opcional)'}</p>${voice.button()}</form>${m.selected ? '' : repeatMealActions(m)}</div>`;
    showModal();
    voice.bind(
      document.querySelector('#reevaluate'),
      (text, source) => submitFood({ kind: 'reevaluate', mealId: m.id, date: m.date, text, source }),
      (blob) => submitFood({ kind: 'reevaluate', mealId: m.id, date: m.date, blob, source: 'audio' })
    );
    bindHistory(dialog.querySelector('details.history'));
    bindRepeat(m);
  }

  function bindRepeat(m){
    const picker = dialog.querySelector('#repeat-date'),
      repeatButton = dialog.querySelector('[data-action=repeat-meal]');
    const confirmation = dialog.querySelector('#repeat-confirmation');
    const confirmRepeat = dialog.querySelector('#confirm-repeat'),
      cancelRepeat = dialog.querySelector('#cancel-repeat');
    let repeating = false,
      selectedRepeatDate = '';
    picker.disabled = !m.selected;
    picker.onchange = () => {
      selectedRepeatDate = picker.value;
      confirmation.hidden = !selectedRepeatDate;
      if (selectedRepeatDate) {
        const label = new Intl.DateTimeFormat('es-UY', {
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        }).format(new Date(`${selectedRepeatDate}T12:00:00Z`));
        dialog.querySelector('#repeat-confirmation-label').textContent = `¿Repetir la comida para el ${label}?`;
      }
    };
    cancelRepeat.onclick = () => {
      if (!repeating) {
        selectedRepeatDate = '';
        picker.value = '';
        confirmation.hidden = true;
      }
    };
    confirmRepeat.onclick = async () => {
      const date = selectedRepeatDate;
      if (!date || repeating || !picker.isConnected || !dialog.open) return;
      repeating = true;
      confirmRepeat.disabled = true;
      cancelRepeat.disabled = true;
      repeatButton.disabled = true;
      picker.setAttribute('aria-busy', 'true');
      picker.disabled = true;
      try {
        await repeatRegisteredMeal(m.id, date, () => picker.isConnected);
      } catch (error) {
        toast(error.message, true);
      } finally {
        repeating = false;
        confirmRepeat.disabled = false;
        cancelRepeat.disabled = false;
        repeatButton.disabled = false;
        picker.removeAttribute('aria-busy');
        picker.disabled = false;
      }
    };
  }
  async function repeatRegisteredMeal(id, date, isCurrent) {
    const identity = user?.id,
      navigation = navigationRequest;
    const { meal } = await api(`/api/meals/${id}/repeat`, { method: 'POST', body: { date } });
    if (user?.id !== identity) return;
    if (isCurrent() && dialog.open) closeModal();
    const label = new Intl.DateTimeFormat('es-UY').format(new Date(`${date}T12:00:00Z`));
    toast(`Comida repetida para el ${label}`);
    if (view === 'day') {
      if (meal.date === currentDate && !meals.some((entry) => entry.id === meal.id)) meals.push(meal);
      if (week && date >= week.start && date <= week.end) week.total += meal.selected.calories;
      render();
      try {
        const data = await api(`/api/day?date=${currentDate}`);
        if (user?.id === identity && navigationRequest === navigation && view === 'day') {
          meals = data.meals;
          week = data.week;
          render();
        }
      } catch (error) {
        if (user?.id === identity) toast(error.message, true);
      }
    }
  }
  function updateMeal(meal) {
    const i = meals.findIndex((m) => m.id === meal.id);
    if (i >= 0) {
      if (week) week.total += (meal.selected?.calories || 0) - (meals[i].selected?.calories || 0);
      meals[i] = meal;
    }
  }
  function menuFeedback() {
    if (navigator.vibrate) return navigator.vibrate(15);
    // WebKit exposes tactile feedback through native switch activation on iOS.
    const toggle = document.createElement('input');
    if (!('switch' in toggle)) return;
    toggle.type = 'checkbox';
    toggle.setAttribute('switch', '');
    toggle.tabIndex = -1;
    const label = document.createElement('label');
    label.className = 'sr-only';
    label.setAttribute('aria-hidden', 'true');
    label.append(toggle);
    dialog.append(label);
    try { label.click(); }
    finally { label.remove(); }
  }
  function quickActions(row, touch = false){
   if (!row.isConnected || dialog.open || audioBusy || analysisBusy || pendingDate) return;
   const meal=meals.find(item=>item.id===row.dataset.meal);
   if (!meal) return;
   activeMeal=meal;
   dialog.innerHTML=modalHeader(meal.selected?.name || 'Comida')+
     `<div class="dialog-body quick-meal"><button class="wide" data-action="correct-meal">Corregir comida</button>${repeatMealActions(meal, true)}</div>`;
   bindRepeat(meal);
   dialog.querySelector('.repeat-control').hidden=!meal.selected;
   showModal();
   if (touch) menuFeedback();
  }
  let press;
  function cancelPress(){
   clearTimeout(press?.timer);
   press=null;
  }
  listen(root, 'pointerdown', event=>{
   cancelPress();
   const row=event.target.closest('[data-meal]');
   if(!row || !event.isPrimary || event.button!==0)return;
   press={x:event.clientX,y:event.clientY,id:event.pointerId,timer:setTimeout(()=>{
     cancelPress();
     quickActions(row, event.pointerType === 'touch');
   },350)};
  });
  listen(window, 'pointermove',event=>{
   if(press && press.id===event.pointerId && Math.hypot(event.clientX-press.x,event.clientY-press.y)>9)cancelPress();
  });
  for(const type of ['pointerup','pointercancel']) listen(window, type,cancelPress,true);
  listen(scroll, 'scroll', cancelPress);
  listen(window, 'blur', cancelPress);
  listen(root, 'contextmenu',event=>{
   const row=event.target.closest('[data-meal]');
   if(!row)return;
   event.preventDefault();
   cancelPress();
   quickActions(row, event.pointerType === 'touch');
  });
  listen(document, 'click', async (e) => {
    const button = e.target.closest('button');
    if (!button || button.disabled) return;
    try {
      if (button.dataset.historyDate) return await switchView('day', button.dataset.historyDate);
      if (button.dataset.meal) {
        if(dialog.open)return;
        if (audioBusy) return toast('Esperá a que termine la transcripción.');
        if (analysisBusy && activeMeal?.id !== button.dataset.meal)
          return toast('Esperá a que termine el análisis actual.');
        activeMeal = meals.find((m) => m.id === button.dataset.meal);
        openMeal();
        return;
      }
      if (button.dataset.analysis) {
        button.disabled = true;
        try {
          const { meal } = await api(`/api/meals/${activeMeal.id}/selection`, {
            method: 'PUT',
            body: { analysisId: button.dataset.analysis, optionIndex: Number(button.dataset.option) }
          });
          updateMeal(meal);
          activeMeal = meal;
          closeModal();
          render();
          toast('Comida guardada');
        } finally {
          button.disabled = false;
        }
        return;
      }
      switch (button.dataset.action) {
        case 'toggle-calories': {
          const key='foodtrack:calorie-mode:'+user.id;
          const next=!availableMode();
          calorieModes.set(key,next);
          try {localStorage.setItem(key,next?'available':'consumed');} catch {}
          renderDay();
          root.querySelector('.budget-day').focus({preventScroll:true});
          break;
        }
        case 'correct-meal':
          openMeal();
          dialog.querySelector('#reevaluate').scrollIntoView({block:'center'});
          dialog.querySelector('#reevaluate [data-action=write-food]').focus({preventScroll:true});
          break;
        case 'settings-section': selectSettingsSection(button.dataset.settingsSection, true); break;
        case 'profile-settings': settingsSection = 'persona'; await switchView('settings'); break;
        case 'activity-connect': {
          const { connected, result } = mobileActivity.state();
          if (connected && result?.status !== 'access-needed') mobileActivity.refresh();
          else mobileActivity.connect();
          break;
        }
        case 'activity-refresh': mobileActivity.refresh(); break;
        case 'activity-disconnect': mobileActivity.disconnect(); break;
        case 'change-password': openPasswordChange(); break;
        case 'auth-switch':
          authMode = authMode === 'login' ? 'register' : 'login';
          render();
          break;
        case 'describe-workout':
          openWorkoutDescription();
          break;
        case 'history':
        case 'settings':
        case 'chat':
        case 'statistics':
        case 'workouts':
        case 'day': {
          const next = button.dataset.action;
          if (next === view && ['workouts','day'].includes(view)) await changeDay(localDate());
          else if (next !== view || historyError) await switchView(next);
          break;
        }
        case 'prev':
        case 'next':
          await changeSelectedDay(button.dataset.action === 'prev' ? -1 : 1);
          break;
        case 'retry-day':
          await changeDay(currentDate, true);
          break;
        case 'describe':
          openDescription();
          break;
        case 'repeat-meal': {
          if (!activeMeal?.selected) {
            toast('Elegí una opción antes de repetir la comida.');
            break;
          }
          const picker = dialog.querySelector('#repeat-date');
          try {
            if (typeof picker.showPicker === 'function') picker.showPicker();
            else {
              picker.focus({ preventScroll: true });
              picker.click();
            }
          } catch {
            picker.focus({ preventScroll: true });
            picker.click();
          }
          break;
        }
        case 'start-periodic-meal':
        case 'stop-periodic-meal': {
          const meal = activeMeal,
            identity = user?.id;
          if (!meal?.selected) break;
          const start = button.dataset.action === 'start-periodic-meal';
          if (
            !confirm(
              start
                ? '¿Querés registrar esta comida todos los días desde hoy?'
                : '¿Querés dejar de repetir esta comida? Las comidas ya registradas se conservan.'
            )
          )
            break;
          button.disabled = true;
          try {
            await api(`/api/meals/${meal.id}/periodic`, { method: start ? 'POST' : 'DELETE' });
            if (user?.id !== identity) break;
            if (activeMeal?.id === meal.id && dialog.open) closeModal();
            toast(start ? 'La comida se repetirá desde hoy' : 'La comida dejó de repetirse');
            if (view === 'day') await loadDay();
          } finally {
            button.disabled = false;
          }
          break;
        }
        case 'photo':
          document.querySelector('#photo-input').click();
          break;
        case 'upload-photo':
          if (analysisBusy || audioBusy || uploading) break;
          dialog.querySelector('#upload-photo-input')?.click();
          break;
        case 'record-audio':
          await voice.record();
          break;
        case 'write-food':
          voice.write();
          break;
        case 'input-options':
          voice.choose();
          break;
        case 'close':
          closeModal();
          break;
        case 'logout': {
          button.disabled = true;
          try {
            await api('/api/logout', { method: 'POST' });
            history.replaceState(null, '', location.pathname + location.search);
            user = null;
            meals = [];
            week = null;

            dayRequest++;
            navigationRequest++;
            closeModal();
            render();
          } finally {
            button.disabled = false;
          }
          break;
        }
        case 'delete-meal': {
          if (!confirm('¿Eliminar esta comida y su foto?')) return;
          button.disabled = true;
          try {
            await api(`/api/meals/${activeMeal.id}`, { method: 'DELETE' });
            if (week) week.total -= activeMeal.selected?.calories || 0;
            meals = meals.filter((m) => m.id !== activeMeal.id);
            closeModal();
            activeMeal = null;
            render();
            toast('Comida eliminada');
          } finally {
            button.disabled = false;
          }
          break;
        }
      }
    } catch (e) {
      toast(e.message, true);
    }
  });
  async function initialize() {
    if (location.hash.startsWith('#/invitacion/')) {
      return acceptInvitation(root, requestApi, location.hash.slice('#/invitacion/'.length));
    }
    if (location.hash.startsWith('#/activar/')) {
      return activateEmail(root, requestApi, location.hash.slice('#/activar/'.length));
    }
    try {
      const data = await api('/api/me');
      user = data.user;
      currentDate = data.today;
      await restoreRoute();
    } catch (error) {
      render();
      // A missing or expired session is the normal path to the login screen.
      if (error.status !== 401) toast(error.message, true);
    }
  }

  listen(dialog, 'close', () => {
    if (!dialog.open) voice.cancel();
  });

  let backdropPress = false;
  function outsideDialog(event) {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }
  listen(dialog, 'pointerdown', (event) => {
    backdropPress = outsideDialog(event);
  });
  listen(dialog, 'click', (event) => {
    if (backdropPress && outsideDialog(event)) closeModal();
    backdropPress = false;
  });

  const motion = dayMotion(root, signal, {
    enabled: () => ['day', 'workouts'].includes(view) && !!user?.profile && !dialog.open && !pendingDate && !loadingDay,
    preview(direction) {
      const date = shiftDate(currentDate, direction);
      const data = sectionCache.peek(dailyUrl(date));
      if (!data) return '';
      return view === 'workouts' ? workoutRows(data.workouts) : menu.mealRows(data.meals);
    },
    navigate: changeSelectedDay
  });

  for (const type of ['selectstart', 'contextmenu']) {
    listen(dialog, type, event => {
      if (dialog.querySelector('.quick-meal')) event.preventDefault();
    });
  }

  initialize();
}

mount(new AbortController().signal);
