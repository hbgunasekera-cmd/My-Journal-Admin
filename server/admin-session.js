import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE_NAME = 'my_journal_admin_session';
const SESSION_TTL_SECONDS = 12 * 60 * 60;

const getSessionSecret = () => process.env.ADMIN_SESSION_SECRET || process.env.CRON_SECRET || '';

const sign = (payload, secret) => createHmac('sha256', secret).update(payload).digest('base64url');

const readCookie = (req, name) => {
  const cookieHeader = req.headers.cookie || '';
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return '';
};

export function setAdminSessionCookie(res, userId) {
  const secret = getSessionSecret();
  if (!secret) throw new Error('Admin session signing is not configured. Set ADMIN_SESSION_SECRET or CRON_SECRET.');

  const payload = Buffer.from(JSON.stringify({
    sub: String(userId),
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS
  })).toString('base64url');
  const token = `${payload}.${sign(payload, secret)}`;
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}`);
}

export function clearAdminSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
}

export function getAdminSession(req) {
  const secret = getSessionSecret();
  if (!secret) return null;
  const token = readCookie(req, COOKIE_NAME);
  const separator = token.indexOf('.');
  if (separator <= 0) return null;

  const payload = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  const expected = sign(payload, secret);
  const actualBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(expected);
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) return null;

  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof session?.sub !== 'string' || !session.sub || !Number.isFinite(session.exp) || session.exp <= Date.now() / 1000) return null;
    return { userId: session.sub };
  } catch {
    return null;
  }
}

export function requireAdminSession(req, res) {
  if (!getSessionSecret()) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ error: 'Admin session signing is not configured.' });
    return null;
  }
  const session = getAdminSession(req);
  if (session) return session;
  res.setHeader('Cache-Control', 'no-store');
  res.status(401).json({ error: 'Admin session has expired. Sign in again.' });
  return null;
}
