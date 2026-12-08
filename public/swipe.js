export function bindAppSwipe(root, { canChangeDay, onDaySwipe, canOpenProfile, onProfileSwipe }) {
  let gesture = null, suppressClickUntil = 0;
  const reset = () => { gesture = null; };
  const enabled = fromLeftEdge => fromLeftEdge ? canOpenProfile() : canChangeDay();
  root.addEventListener('touchstart', event => {
    reset();
    if (event.touches.length !== 1 || event.target.closest('input,textarea,select,[contenteditable],.date-nav')) return;
    const touch = event.touches[0];
    const fromLeftEdge = touch.clientX < 32;
    if (!enabled(fromLeftEdge)) return;
    if (!fromLeftEdge && (touch.clientX > innerWidth - 24 || !event.target.closest('.daily-section'))) return;
    gesture = { x: touch.clientX, y: touch.clientY, started: Date.now(), fromLeftEdge };
  }, { passive: true });
  root.addEventListener('touchmove', event => {
    if (!gesture) return;
    if (event.touches.length !== 1 || !enabled(gesture.fromLeftEdge)) return reset();
    const dx = event.touches[0].clientX - gesture.x, dy = event.touches[0].clientY - gesture.y;
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) return reset();
    const distance = gesture.fromLeftEdge ? dx : Math.abs(dx);
    if (distance > 12 && distance > Math.abs(dy) * 1.5 && event.cancelable) event.preventDefault();
  }, { passive: false });
  root.addEventListener('touchend', event => {
    const current = gesture; reset();
    if (!current || !enabled(current.fromLeftEdge) || event.touches.length || event.changedTouches.length !== 1) return;
    const dx = event.changedTouches[0].clientX - current.x, dy = event.changedTouches[0].clientY - current.y;
    const distance = current.fromLeftEdge ? dx : Math.abs(dx);
    if (distance < 60 || distance < Math.abs(dy) * 1.5 || Date.now() - current.started > 700) return;
    suppressClickUntil = Date.now() + 400;
    if (current.fromLeftEdge) onProfileSwipe();
    else onDaySwipe(dx < 0 ? 1 : -1);
  }, { passive: true });
  root.addEventListener('touchcancel', reset, { passive: true });
  root.addEventListener('click', event => {
    if (Date.now() < suppressClickUntil) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
}
