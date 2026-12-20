const $ = (selector) => document.querySelector(selector);
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`;
const esc = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const format = (value) => value.toLocaleString('es-UY', { maximumFractionDigits: 1 });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Montevideo' }).format(new Date());
function shift(key, offset) {
  const date = new Date(key + 'T12:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
const dateLabel = (key, options) => new Date(key + 'T12:00Z').toLocaleDateString('es-UY', options);
const pages = {
  diario: ['Diario', 'book-open'],
  actividad: ['Actividad', 'dumbbell'],
  progreso: ['Progreso', 'chart-no-axes-column'],
  perfil: ['Perfil', 'user-round']
};
const nutrients = [
  ['protein', 'Proteínas'],
  ['carbs', 'Carbohidratos'],
  ['fat', 'Grasas']
];
const samples = [
  ['Tostadas con palta y huevo', 'tostada', 386, 19, 37, 18, '08:15'],
  ['Bowl de pollo y vegetales', 'bowl', 562, 46, 63, 14, '12:45'],
  ['Yogur con frutas y granola', 'yogur', 298, 17, 35, 10, '16:30'],
  ['Salmón a la plancha', 'salmon', 408, 41, 7, 24, '20:15'],
  ['Panqueques con banana', 'panqueques', 340, 14, 53, 8, '09:30'],
  ['Ensalada de estación', 'ensalada', 222, 7, 26, 10, '19:45']
].map(([name, photo, kcal, protein, carbs, fat, time]) => ({
  name,
  photo: photo + '.jpg',
  kcal,
  protein,
  carbs,
  fat,
  time
}));
function initial() {
  const days = {};
  for (let i = 0; i < 7; i++) {
    const meals = [samples[i % 2 ? 4 : 0], samples[1], samples[2]];
    if (i) meals.push(samples[i % 3 ? 3 : 5]);
    if (i === 2 || i === 5) meals.push({ ...samples[4], time: '17:45' });
    days[shift(today(), -i)] = {
      meals,
      exercise: i % 2 ? [] : [{ name: 'Entrenamiento de fuerza', minutes: 45, kcal: 260, time: '18:00' }]
    };
  }
  return { days, goals: { kcal: 2000, protein: 120, carbs: 245, fat: 60 } };
}
let state;
let snapshot;
const photos = new Map();
const goalsForDay = () => state.customGoals ?? data(date).goals ?? state.goals;
let date = today();
let page;
let noticeTimer;
let undo;
const dialog = $('dialog');
const data = (key) => state.days[key] ?? { meals: [], exercise: [] };
const sum = (list, field = 'kcal') => list.reduce((total, item) => total + (item[field] ?? 0), 0);

function notify(text, previous) {
  clearTimeout(noticeTimer);
  undo = previous;
  $('#notice').innerHTML = text + (undo ? `<button data-do="undo">${icon('undo-2')}Deshacer</button>` : '');
  $('#notice').hidden = false;
  noticeTimer = setTimeout(() => {
    $('#notice').hidden = true;
    undo = null;
  }, 6500);
}
function change(message, mutate) {
  const before = structuredClone(state);
  mutate();
  dialog.close();
  render();
  notify(message, before);
}
function dateControl() {
  const shortDate = dateLabel(date, { day: 'numeric', month: 'short' });
  const day =
    date === today() ? 'Hoy' : date === shift(today(), -1) ? 'Ayer' : dateLabel(date, { weekday: 'short' });
  return `<div class="date">
    <button aria-label="Día anterior" data-do="previous">${icon('chevron-left')}</button>
    <label>${icon('calendar-days')}<span>${day}, ${shortDate}</span><input type="date" aria-label="Elegir fecha" value="${date}" max="${today()}"></label>
    <button aria-label="Día siguiente" data-do="next" ${date >= today() ? 'disabled' : ''}>${icon('chevron-right')}</button>
  </div>`;
}
function balance() {
  const { meals } = data(date);
  const calories = sum(meals);
  const goal = goalsForDay().kcal;
  const left = goal - calories;
  return `<section class="balance">
    <div class="balance-head"><h2>Balance del día</h2><button aria-label="Cómo se calcula el balance" data-do="balance">${icon('circle-help')}</button></div>
    <div class="summary">
      <div class="meter">
        <svg viewBox="0 0 220 220" aria-hidden="true">
          <circle cx="110" cy="110" r="99" stroke="#ffffff26"/>
          <circle cx="110" cy="110" r="99" stroke="${left < 0 ? '#ffbc91' : '#cbf484'}" pathLength="100" stroke-dasharray="${Math.min(100, (100 * calories) / goal)} 100"/>
        </svg>
        <div>${icon('flame')}<strong>${format(Math.abs(left))}</strong><span>kcal ${left < 0 ? 'por encima' : 'disponibles'}</span></div>
      </div>
      <div class="totals"><div>Consumidas<strong>${format(calories)} <small>kcal</small></strong></div><div>Objetivo<strong>${format(goal)} <small>kcal</small></strong></div></div>
    </div>
    <div class="macros">${nutrients
      .map(([key, label]) => {
        const value = sum(meals, key);
        return `<div><div class="pair"><span>${label}</span><span><b>${format(value)}</b> / ${format(goalsForDay()[key])} g</span></div>
        <progress class="${key}" max="${goalsForDay()[key]}" value="${value}" aria-label="${label}"></progress></div>`;
      })
      .join('')}</div>
  </section>`;
}
function thumbnail(item) {
  if (!item.photo) return `<span class="thumb">${icon(item.minutes ? 'dumbbell' : 'utensils')}</span>`;
  if (item.photo.startsWith('data:image/jpeg;base64,') && !photos.has(item.photo)) {
    const bytes = Uint8Array.from(atob(item.photo.split(',')[1]), (c) => c.charCodeAt(0));
    photos.set(item.photo, URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })));
  }
  return `<img src="${esc(photos.get(item.photo) ?? item.photo)}"  alt="" class="thumb">`;
}
function row(item, index, kind) {
  const time = item.time;
  const label = item.minutes
    ? `${item.minutes} min`
    : time < '11'
      ? 'Desayuno'
      : time < '15'
        ? 'Almuerzo'
        : time < '19'
          ? 'Merienda'
          : 'Cena';
  return `<button class="entry" data-do="${kind}" data-index="${index}">
    ${thumbnail(item)}<span class="description"><b>${esc(item.name)}</b><small>${label} · ${time}</small></span>
    <span class="value">${item.pending ? 'Pendiente' : format(item.kcal) + ' <small>kcal</small>'}</span>${icon('chevron-right')}</button>`;
}
function entries(kind) {
  const exercise = kind === 'exercise';
  const items = data(date)[kind];
  const addText = exercise ? 'Agregar actividad' : 'Registrar comida';
  return `<section class="paper ${kind}"><div class="pair">
    <h2>${exercise ? 'Actividad' : 'Comidas'}</h2>
    <button data-do="${kind}" aria-label="${addText}" class="${exercise ? 'subtle' : 'primary'}">${icon('plus')}${exercise ? 'Agregar' : addText}</button>
  </div>
  ${items.length ? items.map((item, i) => row(item, i, kind)).join('') : `<p class="empty">Todavía no registraste ${exercise ? 'actividad' : 'comidas'} este día.</p>`}
  </section>`;
}
function progressView() {
  const days = Array.from({ length: 7 }, (_, i) => shift(state.until ?? today(), i - 6));
  const amounts = days.map((day) => sum(data(day).meals));
  const total = amounts.reduce((a, b) => a + b, 0);
  const max = Math.max(...amounts, goalsForDay().kcal);
  return `<section class="paper wide"><h2>Consumo de 7 días · ${dateLabel(days[0], { day: 'numeric', month: 'short' })} – ${dateLabel(days[6], { day: 'numeric', month: 'short' })}</h2>
    <p>Promedio diario · <b>${format(Math.round(total / 7))} kcal</b></p>
    <div class="chart">${days
      .map(
        (day, i) => `<button data-do="open-day" data-date="${day}">
      <b>${format(amounts[i])}</b><svg viewBox="0 0 36 165" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="${165 - (165 * amounts[i]) / max}" height="${(165 * amounts[i]) / max}" width="36" rx="6"/></svg>
      ${dateLabel(day, { weekday: 'short' })} ${day.slice(-2)}</button>`
      )
      .join('')}</div>
    <p>Elegí un día para ver sus comidas.</p></section>`;
}
function render() {
  if (!state) return;
  page = location.hash.slice(1);
  if (!Object.hasOwn(pages, page)) page = 'diario';
  $('nav').innerHTML = Object.entries(pages)
    .map(
      ([key, [label, symbol]]) =>
        `<a href="#${key}" ${page === key ? 'aria-current="page"' : ''}>${icon(symbol)}${label}</a>`
    )
    .join('');
  let body;
  if (page === 'diario')
    body = `<div class="layout">${balance()}<div class="journal">${entries('meals')}${entries('exercise')}</div></div>`;
  if (page === 'actividad')
    body = `<div class="wide">${entries('exercise')}<p>Tiempo total · ${sum(data(date).exercise, 'minutes')} min</p><p>Gasto registrado · ${sum(data(date).exercise)} kcal</p></div>`;
  if (page === 'progreso') body = progressView();
  if (page === 'perfil')
    body = `<section class="paper wide"><h2>Objetivos diarios</h2><p>${format(goalsForDay().kcal)} kcal</p>
    ${nutrients.map(([key, label]) => `<p>${label} · ${format(goalsForDay()[key])} g</p>`).join('')}
    <button class="primary" data-do="goals">${icon('pencil')}Editar objetivos</button>
    <button class="subtle" data-do="demo">Acerca del prototipo</button></section>`;
  $('main').innerHTML = `<div class="heading"><h1>${page === 'diario' ? 'Mi diario' : pages[page][0]}</h1>
    ${['diario', 'actividad'].includes(page) ? dateControl() : ''}</div>${body}`;
  const picker = $('.date input');
  if (picker) {
    picker.onclick = () => {
      try {
        picker.showPicker?.();
      } catch {}
    };
    picker.onchange = () => {
      if (picker.value && picker.validity.valid) {
        date = picker.value;
        render();
      }
    };
  }
}

function sheet(title, body) {
  dialog.innerHTML = `<div class="pair"><h2 id="title">${title}</h2><button aria-label="Cerrar" data-do="close">${icon('x')}</button></div>${body}<p id="form-error" role="alert"></p>`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function chooseMeal() {
  const recent = Object.keys(state.days)
    .sort()
    .reverse()
    .flatMap((key) => state.days[key].meals.slice().reverse());
  const meals = Array.from(
    new Map([...recent.filter((item) => !item.pending)].map((item) => [item.name, item]).reverse()).values()
  ).reverse();
  sheet(
    'Registrar comida',
    `<div class="actions"><button class="primary" data-do="manual">${icon('pencil')}Escribir</button>
    <label class="photo">${icon('camera')}Foto<input type="file" accept="image/*" aria-label="Agregar foto"></label></div>
    <label class="search">${icon('search')}<input type="search" placeholder="Buscar una comida" aria-label="Buscar una comida"></label>
    <h3>Comidas recientes</h3><section id="results"></section>`
  );
  const normalize = (value) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const filter = () => {
    const query = normalize($('.search input').value.trim());
    $('#results').innerHTML =
      meals
        .map((item, i) =>
          normalize(item.name).includes(query)
            ? `<button class="entry" data-item="${i}">${thumbnail(item)}<span class="description"><b>${esc(item.name)}</b><small>${format(item.kcal)} kcal</small></span>${icon('chevron-right')}</button>`
            : ''
        )
        .join('') || '<button class="subtle" data-do="manual">Registrar como comida nueva</button>';
  };
  filter();
  $('.search input').oninput = filter;
  $('#results').onclick = (event) => {
    const match = event.target.closest('[data-item]');
    if (match) editor('meals', undefined, meals[match.dataset.item]);
  };
  $('.photo input').onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const control = event.target;
    try {
      const image = await createImageBitmap(file);
      if (!control.isConnected || !dialog.open) {
        image.close();
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 240;
      const side = Math.min(image.width, image.height);
      canvas
        .getContext('2d')
        .drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 240, 240);
      image.close();
      editor('meals', undefined, { photo: canvas.toDataURL('image/jpeg', 0.8) });
    } catch {
      if (control.isConnected)
        $('#form-error').textContent = 'No pudimos abrir esa imagen. Probá con otra foto.';
    }
  };
}
function numberInput(name, label, value, min = 0, max = 10000) {
  return `<label>${label}<input type="number" step="0.1" inputmode="decimal" name="${name}" min="${min}" max="${max}" value="${value ?? ''}" ${min ? 'required' : ''} placeholder="0"></label>`;
}
function editor(kind, index, preset = {}) {
  const editing = index !== undefined;
  const exercise = kind === 'exercise';
  const item = editing ? data(date)[kind][index] : preset;
  const title = exercise ? 'actividad' : 'comida';
  const now = new Date().toLocaleTimeString('es-UY', {
    timeZone: 'America/Montevideo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });
  sheet(
    (editing ? 'Editar ' : 'Registrar ') + title,
    `<form>
    ${item.photo ? thumbnail(item) : ''}
    <label>${exercise ? 'Actividad' : 'Comida'}<input name="name" maxlength="500" required pattern=".*\\S.*" placeholder="${exercise ? 'Ej. Caminata' : 'Ej. Tostadas con palta'}" value="${esc(item.name ?? '')}"></label>
    <div class="fields">${numberInput('kcal', exercise ? 'Gasto (kcal)' : 'Calorías (kcal)', item.kcal, 1)}
      <label>Hora<input type="time" name="time" required value="${editing ? item.time : now}"></label></div>
    ${exercise ? numberInput('minutes', 'Duración (minutos)', item.minutes, 1, 1440) : `<details ${item.protein ? 'open' : ''}><summary>Macronutrientes en gramos</summary><div class="fields">${nutrients.map(([key, label]) => numberInput(key, label, item[key])).join('')}</div></details>`}
    <button class="primary">${icon('check')}${editing ? 'Guardar cambios' : 'Guardar ' + title}</button>
    ${editing ? '<button type="button" class="danger" data-do="delete">Eliminar ' + title + '</button>' : ''}
  </form>`
  );
  $('dialog form').onsubmit = (event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.target));
    for (const key of Object.keys(fields))
      if (!['name', 'time'].includes(key)) fields[key] = Number(fields[key]);
    fields.name = fields.name.trim();
    change(editing ? 'Cambios guardados' : 'Registro guardado', () => {
      const records = (state.days[date] ??= data(date));
      const list = records[kind];
      list[editing ? index : list.length] = { ...item, ...fields, pending: false };
      list.sort((a, b) => a.time.localeCompare(b.time));
    });
  };
  if (editing)
    $('.danger').onclick = () => change('Registro eliminado', () => data(date)[kind].splice(index, 1));
}
function goals() {
  sheet(
    'Objetivos diarios',
    `<form>${numberInput('kcal', 'Calorías (kcal)', goalsForDay().kcal, 1)}
    ${nutrients.map(([key, label]) => numberInput(key, label + ' (g)', goalsForDay()[key], 1)).join('')}
    <button class="primary">Guardar objetivos</button></form>`
  );
  $('dialog form').onsubmit = (event) => {
    event.preventDefault();
    change('Objetivos guardados', () => {
      state.customGoals = Object.fromEntries(
        Array.from(new FormData(event.target), ([key, value]) => [key, Number(value)])
      );
    });
  };
}
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-do]');
  if (!button) return;
  const { do: action, index } = button.dataset;
  switch (action) {
    case 'next':
    case 'previous':
      date = shift(date, action === 'next' ? 1 : -1);
      render();
      break;
    case 'open-day':
      date = button.dataset.date;
      location.hash = 'diario';
      break;
    case 'close':
      dialog.close();
      break;
    case 'meals':
      index === undefined ? chooseMeal() : editor('meals', index);
      break;
    case 'exercise':
      editor('exercise', index);
      break;
    case 'manual':
      editor('meals', undefined, { name: $('.search input').value });
      break;
    case 'goals':
      goals();
      break;
    case 'balance':
      sheet(
        'Balance del día',
        '<p>Restamos las calorías de las comidas a tu objetivo diario. El objetivo de la copia ya incluye los ajustes de actividad del diario original. Los ejercicios de prueba no lo modifican.</p><button class="primary" data-do="goals">Editar objetivos</button>'
      );
      break;
    case 'demo':
      if (!state) {
        start(null);
        break;
      }
      sheet(
        snapshot ? 'Copia privada' : 'Modo de prueba',
        `<p>${snapshot ? 'Tus datos están copiados hasta el ' + dateLabel(snapshot.until, { dateStyle: 'long' }) + '.' : 'Estás viendo datos de ejemplo.'} Los cambios se descartan al recargar. Las fotos se usan como referencia y las calorías se ingresan a mano.</p><button class="subtle" data-do="reset">Descartar cambios</button><button class="primary" data-do="${snapshot ? 'logout' : 'login'}">${snapshot ? 'Cerrar sesión' : 'Ingresar a mi copia'}</button>`
      );
      break;
    case 'login':
      dialog.close();
      login();
      break;
    case 'logout':
      request('/api/logout', {})
        .then((res) => {
          if (res.ok) location.reload();
          else throw Error();
        })
        .catch(() => ($('#form-error').textContent = 'No se pudo cerrar la sesión. Volvé a intentar.'));
      break;
    case 'reset':
      change('Datos restaurados', () => {
        state = structuredClone(snapshot ?? initial());
        date = state.until ?? today();
      });
      break;
    case 'undo':
      if (undo) {
        state = undo;
        render();
        notify('Cambio deshecho');
      }
      break;
  }
});
dialog.addEventListener('click', (event) => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
    dialog.close();
});
addEventListener('hashchange', () => {
  dialog.close();
  render();
  scrollTo(0, 0);
});

function request(url, body) {
  return fetch(
    url,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Foodtrack': '1' },
          body: JSON.stringify(body)
        }
      : { cache: 'no-store' }
  );
}
function start(copy) {
  snapshot = copy;
  state = structuredClone(copy ?? initial());
  date = state.until ?? today();
  $('.demo').textContent = copy ? 'Copia privada' : 'Modo de prueba';
  render();
}
function login(message = '') {
  state = null;
  $('nav').innerHTML = '';
  $('.demo').textContent = 'Prototipo';
  $('main').innerHTML =
    `<section class="paper login"><h1>Mi diario</h1><p>Ingresá con tu cuenta de dcomida para ver tu copia privada.</p><form>
 <label>Usuario<input name="username" autocomplete="username" required></label>
 <label>Contraseña<input type="password" name="password" autocomplete="current-password" required></label>
 <p id="form-error" role="alert">${message}</p>
 <button class="primary">Ingresar</button></form><button class="subtle" id="sample">Ver con datos de ejemplo</button></section>`;
  $('#sample').onclick = () => start(null);
  $('form').onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target;
    const body = Object.fromEntries(new FormData(form));
    form.querySelector('button').disabled = true;
    try {
      const result = await request('/api/login', body);
      if (!result.ok)
        return login(
          result.status === 401
            ? 'Revisá tu usuario y contraseña.'
            : 'No pudimos iniciar sesión. Intentá más tarde.'
        );
      await load();
    } catch {
      login('No se pudo conectar. Intentá de nuevo.');
    }
  };
}
async function load() {
  try {
    const response = await request('/api/preview');
    if (response.status === 401) return login();
    if (response.status === 404) return login('Esta cuenta no tiene una copia disponible.');
    if (!response.ok) throw Error();
    start(await response.json());
  } catch {
    login('No se pudo cargar el diario. Volvé a intentar.');
  }
}
addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
load();
