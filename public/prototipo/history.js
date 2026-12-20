import { calendarGuides } from '../calendar-guides.js';
import { smoothChartPath } from '../chart-path.js';
import { rollingWeekProgress } from '../week-progress.js';
import { calorieBudgetClass } from './calorie-progress.js';
const fmt = (value) => new Intl.NumberFormat('es-UY', { maximumFractionDigits: 1 }).format(value);
const shortDate = (date) =>
  new Intl.DateTimeFormat('es-UY', { day: 'numeric', month: 'short' }).format(new Date(`${date}T12:00:00Z`));
const labels = { calories: 'Calorías', protein: 'Proteínas', fat: 'Grasas', carbs: 'Carbohidratos' };
const calorieRangeLabels = {
  'within-budget': 'Dentro del objetivo',
  'within-maintenance': 'Entre el objetivo y el mantenimiento',
  'over-budget': 'Por encima del mantenimiento'
};
// Fill only chart coordinates, preserving the source records and missing-day metadata.
export function interpolateMissingValues(values) {
  const result = values.map((value) => (Number.isFinite(value) ? value : null));
  const first = result.findIndex(Number.isFinite);
  if (first < 0) return result;
  result.fill(result[first], 0, first);
  let previous = first;
  for (let next = first + 1; next < result.length; next++) {
    if (!Number.isFinite(result[next])) continue;
    for (let index = previous + 1; index < next; index++) {
      result[index] =
        result[previous] + ((result[next] - result[previous]) * (index - previous)) / (next - previous);
    }
    previous = next;
  }
  result.fill(result[previous], previous + 1);
  return result;
}
export function fillDailyCalories(values) {
  const recorded = values.filter(Number.isFinite);
  if (!recorded.length) return values;
  const average = recorded.reduce((sum, value) => sum + value, 0) / recorded.length;
  const filled = values.slice();
  let previous = -1;
  for (let next = 0; next < values.length; next++) {
    if (!Number.isFinite(values[next])) continue;
    const estimate = previous < 0 ? average : (values[previous] + values[next]) / 2;
    filled.fill(estimate, previous + 1, next);
    previous = next;
  }
  return filled.fill(average, previous + 1);
}

export function chartRange(values) {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return { min: 0, max: 1, ticks: [0, 0.2, 0.4, 0.6, 0.8, 1] };
  const low = Math.min(...finite),
    high = Math.max(...finite);
  const span = Math.max(high - low, Math.max(Math.abs(low), Math.abs(high)) * 0.1, 1);
  const center = (low + high) / 2;
  const min = low >= 0 ? Math.max(0, center - span * 0.58) : center - span * 0.58;
  const max = center + span * 0.58;
  const roughStep = (max - min) / 6,
    power = 10 ** Math.floor(Math.log10(roughStep));
  const step = Math.max(0.1, [1, 2, 2.5, 5, 10].find((n) => n >= roughStep / power) * power);
  const ticks = [];
  for (let i = Math.ceil(min / step); i * step <= max + step * 1e-9; i++)
    ticks.push(Number((i * step).toPrecision(12)));
  return { min, max, ticks };
}
export function historyChart(
  history,
  metric,
  {
    asOf = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Montevideo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date()),
    maintenance
  } = {}
) {
  const days = history.days;
  const showMaintenance =
    metric === 'calories' && days.some((day) => Number.isFinite(day.maintenance?.calories));
  const sources = showMaintenance ? ['maintenance', 'target', 'actual'] : ['target', 'actual'];
  const unit = metric === 'calories' ? 'kcal' : 'g';
  const width = 420,
    height = 240,
    left = 46,
    right = 14,
    top = 18,
    bottom = 36;
  const weekly =
    metric === 'calories'
      ? rollingWeekProgress(history.balanceDays || days, asOf, maintenance, history.end)
      : new Map();
  // Scale only the lines actually drawn, including the rolling balance overlay.
  const values = days.flatMap((d) => [
    ...sources.map((source) => d[source]?.[metric]),
    weekly.get(d.date)?.value
  ]);
  const { min, max, ticks: verticalTicks } = chartRange(values);
  const x = (i) => left + (i * (width - left - right)) / Math.max(1, days.length - 1);
  const y = (value) => top + (1 - (value - min) / (max - min)) * (height - top - bottom);
  const guides = calendarGuides(history.start, days.length, x, top, height - bottom);
  const weeklyOverlay = (() => {
    const weeklyPoints = days
      .map((day, index) => ({ index, ...weekly.get(day.date) }))
      .filter((point) => Number.isFinite(point.value));
    const last = weeklyPoints.at(-1);
    if (!last) return '';
    const visible = days
      .map((day, index) => ({ day, index }))
      .filter(({ day }) => day.date <= asOf && day.date <= history.end);
    const filled = interpolateMissingValues(visible.map(({ day }) => weekly.get(day.date)?.value));
    const path = smoothChartPath(
      visible.map(({ index }, i) => (Number.isFinite(filled[i]) ? { x: x(index), y: y(filled[i]) } : null))
    );
    const description = `Últimos 7 días (${shortDate(last.start)}–${shortDate(days[last.index].date)}): balance registrado ${fmt(last.balance)} kcal; diferencia con el objetivo ${fmt(last.goalDifference)} kcal${last.provisional ? '. Hoy: provisional, día incompleto' : ''}${last.missingDays ? `. Faltan registros de ${last.missingDays} día(s)` : ''}${last.pendingDays ? '. Hay comidas sin confirmar' : ''}`;
    return `<path d="${path}" class="chart-week-progress"><title>${description}</title></path>${weeklyPoints.length === 1 ? `<circle cx="${x(last.index)}" cy="${y(last.value)}" r="2.5" class="chart-week-progress-point"/>` : ''}`;
  })();
  const line = (source) => {
    const values = days.map((day) => day[source]?.[metric]);
    let plotted = values;
    if (source === 'actual') {
      plotted = metric === 'calories' ? fillDailyCalories(values) : interpolateMissingValues(values);
    }
    return smoothChartPath(
      plotted.map((value, index) => (Number.isFinite(value) ? { x: x(index), y: y(value) } : null))
    );
  };
  const grid = verticalTicks
    .map((value) => {
      return `<line x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}" class="chart-grid"/><text x="${left - 8}" y="${y(value) + 4}" text-anchor="end">${fmt(value)}</text>`;
    })
    .join('');
  const ticks = [...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])]
    .map(
      (i) =>
        `<text x="${x(i)}" y="${height - 10}" text-anchor="${i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}">${shortDate(days[i].date)}</text>`
    )
    .join('');
  const daily = metric === 'calories';
  const series = daily ? 'daily' : 'actual';
  const points = days
    .map((day, i) => {
      const value = day.actual[metric];
      if (!Number.isFinite(value)) return '';
      return `<circle cx="${x(i)}" cy="${y(value)}" r="${daily ? 1.6 : 2}" class="chart-point-${series}"><title>${shortDate(day.date)}: Consumido ${fmt(value)} ${unit}</title></circle>`;
    })
    .join('');
  const consumption = `<path d="${line('actual')}" class="chart-${series}"/>${points}`;
  return `<figure class="history-chart"><figcaption>${labels[metric]} <span class="muted">(${unit})</span></figcaption><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${labels[metric]} consumidos, objetivo diario${showMaintenance ? ' y mantenimiento' : ''} del ${shortDate(history.start)} al ${shortDate(history.end)}"><title>Consumo y objetivo diario${showMaintenance ? ' y mantenimiento del peso' : ''}</title>${grid}${guides}${ticks}${daily ? consumption : ''}${showMaintenance ? `<path d="${line('maintenance')}" class="chart-maintenance"/>` : ''}<path d="${line('target')}" class="chart-target"/>${daily ? '' : consumption}${weeklyOverlay}</svg><div class="chart-legend">${metric === 'calories' ? '<span><i class="legend-daily"></i>Consumo diario</span><span><i class="legend-week-progress"></i>Balance últimos 7 días</span>' : '<span><i class="legend-actual"></i>Consumido</span>'}<span><i class="legend-target"></i>Objetivo</span>${showMaintenance ? '<span><i class="legend-maintenance"></i>Mantenimiento</span>' : ''}</div></figure>${days.some((d) => typeof d.actual[metric] === 'number') ? '' : '<p class="empty">Todavía no hay registros para este período.</p>'}<details class="history-data"><summary>Ver por día</summary><div class="history-table-wrap"><table><thead><tr><th>Día</th><th>Consumido</th><th>Objetivo</th><th>%</th></tr></thead><tbody>${days
    .slice()
    .reverse()
    .map((day) => {
      const actual = day.actual[metric],
        target = day.target?.[metric];
      const range =
        metric === 'calories' ? calorieBudgetClass(actual, target, day.maintenance?.calories) : '';
      const consumed =
        typeof actual === 'number' ? `${fmt(actual)} ${unit}` : day.meals ? 'Sin macros' : 'Sin registro';
      return `<tr>
      <td><button type="button" class="text" data-history-date="${day.date}" aria-label="Ver comida del ${day.date}">${shortDate(day.date)}</button></td>
      <td${range ? ` class="${range}"` : ''}>${consumed}${range ? `<span class="sr-only">, ${calorieRangeLabels[range]}</span>` : ''}${day.pendingMeals ? `<small>${day.pendingMeals} sin confirmar</small>` : ''}</td>
      <td>${typeof target === 'number' ? `${fmt(target)} ${unit}` : 'Sin objetivo'}</td>
      <td>${typeof actual === 'number' && target > 0 ? fmt((actual / target) * 100) + '%' : '—'}</td>
    </tr>`;
    })
    .join('')}</tbody></table></div></details>`;
}

// Use recorded values for the readout even where a curve interpolates a missing day.
export function bindDailyReadout(figure, days, metric) {
  const svg = figure.querySelector('svg');
  const selector = document.createElement('input');
  selector.type = 'range';
  selector.min = 0;
  selector.max = days.length - 1;
  selector.className = 'day-scrubber';
  selector.setAttribute('aria-label', 'Explorar fechas');
  const output = document.createElement('button');
  output.type = 'button';
  output.className = 'daily-readout';
  const marker = document.createElementNS(svg.namespaceURI, 'line');
  marker.setAttribute('y1', 18);
  marker.setAttribute('y2', 204);
  marker.setAttribute('class', 'reading-line');
  svg.append(marker);
  figure.append(selector, output);
  const unit = metric === 'calories' ? 'kcal' : 'g';
  function select(index) {
    const day = days[index];
    const value = day.actual[metric];
    const target = day.target?.[metric];
    const amount = Number.isFinite(value)
      ? fmt(value) + ' ' + unit
      : day.meals
        ? 'Sin datos'
        : 'Sin registro';
    const label = shortDate(day.date) + ' · ' + amount + (target ? ' / ' + fmt(target) + ' ' + unit : '');
    selector.value = index;
    selector.setAttribute('aria-valuetext', label);
    output.textContent = label;
    output.dataset.historyDate = day.date;
    output.setAttribute('aria-label', label + '. Abrir diario');
    const x = 46 + (360 * index) / Math.max(1, days.length - 1);
    marker.setAttribute('x1', x);
    marker.setAttribute('x2', x);
  }
  svg.onclick = (event) => {
    const { x } = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
    select(Math.round(Math.min(1, Math.max(0, (x - 46) / 360)) * (days.length - 1)));
  };
  selector.oninput = () => select(selector.valueAsNumber);
  select(days.length - 1);
}
