// Both charts use UTC coordinates for calendar dates, independent of the browser's time zone.
export function calendarGuides(start, days, x, top, bottom) {
  if (days !== 30 && days !== 90) return '';
  const date = new Date(start);
  const lines = [];
  for (let index = 0; index < days; index++) {
    const boundary = days === 30 ? date.getUTCDay() === 0 : date.getUTCDate() === 1;
    if (boundary) {
      const position = x(index);
      lines.push(`<line class="chart-calendar" x1="${position}" x2="${position}" y1="${top}" y2="${bottom}"/>`);
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return lines.join('');
}
