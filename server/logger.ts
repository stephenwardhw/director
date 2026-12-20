// Structured stdout/stderr logger designed for PM2 (out_file / error_file).
// Automatically redacts sensitive keys and strips query strings from URLs.

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|cookie|authorization|apikey|api_key|key/i;

function sanitizeMeta(meta: unknown): unknown {
  if (meta === null || meta === undefined) return meta;
  if (meta instanceof Error) {
    const extra = meta as Error & { code?: unknown; errno?: unknown; sqlMessage?: unknown };
    const out: Record<string, unknown> = {
      name: extra.name,
      message: extra.message,
    };
    if (extra.code !== undefined) out.code = extra.code;
    if (extra.errno !== undefined) out.errno = extra.errno;
    if (typeof extra.sqlMessage === 'string' && extra.sqlMessage) {
      out.sqlMessage = extra.sqlMessage;
    }
    return out;
  }
  if (Array.isArray(meta)) {
    return meta.map((item) => sanitizeMeta(item));
  }
  if (typeof meta === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = sanitizeMeta(v);
      }
    }
    return clean;
  }
  return meta;
}

function formatLine(level: 'INFO' | 'WARN' | 'ERROR', message: string, meta?: Record<string, unknown>): string {
  const base = `[Director] [${level}] ${message}`;
  if (!meta || Object.keys(meta).length === 0) return base;
  try {
    return `${base} ${JSON.stringify(sanitizeMeta(meta))}`;
  } catch {
    return base;
  }
}

export function sanitizeLogPath(rawUrl: string): string {
  const idx = rawUrl.indexOf('?');
  return idx >= 0 ? rawUrl.slice(0, idx) : rawUrl;
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>): void {
    console.log(formatLine('INFO', message, meta));
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    console.warn(formatLine('WARN', message, meta));
  },
  error(message: string, err?: unknown, meta?: Record<string, unknown>): void {
    const payload: Record<string, unknown> = { ...(meta || {}) };
    if (err !== undefined) {
      payload.error = sanitizeMeta(err);
    }
    console.error(formatLine('ERROR', message, payload));
  },
};
