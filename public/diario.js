import { calorieBudgetClass } from './calorie-progress.js';
const icon = (id) => `<svg class="symbol" aria-hidden="true"><use href="./icons.svg#${id}"/></svg>`;
export const fmt = (n) => (Number.isFinite(n) ? n.toLocaleString('es-UY', { maximumFractionDigits: 1 }) : '—');
export const escape = (text) =>
  String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export function navigation(sections, active = 'day', configured = true) {
  const icons = {
    day: '<path d="M5 3v6a3 3 0 0 0 6 0V3M8 3v18M18 3c-2 3-3 6-3 9h5M20 3v18"/>',
    workouts: '<path d="M6 4v16M3 8v8M18 4v16M21 8v8M6 12h12"/>',
    statistics: '<path d="M4 20V10M10 20V4M16 20v-7M22 20V7"/>',
    history: '<path d="M4 3v17h17M8 14l4-5 4 3 5-7"/>',
    chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
    settings:
      '<path d="M4 7h7M15 7h5M4 17h2M10 17h10"/><circle cx="13" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'
  };
  return `<nav class="bottom-nav" aria-label="Secciones" data-sections="${sections.length}">${sections.map(([section, label]) => `<button type="button" class="bottom-nav-button" data-action="${section}" aria-label="${label}" title="${label}" ${section === active ? 'aria-current="page"' : ''} ${!configured && section !== 'settings' ? 'disabled' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[section]}</svg></button>`).join('')}</nav>`;
}

export function number(key,value,placeholder='') {
  return placeholder || !Number.isFinite(value) ? placeholder || '—' :
    `<span data-counter="${key}" data-value="${value}">${fmt(value)}</span>`;
}

function budget(period, consumed, target, maintenance, placeholder = '', available = false) {
  const daily = period === 'day';
  const exceeded = consumed > target && Number.isFinite(maintenance);
  const status = placeholder ? '' : calorieBudgetClass(consumed, target, maintenance);
  const remaining = available && Number.isFinite(target);
  const amount = remaining ? target - consumed : consumed;
  const tag = daily ? 'button' : 'div';
  const toggle = daily ? `type="button" data-action="toggle-calories" aria-pressed="${remaining}" title="${remaining?'Ver consumidas':'Ver disponibles'}" ${placeholder || !Number.isFinite(target)?'disabled':''}` : '';
  return `<${tag} ${toggle} class="budget-${period} ${status}">
  <span class="sr-only">${daily ? 'Día' : 'Semana de domingo a sábado'} · ${remaining?'Saldo':'Consumo'} </span><b>${number(period,amount,placeholder)}</b>
  ${exceeded ? `<span> / <span class="sr-only">mantenimiento </span>${number(period+'-maintenance',maintenance)}</span>` : ''}
  <span> / <span class="sr-only">objetivo </span>${exceeded ? `<s>${number(period+'-target',target)}</s>` : number(period+'-target',target)}</span> <span class="unit">kcal${remaining?' disponibles':''}</span>
 </${tag}>`;
}

export function animateCounters(root, previous) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const changes = [];
  for (const el of root.querySelectorAll('[data-counter]')) {
    const start = previous.get(el.dataset.counter);
    const end = Number(el.dataset.value);
    if (Number.isFinite(start) && start !== end) changes.push({ el, start, end });
  }
  if (!changes.length) return;
  const from = performance.now();
  let lastStep = -1;
  function frame(now) {
    if (!changes[0].el.isConnected) return;
    const step = Math.min(3, Math.max(0, Math.floor((now - from) / 50)));
    if (step === lastStep) return requestAnimationFrame(frame);
    lastStep = step;
    const t = step / 3;
    for (const {el,start,end} of changes) {
      const value = end + (start-end)*(1-t)**3;
      el.textContent = fmt(t===1 ? end : Number.isInteger(start) && Number.isInteger(end) ? Math.round(value) : value);
    }
    if (t<1) requestAnimationFrame(frame);
  }
  frame(from);
}

function macros(totals, plan, placeholder) {
  const missing = totals.missingMacros && !totals.knownMeals;
  return `<dl class="nutrients" aria-label="Macronutrientes diarios">${[
    ['protein', 'Proteínas'],
    ['fat', 'Grasas'],
    ['carbs', 'Carbohidratos']
  ]
    .map(
      ([key, label]) => `
  <div><dt>${label}</dt><dd><b>${number(key,totals[key],placeholder || (missing ? '—' : ''))}</b> <span>/ ${number(key+'-target',plan[key])} g</span></dd></div>`
    )
    .join('')}</dl>
  ${totals.missingMacros ? '<p class="macro-note">Hay comidas con macros pendientes.</p>' : ''}`;
}

// Portions are free text. Prefer an explicit total over ingredient weights.
export function portionWeight(portion = '') {
  const text = String(portion).trim().toLowerCase();
  const weights = [...text.matchAll(/(?<![\d.,/–-])(\d+(?:[.,]\d+)?)\s*(?:gramos?|grs?|g)\b/g)];
  for (const match of weights) {
    const before = text.slice(0, match.index).trim();
    const after = text.slice(match.index + match[0].length).trim();
    const total = /^(?:en total|totales?)\b/.test(after) || /(?:peso total|en total|total)\s*:?\s*$/.test(before);
    const leading = /^(?:aprox(?:imadamente)?\.?|≈|~|unos)?$/.test(before);
    const single = weights.length === 1 && /(?:^|[,;(])\s*(?:aprox(?:imadamente)?\.?)?$/.test(before);
    if (!total && (!(leading || single) || /^(?:de\b|cada\b|por\b|[+\/–-]|x\s*\d)/.test(after))) continue;
    const grams = Number(match[1].replace(/\.(?=\d{3}$)/,'').replace(',', '.'));
    if (grams > 0) return '≈ ' + fmt(grams) + ' g';
  }
  return '';
}

function record(m) {
  const item = m.selected;
  const weight = portionWeight(item?.portion);
  return `<button class="food-row" data-meal="${escape(m.id)}">
  ${m.photoUrl ? `<img src="${escape(m.photoUrl)}" alt="" loading="lazy">` : `<span class="food-mark">${icon('utensils')}</span>`}
  <span>${escape(item?.name || 'Elegir comida')}${weight ? `<small class="portion-weight">${weight}</small>` : ''}</span>
  <strong>${item ? fmt(item.calories) + ' <small>kcal</small>' : 'Pendiente'}</strong></button>`;
}
export function mealRows(meals) {
  return meals.map(record).join('') || '<p class="empty">Todavía no registraste comidas.</p>';
}

export function diary({
  totals,
  plan,
  target,
  maintenance,
  week,
  meals,
  loading,
  error,
  uploading,
  photoFormats,
  progress,
  exerciseSummary, available = false
}) {
  const placeholder = loading ? '…' : error ? '—' : '';
  const disabled = uploading ? 'disabled' : '';
  return `<div class="day-panel journal">
  <div class="calories energy" aria-live="polite">
   ${budget('day', totals.calories, target, maintenance, placeholder, available)}
   ${budget('week', week?.total, week?.target, week?.maintenance)}
   ${progress}
   ${exerciseSummary ? `<small>${exerciseSummary}</small>` : ''}
  </div>
  ${plan ? macros(totals, plan, placeholder) : '<p class="hint">Sin objetivo para esta fecha.</p>'}
  <button class="primary wide capture" data-action="photo" ${disabled}>${icon('camera')}${uploading ? 'Guardando foto…' : 'Tomar foto'}</button>
  <button class="wide describe-button" data-action="describe" ${disabled}>Describir comida</button>
  <input type="file" id="photo-input" accept="${photoFormats}" capture="environment" hidden>
  <div class="meal-window"><div class="meals">${loading ? '<p role="status">Cargando…</p>' : error ? `<p class="error">${escape(error)}</p><button data-action="retry-day">Reintentar</button>` : mealRows(meals)}</div></div>
 </div>`;
}
