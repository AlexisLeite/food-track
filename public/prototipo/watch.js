// Only the preview host publishes a revision. Keep the current UI until all
// replacement styles have loaded and the new diary module is available.
let applied;
let attempt = 0;
let busy = false;
let nextCheck = 0;

async function refresh(revision) {
  const links = [...document.querySelectorAll('link[rel=stylesheet]')];
  const replacements = links.map((link) => link.cloneNode());
  const key = revision + '-' + attempt;
  try {
    const [diary] = await Promise.all([
      import('./diario.js?v=' + key),
      ...replacements.map(
        (link, index) =>
          new Promise((resolve, reject) => {
            link.media = 'not all';
            link.href = links[index].href.split('?')[0] + '?v=' + key;
            const timeout = setTimeout(() => reject(new Error('Tiempo agotado')), 8000);
            link.onload = () => {
              clearTimeout(timeout);
              resolve();
            };
            link.onerror = () => {
              clearTimeout(timeout);
              reject(new Error(link.href));
            };
            links[index].after(link);
          })
      )
    ]);
    replacements.forEach((link, index) => {
      link.media = links[index].media;
      links[index].remove();
    });
    document.querySelector('meta[name=theme-color]').content = getComputedStyle(
      document.documentElement
    ).backgroundColor;
    window.dispatchEvent(new CustomEvent('diary-update', { detail: diary }));
  } catch (error) {
    replacements.forEach((link) => link.remove());
    throw error;
  }
}

async function check() {
  if (busy || document.hidden || Date.now() < nextCheck) return;
  busy = true;
  try {
    const response = await fetch('./watch.json?t=' + Date.now(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000)
    });
    if (!response.ok) throw new Error('watch ' + response.status);
    const revision = await response.json();
    if (!Number.isSafeInteger(revision)) throw new Error('Versión inválida');
    if (applied !== revision) {
      await refresh(revision);
      applied = revision;
    }
    attempt = 0;
  } catch (error) {
    console.warn('Reintentando actualización de Comida', error);
    nextCheck = Date.now() + Math.min(10000, 1000 * ++attempt);
  } finally {
    busy = false;
  }
}
if (location.hostname === 'dcomida.gim.uy' || location.hostname === '127.0.0.1') {
  setInterval(check, 1200);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('online', check);
  check();
}
