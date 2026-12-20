import { calendarGuides } from '../calendar-guides.js';
import { historyControls, readHistoryPeriod, saveHistoryPeriod } from './history-controls.js';
import { smoothChartPath } from '../chart-path.js';

const metrics = [
  ['both', 'Peso y grasa'],
  ['weight', 'Peso'],
  ['fat', 'Grasa est.']
];
const number = new Intl.NumberFormat('es-UY', { maximumFractionDigits: 1 });
const format = (value, unit) => (Number.isFinite(value) ? number.format(value) + unit : '—');
const timestamp = (at) => Date.parse(at + ':00Z');
const day = 86400000;
const shortDate = (time) =>
  new Date(time).toLocaleDateString('es-UY', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC'
  });
const now = () =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Montevideo',
    dateStyle: 'short',
    timeStyle: 'short'
  })
    .format(new Date())
    .replace(' ', 'T');

function scale(values) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const step = Math.max(0.5, Math.ceil(((high - low) / 4) * 2) / 2);
  const middle = (low + high) / 2;
  const y = (value) => 105 - ((value - middle) * 38) / step;
  return { y, ticks: [-2, -1, 0, 1, 2].map((i) => middle + i * step) };
}

function chart(records, goals, start, end, metric, period) {
  const x = (time) => 48 + ((time - start) / (end - start)) * 304;
  const guides = calendarGuides(start, period, (index) => x(start + index * day), 29, 181);
  const segments = [];
  if (metric !== 'fat')
    goals.forEach((goal, i) => {
      const from = timestamp(goal.at);
      const until = timestamp(goal.until + 'T00:00');
      const a = Math.max(start, from);
      const b = Math.min(end, goals[i + 1] ? timestamp(goals[i + 1].at) : end);
      if (b <= a) return;
      const weightAt = (t) =>
        until <= from
          ? goal.target
          : goal.weight + (goal.target - goal.weight) * Math.min(1, (t - from) / (until - from));
      const times = a < until && until < b ? [a, until, b] : [a, b];
      segments.push(times.map((time) => ({ time, weight: weightAt(time) })));
    });
  const weights =
    metric === 'fat' ? [] : [...records, ...segments.flat()].map((r) => r.weight).filter(Number.isFinite);
  const fat = metric === 'weight' ? [] : records.map((r) => r.fat).filter(Number.isFinite);
  if (!weights.length && !fat.length)
    return '<p class="empty">Sin mediciones para graficar en este período.</p>';
  const left = weights.length && scale(weights);
  const right = fat.length && scale(fat);
  const grid = [0, 1, 2, 3, 4]
    .map((i) => {
      const y = 181 - i * 38;
      return `<line x1="48" x2="352" y1="${y}" y2="${y}" class="chart-grid"/>
      <text x="40" y="${y + 4}" text-anchor="end">${left ? number.format(left.ticks[i]) : ''}</text>
      <text x="360" y="${y + 4}" class="fat-axis">${right ? format(right.ticks[i], '%') : ''}</text>`;
    })
    .join('');
  const dates = [start, (start + end) / 2, end]
    .map(
      (t, i) =>
        `<text x="${x(t)}" y="211" text-anchor="${['start', 'middle', 'end'][i]}">${shortDate(t)}</text>`
    )
    .join('');
  const target = segments
    .map(
      (points) =>
        `<polyline class="chart-target" points="${points.map((p) => x(p.time) + ',' + left.y(p.weight)).join(' ')}"/>`
    )
    .join('');
  function series(key, axis) {
    if (!axis) return '';
    const points = records.flatMap((record, index) =>
      Number.isFinite(record[key]) ? [{ index, x: x(timestamp(record.at)), y: axis.y(record[key]) }] : []
    );
    const style = key === 'weight' ? 'actual' : 'fat';
    // Vertical segments preserve different readings taken in the same minute.
    const path = points.some((p, i) => i && points[i - 1].x === p.x)
      ? 'M' + points.map((p) => p.x + ',' + p.y).join(' L')
      : smoothChartPath(points);
    return `<path class="chart-${style}" d="${path}"/>
      ${points.map((p) => `<circle class="chart-point-${style}" data-index="${p.index}" cx="${p.x}" cy="${p.y}" r="2.5"/>`).join('')}`;
  }
  return `<svg viewBox="0 0 400 225" role="img" aria-label="Peso y objetivo en kilos, grasa estimada en porcentaje">
    ${grid}${guides}${dates}${target}${series('weight', left)}${series('fat', right)}</svg>`;
}

export function mountBody(container, { api, toast, userId }) {
  let period = readHistoryPeriod(userId, 'body');
  let until = now().slice(0, 10);
  let metric = 'both';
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
    const end = timestamp(until + 'T23:59');
    const start = period
      ? end - period * day + 60000
      : Math.min(end - day, timestamp(history.records[0]?.at ?? now()));
    const records = history.records.filter((r) => {
      const time = timestamp(r.at);
      return time >= start && time <= end;
    });
    const goal = history.goals.findLast((g) => timestamp(g.at) <= end);
    const weight = records.findLast((r) => r.weight)?.weight;
    const fat = records.findLast((r) => r.fat)?.fat;
    const showWeight = metric !== 'fat';
    const showFat = metric !== 'weight';
    const title = metric === 'fat' ? 'Grasa estimada' : metrics.find(([key]) => key === metric)[1];
    const unit = metric === 'both' ? 'kg y %' : showWeight ? 'kg' : '%';
    container.innerHTML = `${historyControls(metrics, metric, period, until, 'body')}
      <figure class="history-chart body-plot">
        <figcaption>${title} <span class="muted">(${unit})</span></figcaption>
        ${chart(records, history.goals, start, end, metric, period)}
        <div class="chart-legend">
          ${
            showWeight
              ? `<span><i class="legend-actual"></i>Peso ${format(weight, ' kg')}</span>
            <span><i class="legend-target"></i>Objetivo ${format(goal?.target, ' kg')}</span>`
              : ''
          }
          ${showFat ? `<span><i class="legend-fat"></i>Grasa est. ${format(fat, ' %')}</span>` : ''}
        </div>
      </figure>
      <div class="body-detail" aria-live="polite"></div>
      <details class="history-data"><summary>Mediciones (${records.length})</summary>
        <div class="history-table-wrap"><table>
          <thead><tr><th>Fecha</th><th>Peso</th><th>Cintura</th><th>Grasa est.</th></tr></thead>
          <tbody>${records
            .map(
              (row, index) => `<tr>
            <td><button class="text" data-reading="${index}">${row.at.slice(0, 10).split('-').reverse().join('/')}<small>${row.at.slice(11)}</small></button></td>
            <td>${format(row.weight, ' kg')}</td><td>${format(row.waist, ' cm')}</td><td>${format(row.fat, ' %')}</td>
          </tr>`
            )
            .reverse()
            .join('')}</tbody>
        </table></div>
      </details>
      <div class="body-actions"><small>Grasa estimada con RFM según cintura, altura y sexo.</small>
        <button class="text" data-action="profile-settings">Editar perfil</button></div>`;
    const detail = container.querySelector('.body-detail');
    function describe(row) {
      const date = row.at.slice(0, 10).split('-').reverse().join('/');
      return [
        date + ' · ' + row.at.slice(11),
        row.weight && format(row.weight, ' kg'),
        row.waist && format(row.waist, ' cm'),
        row.fat && format(row.fat, ' %')
      ]
        .filter(Boolean)
        .join(' · ');
    }
    function select(index) {
      detail.textContent = describe(records[index]);
      container
        .querySelectorAll('circle')
        .forEach((dot) => dot.classList.toggle('chosen', Number(dot.dataset.index) === index));
    }
    const last = records.findLastIndex((row) => (showWeight && row.weight) || (showFat && row.fat));
    if (last >= 0) select(last);
    else detail.textContent = 'Registrá peso o cintura en Configuración.';
    const svg = container.querySelector('svg');
    if (svg)
      svg.onclick = (event) => {
        const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
          svg.getScreenCTM().inverse()
        );
        let nearest;
        let distance = Infinity;
        for (const dot of svg.querySelectorAll('circle')) {
          const d = Math.hypot(point.x - dot.cx.baseVal.value, point.y - dot.cy.baseVal.value);
          if (d < distance) {
            distance = d;
            nearest = Number(dot.dataset.index);
          }
        }
        if (nearest !== undefined) select(nearest);
      };
    for (const button of container.querySelectorAll('[data-reading]')) {
      button.onclick = () => select(Number(button.dataset.reading));
    }
    container.querySelector('#history-metric').onchange = (event) => {
      metric = event.target.value;
      render();
    };
    container.querySelector('#history-range').onchange = (event) => {
      period = Number(event.target.value);
      saveHistoryPeriod(userId, 'body', period);
      render();
    };
    container.querySelector('#history-end').onchange = (event) => {
      if (event.target.value) until = event.target.value;
      render();
    };
  }
  load();
}
