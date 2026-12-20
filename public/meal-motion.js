const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const offset = x => ({ transform: `translateX(${x}px)` });
const settle = { duration: 180, easing: 'cubic-bezier(.2,.65,.35,1)' };

function stripActions(node) {
  for (const row of [node, ...node.querySelectorAll('[data-meal], [data-workout]')]) {
    row.removeAttribute('data-meal');
    row.removeAttribute('data-workout');
  }
}

function ghost(node) {
  node.inert = true;
  node.setAttribute('aria-hidden', 'true');
  stripActions(node);
  node.classList.add('meal-ghost');
  return node;
}

export function captureRows(list) {
  if (!list || reduced() || !list.animate) return;
  const top = list.getBoundingClientRect().top;
  return new Map([...list.querySelectorAll('[data-meal], [data-workout]')].map(row =>
    [row.dataset.meal ?? row.dataset.workout, { row, y: row.getBoundingClientRect().top - top }]));
}

export function animateRows(list, previous) {
  if (!previous) return;
  const top = list.getBoundingClientRect().top;
  for (const row of list.querySelectorAll('[data-meal], [data-workout]')) {
    const old = previous.get(row.dataset.meal ?? row.dataset.workout);
    if (!old) {
      row.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], settle);
      continue;
    }
    previous.delete(row.dataset.meal ?? row.dataset.workout);
    const dy = old.y - (row.getBoundingClientRect().top - top);
    if (dy) row.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], settle);
  }
  for (const { row, y } of previous.values()) {
    const copy = ghost(row.cloneNode(true));
    copy.style.top = y + 'px';
    list.append(copy);
    const fade = copy.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px)' }], 130);
    fade.onfinish = fade.oncancel = () => copy.remove();
  }
}

export function dayMotion(root, signal, { enabled, preview, navigate }) {
  let gesture, drag, suppressUntil = 0;
  const panel = () => root.querySelector('.meals');
  function release(cancelled) {
    gesture = null;
    if (!drag) return;
    const { list, other, dx, width, direction } = drag;
    drag = null;
    list.style.transform = '';
    other.remove();
    if (cancelled && list.isConnected) {
      list.animate([offset(dx), offset(0)], settle);
      if (other.innerHTML) {
        list.after(other);
        const back = other.animate([offset(dx + direction * width), offset(direction * width)], settle);
        back.onfinish = back.oncancel = () => other.remove();
      }
    }
  }
  function move(dx) {
    const direction = dx < 0 ? 1 : -1;
    if (drag && drag.direction !== direction) releaseDrag();
    if (!drag) {
      const list = panel();
      const other = ghost(document.createElement('div'));
      other.innerHTML = preview(direction);
      stripActions(other);
      list.after(other);
      drag = { list, other, direction, width: list.offsetWidth };
    }
    const { list, other, width } = drag;
    drag.dx = -direction * Math.min(width, Math.abs(dx));
    list.style.transform = offset(drag.dx).transform;
    other.style.transform = offset(drag.dx + direction * width).transform;
  }
  function releaseDrag() {
    const current = gesture;
    release(false);
    gesture = current;
  }
  root.addEventListener('touchstart', event => {
    release(false);
    if (!enabled() || event.touches.length !== 1 || !panel() ||
        event.target.closest('input,textarea,select,[contenteditable],.date-nav') ||
        !event.target.closest('.daily-section')) return;
    const { clientX: x, clientY: y } = event.touches[0];
    if (x >= 24 && x <= innerWidth - 24) gesture = { x, y };
  }, { passive: true, signal });
  root.addEventListener('touchmove', event => {
    if (!gesture) return;
    if (event.touches.length !== 1 || !enabled()) return release(true);
    const dx = event.touches[0].clientX - gesture.x;
    const dy = event.touches[0].clientY - gesture.y;
    if (!gesture.horizontal) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) return release(true);
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      gesture.horizontal = true;
    }
    if (event.cancelable) event.preventDefault();
    if (!reduced()) move(dx);
  }, { passive: false, signal });
  root.addEventListener('touchcancel', () => release(true), { signal });
  root.addEventListener('touchend', event => {
    if (!gesture?.horizontal || !enabled() || event.touches.length || event.changedTouches.length !== 1)
      return release(true);
    suppressUntil = Date.now() + 400;
    const dx = event.changedTouches[0].clientX - gesture.x;
    gesture = null;
    if (Math.abs(dx) < 60) return release(true);
    navigate(dx < 0 ? 1 : -1).finally(() => {
      if (!gesture) release(true);
    });
  }, { passive: true, signal });
  root.addEventListener('click', event => {
    if (Date.now() < suppressUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, { capture: true, signal });
  signal.addEventListener('abort', () => release(false));
  return {
    active: () => !!gesture || !!drag,
    finish(direction) {
      const list = panel();
      const dx = drag?.direction === direction ? drag.dx : 0;
      release(false);
      if (!list?.animate || reduced()) return () => [];
      const copy = ghost(list.cloneNode(true));
      const distance = direction * list.offsetWidth;
      return () => {
        const next = panel();
        next.after(copy);
        copy.style.margin = '0';
        const outgoing = copy.animate([offset(dx), offset(-distance)], settle);
        outgoing.onfinish = outgoing.oncancel = () => copy.remove();
        return [outgoing, next.animate([offset(dx + distance), offset(0)], settle)];
      };
    }
  };
}
