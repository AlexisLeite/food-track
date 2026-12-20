// Read an unambiguous whole-entry total, with the most recent correction first.
export function declaredCalories(...entries) {
  for (const entry of entries.reverse()) {
    const amounts = [...entry.matchAll(/(?<![\p{L}\d.,+−-])([0-9]+)\s*(?:kcal|(?:kilo)?calor[ií]as?)\b/giu)];
    if (!amounts.length) continue;
    const [amount] = amounts;
    const before = entry.slice(0, amount.index);
    const after = entry.slice(amount.index + amount[0].length);
    if (amounts.length > 1 ||
        /(?:\d\s*(?:a|y|o|–|—|-)|\b(?:no|aprox\.?|aproximadamente|unas?|alrededor de|cerca de|menos de|más de))\s*$/iu.test(before) ||
        /^\s*(?:\/|(?:por|cada|aprox\.?|aproximadamente)\b)/iu.test(after)) return null;
    const calories = Number(amount[1]);
    return Number.isSafeInteger(calories) ? calories : null;
  }
  return null;
}
