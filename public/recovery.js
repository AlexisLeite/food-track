function show(root, title, fields, submit, onSubmit, back, cancel = 'Volver al inicio de sesión') {
  root.innerHTML = `<section class="auth"><h1>CalorIA</h1><form class="stack">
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

export function collectEmail(root, api, account, check) {
  function waiting(email) {
    root.innerHTML = `<section class="auth"><h1>CalorIA</h1><div class="stack">
      <h2>Revisá tu correo</h2>
      <p>Enviamos un enlace a <strong></strong>. Tocá «Verificar mi correo» para continuar. Vence en 30 minutos.</p>
      <small>Esta pantalla se actualizará automáticamente. Si el mensaje no aparece, revisá el spam.</small>
      <p class="error" role="alert" hidden></p>
      <button class="primary" type="button" id="resend">Reenviar enlace</button>
      <button class="text" type="button" id="change-email">Cambiar correo</button>
    </div></section>`;
    root.querySelector('strong').textContent = email;
    const resend = root.querySelector('#resend');
    const alert = root.querySelector('[role=alert]');
    const controller = new AbortController();
    let busy = false;
    async function refresh() {
      if (!resend.isConnected) return stop();
      if (busy || document.hidden) return;
      busy = true;
      try {
        if (await check()) stop();
      } catch {
        // Retry transient network failures on the next tick.
      } finally {
        busy = false;
      }
    }
    const timer = setInterval(refresh, 4000);
    function stop() {
      clearInterval(timer);
      controller.abort();
    }
    document.addEventListener('visibilitychange', refresh, { signal: controller.signal });
    window.addEventListener('focus', refresh, { signal: controller.signal });
    root.querySelector('#change-email').onclick = () => {
      stop();
      edit();
    };
    resend.onclick = async () => {
      resend.disabled = true;
      alert.hidden = true;
      try {
        await request(email);
        resend.textContent = 'Enlace reenviado';
      } catch (error) {
        alert.textContent = error.message;
        alert.hidden = false;
      } finally {
        resend.disabled = false;
      }
    };
  }
  async function request(email) {
    try {
      await api('/api/email', { method: 'PUT', body: { email } });
    } catch (error) {
      if (error.status === 429) throw Error('Esperá un minuto antes de pedir otro enlace.');
      if (error.status === 409) return check();
      throw Error('No pudimos enviar el enlace. Revisá tu correo e intentá de nuevo.');
    }
    account.pendingEmail = email;
  }
  function edit() {
    show(root, 'Agregá tu correo', `
      <p>Verificá tu correo para continuar. Lo usaremos para recuperar tu contraseña y recordarte a las 21:00 de Uruguay si no registraste comidas ese día.</p>
      <div><label for="email">Correo electrónico</label>
      <input type="email" name="email" id="email" autocomplete="email" maxlength="254" required></div>`, 'Enviar enlace',
    async ({ email }) => {
      const field = root.querySelector('#email');
      await request(email);
      if (field.isConnected) waiting(email);
    }, async () => {
      await api('/api/logout', { method: 'POST' });
      location.reload();
    }, 'Cerrar sesión');
    root.querySelector('#email').value = account.pendingEmail || '';
  }
  if (account.pendingEmail) waiting(account.pendingEmail);
  else edit();
}

export async function activateEmail(root, api, token) {
  history.replaceState(null, '', location.pathname + location.search);
  root.setAttribute('aria-busy', 'false');
  root.innerHTML = '<section class="auth"><h1>CalorIA</h1><p role="status">Verificando tu correo…</p></section>';
  const status = root.querySelector('[role=status]');
  try {
    await api('/api/email/verify', { method: 'POST', body: { token } });
    status.textContent = 'Correo verificado. Ya podés volver a CalorIA en tu dispositivo.';
    try {
      const { user } = await api('/api/me');
      if (!user.needsEmail) location.replace('/');
    } catch {
      // A link opened on another device does not sign the recipient in.
    }
  } catch (error) {
    const invalid = error.status === 400;
    status.textContent = invalid ? 'Este enlace venció o ya se usó. Volvé a CalorIA para solicitar otro si lo necesitás.'
      : 'No pudimos verificar el correo. Intentá de nuevo.';
    const button = document.createElement('button');
    button.textContent = invalid ? 'Volver a CalorIA' : 'Reintentar';
    button.onclick = () => invalid ? location.replace('/') : activateEmail(root, api, token);
    status.after(button);
  }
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

export function acceptInvitation(root, api, token) {
  history.replaceState(null, '', location.pathname + location.search);
  root.setAttribute('aria-busy', 'false');
  show(root, 'Elegí tu contraseña', `
    <div><label for="first-password">Contraseña</label>
      <input type="password" id="first-password" name="password" autocomplete="new-password" minlength="10" maxlength="128" required>
      <small>Al menos 10 caracteres.</small></div>
    <div><label for="first-confirm">Repetí la contraseña</label>
      <input type="password" id="first-confirm" name="confirmPassword" autocomplete="new-password" minlength="10" maxlength="128" required></div>`,
  'Guardar y continuar', async ({ password, confirmPassword }) => {
    if (password !== confirmPassword) throw Error('Las contraseñas no coinciden.');
    try {
      await api('/api/invitation', { method: 'POST', body: { token, password, confirmPassword } });
    } catch (error) {
      if (error.status === 400) throw Error('Este enlace venció o ya se usó. Pedí una nueva invitación.');
      throw error;
    }
    location.replace('/');
  }, () => location.replace('/'));
}
