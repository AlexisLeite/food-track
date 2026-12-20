import { collectEmail, recover } from '../recovery.js';
import * as menu from './diario.js';
import { REQUEST_ERROR_MESSAGE } from '../errors.js';
import { pollExtraction } from '../extractions.js';
import { dateSelectorMarkup } from './daily-view.js';
import { createMobileActivity } from '../mobile-activity.js';
import { createOutbox, processFoodSubmission } from '../outbox.js';
import { animateProgress, calorieProgressMarkup } from './calorie-progress.js';
import '../dock-offset.js';
import { bindDaySwipe } from '../swipe.js';
import { readApiResponse } from '../api-response.js';
import { processingMarkup } from './processing.js';
import { getMacroPlan, hasMacros, summarizeMeals } from '../nutrition.js';
import { createVoiceInput } from './voice.js';
import { createUserCache, isCancelledError } from '../cache.js';

export function mount(signal, services, saved) {
  function listen(target, type, handler, options = {}) {
    target.addEventListener(type, handler, {
      ...(options === true ? { capture: true } : options), signal
    });
  }
  function applyTheme(theme = 'dark') {
    document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
    document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#ffffff' : '#161616';
  }
  services.notify = toast;
  const outbox = services.outbox ??= createOutbox({ notify: (...args) => services.notify(...args) });
  const root = document.querySelector('#app');
  const dock = document.querySelector('#app-dock');
  services.activity = renderActivity;
  const mobileActivity = services.mobileActivity ??= createMobileActivity(window, state => services.activity(state));
  function syncDock() {
    outbox.setUser(user?.id || null);
    outbox.mount(root);
    const navigation = root.querySelector('.bottom-nav');
    const dateSelector = root.querySelector('.date-nav');
    dock.replaceChildren(...[dateSelector, navigation].filter(Boolean));
    dock.hidden = !navigation;
  }
  const dialog = document.querySelector('#meal-dialog');
  const notice = document.querySelector('#notice');
  const sectionCache = services.cache ??= createUserCache();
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
  function preloadNeighbors() {
    if (!user || loadingDay || dayError || !currentDate) return;
    for (const offset of [-1, 1]) {
      const url = `/api/day?date=${shiftDate(currentDate, offset)}`;
      if (isFresh(url) && sectionCache.peek(url)) continue;
      // QueryClient shares the pending request if the user navigates immediately.
      void api(url, { priority: 'low' }).catch(() => {
        // A failed preload is retried on navigation without interrupting this day.
      });
    }
  }
  async function api(url, options = {}) {
    const method = options.method || 'GET';
    const cached = method === 'GET' && user && url.startsWith('/api/day?');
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
      applyTheme(data.user.theme);
      resetDays();
      sectionCache.setUser(data.user.id);
      sectionCache.setProfile(data.user.profile);
    }
    if (method !== 'GET' && (url.startsWith('/api/meals') || url.startsWith('/api/workouts'))) {
      resetDays();
      sectionCache.invalidate('day');
      sectionCache.invalidate('history');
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
    root.querySelectorAll('.view-snapshot').forEach((node) => node.remove());
    root.classList.remove('transitioning');
    const source = root.querySelector(selector);
    if (!source) return null;
    const snapshot = source.cloneNode(true);
    snapshot.removeAttribute('id');
    const selects = snapshot.querySelectorAll('select');
    source.querySelectorAll('select').forEach((select, i) => {
      selects[i].selectedIndex = select.selectedIndex;
    });
    if (source.classList.contains('assistant-view'))
      snapshot.style.height = `${source.getBoundingClientRect().height}px`;
    snapshot.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    snapshot.querySelectorAll('button,input,select,textarea').forEach((node) => {
      node.disabled = true;
      node.tabIndex = -1;
    });
    snapshot.setAttribute('aria-hidden', 'true');
    snapshot.inert = true;
    return snapshot;
  }
  function animatePanel(snapshot, direction, selector = '.view-panel') {
    const panel = root.querySelector(selector);
    if (!snapshot || !panel?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches)
      return Promise.resolve();
    snapshot.classList.add('view-snapshot');
    const rect = panel.getBoundingClientRect(),
      origin = root.getBoundingClientRect();
    snapshot.style.margin = '0';
    snapshot.style.top = `${rect.top - origin.top + root.scrollTop}px`;
    snapshot.style.left = `${rect.left - origin.left + root.scrollLeft}px`;
    snapshot.style.width = `${rect.width}px`;
    root.append(snapshot);
    root.classList.add('transitioning');
    const options = { duration: 260, easing: 'cubic-bezier(.22,.61,.36,1)' };
    const outgoing = snapshot.animate(
      [
        { transform: 'translateX(0)', opacity: 1 },
        { transform: `translateX(${-direction * 100}%)`, opacity: 0 }
      ],
      options
    );
    const incoming = panel.animate(
      [
        { transform: `translateX(${direction * 100}%)`, opacity: 0 },
        { transform: 'translateX(0)', opacity: 1 }
      ],
      options
    );
    transitionAnimations = [outgoing, incoming];
    return Promise.allSettled(transitionAnimations.map((a) => a.finished)).then(() => {
      snapshot.remove();
      if (transitionAnimations[0] === outgoing) {
        transitionAnimations = [];
        root.classList.remove('transitioning');
      }
    });
  }
  function syncRoute(replace = false) {
    let path = view;
    if (currentDate !== localDate()) path += '/' + currentDate;
    const hash = '#/' + path;
    if (location.hash === hash) return;
    if (replace) history.replaceState(null, '', hash);
    else history.pushState(null, '', hash);
  }

  function restoreRoute() {
    if (user?.needsEmail) return render();
    if (!user) return;
    ++navigationRequest;
    pendingDate = null;
    const match = location.hash.match(/^#\/day\/(\d{4}-\d{2}-\d{2})$/);
    const date = match?.[1];
    currentDate =
      date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
        ? date
        : localDate();
    syncRoute(true);
    return loadDay();
  }
  listen(window, 'popstate', () => {
    if (dialog.open) void closeModal();
    void restoreRoute();
  });

  function readCounters() {
    return new Map([...root.querySelectorAll('[data-counter]')].map(el=>[el.dataset.counter,Number(el.dataset.value)]));
  }

  async function changeDay(date, force = false) {
    if (!date || (!force && date === (pendingDate || currentDate))) return;
    const request = ++navigationRequest;
    ++dayRequest;
    pendingDate = date;
    const identity = user?.id;
    root.setAttribute('aria-busy','true');
    try {
      const url = `/api/day?date=${date}`;
      const cached = !force && sectionCache.peek(url);
      const data = cached || await api(url);
      if (request !== navigationRequest || user?.id !== identity) return;
      const previous = currentDate;
      const snapshot = snapshotPanel('.meals');
      const counters = readCounters();
      currentDate = date;
      meals = data.meals;
      week = data.week || null;
      loadingDay = false;
      dayError = '';
      render();
      syncRoute();
      if (date !== previous) {
        menu.animateCounters(root,counters);
        void animatePanel(snapshot,date>previous ? 1 : -1,'.meals');
      }
      if (cached) {
        const revision = dayRevision;
        void api(url).then(fresh => {
          if (request !== navigationRequest || revision !== dayRevision || user?.id !== identity ||
              signal.aborted || JSON.stringify(fresh) === JSON.stringify(cached)) return;
          meals = fresh.meals;
          week = fresh.week || null;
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
      document.querySelector('#day-date').value = currentDate;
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
    if (!user) return renderAuth();
    if (user.needsEmail) {
      syncDock();
      return collectEmail(root, api, async () => {
        user = (await api('/api/me')).user;
        return restoreRoute();
      });
    }
    renderDay();
  }
  function renderAuth() {
    root.innerHTML = `<section class="auth"><h1><span class="sprout" aria-hidden="true"></span>Comida</h1><p class="environment">Prototipo · Los cambios se guardan en dcomida.</p><form id="auth-form" class="stack"><h2>${authMode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}</h2><div><label for="username">Usuario</label><input id="username" name="username" autocomplete="username" required minlength="3" maxlength="32" pattern="[a-zA-Z0-9_.-]+" autocapitalize="none" spellcheck="false"></div><div><label for="password">Contraseña</label><input id="password" name="password" type="password" autocomplete="${authMode === 'login' ? 'current-password' : 'new-password'}" required minlength="${authMode === 'register' ? 10 : 1}" maxlength="128">${authMode === 'register' ? '<small>Al menos 10 caracteres.</small>' : ''}</div><p class="error" id="auth-error" role="alert" hidden></p><button class="primary" type="submit">${authMode === 'login' ? 'Entrar' : 'Crear cuenta'}</button></form><div class="auth-switch"><button class="text" data-action="auth-switch">${authMode === 'login' ? 'Crear una cuenta' : 'Ya tengo una cuenta'}</button></div></section>`;
    syncDock();
    if (authMode === 'login') {
      const form = root.querySelector('#auth-form');
      form.insertAdjacentHTML('beforeend', '<button type="button" class="text" id="forgot">¿Olvidaste tu contraseña?</button>');
      form.querySelector('#forgot').onclick = () => recover(root, api, renderAuth);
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
      const metric = (value) => {
        if (value != null) return fmt(Math.round(value));
        return loading ? '…' : 'Sin datos';
      };
      const updated = result?.status === 'ready' && result.readAt;
      replaceActivityContent(
        summary,
        connected
          ? `
        <div class="activity-summary-head">
          <h2>Actividad de hoy</h2>
          <button type="button" class="text" data-action="activity-refresh" ${busy}>Actualizar</button>
        </div>
        <dl class="activity-metrics">
          <div><dt>Pasos</dt><dd>${metric(result?.steps)}</dd></div>
          <div><dt>Calorías activas</dt><dd>${metric(result?.activeKcal)}${result?.activeKcal == null ? '' : ' <span>kcal</span>'}</dd></div>
        </dl>
        ${issue ? `<p class="hint">${esc(issue)}</p>` : ''}
        ${updated ? `<small>Última lectura <time datetime="${esc(updated)}">${activityReadTime.format(new Date(updated))}</time></small>` : ''}`
          : ''
      );
    }
  }
  const calorieModes = new Map();
  function availableMode(){
   const key = 'foodtrack:calorie-mode:'+user.id;
   if(!calorieModes.has(key)){
     try {calorieModes.set(key,localStorage.getItem(key)==='available');} catch {}
   }
   return calorieModes.get(key)??false;
  }
  let renderedDay = false;
  function renderDay() {
    const previousMeter = renderedDay ? root.querySelector('.calorie-meter') : null;
    renderedDay = true;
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
  async function loadDay() {
    const request = ++dayRequest;
    const cached = sectionCache.peek(`/api/day?date=${currentDate}`);
    loadingDay = !cached;
    dayError = '';
    meals = cached?.meals || [];
    week = cached?.week || null;
    if (user) render();
    try {
      const data = await api(`/api/day?date=${currentDate}`);
      if (request === dayRequest) {
        meals = data.meals;
        week = data.week || null;
      }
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
  function openDescription() {
    if (analysisBusy || audioBusy || uploading) return toast('Esperá a que termine el análisis actual.');
    const date = currentDate;
    dialog.innerHTML = `${modalHeader('Describir comida')}<div class="dialog-body"><form id="description-form">${voice.button({ photo: true, search: true })}<input type="file" id="upload-photo-input" accept="image/*" hidden></form>
      <section class="meal-search" aria-label="Buscar comidas" hidden>
        <button type="button" class="text" data-search-back>Volver</button>
        <label for="meal-search-query">Buscar comidas registradas</label>
        <input type="search" id="meal-search-query" maxlength="100" placeholder="Nombre o descripción" autocomplete="off">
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
    let timer,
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
      results.replaceChildren();
      status.textContent = 'Buscando…';
      timer = setTimeout(load, 200);
    }
    toggle.onclick = () => {
      if (audioBusy || uploading || analysisBusy) return;
      form.hidden = true;
      panel.hidden = false;
      input.focus();
      schedule();
    };
    back.onclick = () => {
      clearTimeout(timer);
      search?.abort();
      panel.hidden = true;
      form.hidden = false;
      toggle.focus();
    };
    input.oninput = schedule;
    cancel.onclick = () => {
      const index = matches.indexOf(selection);
      clearSelection();
      results.querySelector(`[data-search-result="${index}"]`)?.focus();
    };
    results.onclick = async (event) => {
      const button = event.target.closest('[data-search-result]');
      if (!button || busy) return;
      const meal = matches[Number(button.dataset.searchResult)];
      if (meal.canRepeat) {
        selection = meal;
        label.textContent = `¿Registrar ${meal.name} el ${dateLabel(date)}?`;
        confirmation.hidden = false;
        results.hidden = true;
        repeat.focus();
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
  function openMeal() {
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
        ? `<details class="history"><summary>Opciones anteriores</summary>${m.analyses
            .slice(1)
            .map(
              (a) =>
                `<p class="hint">${esc(a.instructions || 'Análisis inicial')}</p>${optionMarkup(a, m.selected)}`
            )
            .join('')}</details>`
        : ''
    }<form id="reevaluate" class="reevaluate"><p class="description">${latest ? '¿Querés ajustar el análisis?' : 'Detalles de la comida (opcional)'}</p>${voice.button()}</form>${m.selected ? '' : repeatMealActions(m)}</div>`;
    showModal();
    voice.bind(
      document.querySelector('#reevaluate'),
      (text, source) => submitFood({ kind: 'reevaluate', mealId: m.id, date: m.date, text, source }),
      (blob) => submitFood({ kind: 'reevaluate', mealId: m.id, date: m.date, blob, source: 'audio' })
    );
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
  function quickActions(row){
   if (!row.isConnected || dialog.open || audioBusy || analysisBusy || pendingDate) return;
   const meal=meals.find(item=>item.id===row.dataset.meal);
   if (!meal) return;
   activeMeal=meal;
   dialog.innerHTML=modalHeader(meal.selected?.name || 'Comida')+
     `<div class="dialog-body quick-meal"><button class="wide" data-action="correct-meal">Corregir comida</button>${repeatMealActions(meal, true)}</div>`;
   bindRepeat(meal);
   dialog.querySelector('.repeat-control').hidden=!meal.selected;
   showModal();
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
     quickActions(row);
   },350)};
  });
  listen(window, 'pointermove',event=>{
   if(press && press.id===event.pointerId && Math.hypot(event.clientX-press.x,event.clientY-press.y)>9)cancelPress();
  });
  for(const type of ['pointerup','pointercancel','blur','scroll']) listen(window, type,cancelPress,true);
  listen(root, 'contextmenu',event=>{
   const row=event.target.closest('[data-meal]');
   if(!row)return;
   event.preventDefault();
   cancelPress();
   quickActions(row);
  });
  listen(document, 'click', async (e) => {
    const button = e.target.closest('button');
    if (!button || button.disabled) return;
    try {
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
        case 'activity-refresh':
          mobileActivity.refresh();
          break;
        case 'auth-switch':
          authMode = authMode === 'login' ? 'register' : 'login';
          render();
          break;
        case 'day':
          await changeDay(localDate());
          break;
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

  bindDaySwipe({ addEventListener: (...args) => listen(root, ...args) }, {
    isEnabled: () => ['day', 'workouts'].includes(view) && !!user?.profile && !dialog.open,
    onSwipe: (direction) => {
      changeSelectedDay(direction).catch((error) => toast(error.message, true));
    }
  });

  for (const type of ['selectstart', 'contextmenu']) {
    listen(dialog, type, event => {
      if (dialog.querySelector('.quick-meal')) event.preventDefault();
    });
  }

  const scroll = document.querySelector('#app-scroll');
  if (saved) {
    ({ user, meals, currentDate, activeMeal, week, dayError, authMode } = saved);
    render();
    if (saved.modal === 'quick') {
      const row = [...root.querySelectorAll('[data-meal]')].find(el => el.dataset.meal === activeMeal.id);
      if (row) quickActions(row);
    }
    if (saved.modal === 'edit') openMeal();
    if (saved.modal === 'describe') openDescription();
    if (saved.search != null) {
      dialog.querySelector('#meal-search-query').value = saved.search;
      dialog.querySelector('[data-action="search-meals"]').click();
    }
    if (saved.draft != null) {
      voice.write();
      const field = dialog.querySelector('textarea');
      field.value = saved.draft;
      field.setSelectionRange(saved.start, saved.end);
    }
    scroll.scrollTop = saved.scroll;
    dialog.scrollTop = saved.dialogScroll;
  } else {
    initialize();
  }

  return {
    snapshot() {
      if (requests || audioBusy || analysisBusy || uploading || pendingDate || press ||
          loadingDay || transitionAnimations.length || modalMotion?.playState === 'running' ||
          root.querySelector('#password')?.value || root.querySelector('#username')?.value) return null;
      let modal;
      if (dialog.open) {
        if (dialog.querySelector('.repeat-confirmation:not([hidden])')) return null;
        if (dialog.querySelector('.quick-meal')) modal = 'quick';
        else if (dialog.querySelector('#reevaluate')) modal = 'edit';
        else if (dialog.querySelector('#description-form')) modal = 'describe';
        else return null;
      }
      const field = modal && dialog.querySelector('[data-text-editor]:not([hidden]) textarea');
      const search = modal && dialog.querySelector('.meal-search:not([hidden]) input');
      return { user, meals, currentDate, activeMeal, week, dayError, authMode, modal,
        scroll: scroll.scrollTop, dialogScroll: dialog.scrollTop, search: search?.value,
        draft: field?.value, start: field?.selectionStart, end: field?.selectionEnd };
    },
    dispose() {
      cancelPress();
      voice.cancel({ restore: false });
      clearTimeout(noticeTimer);
      if (notice.hidePopover && notice.matches(':popover-open')) notice.hidePopover();
      notice.hidden = true;
      if (dialog.open) dialog.close();
    }
  };
}
