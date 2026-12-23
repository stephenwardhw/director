import net from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.ts';

function normalizeIp(ip: string): string {
  const trimmed = ip.trim();
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number.parseInt(part, 10);
    if (num < 0 || num > 255) return null;
    result = ((result << 8) + num) >>> 0;
  }
  return result;
}

function expandIpv6(ip: string): bigint | null {
  if (!ip.includes(':')) return null;
  let clean = ip.toLowerCase();
  if (clean.includes('.')) {
    const lastColon = clean.lastIndexOf(':');
    const v4Int = ipv4ToInt(clean.slice(lastColon + 1));
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    clean = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const full = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (full.length !== 8) return null;
  let value = 0n;
  for (const group of full) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    value = (value << 16n) + BigInt(Number.parseInt(group, 16));
  }
  return value;
}

export function ipMatchesCidr(rawIp: string, rawCidr: string): boolean {
  const ip = normalizeIp(rawIp);
  const [rawNet, prefixStr] = rawCidr.trim().split('/');
  const netAddr = normalizeIp(rawNet || '');
  const ipVer = net.isIP(ip);
  const netVer = net.isIP(netAddr);
  if (ipVer === 0 || netVer === 0 || ipVer !== netVer) return false;

  if (ipVer === 4) {
    const prefix = prefixStr !== undefined ? Number.parseInt(prefixStr, 10) : 32;
    if (Number.isNaN(prefix) || prefix < 0 || prefix > 32) return false;
    const ipInt = ipv4ToInt(ip);
    const netInt = ipv4ToInt(netAddr);
    if (ipInt === null || netInt === null) return false;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return (ipInt & mask) === (netInt & mask);
  }

  const prefix = prefixStr !== undefined ? Number.parseInt(prefixStr, 10) : 128;
  if (Number.isNaN(prefix) || prefix < 0 || prefix > 128) return false;
  const ipBig = expandIpv6(ip);
  const netBig = expandIpv6(netAddr);
  if (ipBig === null || netBig === null) return false;
  const shift = BigInt(128 - prefix);
  return (ipBig >> shift) === (netBig >> shift);
}

export function getClientIp(req: Request): string {
  // Express handles X-Forwarded-For safely only when trust proxy is enabled
  const raw = (config.trustProxy ? req.ip : req.socket.remoteAddress) || '';
  return normalizeIp(raw);
}

export function isIpAllowedForAdmin(clientIp: string): boolean {
  if (!config.adminVpnEnforce) return true;
  if (!clientIp) return false;
  if (clientIp === '127.0.0.1' || clientIp === '::1') return true;
  return config.adminAllowedCidrs.some((cidr) => ipMatchesCidr(clientIp, cidr));
}

const ADMIN_VPN_BLOCKED_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Admin Access Restricted · Director</title>
    <style>
      body {
        margin: 0;
        min-height: 100dvh;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #14110f;
        color: #f4efe6;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        padding: 1.5rem;
      }
      .card {
        max-width: 28rem;
        width: 100%;
        background: #1a1613;
        border: 1px solid rgba(212, 148, 58, 0.35);
        border-radius: 1rem;
        padding: 2rem;
        text-align: center;
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
      }
      .badge {
        display: inline-block;
        font-size: 0.75rem;
        font-weight: 600;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #f0c078;
        margin-bottom: 0.75rem;
      }
      h1 {
        margin: 0 0 0.75rem;
        font-size: 1.5rem;
        font-weight: 700;
        letter-spacing: 0.02em;
      }
      p {
        margin: 0 0 1.5rem;
        color: #b8ae9e;
        font-size: 0.925rem;
        line-height: 1.5;
      }
      a {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 42px;
        padding: 0 1.25rem;
        border-radius: 0.5rem;
        background: #d4943a;
        color: #14110f;
        text-decoration: none;
        font-weight: 600;
        font-size: 0.875rem;
      }
      a:hover { background: #e3a84f; }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="badge">Director · 403 Forbidden</div>
      <h1>VPN or Local Network Required</h1>
      <p>Administration pages at <strong>/admin</strong> are restricted to approved local network or VPN addresses.</p>
      <a href="/">Back to Library</a>
    </main>
  </body>
</html>`;

export function vpnGuardForAdmin(req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const clientIp = getClientIp(req);
  if (isIpAllowedForAdmin(clientIp)) {
    next();
    return;
  }
  const isApiRequest = req.baseUrl.startsWith('/api/') || req.originalUrl.startsWith('/api/');
  if (!isApiRequest && req.accepts('html') === 'html') {
    res.status(403).type('html').send(ADMIN_VPN_BLOCKED_HTML);
    return;
  }
  res.status(403).json({
    error: 'Administration access is restricted to approved VPN or local network addresses.',
  });
}
