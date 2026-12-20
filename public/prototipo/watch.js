const applied = Object.fromEntries(new URL(import.meta.url).searchParams);
const services = {};
function start(module, saved) {
  const lifetime = new AbortController();
  try {
    const app = module.mount(lifetime.signal, services, saved);
    return { module, app, lifetime };
  } catch (error) {
    lifetime.abort();
    throw error;
  }
}
let current = start(await import(applied.js ? './hot.js?v=' + applied.js : './app.js'));

let attempt = 0;
let busy = false;
let nextCheck = 0;

async function refreshStyles(revision) {
  const links = [...document.querySelectorAll('link[rel=stylesheet]')];
  const replacements = links.map((link) => link.cloneNode());
  const key = revision + '-' + attempt;
  try {
    await Promise.all([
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

  } catch (error) {
    replacements.forEach((link) => link.remove());
    throw error;
  }
}

async function refresh(version) {
  if (applied.shell && version.shell !== applied.shell) {
    const saved = current.app.snapshot();
    if (saved && !saved.modal) location.reload();
    return;
  }
  if (version.css !== applied.css) {
    await refreshStyles(version.css);
    applied.css = version.css;
  }
  if (version.js === applied.js) return;
  const module = await import('./hot.js?v=' + version.js + '-' + attempt);
  // Capture at the last moment, including any typing during the download.
  const saved = current.app.snapshot();
  if (!saved) return;
  const previous = current;
  previous.lifetime.abort();
  previous.app.dispose();
  try {
    current = start(module, saved);
    applied.js = version.js;
  } catch (error) {
    current = start(previous.module, saved);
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
    if (!['js', 'css', 'shell'].every(key => /^[a-f0-9]{16}$/.test(revision?.[key])))
      throw new Error('Versión inválida');
    await refresh(revision);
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
