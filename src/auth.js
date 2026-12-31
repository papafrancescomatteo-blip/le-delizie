import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DAY = 24 * 3600 * 1000;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 32, OPTS)).toString('hex')}`;
}
export async function checkPassword(password, stored) {
  // Anche se l'utente non esiste si esegue lo stesso calcolo, per non rivelarlo dai tempi.
  const [salt, hash] = (stored ?? `${'00'.repeat(16)}:${'00'.repeat(32)}`).split(':');
  const got = await scrypt(password, Buffer.from(salt, 'hex'), 32, OPTS);
  return timingSafeEqual(got, Buffer.from(hash, 'hex')) && Boolean(stored);
}

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (t) => createHash('sha256').update(t).digest('hex');

export function readCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
export const cookieOptions = (days, path = '/') => ({
  httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path, maxAge: days * DAY,
});

const KINDS = {
  admin: { cookie: 'dlz_admin', column: 'admin_id', days: 1, path: '/admin' },
  customer: { cookie: 'dlz_cliente', column: 'customer_id', days: 30, path: '/' },
};

export async function startSession(db, res, kind, userId) {
  const k = KINDS[kind];
  const token = newToken();
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  await db.query(`INSERT INTO sessions (token_hash, ${k.column}, expires_at) VALUES ($1, $2, $3)`,
    [hashToken(token), userId, new Date(Date.now() + k.days * DAY).toISOString()]);
  res.cookie(k.cookie, token, cookieOptions(k.days, k.path));
}
export async function sessionUserId(db, req, kind) {
  const k = KINDS[kind];
  const token = readCookies(req)[k.cookie];
  if (!token) return null;
  const [row] = await db.query(
    `SELECT ${k.column} AS id FROM sessions WHERE token_hash = $1 AND expires_at > now()`, [hashToken(token)]);
  return row?.id ?? null;
}
export async function endSession(db, req, res, kind) {
  const k = KINDS[kind];
  const token = readCookies(req)[k.cookie];
  if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  res.clearCookie(k.cookie, { path: k.path });
}

/** Limita i tentativi ravvicinati (accesso, registrazione, contatti). */
export function limiter(max, windowMs) {
  const hits = new Map();
  return {
    blocked(key) {
      const h = hits.get(key);
      return Boolean(h && h.until > Date.now() && h.n >= max);
    },
    hit(key) {
      const now = Date.now();
      if (hits.size > 5000) for (const [k, h] of hits) if (h.until <= now) hits.delete(k);
      const h = hits.get(key);
      if (h && h.until > now) h.n++;
      else hits.set(key, { n: 1, until: now + windowMs });
    },
    reset(key) { hits.delete(key); },
  };
}
