const number = new Intl.NumberFormat('es-UY', { maximumFractionDigits: 1 });
const format = (value, unit) => Number.isFinite(value) ? number.format(value) + unit : '—';
const timestamp = at => Date.parse(at + ':00Z');
const day = 86400000;
const shortDate = time => new Date(time).toLocaleDateString('es-UY', {
  day: 'numeric', month: 'short', timeZone: 'UTC'
});
const now = () => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Montevideo', dateStyle: 'short', timeStyle: 'short'
}).format(new Date()).replace(' ', 'T');

function scale(values) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const step = Math.max(0.5, Math.ceil((high - low) / 4 * 2) / 2);
  const middle = (low + high) / 2;
  const y = value => 105 - (value - middle) * 38 / step;
  return { y, ticks: [-2,-1,0,1,2].map(i => middle + i * step) };
}

function chart(records, goals, start, end) {
  const x = time => 48 + (time - start) / (end - start) * 304;
  const segments = [];
  goals.forEach((goal, i) => {
    const from = timestamp(goal.at);
    const until = timestamp(goal.until + 'T00:00');
    const a = Math.max(start, from);
    const b = Math.min(end, goals[i+1] ? timestamp(goals[i+1].at) : end);
    if (b <= a) return;
    const weightAt = t => until <= from ? goal.target :
      goal.weight + (goal.target - goal.weight) * Math.min(1, (t - from) / (until - from));
    const times = a < until && until < b ? [a, until, b] : [a,b];
    segments.push(times.map(time => ({ time, weight: weightAt(time) })));
  });
  const weights = [...records, ...segments.flat()].map(r => r.weight).filter(Number.isFinite);
  const fat = records.map(r => r.fat).filter(Number.isFinite);
  if (!weights.length && !fat.length) return '<p class="empty">Sin mediciones para graficar en este período.</p>';
  const left = weights.length && scale(weights);
  const right = fat.length && scale(fat);
  const grid = [0,1,2,3,4].map(i => {
    const y = 181 - i * 38;
    return `<line x1="48" x2="352" y1="${y}" y2="${y}" class="chart-grid"/>
      <text x="40" y="${y+4}" text-anchor="end" class="body-weight">${left ? number.format(left.ticks[i]) : ''}</text>
      <text x="360" y="${y+4}" class="body-fat">${right ? format(right.ticks[i], '%') : ''}</text>`;
  }).join('');
  const dates = [start, (start+end)/2, end].map((t, i) =>
    `<text x="${x(t)}" y="211" text-anchor="${['start','middle','end'][i]}">${shortDate(t)}</text>`).join('');
  const target = segments.map(points =>
    `<polyline class="body-goal" points="${points.map(p => x(p.time)+','+left.y(p.weight)).join(' ')}"/>`).join('');
  function series(key, axis) {
    const points = records.flatMap((record, index) => Number.isFinite(record[key])
      ? [{ index, cx: x(timestamp(record.at)), cy: axis.y(record[key]) }] : []);
    if (!points.length) return '';
    return `<g class="body-${key}"><polyline points="${points.map(p => p.cx+','+p.cy).join(' ')}"/>
      ${points.map(p => `<circle data-index="${p.index}" cx="${p.cx}" cy="${p.cy}" r="4"/>`).join('')}</g>`;
  }
  return `<svg viewBox="0 0 400 225" role="img" aria-label="Peso y objetivo en kilos, grasa estimada en porcentaje">
    ${grid}${dates}${target}${series('weight',left)}${series('fat',right)}</svg>`;
}

export function mountBody(container, { api, toast }) {
  let period = 30;
  let history;
  async function load() {
    container.innerHTML = '<p role="status">Cargando mediciones…</p>';
    try {
      history = await api('/api/body');
      if (container.isConnected) render();
    } catch (error) {
      container.innerHTML = '<button>Reintentar</button>';
      container.querySelector('button').onclick = load;
      toast(error.message, true);
    }
  }
  function render() {
    const end = timestamp(now().slice(0,10) + 'T23:59');
    const start = period ? end - period * day + 60000 :
      Math.min(end - day, timestamp(history.records[0]?.at ?? now()));
    const records = history.records.filter(r => timestamp(r.at) >= start);
    const goal = history.goals.at(-1);
    const weight = records.findLast(r => r.weight)?.weight;
    const fat = records.findLast(r => r.fat)?.fat;
    container.innerHTML = `<div class="body-tools">
      <select aria-label="Período">${[7,30,90,0].map(n => `<option value="${n}" ${period === n ? 'selected' : ''}>${n ? n+' días' : 'Todo'}</option>`).join('')}</select>
      <button data-action="settings">Editar perfil</button></div>
      <figure class="history-chart body-plot">
        <figcaption><span class="body-weight">Peso <b>${format(weight,' kg')}</b></span>
          <span>Objetivo <b>${format(goal?.target,' kg')}</b></span>
          <span class="body-fat">Grasa est. <b>${format(fat,' %')}</b></span></figcaption>
        ${chart(records,history.goals,start,end)}
      </figure>
      <div class="body-detail" aria-live="polite"></div>
      <p class="hint">La línea punteada indica el plan de peso. La grasa se estima con la fórmula RFM según cintura, altura y sexo.</p>
      <details class="history-data"><summary>Mediciones (${records.length})</summary>
      <div class="body-list"></div></details>`;
    const detail = container.querySelector('.body-detail');
    function describe(row) {
      const date = row.at.slice(0,10).split('-').reverse().join('/');
      return [date + ' · ' + row.at.slice(11), row.weight && format(row.weight,' kg'),
        row.waist && format(row.waist,' cm'), row.fat && format(row.fat,' %')].filter(Boolean).join(' · ');
    }
    function select(index) {
      detail.textContent = describe(records[index]);
      container.querySelectorAll('circle').forEach(dot => dot.classList.toggle('chosen', Number(dot.dataset.index) === index));
    }
    if (records.length) select(records.length - 1);
    else detail.textContent = 'Registrá peso o cintura en Configuración.';
    const svg = container.querySelector('svg');
    if (svg) svg.onclick = event => {
      const point = new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
      let nearest;
      let distance = Infinity;
      for (const dot of svg.querySelectorAll('circle')) {
        const d = Math.hypot(point.x-dot.cx.baseVal.value, point.y-dot.cy.baseVal.value);
        if (d < distance) {
          distance = d;
          nearest = Number(dot.dataset.index);
        }
      }
      if (nearest !== undefined) select(nearest);
    };
    const list = container.querySelector('.body-list');
    records.forEach((row, index) => {
      const button = document.createElement('button');
      button.textContent = describe(row);
      button.onclick = () => select(index);
      list.prepend(button);
    });
    container.querySelector('select').onchange = event => { period = Number(event.target.value); render(); };
  }
  load();
}
