import { createHash, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { transaction } from './database.js';

const derive = promisify(scrypt);
const digest = token => createHash('sha256').update('first-password:' + token).digest('hex');
const pending = '!invited';

// Only the administrative CLI issues links. No public lookup by username.
export async function invite(db, origin, username, { create = false } = {}) {
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) throw Error('Usuario inválido.');
  const url = new URL('/', origin);
  const token = randomBytes(32).toString('hex');
  const expires = Date.now() + 86400000;
  await transaction(db, async () => {
    if (create) {
      await db.prepare('INSERT INTO users(id,username,password) VALUES(?,?,?)').run(randomUUID(), username, pending);
    }
    const account = await db.prepare('SELECT id,password FROM users WHERE username=?').get(username);
    if (!account) throw Error('Usuario inexistente.');
    const result = await db.prepare(`UPDATE users SET password=?,reset_hash=?,reset_expires=?,
      pending_email=NULL,email_hash=NULL,email_expires=NULL
      WHERE id=? AND password=? AND email IS NULL AND profile IS NULL`)
      .run(pending, digest(token), expires, account.id, account.password);
    if (!result.changes) throw Error('Esta cuenta ya tiene correo o perfil, o cambió durante la operación.');
    await db.prepare('DELETE FROM sessions WHERE user_id=?').run(account.id);
  });
  url.hash = '/invitacion/' + token;
  return { link: url.href, expires };
}

export function installInvitation(app, db, limit, fail, newSession) {
  app.post('/api/invitation', limit, async (req, res) => {
    const { token, password, confirmPassword } = req.body || {};
    const invalid = () => fail(400, 'Invitación inválida o vencida.');
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
        typeof password !== 'string' || password.length < 10 || password.length > 128 ||
        password !== confirmPassword) throw invalid();
    const hash = digest(token);
    const account = await db.prepare('SELECT id FROM users WHERE password=? AND reset_hash=? AND reset_expires>?')
      .get(pending, hash, Date.now());
    if (!account) throw invalid();
    const salt = randomBytes(16).toString('hex');
    const encoded = salt + ':' + (await derive(password, salt, 64)).toString('hex');
    await transaction(db, async () => {
      const result = await db.prepare(`UPDATE users SET password=?,reset_hash=NULL,reset_expires=NULL
        WHERE id=? AND password=? AND reset_hash=? AND reset_expires>?`)
        .run(encoded, account.id, pending, hash, Date.now());
      if (!result.changes) throw invalid();
      await db.prepare('DELETE FROM sessions WHERE user_id=?').run(account.id);
      await newSession(res, account.id);
    });
    res.json({ ok: true });
  });
}
