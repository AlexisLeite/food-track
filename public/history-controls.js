export function historyControls(metrics, selected, days, end, includeAll = false) {
  const periods = includeAll ? [7, 30, 90, 0] : [7, 30, 90];
  return `<div class="history-controls">
    <div><label for="history-metric">Mostrar</label>
      <select id="history-metric">${metrics.map(([key, label]) =>
        `<option value="${key}" ${selected === key ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
    <div><label for="history-range">Período</label>
      <select id="history-range">${periods.map(n =>
        `<option value="${n}" ${days === n ? 'selected' : ''}>${n ? n + ' días' : 'Todo'}</option>`).join('')}</select></div>
    <div class="history-end"><label for="history-end">Hasta</label>
      <input type="date" id="history-end" value="${end}"></div>
  </div>`;
}
