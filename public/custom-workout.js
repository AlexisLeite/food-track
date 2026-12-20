import { submissionHash } from './outbox.js';

const types = ['Fuerza', 'Caminata', 'Carrera', 'Ciclismo', 'Natación', 'Fútbol', 'Básquetbol',
  'Tenis', 'Pádel', 'Funcional', 'HIIT', 'CrossFit', 'Spinning', 'Elíptica', 'Remo',
  'Yoga', 'Pilates', 'Baile', 'Boxeo', 'Otro'];

export function bindCustomWorkout(form, date, save) {
  const options = form.querySelector('[data-input-options]');
  options.insertAdjacentHTML('beforeend', `<div class="voice-control">
    <button type="button" class="composer-action" data-action="custom-workout" aria-label="Personalizada">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <path d="M3 5h3m4 0h11M3 12h11m4 0h3M3 19h5m4 0h9"/>
        <circle cx="8" cy="5" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="19" r="2"/>
      </svg>
    </button><p class="voice-status">Personalizada</p>
  </div>`);
  const dialog = form.closest('dialog');
  const heading = dialog.querySelector('#meal-title');
  const title = heading.textContent;
  const hint = form.previousElementSibling;
  const choice = options.querySelector('[data-action=custom-workout]');
  const editor = document.createElement('form');
  editor.id = 'custom-workout';
  editor.hidden = true;
  editor.innerHTML = `<div class="stack">
    <button type="button" class="text" data-back>Volver</button>
    <label>Tipo de entrenamiento<select name="type" required>
      <option value="" disabled selected>Elegí una actividad</option>
      ${types.map(type => `<option>${type}</option>`).join('')}
    </select></label>
    <label hidden>Actividad<input name="activity" maxlength="100" disabled required></label>
    <label>Duración (minutos)<input name="minutes" required type="number" inputmode="numeric" min="1" max="720"></label>
    <label>Calorías quemadas (kcal)<input name="calories" required type="number" inputmode="numeric" min="1" max="10000"></label>
    <p class="error" role="alert" hidden></p>
    <button type="submit" class="primary wide">Guardar entrenamiento</button>
  </div>`;
  form.after(editor);
  const { type, activity, minutes, calories } = editor.elements;
  const back = editor.querySelector('[data-back]');
  const submit = editor.querySelector('[type=submit]');
  const error = editor.querySelector('[role=alert]');
  type.onchange = () => {
    activity.disabled = activity.parentElement.hidden = type.value !== 'Otro';
  };
  function toggle(editing) {
    heading.textContent = editing ? 'Entrenamiento personalizado' : title;
    form.hidden = hint.hidden = editing;
    editor.hidden = !editing;
    dialog.scrollTop = 0;
    (editing ? type : choice).focus({ preventScroll: true });
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      (editing ? editor : form).animate?.([
        { opacity: 0, transform: `translateX(${editing ? 16 : -16}px)` },
        { opacity: 1, transform: 'none' }
      ], { duration: 180, easing: 'ease-out' });
    }
  }
  choice.onclick = () => toggle(true);
  back.onclick = () => toggle(false);
  let previous, receipt;
  editor.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const body = { date, type: activity.disabled ? type.value : activity.value.trim(),
      minutes: minutes.valueAsNumber, calories: calories.valueAsNumber };
    error.hidden = true;
    back.disabled = submit.disabled = true;
    try {
      const json = JSON.stringify(body);
      if (previous !== json) {
        receipt = await submissionHash(crypto.randomUUID());
        previous = json;
      }
      await save(body, receipt, editor);
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      back.disabled = submit.disabled = false;
    }
  };
}
