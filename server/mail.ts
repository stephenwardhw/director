import nodemailer, { type TransportOptions } from 'nodemailer';
import { config, isLoopbackHost } from './config.ts';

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
