import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.ts';

const SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

const SESSION_COOKIE_NAME = 'director_session';
const TOKEN_TTL_MS = config.sessionTtlMs;
const TOKEN_TTL_SECONDS = Math.max(1, Math.floor(TOKEN_TTL_MS / 1000));

export interface AuthTokenPayload {
  userId: number;
  email: string;
  role: 'user' | 'admin';
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  user?: {
    id: number;
    email: string;
    name: string;
    role: 'user' | 'admin';
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const expected = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, expected.length);
    return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
  } catch {
    return false;
  }
}

export function signAuthToken(user: { id: number; email: string; role: 'user' | 'admin' }): string {
  const payload: AuthTokenPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AuthTokenPayload;
    if (!payload || typeof payload.userId !== 'number' || typeof payload.exp !== 'number') {
      return null;
    }
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function generateResetToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(32).toString('base64url');
  const hash = hashToken(raw);
  return { raw, hash };
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    const first = forwardedProto.split(',')[0]?.trim().toLowerCase();
    if (first === 'https') return true;
  }
  return Boolean(req.secure);
}

function buildCookieAttributes(req: Request, maxAgeSeconds: number): string {
  const parts = [`Path=/`, `HttpOnly`, `Max-Age=${maxAgeSeconds}`];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Strict');
  }
  return parts.join('; ');
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${buildCookieAttributes(req, TOKEN_TTL_SECONDS)}`
  );
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; ${buildCookieAttributes(req, 0)}`
  );
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function extractCookieToken(req: Request): string | null {
  const cookies = parseCookies(req);
  const val = cookies[SESSION_COOKIE_NAME];
  return val && val.trim() ? val.trim() : null;
}

function isSameOriginOrCustomHeader(req: Request): boolean {
  const customHeader = req.headers['x-requested-with'];
  if (typeof customHeader === 'string' && customHeader.trim().length > 0) {
    return true;
  }
  const originHeader = req.headers.origin;
  if (typeof originHeader !== 'string' || !originHeader.trim()) {
    return false;
  }
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const forwardedHost =
      typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0]?.trim().toLowerCase()
        : '';
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
    const expected = forwardedHost || hostHeader;
    return Boolean(expected && originHost === expected);
  } catch {
    return false;
  }
}

export function requireAuth(
  loadUserById: (id: number) => Promise<{ id: number; email: string; name: string; role: 'user' | 'admin' } | null>
) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const bearerToken = extractBearerToken(req);
      const cookieToken = bearerToken ? null : extractCookieToken(req);
      const token = bearerToken || cookieToken;
      if (!token) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      // Protect cookie-authenticated state-changing requests against cross-site request forgery
      const isMutating =
        req.method === 'POST' ||
        req.method === 'PUT' ||
        req.method === 'PATCH' ||
        req.method === 'DELETE';
      if (cookieToken && isMutating && !isSameOriginOrCustomHeader(req)) {
        res.status(403).json({ error: 'Invalid request origin.' });
        return;
      }
      const payload = verifyAuthToken(token);
      if (!payload) {
        if (cookieToken) {
          clearSessionCookie(req, res);
        }
        res.status(401).json({ error: 'Invalid or expired session token.' });
        return;
      }
      const user = await loadUserById(payload.userId);
      if (!user) {
        if (cookieToken) {
          clearSessionCookie(req, res);
        }
        res.status(401).json({ error: 'Account no longer exists.' });
        return;
      }
      req.user = user;
      next();
    } catch {
      res.status(500).json({ error: 'Unable to verify session.' });
    }
  };
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
}
