export function usageBudgetMarkup({ budgets }, authorized = true) {
  const row = (kind, label) => {
    const { remaining, limit } = budgets[kind];
    return `<div class="usage-budget-row"><dt>${label}</dt><dd${remaining === 0 ? ' class="usage-exhausted"' : ''} aria-label="${remaining} restantes de ${limit}">${remaining} <span>/ ${limit}</span></dd></div>`;
  };
  return `<h2>Presupuesto disponible</h2>
    ${authorized ? '' : '<p class="hint">El uso de IA no está habilitado para tu usuario.</p>'}
    <dl>
      ${row('food', 'Comidas')}
      ${row('workout', 'Entrenamientos')}
      ${row('clarification', 'Aclaraciones')}
      ${row('chat', 'Chat')}
    </dl>`;
}
