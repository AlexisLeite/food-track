import { notifyDevices, pushConfig, pushSender } from './push.js';
import { brevoSender } from './recovery.js';

const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Montevideo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', hourCycle: 'h23'
});

export async function sendReminders(db, send, now = new Date(), push = null) {
  const { year, month, day, hour } = Object.fromEntries(clock.formatToParts(now).map(p => [p.type, p.value]));
  if (hour !== '21') return;
  const date = [year, month, day].join('-');
  await Promise.all([
    push && notifyDevices(db, push, date, now.getTime()),
    send && emailReminders(db, send, date)
  ]);
}

async function emailReminders(db, send, date) {
  const eligible = `email IS NOT NULL AND (reminder_date IS NULL OR reminder_date<?)
    AND NOT EXISTS (SELECT 1 FROM meals WHERE user_id=users.id AND date=?)`;
  const recipients = await db.prepare(`SELECT id,email FROM users WHERE ${eligible}`).all(date, date);
  for (const { id, email } of recipients) {
    // Recheck at dispatch and claim once across concurrent workers and restarts.
    const claim = await db.prepare(`UPDATE users SET reminder_date=? WHERE id=? AND email=? AND ${eligible}`)
      .run(date, id, email, date, date);
    if (!claim.changes) continue;
    try {
      await send(email, null, null, 'reminder');
    } catch {
      console.error('No se pudo enviar un recordatorio de CalorIA.');
      await db.prepare('UPDATE users SET reminder_date=NULL WHERE id=? AND reminder_date=?').run(id, date);
    }
  }
}

export function startReminders(db) {
  const send = brevoSender();
  const push = pushSender(pushConfig());
  if ((!push && !send) || process.env.FOODTRACK_REMINDERS !== 'true') return async () => {};
  let active;
  function tick() {
    active ??= sendReminders(db, send, new Date(), push)
      .catch(() => console.error('Error al consultar recordatorios.'))
      .finally(() => { active = null; });
  }
  tick();
  const timer = setInterval(tick, 60000);
  timer.unref();
  return async () => { clearInterval(timer); await active; };
}
