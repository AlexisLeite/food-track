const fmt = (value) => new Intl.NumberFormat('es-UY').format(value);
let sequence = 0;

export function calorieBudgetClass(total, target, maintenance) {
  if (!Number.isFinite(total) || !Number.isFinite(target)) return '';
  if (total <= target) return 'within-budget';
  if (!Number.isFinite(maintenance)) return '';
  return total > maintenance ? 'over-budget' : 'within-maintenance';
}

export function calorieProgressMarkup({ total, target, maintenance, unavailable = false }) {
  if (unavailable)
    return '<div class="calorie-progress unavailable" aria-hidden="true"><div class="calorie-track"></div></div>';
  const showMaintenance = total > target && Number.isFinite(maintenance) && maintenance > 0;
  const maximum = Math.max(total, target, showMaintenance ? maintenance : 0, 1);
  const position = (value) => Math.min(100, Math.max(0, (value / maximum) * 100));
  const consumed = position(total),
    goal = position(target);
  const maintenancePosition = showMaintenance ? position(maintenance) : goal;
  const gradientEnd = Math.max(goal, maintenancePosition);
  const gradientId = `calorie-gradient-${++sequence}`;
  const arrow = (x, value, label, className, opacity = 1) =>
    `<path class="calorie-goal ${className}" transform="translate(${x} 0)" opacity="${opacity}" d="M-1.4 0h2.8L0 4z">${opacity ? `<title>${label}: ${fmt(value)} kcal</title>` : ''}</path>`;
  return `<div class="calorie-progress">
    <svg class="calorie-meter" data-bar="continuous" viewBox="-1 0 102 8" preserveAspectRatio="none" role="meter"
      aria-label="Calorías consumidas" aria-valuemin="0" aria-valuemax="${maximum}" aria-valuenow="${total}"
      aria-valuetext="${fmt(total)} kcal consumidas; objetivo ${fmt(target)} kcal${showMaintenance ? `; mantenimiento ${fmt(maintenance)} kcal` : ''}">
      <defs><linearGradient id="${gradientId}" gradientUnits="userSpaceOnUse" x1="0" x2="100" y1="0" y2="0">
        <stop offset="${goal / 100}" class="calorie-gradient-start"/>
        <stop offset="${gradientEnd / 100}" class="calorie-gradient-end"/>
      </linearGradient></defs>
      <rect class="calorie-track" x="0" y="5" width="100" height="2" rx="1"/>
      <rect class="calorie-fill" x="0" y="5" width="${consumed}" height="2" rx="1" fill="url(#${gradientId})"/>
      ${arrow(goal, target, 'Objetivo', 'calorie-goal-target')}
      ${arrow(maintenancePosition, maintenance, 'Mantenimiento', 'calorie-goal-maintenance', showMaintenance ? 1 : 0)}
    </svg></div>`;
}

// Only interpolate compatible SVGs. HMR can leave a previous layout on screen.
export function animateProgress(previous, meter) {
  if (!meter || previous?.dataset.bar !== 'continuous' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  function geometry(svg) {
    return {
      width: svg.querySelector('.calorie-fill').width.baseVal.value,
      goal: svg.querySelector('.calorie-goal-target').transform.baseVal.getItem(0).matrix.e,
      maintenance: svg.querySelector('.calorie-goal-maintenance').transform.baseVal.getItem(0).matrix.e,
      opacity: Number(svg.querySelector('.calorie-goal-maintenance').getAttribute('opacity'))
    };
  }
  const start = geometry(previous), end = geometry(meter);
  if (Object.keys(start).every(key => start[key] === end[key])) return;
  const fill = meter.querySelector('.calorie-fill');
  const target = meter.querySelector('.calorie-goal-target');
  const marker = meter.querySelector('.calorie-goal-maintenance');
  const green = meter.querySelector('.calorie-gradient-start');
  const red = meter.querySelector('.calorie-gradient-end');
  const from = performance.now();
  function frame(now) {
    if (!meter.isConnected) return;
    const t = Math.min(1, Math.max(0, (now - from) / 150));
    const interpolate = key => start[key] + (end[key] - start[key]) * t;
    const goal = interpolate('goal'), maintenance = interpolate('maintenance');
    fill.setAttribute('width', interpolate('width'));
    target.setAttribute('transform', `translate(${goal} 0)`);
    marker.setAttribute('transform', `translate(${maintenance} 0)`);
    marker.setAttribute('opacity', interpolate('opacity'));
    green.setAttribute('offset', goal / 100);
    red.setAttribute('offset', Math.max(goal, maintenance) / 100);
    if (t < 1) requestAnimationFrame(frame);
  }
  frame(from);
}
