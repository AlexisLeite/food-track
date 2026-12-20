function show(root, title, fields, submit, onSubmit, back, cancel = 'Volver al inicio de sesión') {
  root.innerHTML = `<section class="auth"><h1>Comida</h1><form class="stack">
    <h2>${title}</h2>${fields}
    <p class="error" role="alert" hidden></p><button class="primary" type="submit">${submit}</button>
    <button class="text" type="button">${cancel}</button></form></section>`;
  const form = root.querySelector('form');
  const button = form.querySelector('[type=submit]');
  const error = form.querySelector('[role=alert]');
  form.querySelector('button:last-child').onclick = back;
  form.onsubmit = async event => {
    event.preventDefault();
    button.disabled = true;
    error.hidden = true;
    try {
      await onSubmit(Object.fromEntries(new FormData(form)));
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
      button.disabled = false;
    }
  };
  form.querySelector('input').focus();
}

export function collectEmail(root, api, done) {
  async function request(email) {
    try {
      await api('/api/email', { method: 'PUT', body: { email } });
    } catch (error) {
      if (error.status === 429) throw Error('Esperá un minuto antes de pedir otro código.');
      throw Error('No pudimos enviar el código. Revisá tu correo e intentá de nuevo.');
    }
    show(root, 'Verificá tu correo', `
      <p>Enviamos un código a <strong></strong>. Vence en 15 minutos. Revisá también el spam.</p>
      <div><label for="verification">Código de 6 dígitos</label>
      <input id="verification" name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required></div>
      <button type="button" class="text" id="resend">Reenviar código</button>`, 'Verificar y continuar',
    async ({ code }) => {
      try {
        await api('/api/email/verify', { method: 'POST', body: { email, code } });
      } catch (error) {
        if (error.status === 400) throw Error('Código incorrecto o vencido. Revisalo o pedí otro.');
        throw error;
      }
      await done();
    }, () => collectEmail(root, api, done), 'Cambiar correo');
    root.querySelector('strong').textContent = email;
    const resend = root.querySelector('#resend');
    resend.onclick = async () => {
      resend.disabled = true;
      try {
        await request(email);
      } catch (e) {
        const alert = root.querySelector('[role=alert]');
        alert.textContent = e.message;
        alert.hidden = false;
        resend.disabled = false;
      }
    };
  }
  show(root, 'Agregá tu correo', `
    <p>Verificá tu correo para continuar. Lo usaremos para recuperar tu contraseña y recordarte a las 21:00 de Uruguay si no registraste comidas ese día.</p>
    <div><label for="email">Correo electrónico</label>
    <input type="email" name="email" id="email" autocomplete="email" maxlength="254" required></div>`, 'Enviar código',
  ({ email }) => request(email), async () => {
    await api('/api/logout', { method: 'POST' });
    location.reload();
  }, 'Cerrar sesión');
}

export function recover(root, api, back) {
  show(root, 'Recuperá tu contraseña', `
    <p>Ingresá tu usuario para recibir un código por correo.</p>
    <div><label for="recover-user">Usuario</label>
    <input id="recover-user" name="username" autocomplete="username" required maxlength="32"></div>`,
  'Enviar código', async ({ username }) => {
    try {
      await api('/api/recovery', { method: 'POST', body: { username } });
    } catch {
      throw Error('No pudimos solicitar el código. Intentá más tarde.');
    }
    show(root, 'Elegí una contraseña', `
      <p>Si tu usuario tiene correo, recibirás un código válido por 15 minutos. Revisá también el spam.</p>
      <div><label for="code">Código de recuperación</label>
      <input id="code" name="code" autocomplete="one-time-code" required pattern="[a-fA-F0-9]{16}"></div>
      <div><label for="new-password">Nueva contraseña</label>
      <input id="new-password" name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="128">
      <small>Al menos 10 caracteres.</small></div>
      <div><label for="repeat-password">Repetí la contraseña</label>
      <input id="repeat-password" name="repeat" type="password" autocomplete="new-password" required></div>`,
    'Cambiar contraseña', async ({ code, password, repeat }) => {
      if (password !== repeat) throw Error('Las contraseñas no coinciden.');
      try {
        await api('/api/recovery/reset', { method: 'POST', body: { username, code, password } });
      } catch (e) {
        if (e.status === 400) throw Error('Código incorrecto o vencido. Solicitá otro desde el inicio de sesión.');
        throw e;
      }
      back();
      root.querySelector('h2').insertAdjacentHTML('afterend', '<p role="status">Contraseña actualizada. Iniciá sesión con tu nueva contraseña.</p>');
    }, back);
  }, back);
}
