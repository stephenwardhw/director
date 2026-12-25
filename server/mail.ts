import nodemailer, { type TransportOptions } from 'nodemailer';
import { config, isLoopbackHost } from './config.ts';
import type { RecommendationEmailTemplate } from './types.ts';

export function isSmtpConfigured(): boolean {
  return Boolean(config.smtp.host);
}

export function shouldAllowInvalidSmtpCert(): boolean {
  if (isLoopbackHost(config.smtp.host)) {
    return true;
  }
  if (config.smtp.allowInvalidCert) {
    return true;
  }
  if (config.smtp.tlsRejectUnauthorized === 'false') {
    return true;
  }
  return false;
}

export function createMailTransport() {
  const rejectUnauthorized = !shouldAllowInvalidSmtpCert();
  const options: TransportOptions & Record<string, unknown> = {
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    tls: {
      rejectUnauthorized,
      // Skip hostname identity mismatch check when invalid/self-signed certs are allowed
      ...(rejectUnauthorized ? {} : { checkServerIdentity: () => undefined }),
    },
  };

  if (config.smtp.user) {
    options.auth = {
      user: config.smtp.user,
      pass: config.smtp.password,
    };
  }

  return nodemailer.createTransport(options as Parameters<typeof nodemailer.createTransport>[0]);
}

export async function sendPasswordResetEmail(
  toEmail: string,
  recipientName: string,
  resetUrl: string
): Promise<{ sent: boolean; mode: 'smtp' | 'unavailable'; message?: string }> {
  if (!isSmtpConfigured()) {
    return {
      sent: false,
      mode: 'unavailable',
      message: 'SMTP mail server is not configured in .env.',
    };
  }

  const transport = createMailTransport();
  await transport.sendMail({
    from: config.smtp.from,
    to: toEmail,
    subject: 'Reset your Director password',
    text: [
      `Hello ${recipientName},`,
      '',
      'A password reset was requested for your Director movie library account.',
      'Open the link below within 30 minutes to choose a new password:',
      resetUrl,
      '',
      'If you did not request this reset, you can safely ignore this email.',
    ].join('\n'),
  });

  return { sent: true, mode: 'smtp' };
}

export async function sendEmailVerificationEmail(
  toEmail: string,
  recipientName: string,
  verifyUrl: string
): Promise<{ sent: boolean; mode: 'smtp' | 'unavailable'; message?: string }> {
  if (!isSmtpConfigured()) {
    return {
      sent: false,
      mode: 'unavailable',
      message: 'SMTP mail server is not configured in .env.',
    };
  }

  const transport = createMailTransport();
  await transport.sendMail({
    from: config.smtp.from,
    to: toEmail,
    subject: 'Verify your Director email address',
    text: [
      `Hello ${recipientName},`,
      '',
      'Welcome to Director! Please verify your email address to activate your account.',
      'Open the link below within 24 hours:',
      verifyUrl,
      '',
      'If you did not create this account, you can safely ignore this email.',
    ].join('\n'),
  });

  return { sent: true, mode: 'smtp' };
}

export const RECOMMENDATION_EMAIL_TEMPLATE_KEY = 'email_template.recommendation';
export const MAX_EMAIL_SUBJECT_LENGTH = 200;
export const MAX_EMAIL_BODY_LENGTH = 4000;

export const DEFAULT_RECOMMENDATION_EMAIL_TEMPLATE: RecommendationEmailTemplate = {
  subject: '{{senderName}} suggested "{{movieTitle}}" on Director',
  body: [
    'Hi {{recipientName}},',
    '',
    '{{senderName}} suggested a movie for you to check out on Director: {{movieTitleWithYear}}.',
    '',
    '{{messageBlock}}View it on Director:',
    '{{movieUrl}}',
    '',
    '{{platformBlock}}— Director',
  ].join('\n'),
};

export interface RecommendationEmailVariables {
  recipientName: string;
  senderName: string;
  movieTitle: string;
  movieYear: number | null;
  movieUrl: string;
  recommendationsUrl: string;
  message?: string;
  platformName?: string;
  platformUrl?: string;
  imdbId?: string;
  imdbUrl?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeEmailHref(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeHeaderLine(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_EMAIL_SUBJECT_LENGTH);
}

export function normalizeRecommendationEmailTemplate(
  input: Partial<RecommendationEmailTemplate> | null | undefined
): RecommendationEmailTemplate {
  const subject =
    typeof input?.subject === 'string' && input.subject.trim().length > 0
      ? sanitizeHeaderLine(input.subject)
      : DEFAULT_RECOMMENDATION_EMAIL_TEMPLATE.subject;
  const body =
    typeof input?.body === 'string' && input.body.trim().length > 0
      ? input.body.replace(/\r\n/g, '\n').trim().slice(0, MAX_EMAIL_BODY_LENGTH)
      : DEFAULT_RECOMMENDATION_EMAIL_TEMPLATE.body;
  return { subject, body };
}

function applyTemplateTokens(template: string, tokens: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => {
    return Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : match;
  });
}

export function renderRecommendationEmail(
  template: RecommendationEmailTemplate,
  vars: RecommendationEmailVariables
): { subject: string; text: string; html: string } {
  const yearStr = vars.movieYear ? String(vars.movieYear) : '';
  const movieTitleWithYear = yearStr ? `${vars.movieTitle} (${yearStr})` : vars.movieTitle;
  const cleanMessage = (vars.message || '').trim();
  const cleanPlatformName = (vars.platformName || '').trim();
  const cleanPlatformUrl =
    vars.platformUrl && isSafeEmailHref(vars.platformUrl) ? vars.platformUrl.trim() : '';
  const cleanImdbId = (vars.imdbId || '').trim();
  const cleanImdbUrl =
    vars.imdbUrl && isSafeEmailHref(vars.imdbUrl)
      ? vars.imdbUrl.trim()
      : /^tt\d+$/i.test(cleanImdbId)
        ? `https://www.imdb.com/title/${cleanImdbId}/`
        : '';
  const cleanMovieUrl = isSafeEmailHref(vars.movieUrl) ? vars.movieUrl.trim() : '';
  const cleanRecsUrl = isSafeEmailHref(vars.recommendationsUrl)
    ? vars.recommendationsUrl.trim()
    : cleanMovieUrl;

  const messageBlock = cleanMessage
    ? `Message from ${vars.senderName}:\n"${cleanMessage}"\n\n`
    : '';

  let platformBlock = '';
  if (cleanPlatformName && cleanPlatformUrl) {
    platformBlock = `Where to watch: ${cleanPlatformName} (${cleanPlatformUrl})\n\n`;
  } else if (cleanPlatformName) {
    platformBlock = `Where to watch: ${cleanPlatformName}\n\n`;
  } else if (cleanPlatformUrl) {
    platformBlock = `Streaming link: ${cleanPlatformUrl}\n\n`;
  }

  const imdbBlock = cleanImdbUrl ? `IMDb: ${cleanImdbUrl}\n\n` : '';

  const tokens: Record<string, string> = {
    recipientName: vars.recipientName,
    senderName: vars.senderName,
    movieTitle: vars.movieTitle,
    movieYear: yearStr,
    movieTitleWithYear,
    message: cleanMessage,
    messageBlock,
    platformName: cleanPlatformName,
    platformUrl: cleanPlatformUrl,
    platformBlock,
    imdbUrl: cleanImdbUrl,
    imdbBlock,
    movieUrl: cleanMovieUrl,
    recommendationsUrl: cleanRecsUrl,
  };

  const subject = sanitizeHeaderLine(applyTemplateTokens(template.subject, tokens));
  const text = applyTemplateTokens(template.body, tokens).replace(/\n{3,}/g, '\n\n').trim();

  // Build HTML safely by splitting on http(s) URLs before escaping so query params and letters stay intact
  const urlPattern = /(https?:\/\/[^\s<>"')]+)/g;
  const escapedBody = text
    .split(urlPattern)
    .map((part, idx) => {
      if (idx % 2 === 1 && isSafeEmailHref(part)) {
        const safe = escapeHtml(part);
        return `<a href="${safe}" style="color:#b86f18;text-decoration:underline;">${safe}</a>`;
      }
      return escapeHtml(part);
    })
    .join('');

  const ctaButton = cleanMovieUrl
    ? `<div style="margin:24px 0 12px 0;">
        <a href="${escapeHtml(cleanMovieUrl)}" style="display:inline-block;background-color:#d4943a;color:#14110f;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:8px;">
          Open in Director
        </a>
      </div>`
    : '';

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background-color:#f6f3ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f1a16;">
    <div style="max-width:560px;margin:0 auto;background-color:#ffffff;border:1px solid #e5dccf;border-radius:12px;padding:28px;">
      <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#a06b20;margin-bottom:16px;">Director</div>
      <div style="font-size:15px;line-height:1.6;white-space:pre-line;">${escapedBody}</div>
      ${ctaButton}
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

export async function sendRecommendationEmail(
  toEmail: string,
  template: RecommendationEmailTemplate,
  vars: RecommendationEmailVariables
): Promise<{ sent: boolean; mode: 'smtp' | 'unavailable'; message?: string; subject?: string }> {
  if (!isSmtpConfigured()) {
    return {
      sent: false,
      mode: 'unavailable',
      message: 'SMTP mail server is not configured in .env.',
    };
  }

  const rendered = renderRecommendationEmail(template, vars);
  const transport = createMailTransport();
  await transport.sendMail({
    from: config.smtp.from,
    to: toEmail,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
  });

  return { sent: true, mode: 'smtp', subject: rendered.subject };
}

