import { randomBytes, createHash, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { transaction } from './database.js';

const derive = promisify(scrypt);
const activationLifetime = 30 * 60000;
const lifetime = 15 * 60000;
const digest = (password, code) => createHash('sha256').update(password + ':' + code).digest('hex');

export function brevoSender({ BREVO_API_KEY, BREVO_FROM_EMAIL } = process.env, request = fetch) {
  if (!BREVO_API_KEY || !BREVO_FROM_EMAIL) return null;
  return async (email, username, code, purpose = 'recovery') => {
    const [subject, textContent] = {
      recovery: ['Recuperá tu contraseña de Comida',
        `Tu código para cambiar la contraseña de ${username} es ${code}. Vence en 15 minutos. No lo compartas. Si no lo pediste, ignorá este correo.`],
      verification: ['Verificá tu correo en Comida',
        `Verificá tu correo para la cuenta ${username} en Comida: ${code}\nEl enlace vence en 30 minutos. Si no lo pediste, ignorá este correo.`],
      reminder: ['¿Te quedó pendiente registrar tus comidas?',
        `Hoy todavía no registraste comidas. Podés completar tu diario en ${process.env.APP_ORIGIN || 'https://comida.gim.uy'}/`]
    }[purpose];
    const response = await request('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'api-key': BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'Comida', email: BREVO_FROM_EMAIL }, to: [{ email }],
        subject, textContent,
        ...(purpose === 'verification' && {
          htmlContent: `<h2>Comida</h2><p>Confirmá tu correo para la cuenta <strong>${username}</strong>.</p>
            <p><a href="${code}" style="display:inline-block;padding:14px 22px;background:#161616;color:white;border-radius:10px;text-decoration:none">Verificar mi correo</a></p>
            <p>El enlace es de un solo uso y vence en 30 minutos. Si no lo pediste, ignorá este correo.</p>`
        })
      })
    });
    if (!response.ok) throw new Error('Brevo HTTP ' + response.status);
  };
}

export function installRecovery(app, db, limit, send, fail) {
  app.post('/api/recovery', limit, async (req, res) => {
    if (!send) throw fail(503, 'El envío de correos no está configurado.');
    const username = String(req.body?.username || '').trim().toLowerCase();
    const user = await db.prepare('SELECT id,email,password FROM users WHERE username=?').get(username);
    if (user?.email) {
      const code = randomBytes(8).toString('hex');
      const now = Date.now();
      const result = await db.prepare(`UPDATE users SET reset_hash=?,reset_expires=?
        WHERE id=? AND password=? AND (reset_expires IS NULL OR reset_expires<=?)`)
        .run(digest(user.password, code), now + lifetime, user.id, user.password, now + lifetime - 60000);
      if (result.changes) {
        void send(user.email, username, code).catch(() => console.error('Falló el envío de recuperación por Brevo.'));
      }
    }
    res.json({ ok: true });
  });

  app.post('/api/recovery/reset', limit, async (req, res) => {
    const { username, code, password } = req.body || {};
    const invalid = () => fail(400, 'Código incorrecto o vencido.');
    if (typeof password !== 'string' || password.length < 10 || password.length > 128 ||
        typeof code !== 'string' || !/^[a-f0-9]{16}$/i.test(code)) throw invalid();
    const user = await db.prepare('SELECT id,password,reset_hash,reset_expires FROM users WHERE username=?')
      .get(String(username).trim().toLowerCase());
    if (!user || user.reset_expires <= Date.now() || user.reset_hash !== digest(user.password, code.toLowerCase())) throw invalid();
    const salt = randomBytes(16).toString('hex');
    const encoded = salt + ':' + (await derive(password, salt, 64)).toString('hex');
    await transaction(db, async () => {
      const result = await db.prepare(`UPDATE users SET password=?,reset_hash=NULL,reset_expires=NULL
        WHERE id=? AND password=? AND reset_hash=? AND reset_expires>?`)
        .run(encoded, user.id, user.password, user.reset_hash, Date.now());
      if (!result.changes) throw invalid();
      await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
    });
    res.json({ ok: true });
  });
}

// Only a confirmed address can be used for recovery or reminders.
export function installVerification(app, db, limit, send, fail, origin, allowedOrigins) {
  app.put('/api/email', limit, async (req, res) => {
    if (!send) throw fail(503, 'Envío de correo no disponible.');
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@<>:,;]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(email)) throw fail(400, 'Correo inválido.');
    if (req.user.email) throw fail(409, 'Iniciá sesión nuevamente.');
    const token = randomBytes(32).toString('hex');
    const hash = digest('activate', token);
    const now = Date.now();
    const result = await db.prepare(`UPDATE users SET pending_email=?,email_hash=?,email_expires=?
      WHERE id=? AND email IS NULL AND (email_expires IS NULL OR email_expires<=?)`)
      .run(email, hash, now + activationLifetime, req.user.id, now + activationLifetime - 60000);
    if (!result.changes) throw fail(429, 'Esperá un minuto para solicitar otro enlace.');
    try {
      const requestOrigin = req.get('Origin');
      const activationOrigin = allowedOrigins.has(requestOrigin) ? requestOrigin : origin;
      await send(email, req.user.username, new URL('/#/activar/' + token, activationOrigin).href, 'verification');
    } catch {
      await db.prepare('UPDATE users SET email_hash=NULL,email_expires=NULL,pending_email=NULL WHERE id=? AND email_hash=?')
        .run(req.user.id, hash);
      throw fail(503, 'No se pudo enviar el correo.');
    }
    res.json({ ok: true });
  });
}

export function installActivation(app, db, limit, fail) {
  app.post('/api/email/verify', limit, async (req, res) => {
    const { token } = req.body || {};
    const invalid = () => fail(400, 'Enlace inválido o vencido.');
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw invalid();
    const result = await db.prepare(`UPDATE users SET email=pending_email,pending_email=NULL,email_hash=NULL,email_expires=NULL
      WHERE email IS NULL AND pending_email IS NOT NULL AND email_hash=? AND email_expires>?`)
      .run(digest('activate', token), Date.now());
    if (!result.changes) throw invalid();
    res.json({ ok: true });
  });
}
