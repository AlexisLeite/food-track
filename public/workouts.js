import { dateSelectorMarkup } from './daily-view.js';
import { escape, fmt, number } from './diario.js';

const dumbbell = '<svg class="symbol" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M6 4v16M3 8v8M18 4v16M21 8v8M6 12h12"/></svg>';

export function workoutRows(entries) {
  return entries.map(w => {
    const activities = w.estimate.activities || [];
    const details = w.estimate.custom ? `${fmt(activities[0].minutes)} min` : w.confirmed
      ? activities.map(a => `${escape(a.name)} · ${fmt(a.minutes)} min`).join(' · ')
      : 'Pendiente de confirmar';
    return `<button class="food-row workout-row" data-workout="${escape(w.id)}">
      <span class="food-mark">${dumbbell}</span>
      <span>${escape(w.description)}<small class="portion-weight">${details}</small></span>
      ${w.confirmed ? `<strong>${fmt(w.calories)} <small>kcal</small></strong>` : ''}
    </button>`;
  }).join('') || '<p class="empty">Todavía no registraste entrenamientos.</p>';
}

export function workoutScreen(data, date, today, error) {
  const entries = data?.workouts || [];
  const total = entries.reduce((sum, w) => sum + w.calories, 0);
  const mode = data?.profile?.expenditureMode;
  const hint = mode === 'custom'
    ? 'Este día usa las calorías de ejercicio del perfil personalizado.'
    : 'Este día usa el perfil estimado. El nivel de actividad ya contempla los entrenamientos.';
  const actions = mode === 'workouts'
    ? `<button class="primary wide capture" data-action="describe-workout">${dumbbell} Describir entrenamiento</button>
       <p class="hint workout-hint">Gasto adicional al mantenimiento base, sin contar el reposo.</p>`
    : `<p class="hint">${hint}</p><a class="workout-settings" href="#/settings/persona">Configurar perfil de gasto</a>`;
  const rows = error
    ? `<p class="error">${escape(error)}</p><button class="text" data-action="retry-day">Reintentar</button>`
    : data ? workoutRows(entries) : '<p role="status" class="empty">Cargando…</p>';
  return `<div class="view-panel"><section class="daily-section" aria-label="Registro de entrenamientos">
    ${dateSelectorMarkup({ date, today, id: 'workout-date', max: today })}
    <div class="day-panel journal workout-journal">
      <div class="energy" aria-live="polite">
        <div class="budget-day"><b>${data ? '+' + number('burned', total) : error ? '—' : '…'}</b> <span class="unit">kcal</span></div>
        <div class="budget-week">Gasto por entrenamientos</div>
      </div>
      ${data ? actions : ''}
      <div class="meal-window"><div class="meals">${rows}</div></div>
    </div>
  </section></div>`;
}
