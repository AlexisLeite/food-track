const chartPeriods = { consumption: [7, 30, 90], body: [7, 30, 90, 0] };
const defaultPeriods = { consumption: 7, body: 30 };
const unsavedPeriods = new Map();
const periodKey = (userId, chart) => `foodtrack:preview:history-period:${userId}:${chart}`;

export function readHistoryPeriod(userId, chart) {
  const key = periodKey(userId, chart);
  if (unsavedPeriods.has(key)) return unsavedPeriods.get(key);
  try {
    const saved = localStorage.getItem(key);
    if (chartPeriods[chart].some((days) => String(days) === saved)) return Number(saved);
  } catch {}
  return defaultPeriods[chart];
}

export function saveHistoryPeriod(userId, chart, days) {
  if (!chartPeriods[chart].includes(days)) return;
  const key = periodKey(userId, chart);
  try {
    localStorage.setItem(key, String(days));
    unsavedPeriods.delete(key);
  } catch {
    unsavedPeriods.set(key, days);
  }
}

export function historyControls(metrics, selected, days, end, chart = 'consumption') {
  const periods = chartPeriods[chart];
  return `<div class="history-controls">
    <div><label for="history-metric">Mostrar</label>
      <select id="history-metric">${metrics
        .map(
          ([key, label]) => `<option value="${key}" ${selected === key ? 'selected' : ''}>${label}</option>`
        )
        .join('')}</select></div>
    <div><label for="history-range">Período</label>
      <select id="history-range">${periods
        .map(
          (n) => `<option value="${n}" ${days === n ? 'selected' : ''}>${n ? n + ' días' : 'Todo'}</option>`
        )
        .join('')}</select></div>
    <div class="history-end"><label for="history-end">Hasta</label>
      <input type="date" id="history-end" value="${end}"></div>
  </div>`;
}
