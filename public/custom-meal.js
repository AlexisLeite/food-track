import { submissionHash } from './outbox.js';

export function bindCustomMeal(form, date, save) {
  const options = form.querySelector('[data-input-options]');
  options.insertAdjacentHTML('beforeend', `
    <div class="voice-control custom-choice">
      <button type="button" class="composer-action" data-action="custom-meal" aria-label="Personalizada" title="Personalizada">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 5h3m4 0h11M3 12h11m4 0h3M3 19h5m4 0h9"/>
          <circle cx="8" cy="5" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="19" r="2"/>
        </svg>
      </button>
      <p class="voice-status">Personalizada</p>
    </div>`);
  const choice = options.querySelector('[data-action=custom-meal]');
  const editor = document.createElement('form');
  editor.id = 'custom-meal';
  editor.hidden = true;
  editor.innerHTML = `
    <button type="button" class="text" data-back>Volver</button>
    <label>Nombre<input name="name" required maxlength="120" autocomplete="off"></label>
    <div class="custom-fields">
      <label>Calorías (kcal)<input name="calories" type="number" inputmode="numeric" min="0" max="10000" required></label>
      <label>Peso (g)<input name="grams" type="number" inputmode="decimal" step="0.1" min="0.1" max="10000" placeholder="Opcional"></label>
    </div>
    <fieldset><legend>Macros en gramos (opcional)</legend>
      <div class="custom-fields">
        <label>Proteínas<input name="protein" type="number" inputmode="decimal" step="0.1" min="0" max="2500"></label>
        <label>Grasas<input name="fat" type="number" inputmode="decimal" step="0.1" min="0" max="2500"></label>
        <label>Carbohidratos<input name="carbs" type="number" inputmode="decimal" step="0.1" min="0" max="2500"></label>
      </div>
    </fieldset>
    <p class="error" role="alert" hidden></p>
    <button type="submit" class="primary wide">Guardar comida</button>`;
  form.after(editor);
  const heading = form.closest('dialog').querySelector('#meal-title');
  const back = editor.querySelector('[data-back]');
  const submit = editor.querySelector('[type=submit]');
  const error = editor.querySelector('[role=alert]');
  const originalTitle = heading.textContent;
  const body = form.parentElement;
  const dialog = form.closest('dialog');
  let motion = [];
  function switchPanel(editing) {
    const start = body.offsetHeight;
    const width = dialog.offsetWidth;
    motion.forEach(animation => animation.cancel());
    heading.textContent = editing ? 'Comida personalizada' : originalTitle;
    form.hidden = editing;
    editor.hidden = !editing;
    const incoming = editing ? editor : form;
    const focus = editing ? editor.elements.namedItem('name') : choice;
    dialog.scrollTop = 0;
    focus.focus({ preventScroll: true });
    if (!body.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timing = { duration: 200, easing: 'cubic-bezier(.22,.61,.36,1)' };
    motion = [
      dialog.animate([{ maxWidth: width + 'px' }, { maxWidth: dialog.offsetWidth + 'px' }], timing),
      body.animate([{ height: start + 'px', overflow: 'hidden' },
                    { height: body.offsetHeight + 'px', overflow: 'hidden' }], timing),
      incoming.animate([{ opacity: 0, transform: `translateX(${editing ? 16 : -16}px)` },
                        { opacity: 1, transform: 'none' }], timing),
      heading.animate([{ opacity: 0 }, { opacity: 1 }], timing)
    ];
  }
  choice.onclick = () => switchPanel(true);
  back.onclick = () => switchPanel(false);
  let lastBody, receipt;
  editor.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    error.hidden = true;
    const body = { date, name: editor.elements.namedItem('name').value.trim() };
    for (const input of editor.querySelectorAll('input[type=number]')) {
      if (input.value !== '') body[input.name] = input.valueAsNumber;
    }
    back.disabled = submit.disabled = true;
    try {
      const json = JSON.stringify(body);
      if (json !== lastBody) {
        receipt = await submissionHash(crypto.randomUUID());
        lastBody = json;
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
