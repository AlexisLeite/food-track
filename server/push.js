import { sendNotification } from 'web-push';
import { transaction } from './database.js';

export function pushConfig({ VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = process.env) {
  return publicKey && privateKey ? { publicKey, privateKey, subject: 'mailto:comida@gim.uy' } : null;
}

function validEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 2048 || !URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  // Never use an arbitrary client-supplied destination for server requests.
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
    /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)?push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(url.hostname);
}

export function installPush(app, db, fail, config) {
  app.put('/api/push', async (req, res) => {
    if (!config) throw fail(503, 'Avisos no disponibles.');
    const { endpoint, keys } = req.body || {};
    if (!validEndpoint(endpoint) || typeof keys?.p256dh !== 'string' || typeof keys.auth !== 'string' ||
        !/^[\w-]{87}$/.test(keys.p256dh) || !/^[\w-]{22}$/.test(keys.auth)) throw fail(400, 'Suscripción inválida.');
    await transaction(db, async () => {
      await db.prepare('DELETE FROM push_subscriptions WHERE session_token=? AND endpoint<>?').run(req.sessionHash, endpoint);
      await db.prepare(`INSERT INTO push_subscriptions(endpoint,session_token,p256dh,auth) VALUES(?,?,?,?)
        ON CONFLICT(endpoint) DO UPDATE SET session_token=excluded.session_token,p256dh=excluded.p256dh,auth=excluded.auth`)
        .run(endpoint, req.sessionHash, keys.p256dh, keys.auth);
    });
    res.json({ ok: true });
  });
  app.delete('/api/push', async (req, res) => {
    await db.prepare('DELETE FROM push_subscriptions WHERE session_token=?').run(req.sessionHash);
    res.json({ ok: true });
  });
}

export function pushSender(config) {
  return config && (subscription => sendNotification(subscription, 'CalorIA', {
    vapidDetails: config, TTL: 1800, timeout: 10000, topic: 'comida-diario'
  }));
}

export async function notifyDevices(db, send, date, now) {
  const eligible = `(reminder_date IS NULL OR reminder_date<?) AND session_token IN
    (SELECT s.token FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.expires>? AND u.email IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM meals m WHERE m.user_id=u.id AND m.date=?))`;
  const devices = await db.prepare(`SELECT * FROM push_subscriptions WHERE ${eligible}`).all(date, now, date);
  for (const { endpoint, session_token, p256dh, auth } of devices) {
    const claim = await db.prepare(`UPDATE push_subscriptions SET reminder_date=?
      WHERE endpoint=? AND session_token=? AND ${eligible}`).run(date, endpoint, session_token, date, now, date);
    if (!claim.changes) continue;
    try {
      await send({ endpoint, keys: { p256dh, auth } });
    } catch (error) {
      if ([404, 410].includes(error.statusCode)) {
        await db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND session_token=?').run(endpoint, session_token);
      } else {
        console.error('Falló el aviso push de CalorIA.', error.statusCode);
        await db.prepare('UPDATE push_subscriptions SET reminder_date=NULL WHERE endpoint=? AND session_token=? AND reminder_date=?')
          .run(endpoint, session_token, date);
      }
    }
  }
}
