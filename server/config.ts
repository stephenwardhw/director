import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

export function isLoopbackHost(host: string | undefined | null): boolean {
  if (!host) return false;
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return (
    normalized === '127.0.0.1' ||
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized.startsWith('127.')
  );
}

export function getBuildVersion(): string {
  try {
    const buildInfoPath = path.resolve(process.cwd(), 'build-info.json');
    if (fs.existsSync(buildInfoPath)) {
      const parsed = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8')) as { version?: string };
      if (parsed?.version) return String(parsed.version);
    }
  } catch {
    // Fallback below
  }
  return '1.0.0';
}

const DEFAULT_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const MIN_SESSION_TTL_MS = 1000 * 60 * 5; // 5 minutes
const MAX_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 365; // 365 days

function parseSessionExpiryMs(raw: string | undefined): number {
  if (!raw || !raw.trim()) return DEFAULT_SESSION_TTL_MS;
  const match = raw.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(s|m|h|d|w)?$/);
  if (!match) {
    console.warn(`[Director] Invalid SESSION_EXPIRY "${raw}"; defaulting to 7d.`);
    return DEFAULT_SESSION_TTL_MS;
  }
  const amount = Number.parseFloat(match[1]);
  const unit = match[2] || 'h';
  if (!Number.isFinite(amount) || amount <= 0) return DEFAULT_SESSION_TTL_MS;

  const multipliers: Record<string, number> = {
    s: 1000,
    m: 1000 * 60,
    h: 1000 * 60 * 60,
    d: 1000 * 60 * 60 * 24,
    w: 1000 * 60 * 60 * 24 * 7,
  };
  const ms = Math.round(amount * (multipliers[unit] || multipliers.h));
  return Math.min(MAX_SESSION_TTL_MS, Math.max(MIN_SESSION_TTL_MS, ms));
}

export const config = {
  port: Math.max(1, Number.parseInt(process.env.PORT || '3000', 10) || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  appUrl: (process.env.APP_URL || '').trim().replace(/\/+$/, ''),
  trustProxy: process.env.TRUST_PROXY === 'true',
  adminVpnEnforce: process.env.ADMIN_VPN_ENFORCE === 'true',
  adminAllowedCidrs: (
    process.env.ADMIN_ALLOWED_CIDRS ||
    '127.0.0.1/32,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  adminSetupKey: (process.env.DIRECTOR_ADMIN_SETUP_KEY || '').trim(),
  omdbApiKey: (process.env.OMDB_API_KEY || '').trim(),
  mysql: {
    host: (process.env.MYSQL_HOST || '').trim(),
    port: Number.parseInt(process.env.MYSQL_PORT || '3306', 10) || 3306,
    user: (process.env.MYSQL_USER || 'root').trim(),
    password: process.env.MYSQL_PASSWORD || '',
    database: (process.env.MYSQL_DATABASE || 'director_movies').trim(),
    ssl: process.env.MYSQL_SSL === 'true',
    allowPublicKeyRetrievalEnv: process.env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL,
  },
  smtp: {
    host: (process.env.SMTP_HOST || '').trim(),
    port: Number.parseInt(process.env.SMTP_PORT || '587', 10) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: (process.env.SMTP_USER || '').trim(),
    password: process.env.SMTP_PASSWORD || '',
    from: (process.env.SMTP_FROM || 'Director <noreply@localhost>').trim(),
    allowInvalidCert: process.env.SMTP_ALLOW_INVALID_CERT === 'true',
    tlsRejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED,
  },
  requireEmailVerificationEnv: (process.env.REQUIRE_EMAIL_VERIFICATION || '').trim().toLowerCase(),
  sessionTtlMs: parseSessionExpiryMs(process.env.SESSION_EXPIRY),
};
