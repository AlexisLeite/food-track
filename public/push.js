let connection;

export function bindPush(container, user, api, settings = false) {
  if (!user.pushKey) return;
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
    if (settings) container.textContent = 'Este navegador no admite avisos. En iPhone, agregá CalorIA a la pantalla de inicio y abrila desde ahí.';
    return;
  }
  const preference = 'comida.push.' + user.id;
  const enabled = () => localStorage.getItem(preference) !== 'off';
  const permission = () => Notification.permission;
  const box = document.createElement('section');
  box.className = 'settings-card stack';
  container.prepend(box);
  const sync = async () => {
    if (connection?.user === user) return connection.promise;
    const promise = (async () => {
      await navigator.serviceWorker.register('/push-worker.js');
      const registration = await navigator.serviceWorker.ready;
      const manager = registration.pushManager;
      const subscription = await manager.getSubscription() || await manager.subscribe({
        userVisibleOnly: true, applicationServerKey: user.pushKey
      });
      await api('/api/push', { method: 'PUT', body: subscription.toJSON() });
    })();
    connection = { user, promise };
    try { await promise; }
    catch (error) {
      if (connection?.promise === promise) connection = null;
      throw error;
    }
  };
  function paint(error = '') {
    const on = enabled();
    const allowed = permission() === 'granted';
    const blocked = permission() === 'denied';
    box.hidden = !settings && (!on || blocked || (allowed && !error));
    if (box.hidden) return;
    box.innerHTML = `<h3>Avisos del diario</h3>
      <p class="hint">Si no registraste comidas, te avisaremos a las 21:00 de Uruguay en este dispositivo.</p>
      <p role="status"></p>
      <div class="grid">
        <button type="button" data-push="allow" class="primary">Permitir avisos</button>
        <button type="button" data-push="toggle"></button>
      </div>`;
    const status = box.querySelector('[role=status]');
    status.textContent = error || (!on ? 'Desactivados' : blocked ? 'El navegador bloqueó los avisos. Permitilos en los ajustes del sitio.'
      : allowed ? 'Activados' : 'Falta el permiso del navegador.');
    const allow = box.querySelector('[data-push=allow]');
    const toggle = box.querySelector('[data-push=toggle]');
    allow.hidden = !on || blocked || (allowed && !error);
    allow.textContent = allowed ? 'Reintentar' : 'Permitir avisos';
    toggle.textContent = on ? 'Desactivar' : 'Activar';
    async function change(enable) {
      allow.disabled = toggle.disabled = true;
      try {
        if (enable) {
          localStorage.removeItem(preference);
          if (permission() === 'default') await Notification.requestPermission();
          if (permission() === 'granted') await sync();
        } else {
          await connection?.promise?.catch(() => {});
          await api('/api/push', { method: 'DELETE' });
          connection = null;
          localStorage.setItem(preference, 'off');
        }
        paint();
      } catch {
        paint('No se pudo actualizar el aviso. Volvé a intentarlo.');
      }
    }
    allow.onclick = () => change(true);
    toggle.onclick = () => change(!on);
  }
  paint();
  if (enabled() && permission() === 'granted') {
    sync().catch(() => paint('No pudimos activar los avisos. Volvé a intentarlo.'));
  }
}
