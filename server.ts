import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  clearSessionCookie,
  generateResetToken,
  hashPassword,
  hashToken,
  requireAdmin,
  requireAuth,
  setSessionCookie,
  signAuthToken,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.ts';
import { config, getBuildVersion } from './server/config.ts';
import {
  addMoviesToOwnedList,
  canUserSeeList,
  consumeEmailVerification,
  consumePasswordReset,
  countUsers,
  createEmailVerification,
  createGroup,
  createList,
  createMovie,
  createPasswordReset,
  createPlatform,
  createRecommendation,
  createUser,
  deleteAppSetting,
  deleteGroup,
  deleteList,
  deleteMovie,
  deletePlatform,
  deleteRecommendation,
  deleteReview,
  deleteUser,
  ensureDbReady,
  findRecommendationIdForUserAndMovie,
  getAllPlatforms,
  getAllUsers,
  getAppSetting,
  getMovieByIdForUser,
  getMovieReviews,
  getMovieSharedViewers,
  getRecommendationById,
  getRecommendationsForUser,
  getStorageStatus,
  getSuggestedMoviePreview,
  getUserByEmail,
  getUserById,
  getUserGroups,
  getVisibleLists,
  getVisibleMovies,
  setAppSetting,
  setMovieWatchedForUser,
  updateGroup,
  updateList,
  updateMovie,
  updateMovieOwnedLists,
  updatePlatform,
  updateRecommendationStatus,
  updateUserAdmin,
  updateUserPassword,
  updateUserProfile,
  updateUserRole,
  upsertReview,
} from './server/db.ts';
import {
  extractImdbIdFromInput,
  isSafeHttpUrl,
  lookupBarcode,
  lookupImdbById,
  lookupImdbPosterById,
  parseStreamingShareLink,
  searchImdbByTitle,
} from './server/lookups.ts';
import {
  DEFAULT_RECOMMENDATION_EMAIL_TEMPLATE,
  MAX_EMAIL_BODY_LENGTH,
  MAX_EMAIL_SUBJECT_LENGTH,
  RECOMMENDATION_EMAIL_TEMPLATE_KEY,
  isSmtpConfigured,
  normalizeRecommendationEmailTemplate,
  sendEmailVerificationEmail,
  sendPasswordResetEmail,
  sendRecommendationEmail,
} from './server/mail.ts';
import {
  DEFAULT_SOCIAL_SHARE_SETTINGS,
  MAX_SOCIAL_TEMPLATE_LENGTH,
  SOCIAL_SHARE_SETTINGS_KEY,
  isValidSocialPlatformId,
  normalizeSocialShareSettings,
} from './server/social.ts';
import type {
  InterfaceMode,
  RecommendationEmailTemplate,
  ShareScope,
  SocialShareSettings,
} from './server/types.ts';
import { getClientIp, isIpAllowedForAdmin, vpnGuardForAdmin } from './server/vpn.ts';
import { logger, sanitizeLogPath } from './server/logger.ts';
import { signMovieShareToken, verifyMovieShareToken } from './server/shareToken.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

if (config.trustProxy) {
  app.set('trust proxy', 1);
}

app.use(express.json({ limit: '1mb' }));

// Request and error logging for PM2 out/error logs (never logs tokens, passwords, or query strings)
app.use('/api', (req: AuthenticatedRequest, res, next) => {
  const startedAt = Date.now();
  const safePath = sanitizeLogPath(req.originalUrl || req.url);
  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    const isMutating =
      req.method === 'POST' ||
      req.method === 'PUT' ||
      req.method === 'PATCH' ||
      req.method === 'DELETE';
    const meta: Record<string, unknown> = {
      method: req.method,
      path: safePath,
      status: res.statusCode,
      durationMs,
      ip: getClientIp(req),
    };
    if (req.user) {
      meta.userId = req.user.id;
      meta.role = req.user.role;
    }
    if (res.statusCode >= 500) {
      logger.error('API request failed', undefined, meta);
    } else if (res.statusCode >= 400) {
      logger.warn('API request rejected', meta);
    } else if (isMutating) {
      logger.info('API action completed', meta);
    }
  });
  next();
});

function sanitizeUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/src/assets/') || trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? '' : trimmed;
  }
  return isSafeHttpUrl(trimmed) ? trimmed : '';
}

function parseOptionalInt(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number.parseInt(String(raw), 10);
  return Number.isFinite(num) ? num : null;
}

function isEmailVerificationRequired(): boolean {
  if (config.requireEmailVerificationEnv === 'true' || config.requireEmailVerificationEnv === '1') {
    return true;
  }
  if (config.requireEmailVerificationEnv === 'false' || config.requireEmailVerificationEnv === '0') {
    return false;
  }
  return isSmtpConfigured();
}

function getPublicBaseUrl(req: express.Request): string {
  if (config.appUrl && isSafeHttpUrl(config.appUrl)) {
    return config.appUrl.replace(/\/+$/, '');
  }
  const proto = req.protocol === 'https' ? 'https' : 'http';
  const rawHost = (req.get('host') || '').trim();
  const safeHost = /^[a-zA-Z0-9.:-]+$/.test(rawHost) ? rawHost : `localhost:${config.port}`;
  return `${proto}://${safeHost}`;
}

async function getStoredRecommendationEmailTemplate(): Promise<RecommendationEmailTemplate> {
  const raw = await getAppSetting(RECOMMENDATION_EMAIL_TEMPLATE_KEY);
  if (!raw) return DEFAULT_RECOMMENDATION_EMAIL_TEMPLATE;
  try {
    const parsed = JSON.parse(raw) as Partial<RecommendationEmailTemplate>;
    return normalizeRecommendationEmailTemplate(parsed);
  } catch {
    return DEFAULT_RECOMMENDATION_EMAIL_TEMPLATE;
  }
}

async function getStoredSocialShareSettings(): Promise<SocialShareSettings> {
  const raw = await getAppSetting(SOCIAL_SHARE_SETTINGS_KEY);
  if (!raw) return DEFAULT_SOCIAL_SHARE_SETTINGS;
  try {
    const parsed = JSON.parse(raw) as Partial<SocialShareSettings>;
    return normalizeSocialShareSettings(parsed);
  } catch {
    return DEFAULT_SOCIAL_SHARE_SETTINGS;
  }
}

async function issueAndSendVerificationEmail(
  req: express.Request,
  user: { id: number; email: string; name: string }
): Promise<{ sent: boolean; smtpConfigured: boolean; error?: string }> {
  const { raw, hash } = generateResetToken();
  await createEmailVerification(user.id, hash, Date.now() + 1000 * 60 * 60 * 24);
  if (!isSmtpConfigured()) {
    return { sent: false, smtpConfigured: false };
  }
  const baseUrl = getPublicBaseUrl(req);
  const verifyUrl = `${baseUrl}/?verifyToken=${encodeURIComponent(raw)}`;
  try {
    await sendEmailVerificationEmail(user.email, user.name, verifyUrl);
    return { sent: true, smtpConfigured: true };
  } catch (mailErr) {
    const msg = mailErr instanceof Error ? mailErr.message : String(mailErr);
    console.warn('[Director] Verification email failed:', msg);
    return { sent: false, smtpConfigured: true, error: msg };
  }
}

const authRequired = requireAuth(async (id) => {
  const u = await getUserById(id);
  if (!u) return null;
  return { id: u.id, email: u.email, name: u.name, role: u.role };
});

// ---------- SYSTEM / BOOTSTRAP ----------
app.get('/api/health', async (_req, res) => {
  await ensureDbReady();
  const storage = getStorageStatus();
  res.json({
    ok: true,
    name: 'Director',
    version: getBuildVersion(),
    storage: storage.driver,
  });
});

app.get('/api/bootstrap', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await ensureDbReady();
  const userCount = await countUsers();
  const clientIp = getClientIp(req);
  const storage = getStorageStatus();
  res.json({
    version: getBuildVersion(),
    needsSetup: userCount === 0,
    requiresSetupKey: Boolean(config.adminSetupKey),
    smtpConfigured: isSmtpConfigured(),
    emailVerificationRequired: isEmailVerificationRequired(),
    adminVpnEnforced: config.adminVpnEnforce,
    adminVpnAllowed: isIpAllowedForAdmin(clientIp),
    storageDriver: storage.driver,
    mysqlConfigured: storage.mysqlConfigured,
  });
});

// ---------- AUTH ----------
app.post('/api/auth/setup', async (req, res) => {
  try {
    await ensureDbReady();
    const userCount = await countUsers();
    if (userCount > 0) {
      res.status(409).json({ error: 'Initial administrator account has already been created.' });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const setupKey = typeof req.body?.setupKey === 'string' ? req.body.setupKey.trim() : '';

    if (config.adminSetupKey && setupKey !== config.adminSetupKey) {
      res.status(403).json({ error: 'Invalid administrator setup key.' });
      return;
    }
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ error: 'Please enter a display name.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const user = await createUser(email, name, hashPassword(password), 'admin', true, true);
    const token = signAuthToken(user);
    setSessionCookie(req, res, token);
    res.status(201).json({ user, token });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      res.status(409).json({ error: 'An account with that email already exists.' });
      return;
    }
    res.status(500).json({ error: 'Unable to complete initial setup.' });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    await ensureDbReady();
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ error: 'Please enter your name.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const userCount = await countUsers();
    const isFirstUser = userCount === 0;
    const role = isFirstUser ? 'admin' : 'user';
    const user = await createUser(email, name, hashPassword(password), role, isFirstUser, isFirstUser);

    if (isFirstUser) {
      const token = signAuthToken(user);
      setSessionCookie(req, res, token);
      res.status(201).json({ user, token, requiresVerification: false });
      return;
    }

    // Give every new regular user a default private watchlist
    await createList(user.id, 'My Watchlist', 'Movies I want to watch next.', 'private');

    const requireVerification = isEmailVerificationRequired();
    const mailResult = await issueAndSendVerificationEmail(req, user);

    if (requireVerification) {
      res.status(201).json({
        user,
        requiresVerification: true,
        smtpConfigured: mailResult.smtpConfigured,
        verificationSent: mailResult.sent,
        message: mailResult.sent
          ? 'Account created! Please check your email and click the verification link to activate your account.'
          : mailResult.smtpConfigured
            ? 'Account created, but the verification email could not be sent right now. Use "Resend verification email" or ask an administrator to verify your account.'
            : 'Account created and marked pending verification. Configure SMTP_HOST in .env or ask an administrator to verify your account.',
      });
      return;
    }

    const token = signAuthToken(user);
    setSessionCookie(req, res, token);
    res.status(201).json({
      user,
      token,
      requiresVerification: false,
      smtpConfigured: mailResult.smtpConfigured,
      verificationSent: mailResult.sent,
    });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      res.status(409).json({ error: 'An account with that email already exists.' });
      return;
    }
    res.status(500).json({ error: 'Unable to create account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    await ensureDbReady();
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = await getUserByEmail(email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (isEmailVerificationRequired() && !user.emailVerified) {
      res.status(403).json({
        error: 'Please verify your email address before signing in.',
        code: 'EMAIL_NOT_VERIFIED',
        email: user.email,
      });
      return;
    }

    const publicUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      interfaceMode: user.interfaceMode,
      collapsedListIds: user.collapsedListIds,
      emailVerified: user.emailVerified,
      emailVerifiedAt: user.emailVerifiedAt,
      createdAt: user.createdAt,
    };
    const token = signAuthToken(publicUser);
    setSessionCookie(req, res, token);
    res.json({ user: publicUser, token });
  } catch {
    res.status(500).json({ error: 'Unable to sign in.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', authRequired, async (req: AuthenticatedRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = await getUserById(req.user!.id);
  if (!user) {
    clearSessionCookie(req, res);
    res.status(401).json({ error: 'Account no longer exists.' });
    return;
  }
  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      interfaceMode: user.interfaceMode,
      collapsedListIds: user.collapsedListIds,
      emailVerified: user.emailVerified,
      emailVerifiedAt: user.emailVerifiedAt,
      createdAt: user.createdAt,
    },
  });
});

app.put('/api/auth/profile', authRequired, async (req: AuthenticatedRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const existing = await getUserById(req.user!.id);
    if (!existing) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }

    const updates: {
      name?: string;
      email?: string;
      interfaceMode?: InterfaceMode;
      collapsedListIds?: number[];
    } = {};

    if (req.body?.name !== undefined) {
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      if (name.length < 2 || name.length > 120) {
        res.status(400).json({ error: 'Username must be between 2 and 120 characters.' });
        return;
      }
      updates.name = name;
    }

    if (req.body?.email !== undefined) {
      const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      if (email !== existing.email) {
        const currentPassword =
          typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
        if (!currentPassword || !verifyPassword(currentPassword, existing.passwordHash)) {
          res.status(403).json({
            error: 'Enter your current password to change your email address.',
          });
          return;
        }
        updates.email = email;
      }
    }

    if (req.body?.interfaceMode !== undefined) {
      if (req.body.interfaceMode !== 'basic' && req.body.interfaceMode !== 'advanced') {
        res.status(400).json({ error: 'Interface mode must be basic or advanced.' });
        return;
      }
      updates.interfaceMode = req.body.interfaceMode;
    }

    if (req.body?.collapsedListIds !== undefined) {
      if (!Array.isArray(req.body.collapsedListIds)) {
        res.status(400).json({ error: 'collapsedListIds must be an array of list IDs.' });
        return;
      }
      const uniqueIds = Array.from(
        new Set<number>(
          req.body.collapsedListIds
            .map((v: unknown) => Number(v))
            .filter((n: number) => Number.isInteger(n) && n > 0)
        )
      ).slice(0, 500);
      updates.collapsedListIds = uniqueIds;
    }

    if (Object.keys(updates).length === 0) {
      res.json({
        user: {
          id: existing.id,
          email: existing.email,
          name: existing.name,
          role: existing.role,
          interfaceMode: existing.interfaceMode,
          collapsedListIds: existing.collapsedListIds,
          emailVerified: existing.emailVerified,
          emailVerifiedAt: existing.emailVerifiedAt,
          createdAt: existing.createdAt,
        },
        message: 'No changes to save.',
      });
      return;
    }

    const updated = await updateUserProfile(existing.id, updates);
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const onlyCollapsedChanged =
      Object.keys(updates).length === 1 && updates.collapsedListIds !== undefined;

    if (onlyCollapsedChanged) {
      res.json({ user: updated });
      return;
    }

    const token = signAuthToken(updated);
    setSessionCookie(req, res, token);
    logger.info('User profile updated', {
      userId: updated.id,
      updatedFields: Object.keys(updates),
    });
    res.json({
      user: updated,
      token,
      message: 'Profile updated.',
    });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      res.status(409).json({ error: 'Another account is already using that email address.' });
      return;
    }
    logger.error('Failed to update user profile', err, { userId: req.user?.id });
    res.status(500).json({ error: 'Unable to update profile.' });
  }
});

app.put('/api/auth/password', authRequired, async (req: AuthenticatedRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword) {
      res.status(400).json({ error: 'Current password is required.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 200) {
      res.status(400).json({ error: 'New password must be between 6 and 200 characters.' });
      return;
    }

    const existing = await getUserById(req.user!.id);
    if (!existing) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }
    if (!verifyPassword(currentPassword, existing.passwordHash)) {
      res.status(403).json({ error: 'Current password is incorrect.' });
      return;
    }

    await updateUserPassword(existing.id, hashPassword(newPassword));
    logger.info('User password changed', { userId: existing.id });
    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    logger.error('Failed to change user password', err, { userId: req.user?.id });
    res.status(500).json({ error: 'Unable to update password.' });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const user = await getUserByEmail(email);
    if (user) {
      const { raw, hash } = generateResetToken();
      await createPasswordReset(user.id, hash, Date.now() + 1000 * 60 * 30);
      const baseUrl = config.appUrl || `${req.protocol}://${req.get('host')}`;
      const resetUrl = `${baseUrl}/?resetToken=${encodeURIComponent(raw)}`;
      try {
        await sendPasswordResetEmail(user.email, user.name, resetUrl);
      } catch (mailErr) {
        console.warn('[Director] Password reset email failed:', mailErr instanceof Error ? mailErr.message : mailErr);
      }
    }

    res.json({
      message: isSmtpConfigured()
        ? 'If an account matches that email, a password reset link has been sent.'
        : 'Password reset recorded. Configure SMTP_HOST in .env to deliver reset emails automatically.',
      smtpConfigured: isSmtpConfigured(),
    });
  } catch {
    res.status(500).json({ error: 'Unable to process password recovery request.' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!token || password.length < 6) {
      res.status(400).json({ error: 'A valid reset token and password (6+ characters) are required.' });
      return;
    }
    const userId = await consumePasswordReset(hashToken(token));
    if (!userId) {
      res.status(400).json({ error: 'This password reset link is invalid or has expired.' });
      return;
    }
    await updateUserPassword(userId, hashPassword(password));
    res.json({ message: 'Password updated. You can now sign in with your new password.' });
  } catch {
    res.status(500).json({ error: 'Unable to reset password.' });
  }
});

app.post('/api/auth/verify-email', async (req, res) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token) {
      res.status(400).json({ error: 'A valid email verification token is required.' });
      return;
    }
    const verifiedUser = await consumeEmailVerification(hashToken(token));
    if (!verifiedUser) {
      res.status(400).json({ error: 'This verification link is invalid or has expired.' });
      return;
    }
    res.json({
      user: verifiedUser,
      message: 'Email address verified! You can now sign in to Director.',
    });
  } catch {
    res.status(500).json({ error: 'Unable to verify email address.' });
  }
});

app.post('/api/auth/resend-verification', async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const user = await getUserByEmail(email);
    if (user && !user.emailVerified) {
      await issueAndSendVerificationEmail(req, user);
    }

    res.json({
      message: isSmtpConfigured()
        ? 'If an unverified account matches that email, a new verification link has been sent.'
        : 'SMTP mail server is not configured in .env. Ask an administrator to verify your account manually.',
      smtpConfigured: isSmtpConfigured(),
    });
  } catch {
    res.status(500).json({ error: 'Unable to resend verification email.' });
  }
});

// ---------- PLATFORMS & DIRECTORY ----------
app.get('/api/platforms', authRequired, async (_req, res) => {
  const platforms = await getAllPlatforms();
  res.json({ platforms });
});

app.get('/api/users', authRequired, async (_req, res) => {
  const users = await getAllUsers();
  res.json({ users });
});

// ---------- GROUPS ----------
app.get('/api/groups', authRequired, async (req: AuthenticatedRequest, res) => {
  const groups = await getUserGroups(req.user!.id);
  res.json({ groups });
});

app.post('/api/groups', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const memberIds = Array.isArray(req.body?.memberIds)
      ? req.body.memberIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    if (!name) {
      res.status(400).json({ error: 'Group name is required.' });
      return;
    }
    const group = await createGroup(req.user!.id, name, memberIds);
    res.status(201).json({ group });
  } catch {
    res.status(500).json({ error: 'Unable to create group.' });
  }
});

app.put('/api/groups/:id', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const memberIds = Array.isArray(req.body?.memberIds)
      ? req.body.memberIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    if (!id || !name) {
      res.status(400).json({ error: 'Valid group ID and name are required.' });
      return;
    }
    const ok = await updateGroup(id, req.user!.id, name, memberIds);
    if (!ok) {
      res.status(403).json({ error: 'Only the group owner can edit this group.' });
      return;
    }
    const groups = await getUserGroups(req.user!.id);
    res.json({ group: groups.find((g) => g.id === id) });
  } catch {
    res.status(500).json({ error: 'Unable to update group.' });
  }
});

app.delete('/api/groups/:id', authRequired, async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  try {
    const ok = await deleteGroup(id, req.user!.id);
    if (!ok) {
      logger.warn('Group delete denied', { groupId: id, userId: req.user!.id });
      res.status(403).json({ error: 'Only the group owner can delete this group.' });
      return;
    }
    logger.info('Group deleted', { groupId: id, userId: req.user!.id });
    res.json({ deleted: true });
  } catch (err) {
    logger.error('Failed to delete group', err, { groupId: id, userId: req.user!.id });
    res.status(500).json({ error: 'Unable to delete this group.' });
  }
});

// ---------- MOVIE LISTS ----------
app.get('/api/lists', authRequired, async (req: AuthenticatedRequest, res) => {
  const lists = await getVisibleLists(req.user!.id);
  res.json({ lists });
});

app.post('/api/lists', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const rawScope = req.body?.shareScope;
    const shareScope: ShareScope =
      rawScope === 'all' || rawScope === 'custom' ? rawScope : 'private';
    const rawShares = Array.isArray(req.body?.shares) ? req.body.shares : [];
    const shares = rawShares
      .filter(
        (s: { targetType?: unknown; targetId?: unknown }) =>
          (s?.targetType === 'user' || s?.targetType === 'group') && Number.isInteger(Number(s?.targetId))
      )
      .map((s: { targetType: 'user' | 'group'; targetId: number }) => ({
        targetType: s.targetType,
        targetId: Number(s.targetId),
      }));

    if (!name) {
      res.status(400).json({ error: 'List name is required.' });
      return;
    }

    const list = await createList(req.user!.id, name, description, shareScope, shares);
    res.status(201).json({ list });
  } catch {
    res.status(500).json({ error: 'Unable to create movie list.' });
  }
});

app.put('/api/lists/:id', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const rawScope = req.body?.shareScope;
    const shareScope: ShareScope =
      rawScope === 'all' || rawScope === 'custom' ? rawScope : 'private';
    const rawShares = Array.isArray(req.body?.shares) ? req.body.shares : [];
    const shares = rawShares
      .filter(
        (s: { targetType?: unknown; targetId?: unknown }) =>
          (s?.targetType === 'user' || s?.targetType === 'group') && Number.isInteger(Number(s?.targetId))
      )
      .map((s: { targetType: 'user' | 'group'; targetId: number }) => ({
        targetType: s.targetType,
        targetId: Number(s.targetId),
      }));

    if (!id || !name) {
      res.status(400).json({ error: 'Valid list ID and name are required.' });
      return;
    }
    const ok = await updateList(id, req.user!.id, name, description, shareScope, shares);
    if (!ok) {
      res.status(403).json({ error: 'Only the list owner can update sharing and details.' });
      return;
    }
    const lists = await getVisibleLists(req.user!.id);
    res.json({ list: lists.find((l) => l.id === id) });
  } catch {
    res.status(500).json({ error: 'Unable to update movie list.' });
  }
});

app.delete('/api/lists/:id', authRequired, async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  try {
    const ok = await deleteList(id, req.user!.id, req.user!.role === 'admin');
    if (!ok) {
      logger.warn('List delete denied', {
        listId: id,
        userId: req.user!.id,
        isAdmin: req.user!.role === 'admin',
      });
      res.status(403).json({ error: 'Unable to delete this list.' });
      return;
    }
    logger.info('List deleted', { listId: id, userId: req.user!.id });
    res.json({ deleted: true });
  } catch (err) {
    logger.error('Failed to delete list', err, { listId: id, userId: req.user!.id });
    res.status(500).json({ error: 'Unable to delete this list.' });
  }
});

// ---------- MOVIES ----------
app.get('/api/movies', authRequired, async (req: AuthenticatedRequest, res) => {
  const listId = req.query.listId ? Number(req.query.listId) : undefined;
  const movies = await getVisibleMovies(req.user!.id, listId && Number.isInteger(listId) ? listId : undefined);
  const withTokens = await Promise.all(
    movies.map(async (m) => ({
      ...m,
      shareToken: await signMovieShareToken(m.id),
    }))
  );
  res.json({ movies: withTokens });
});

app.get('/api/movies/:id', authRequired, async (req: AuthenticatedRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const movieId = Number(req.params.id);
  if (!Number.isInteger(movieId) || movieId <= 0) {
    res.status(400).json({ error: 'Invalid movie ID.' });
    return;
  }

  const visible = await getMovieByIdForUser(req.user!.id, movieId);
  if (visible) {
    res.json({
      movie: {
        ...visible,
        shareToken: await signMovieShareToken(visible.id),
      },
      access: 'shelf',
    });
    return;
  }

  const rawShareToken = typeof req.query.s === 'string' ? req.query.s : '';
  const rawRecId = parseOptionalInt(req.query.recId);
  const [validShareToken, matchingRecId] = await Promise.all([
    verifyMovieShareToken(movieId, rawShareToken),
    findRecommendationIdForUserAndMovie(req.user!.id, movieId, rawRecId ?? undefined),
  ]);

  if (!validShareToken && matchingRecId === null && req.user!.role !== 'admin') {
    res.status(404).json({ error: 'Movie not found or access denied.' });
    return;
  }

  const preview = await getSuggestedMoviePreview(movieId);
  if (!preview) {
    res.status(404).json({ error: 'Movie not found.' });
    return;
  }

  res.json({
    movie: {
      ...preview,
      isSuggestedOnly: true,
      suggestedRecId: matchingRecId,
      shareToken: await signMovieShareToken(preview.id),
    },
    access: 'suggested',
  });
});

function parseTargetListIds(rawListIds: unknown, rawListId: unknown): number[] {
  const unique = new Set<number>();
  if (Array.isArray(rawListIds)) {
    for (const v of rawListIds) {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0) {
        unique.add(n);
        if (unique.size >= 50) break;
      }
    }
  }
  if (unique.size === 0 && rawListId !== undefined && rawListId !== null && rawListId !== '') {
    const n = Number(rawListId);
    if (Number.isInteger(n) && n > 0) unique.add(n);
  }
  return Array.from(unique);
}

app.post('/api/movies', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const listIds = parseTargetListIds(req.body?.listIds, req.body?.listId);
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (listIds.length === 0 || !title) {
      res.status(400).json({ error: 'Movie title and at least one target shelf are required.' });
      return;
    }
    for (const targetListId of listIds) {
      if (!(await canUserSeeList(req.user!.id, targetListId))) {
        res.status(403).json({ error: 'You do not have access to one or more selected movie lists.' });
        return;
      }
    }

    const movie = await createMovie(req.user!.id, {
      listId: listIds[0],
      listIds,
      title,
      year: parseOptionalInt(req.body?.year),
      director: typeof req.body?.director === 'string' ? req.body.director : '',
      genre: typeof req.body?.genre === 'string' ? req.body.genre : '',
      runtimeMinutes: parseOptionalInt(req.body?.runtimeMinutes),
      synopsis: typeof req.body?.synopsis === 'string' ? req.body.synopsis : '',
      posterUrl: sanitizeUrl(req.body?.posterUrl),
      imdbId: typeof req.body?.imdbId === 'string' ? req.body.imdbId.trim() : '',
      imdbUrl: sanitizeUrl(req.body?.imdbUrl),
      platformId: parseOptionalInt(req.body?.platformId),
      platformUrl: sanitizeUrl(req.body?.platformUrl),
      physicalLocation: typeof req.body?.physicalLocation === 'string' ? req.body.physicalLocation : '',
      barcode: typeof req.body?.barcode === 'string' ? req.body.barcode : '',
      watched: Boolean(req.body?.watched),
    });
    res.status(201).json({ movie });
  } catch (err) {
    logger.error('Failed to save movie', err, { userId: req.user?.id });
    res.status(500).json({ error: 'Unable to save movie.' });
  }
});

app.post('/api/movies/bulk', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const listId = Number(req.body?.listId);
    const items = Array.isArray(req.body?.movies) ? req.body.movies : null;
    if (!Number.isInteger(listId) || listId <= 0 || !items) {
      res.status(400).json({ error: 'A valid target shelf and movie array are required.' });
      return;
    }
    if (items.length === 0) {
      res.status(400).json({ error: 'No movies were provided to import.' });
      return;
    }
    if (items.length > 500) {
      res.status(400).json({ error: 'Please import 500 movies or fewer per upload.' });
      return;
    }
    if (!(await canUserSeeList(req.user!.id, listId))) {
      logger.warn('Bulk CSV import denied for list', { listId, userId: req.user!.id });
      res.status(403).json({ error: 'You do not have access to that movie shelf.' });
      return;
    }

    const platforms = await getAllPlatforms();
    const platformByName = new Map<string, number>();
    for (const p of platforms) {
      platformByName.set(p.name.trim().toLowerCase(), p.id);
    }

    const shouldFetchPosters = req.body?.fetchPosters !== false;

    const typedItems = items as unknown[];
    const prepared = typedItems.map((item: unknown, index: number) => {
      const raw = (item && typeof item === 'object' ? item : null) as Record<string, unknown> | null;
      const title = typeof raw?.title === 'string' ? raw.title.trim().slice(0, 255) : '';
      let resolvedPlatformId = parseOptionalInt(raw?.platformId);
      if (!resolvedPlatformId && typeof raw?.platformName === 'string') {
        const key = raw.platformName.trim().toLowerCase();
        if (key && platformByName.has(key)) {
          resolvedPlatformId = platformByName.get(key) ?? null;
        }
      }

      const rawImdb = typeof raw?.imdbId === 'string' ? raw.imdbId.trim() : '';
      const rawImdbUrl = sanitizeUrl(raw?.imdbUrl);
      const keyedImdb = rawImdb.match(/(?:^|[|,;\s])imdb(?:id|_id)?\s*[=:]\s*(tt\d{6,10})(?=$|[|,;\s/])/i);
      const standaloneImdb = rawImdb.match(/\b(tt\d{6,10})\b/i);
      const normalizedImdbId = (keyedImdb?.[1] || standaloneImdb?.[1] || rawImdb).toLowerCase().slice(0, 32);
      const normalizedImdbUrl =
        rawImdbUrl ||
        (/^tt\d{6,10}$/i.test(normalizedImdbId)
          ? `https://www.imdb.com/title/${normalizedImdbId}/`
          : '');

      return {
        index,
        raw,
        title,
        resolvedPlatformId,
        normalizedImdbId,
        normalizedImdbUrl,
        posterUrl: sanitizeUrl(raw?.posterUrl),
      };
    });

    // Resolve missing posters from IMDb using bounded concurrency (deduplicated by IMDb ID)
    const posterByImdbId = new Map<string, string>();
    if (shouldFetchPosters) {
      const idsToLookup: string[] = Array.from(
        new Set<string>(
          prepared
            .filter(
              (row) =>
                row.title &&
                !row.posterUrl &&
                /^tt\d{6,10}$/i.test(row.normalizedImdbId)
            )
            .map((row) => row.normalizedImdbId.toLowerCase())
        )
      );

      let cursor = 0;
      const workerCount = Math.min(6, idsToLookup.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < idsToLookup.length) {
          const currentIdx = cursor++;
          const id = idsToLookup[currentIdx];
          if (!id) continue;
          const found = await lookupImdbPosterById(id);
          if (found) posterByImdbId.set(id, sanitizeUrl(found));
        }
      });
      await Promise.all(workers);
    }

    const created: unknown[] = [];
    const errors: Array<{ row: number; reason: string }> = [];
    let skipped = 0;
    let postersFetched = 0;

    for (const row of prepared) {
      if (!row.title) {
        skipped++;
        errors.push({ row: row.index + 1, reason: 'Missing title' });
        continue;
      }

      const resolvedPoster =
        row.posterUrl ||
        (row.normalizedImdbId ? posterByImdbId.get(row.normalizedImdbId.toLowerCase()) || '' : '');
      if (!row.posterUrl && resolvedPoster) postersFetched++;

      try {
        const movie = await createMovie(req.user!.id, {
          listId,
          title: row.title,
          year: parseOptionalInt(row.raw?.year),
          director: typeof row.raw?.director === 'string' ? row.raw.director.trim().slice(0, 255) : '',
          genre: typeof row.raw?.genre === 'string' ? row.raw.genre.trim().slice(0, 120) : '',
          runtimeMinutes: parseOptionalInt(row.raw?.runtimeMinutes),
          synopsis: typeof row.raw?.synopsis === 'string' ? row.raw.synopsis.trim().slice(0, 2000) : '',
          posterUrl: resolvedPoster,
          imdbId: row.normalizedImdbId,
          imdbUrl: row.normalizedImdbUrl,
          platformId: row.resolvedPlatformId,
          platformUrl: sanitizeUrl(row.raw?.platformUrl),
          physicalLocation:
            typeof row.raw?.physicalLocation === 'string'
              ? row.raw.physicalLocation.trim().slice(0, 255)
              : '',
          barcode: typeof row.raw?.barcode === 'string' ? row.raw.barcode.trim().slice(0, 64) : '',
          watched: Boolean(row.raw?.watched),
        });
        created.push(movie);
      } catch (rowErr) {
        skipped++;
        errors.push({
          row: row.index + 1,
          reason: rowErr instanceof Error ? rowErr.message : 'Unable to save row',
        });
      }
    }

    logger.info('Bulk movie CSV import completed', {
      userId: req.user!.id,
      listId,
      total: items.length,
      imported: created.length,
      skipped,
      postersFetched,
    });

    res.status(201).json({
      imported: created.length,
      skipped,
      postersFetched,
      errors: errors.slice(0, 25),
      movies: created,
    });
  } catch (err) {
    logger.error('Failed bulk CSV movie import', err, { userId: req.user?.id });
    res.status(500).json({ error: 'Unable to import CSV movies.' });
  }
});

app.put('/api/movies/:id', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid movie ID.' });
      return;
    }
    const isAdmin = req.user!.role === 'admin';
    const existing = await getMovieByIdForUser(req.user!.id, id);
    if (!existing) {
      res.status(404).json({ error: 'Movie not found or access denied.' });
      return;
    }
    if (!isAdmin && existing.addedBy !== req.user!.id) {
      res.status(403).json({ error: 'Only the user who created this movie or an admin can edit it.' });
      return;
    }
    const patch: Record<string, unknown> = {};
    if (req.body?.listIds !== undefined) {
      const listIds = parseTargetListIds(req.body.listIds, undefined);
      if (listIds.length === 0) {
        res.status(400).json({ error: 'Select at least one shelf list for this movie.' });
        return;
      }
      for (const targetListId of listIds) {
        if (!(await canUserSeeList(req.user!.id, targetListId))) {
          res.status(403).json({ error: 'You do not have access to one or more selected movie lists.' });
          return;
        }
      }
      patch.listIds = listIds;
    } else if (req.body?.listId !== undefined) {
      const targetListId = Number(req.body.listId);
      if (!Number.isInteger(targetListId) || targetListId <= 0) {
        res.status(400).json({ error: 'Valid shelf list ID is required.' });
        return;
      }
      patch.listId = targetListId;
    }
    if (typeof req.body?.title === 'string') patch.title = req.body.title;
    if (req.body?.year !== undefined) patch.year = parseOptionalInt(req.body.year);
    if (typeof req.body?.director === 'string') patch.director = req.body.director;
    if (typeof req.body?.genre === 'string') patch.genre = req.body.genre;
    if (req.body?.runtimeMinutes !== undefined) patch.runtimeMinutes = parseOptionalInt(req.body.runtimeMinutes);
    if (typeof req.body?.synopsis === 'string') patch.synopsis = req.body.synopsis;
    if (req.body?.posterUrl !== undefined) patch.posterUrl = sanitizeUrl(req.body.posterUrl);
    if (typeof req.body?.imdbId === 'string') patch.imdbId = req.body.imdbId;
    if (req.body?.imdbUrl !== undefined) patch.imdbUrl = sanitizeUrl(req.body.imdbUrl);
    if (req.body?.platformId !== undefined) patch.platformId = parseOptionalInt(req.body.platformId);
    if (req.body?.platformUrl !== undefined) patch.platformUrl = sanitizeUrl(req.body.platformUrl);
    if (typeof req.body?.physicalLocation === 'string') patch.physicalLocation = req.body.physicalLocation;
    if (typeof req.body?.barcode === 'string') patch.barcode = req.body.barcode;
    if (req.body?.watched !== undefined) patch.watched = Boolean(req.body.watched);

    const movie = await updateMovie(req.user!.id, id, patch, isAdmin);
    if (!movie) {
      res.status(404).json({ error: 'Movie not found or access denied.' });
      return;
    }
    res.json({ movie });
  } catch (err) {
    logger.error('Failed to update movie', err, { movieId: Number(req.params.id), userId: req.user?.id });
    res.status(500).json({ error: 'Unable to update movie.' });
  }
});

app.get('/api/movies/:id/shared-viewers', authRequired, async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid movie ID.' });
    return;
  }
  const rawListId = parseOptionalInt(req.query?.listId);
  const contextListId = rawListId && rawListId > 0 ? rawListId : undefined;
  try {
    const data = await getMovieSharedViewers(req.user!.id, id, contextListId);
    if (!data) {
      res.status(404).json({ error: 'Movie not found or access denied.' });
      return;
    }
    res.json(data);
  } catch (err) {
    logger.error('Failed to load shared viewers', err, { movieId: id, userId: req.user?.id });
    res.status(500).json({ error: 'Unable to load shared users.' });
  }
});

app.put('/api/movies/:id/watched', authRequired, async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid movie ID.' });
    return;
  }
  if (typeof req.body?.watched !== 'boolean') {
    res.status(400).json({ error: 'A boolean watched value is required.' });
    return;
  }
  const rawListId = parseOptionalInt(req.body?.listId);
  const contextListId = rawListId && rawListId > 0 ? rawListId : undefined;

  const coViewerIds: number[] = Array.isArray(req.body?.coViewerIds)
    ? Array.from(
        new Set<number>(
          req.body.coViewerIds
            .map((v: unknown) => Number(v))
            .filter((n: number) => Number.isInteger(n) && n > 0 && n !== req.user!.id)
        )
      ).slice(0, 100)
    : [];

  let watchedAtOverride: Date | undefined;
  if (req.body.watched && typeof req.body?.watchedAt === 'string' && req.body.watchedAt.trim()) {
    const parsed = new Date(req.body.watchedAt);
    const minDate = new Date('1900-01-01T00:00:00Z').getTime();
    const maxDate = Date.now() + 1000 * 60 * 60 * 24 * 2;
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() < minDate || parsed.getTime() > maxDate) {
      res.status(400).json({ error: 'Please choose a valid watched date.' });
      return;
    }
    watchedAtOverride = parsed;
  }

  try {
    const result = await setMovieWatchedForUser(
      req.user!.id,
      id,
      req.body.watched,
      contextListId,
      coViewerIds,
      watchedAtOverride
    );
    if (!result) {
      res.status(404).json({ error: 'Movie not found or access denied.' });
      return;
    }
    logger.info('Movie watched state updated', {
      movieId: id,
      userId: req.user!.id,
      watched: req.body.watched,
      contextListId: contextListId ?? null,
      markedUserIds: result.markedUserIds,
      markedUserCount: result.markedUserCount,
      watchedAt: result.movie.watchedAt,
    });
    res.json(result);
  } catch (err) {
    logger.error('Failed to update watched state', err, { movieId: id, userId: req.user?.id });
    res.status(500).json({ error: 'Unable to update watched status.' });
  }
});

app.delete('/api/movies/:id', authRequired, async (req: AuthenticatedRequest, res) => {
  const movieId = Number(req.params.id);
  const userId = req.user!.id;
  const isAdmin = req.user!.role === 'admin';
  if (!Number.isInteger(movieId) || movieId <= 0) {
    logger.warn('Movie delete rejected due to invalid ID', { rawId: req.params.id, userId });
    res.status(400).json({ error: 'Invalid movie ID.' });
    return;
  }
  try {
    const ok = await deleteMovie(userId, movieId, isAdmin);
    if (!ok) {
      logger.warn('Movie delete denied or not found', { movieId, userId, isAdmin });
      res.status(403).json({ error: 'Unable to delete this movie.' });
      return;
    }
    logger.info('Movie deleted', { movieId, userId, isAdmin });
    res.json({ deleted: true });
  } catch (err) {
    logger.error('Failed to delete movie', err, { movieId, userId, isAdmin });
    res.status(500).json({ error: 'Unable to delete this movie.' });
  }
});

app.post('/api/movies/bulk-delete', authRequired, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const isAdmin = req.user!.role === 'admin';
  const rawIds = Array.isArray(req.body?.movieIds) ? req.body.movieIds : null;
  if (!rawIds || rawIds.length === 0) {
    res.status(400).json({ error: 'Please select at least one movie to delete.' });
    return;
  }
  const movieIds = Array.from(
    new Set<number>(
      rawIds
        .map((v: unknown) => Number(v))
        .filter((n: number) => Number.isInteger(n) && n > 0)
    )
  );
  if (movieIds.length === 0) {
    res.status(400).json({ error: 'No valid movie IDs were provided.' });
    return;
  }
  if (movieIds.length > 500) {
    res.status(400).json({ error: 'Please delete 500 movies or fewer at a time.' });
    return;
  }

  try {
    const deletedIds: number[] = [];
    let failed = 0;

    for (const movieId of movieIds) {
      try {
        const ok = await deleteMovie(userId, movieId, isAdmin);
        if (ok) deletedIds.push(movieId);
        else failed++;
      } catch (itemErr) {
        failed++;
        logger.error('Bulk delete failed for movie', itemErr, { movieId, userId, isAdmin });
      }
    }

    if (failed > 0) {
      logger.warn('Bulk movie delete finished with skipped/denied items', {
        userId,
        isAdmin,
        requested: movieIds.length,
        deleted: deletedIds.length,
        failed,
      });
    } else {
      logger.info('Bulk movie delete completed', {
        userId,
        isAdmin,
        requested: movieIds.length,
        deleted: deletedIds.length,
      });
    }

    res.json({ deleted: deletedIds.length, deletedIds, failed });
  } catch (err) {
    logger.error('Failed bulk movie delete', err, { userId, isAdmin });
    res.status(500).json({ error: 'Unable to delete selected movies.' });
  }
});

app.post('/api/movies/bulk-platform', authRequired, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const rawIds = Array.isArray(req.body?.movieIds) ? req.body.movieIds : null;
  if (!rawIds || rawIds.length === 0) {
    res.status(400).json({ error: 'Please select at least one movie to update.' });
    return;
  }
  const movieIds = Array.from(
    new Set<number>(
      rawIds
        .map((v: unknown) => Number(v))
        .filter((n: number) => Number.isInteger(n) && n > 0)
    )
  );
  if (movieIds.length === 0) {
    res.status(400).json({ error: 'No valid movie IDs were provided.' });
    return;
  }
  if (movieIds.length > 500) {
    res.status(400).json({ error: 'Please update 500 movies or fewer at a time.' });
    return;
  }

  const rawPlatformId = req.body?.platformId;
  const platformId =
    rawPlatformId === null || rawPlatformId === '' || rawPlatformId === undefined
      ? null
      : Number(rawPlatformId);

  if (platformId !== null && (!Number.isInteger(platformId) || platformId <= 0)) {
    res.status(400).json({ error: 'Invalid platform selection.' });
    return;
  }

  try {
    if (platformId !== null) {
      const platforms = await getAllPlatforms();
      if (!platforms.some((p) => p.id === platformId)) {
        res.status(400).json({ error: 'Selected platform was not found.' });
        return;
      }
    }

    const updatedMovies: unknown[] = [];
    let failed = 0;

    const isAdmin = req.user!.role === 'admin';
    for (const movieId of movieIds) {
      try {
        const movie = await updateMovie(userId, movieId, { platformId }, isAdmin);
        if (movie) updatedMovies.push(movie);
        else failed++;
      } catch (itemErr) {
        failed++;
        logger.error('Bulk platform update failed for movie', itemErr, {
          movieId,
          platformId,
          userId,
        });
      }
    }

    logger.info('Bulk movie platform update completed', {
      userId,
      platformId,
      requested: movieIds.length,
      updated: updatedMovies.length,
      failed,
    });

    res.json({ updated: updatedMovies.length, failed, movies: updatedMovies });
  } catch (err) {
    logger.error('Failed bulk movie platform update', err, { userId, platformId });
    res.status(500).json({ error: 'Unable to update platform for selected movies.' });
  }
});

app.post('/api/movies/bulk-genre', authRequired, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const rawIds = Array.isArray(req.body?.movieIds) ? req.body.movieIds : null;
  if (!rawIds || rawIds.length === 0) {
    res.status(400).json({ error: 'Please select at least one movie to update.' });
    return;
  }
  const movieIds = Array.from(
    new Set<number>(
      rawIds
        .map((v: unknown) => Number(v))
        .filter((n: number) => Number.isInteger(n) && n > 0)
    )
  );
  if (movieIds.length === 0) {
    res.status(400).json({ error: 'No valid movie IDs were provided.' });
    return;
  }
  if (movieIds.length > 500) {
    res.status(400).json({ error: 'Please update 500 movies or fewer at a time.' });
    return;
  }

  if (typeof req.body?.genre !== 'string') {
    res.status(400).json({ error: 'A valid genre value is required.' });
    return;
  }
  const genre = req.body.genre.trim().slice(0, 120);

  try {
    const updatedMovies: unknown[] = [];
    let failed = 0;

    const isAdmin = req.user!.role === 'admin';
    for (const movieId of movieIds) {
      try {
        const movie = await updateMovie(userId, movieId, { genre }, isAdmin);
        if (movie) updatedMovies.push(movie);
        else failed++;
      } catch (itemErr) {
        failed++;
        logger.error('Bulk genre update failed for movie', itemErr, {
          movieId,
          genre,
          userId,
        });
      }
    }

    logger.info('Bulk movie genre update completed', {
      userId,
      genre,
      requested: movieIds.length,
      updated: updatedMovies.length,
      failed,
    });

    res.json({ updated: updatedMovies.length, failed, movies: updatedMovies });
  } catch (err) {
    logger.error('Failed bulk movie genre update', err, { userId, genre });
    res.status(500).json({ error: 'Unable to update genre for selected movies.' });
  }
});

app.post('/api/movies/bulk-posters', authRequired, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const rawIds = Array.isArray(req.body?.movieIds) ? req.body.movieIds : null;
  if (!rawIds || rawIds.length === 0) {
    res.status(400).json({ error: 'Please select at least one movie to scan for posters.' });
    return;
  }
  const movieIds = Array.from(
    new Set<number>(
      rawIds
        .map((v: unknown) => Number(v))
        .filter((n: number) => Number.isInteger(n) && n > 0)
    )
  );
  if (movieIds.length === 0) {
    res.status(400).json({ error: 'No valid movie IDs were provided.' });
    return;
  }
  if (movieIds.length > 500) {
    res.status(400).json({ error: 'Please scan 500 movies or fewer at a time.' });
    return;
  }

  try {
    const updatedMovies: unknown[] = [];
    let notFound = 0;
    let failed = 0;
    let cursor = 0;
    const workerCount = Math.min(6, movieIds.length);

    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < movieIds.length) {
        const idx = cursor++;
        const movieId = movieIds[idx];
        if (!movieId) continue;

        const isAdmin = req.user!.role === 'admin';
        try {
          const existing = await getMovieByIdForUser(userId, movieId);
          if (!existing || (!isAdmin && existing.addedBy !== userId)) {
            failed++;
            continue;
          }

          const extractedId =
            extractImdbIdFromInput(existing.imdbId || '') ||
            extractImdbIdFromInput(existing.imdbUrl || '');

          let foundPoster = '';
          let foundImdbId = extractedId;
          let foundImdbUrl = existing.imdbUrl;

          if (extractedId) {
            const url = await lookupImdbPosterById(extractedId, { bypassCache: true });
            if (url) foundPoster = sanitizeUrl(url);
            if (!foundImdbUrl) {
              foundImdbUrl = `https://www.imdb.com/title/${extractedId}/`;
            }
          }

          // Fallback to title (+ year) search if no IMDb ID or ID lookup returned no poster
          if (!foundPoster && existing.title.trim()) {
            const query = existing.year
              ? `${existing.title.trim()} ${existing.year}`
              : existing.title.trim();
            const matches = await searchImdbByTitle(query);
            const firstWithPoster = matches.find((m) => m.posterUrl && isSafeHttpUrl(m.posterUrl));
            if (firstWithPoster) {
              foundPoster = sanitizeUrl(firstWithPoster.posterUrl);
              if (!foundImdbId && firstWithPoster.imdbId) {
                foundImdbId = firstWithPoster.imdbId;
              }
              if (!foundImdbUrl && firstWithPoster.imdbUrl) {
                foundImdbUrl = sanitizeUrl(firstWithPoster.imdbUrl);
              }
            }
          }

          if (!foundPoster) {
            notFound++;
            continue;
          }

          const patch: { posterUrl: string; imdbId?: string; imdbUrl?: string } = {
            posterUrl: foundPoster,
          };
          if (!existing.imdbId && foundImdbId) patch.imdbId = foundImdbId;
          if (!existing.imdbUrl && foundImdbUrl) patch.imdbUrl = foundImdbUrl;

          const updated = await updateMovie(userId, movieId, patch, isAdmin);
          if (updated) updatedMovies.push(updated);
          else failed++;
        } catch (itemErr) {
          failed++;
          logger.error('Bulk poster scan failed for movie', itemErr, { movieId, userId });
        }
      }
    });

    await Promise.all(workers);

    logger.info('Bulk poster scan completed', {
      userId,
      requested: movieIds.length,
      updated: updatedMovies.length,
      notFound,
      failed,
    });

    res.json({
      updated: updatedMovies.length,
      notFound,
      failed,
      movies: updatedMovies,
    });
  } catch (err) {
    logger.error('Failed bulk poster scan', err, { userId });
    res.status(500).json({ error: 'Unable to scan posters for selected movies.' });
  }
});

app.put('/api/movies/:id/my-lists', authRequired, async (req: AuthenticatedRequest, res) => {
  const movieId = Number(req.params.id);
  const userId = req.user!.id;
  if (!Number.isInteger(movieId) || movieId <= 0) {
    res.status(400).json({ error: 'Invalid movie ID.' });
    return;
  }
  const rawListIds = Array.isArray(req.body?.listIds) ? req.body.listIds : null;
  if (!rawListIds) {
    res.status(400).json({ error: 'Please provide a list of shelf IDs.' });
    return;
  }
  const listIds = Array.from(
    new Set<number>(
      rawListIds
        .map((v: unknown) => Number(v))
        .filter((n: number) => Number.isInteger(n) && n > 0)
    )
  ).slice(0, 50);

  try {
    const result = await updateMovieOwnedLists(userId, movieId, listIds);
    if (result.status === 'not_found') {
      res.status(404).json({ error: 'Movie not found or access denied.' });
      return;
    }
    if (result.status === 'forbidden_list') {
      res.status(403).json({ error: 'You can only add or remove movies from lists you own.' });
      return;
    }
    if (result.status === 'empty_result') {
      res.status(400).json({
        error: 'A movie must stay in at least one list. Delete the movie if you want to remove it completely.',
      });
      return;
    }
    res.json({ movie: result.movie });
  } catch (err) {
    logger.error('Failed to update user lists for movie', err, { movieId, userId });
    res.status(500).json({ error: 'Unable to update your lists for this movie.' });
  }
});

app.post('/api/movies/bulk-add-to-list', authRequired, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const targetListId = Number(req.body?.listId);
  const rawIds = Array.isArray(req.body?.movieIds) ? req.body.movieIds : null;
  if (!Number.isInteger(targetListId) || targetListId <= 0) {
    res.status(400).json({ error: 'Choose one of your lists first.' });
    return;
  }
  if (!rawIds || rawIds.length === 0) {
    res.status(400).json({ error: 'Please select at least one movie to add.' });
    return;
  }
  const movieIds = Array.from(
    new Set<number>(
      rawIds
        .map((v: unknown) => Number(v))
        .filter((n: number) => Number.isInteger(n) && n > 0)
    )
  );
  if (movieIds.length === 0) {
    res.status(400).json({ error: 'No valid movie IDs were provided.' });
    return;
  }
  if (movieIds.length > 500) {
    res.status(400).json({ error: 'Please add 500 movies or fewer at a time.' });
    return;
  }

  try {
    const result = await addMoviesToOwnedList(userId, movieIds, targetListId);
    if (!result) {
      res.status(403).json({ error: 'You can only bulk-add movies to lists you own.' });
      return;
    }
    logger.info('Bulk add movies to owned list completed', {
      userId,
      targetListId,
      ...result,
    });
    res.json(result);
  } catch (err) {
    logger.error('Failed bulk add to owned list', err, { userId, targetListId });
    res.status(500).json({ error: 'Unable to add selected movies to that list.' });
  }
});

// ---------- REVIEWS ----------
app.get('/api/movies/:id/reviews', authRequired, async (req: AuthenticatedRequest, res) => {
  const movieId = Number(req.params.id);
  const movie = await getMovieByIdForUser(req.user!.id, movieId);
  if (!movie) {
    res.status(404).json({ error: 'Movie not found or access denied.' });
    return;
  }
  const reviews = await getMovieReviews(movieId);
  res.json({ reviews, avgRating: movie.avgRating, reviewCount: movie.reviewCount });
});

app.post('/api/movies/:id/reviews', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const movieId = Number(req.params.id);
    const movie = await getMovieByIdForUser(req.user!.id, movieId);
    if (!movie) {
      res.status(404).json({ error: 'Movie not found or access denied.' });
      return;
    }
    const rating = Number(req.body?.rating);
    const comment = typeof req.body?.comment === 'string' ? req.body.comment : '';
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Rating must be between 1 and 5 stars.' });
      return;
    }
    const review = await upsertReview(movieId, req.user!.id, req.user!.name, rating, comment);
    const updatedMovie = await getMovieByIdForUser(req.user!.id, movieId);
    const reviews = await getMovieReviews(movieId);
    res.status(201).json({
      review,
      reviews,
      avgRating: updatedMovie?.avgRating ?? null,
      reviewCount: updatedMovie?.reviewCount ?? reviews.length,
    });
  } catch (err) {
    logger.error('Failed to save review', err, { movieId: Number(req.params.id), userId: req.user?.id });
    res.status(500).json({ error: 'Unable to save review.' });
  }
});

app.delete('/api/reviews/:id', authRequired, async (req: AuthenticatedRequest, res) => {
  const reviewId = Number(req.params.id);
  try {
    const ok = await deleteReview(reviewId, req.user!.id, req.user!.role === 'admin');
    if (!ok) {
      logger.warn('Review delete denied', { reviewId, userId: req.user!.id });
      res.status(403).json({ error: 'Unable to delete this review.' });
      return;
    }
    logger.info('Review deleted', { reviewId, userId: req.user!.id });
    res.json({ deleted: true });
  } catch (err) {
    logger.error('Failed to delete review', err, { reviewId, userId: req.user!.id });
    res.status(500).json({ error: 'Unable to delete this review.' });
  }
});

// ---------- RECOMMENDATIONS ----------
app.get('/api/recommendations', authRequired, async (req: AuthenticatedRequest, res) => {
  const data = await getRecommendationsForUser(req.user!.id);
  res.json(data);
});

app.get('/api/share-config', authRequired, async (req, res) => {
  const socialShare = await getStoredSocialShareSettings();
  res.json({
    socialShare,
    publicBaseUrl: getPublicBaseUrl(req),
  });
});

async function deliverRecommendationEmail(
  req: express.Request,
  recommendation: Awaited<ReturnType<typeof createRecommendation>>,
  targetUser: { id: number; name: string; email: string },
  sender: { id: number; name: string },
  linkableMovieId: number | null,
  event: 'sent' | 'resent'
): Promise<{ emailSent: boolean; emailStatus: 'sent' | 'unavailable' | 'failed'; movieUrl: string }> {
  const baseUrl = getPublicBaseUrl(req);
  const recommendationsUrl = `${baseUrl}/?tab=picks&recId=${encodeURIComponent(String(recommendation.id))}`;
  let movieUrl = recommendationsUrl;
  if (linkableMovieId) {
    const shareToken = await signMovieShareToken(linkableMovieId);
    movieUrl = `${baseUrl}/?movieId=${encodeURIComponent(String(linkableMovieId))}&recId=${encodeURIComponent(String(recommendation.id))}&s=${encodeURIComponent(shareToken)}`;
  }

  let emailSent = false;
  let emailStatus: 'sent' | 'unavailable' | 'failed' = 'unavailable';
  try {
    const template = await getStoredRecommendationEmailTemplate();
    const mailResult = await sendRecommendationEmail(targetUser.email, template, {
      recipientName: targetUser.name,
      senderName: sender.name,
      movieTitle: recommendation.title,
      movieYear: recommendation.year,
      movieUrl,
      recommendationsUrl,
      message: recommendation.message,
      platformName: recommendation.platformName,
      platformUrl: recommendation.platformUrl,
      imdbId: recommendation.imdbId,
      imdbUrl: recommendation.imdbUrl,
    });
    emailSent = mailResult.sent;
    emailStatus = mailResult.sent ? 'sent' : 'unavailable';
  } catch (mailErr) {
    emailStatus = 'failed';
    logger.error(
      event === 'resent' ? 'Movie suggestion resend email failed' : 'Movie suggestion email failed',
      mailErr,
      {
        recommendationId: recommendation.id,
        fromUserId: sender.id,
        toUserId: targetUser.id,
        toEmail: targetUser.email,
        title: recommendation.title,
      }
    );
  }

  logger.info(event === 'resent' ? 'Movie suggestion resent' : 'Movie suggestion sent', {
    recommendationId: recommendation.id,
    fromUserId: sender.id,
    fromUserName: sender.name,
    toUserId: targetUser.id,
    toUserName: targetUser.name,
    toEmail: targetUser.email,
    title: recommendation.title,
    year: recommendation.year,
    movieId: linkableMovieId,
    movieUrl,
    emailSent,
    emailStatus,
  });

  return { emailSent, emailStatus, movieUrl };
}

app.post('/api/recommendations', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const rawIds: number[] = Array.isArray(req.body?.toUserIds)
      ? req.body.toUserIds.map((v: unknown) => Number(v))
      : req.body?.toUserId !== undefined
        ? [Number(req.body.toUserId)]
        : [];
    const recipientIds = Array.from(
      new Set(rawIds.filter((id) => Number.isInteger(id) && id > 0 && id !== req.user!.id))
    ).slice(0, 50);

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (recipientIds.length === 0 || !title) {
      res.status(400).json({ error: 'At least one recipient and a movie title are required.' });
      return;
    }

    const targetUsers = (await Promise.all(recipientIds.map((id) => getUserById(id)))).filter(
      (u): u is NonNullable<typeof u> => Boolean(u)
    );
    if (targetUsers.length === 0) {
      res.status(404).json({ error: 'No valid recipient accounts found.' });
      return;
    }

    const rawMovieId = parseOptionalInt(req.body?.movieId);
    const senderCanSeeMovie =
      rawMovieId && rawMovieId > 0
        ? (await getMovieByIdForUser(req.user!.id, rawMovieId)) ||
          (req.user!.role === 'admin' ? await getSuggestedMoviePreview(rawMovieId) : null)
        : null;
    const storedMovieId = rawMovieId && rawMovieId > 0 ? rawMovieId : null;

    const year = parseOptionalInt(req.body?.year);
    const posterUrl = sanitizeUrl(req.body?.posterUrl);
    const imdbId = typeof req.body?.imdbId === 'string' ? req.body.imdbId.trim() : '';
    const imdbUrl = sanitizeUrl(req.body?.imdbUrl);
    const platformId = parseOptionalInt(req.body?.platformId);
    const platformUrl = sanitizeUrl(req.body?.platformUrl);
    const message = typeof req.body?.message === 'string' ? req.body.message.slice(0, 500) : '';

    const createdRecommendations: Awaited<ReturnType<typeof createRecommendation>>[] = [];
    let emailSentCount = 0;
    let emailFailedCount = 0;
    let emailUnavailableCount = 0;

    for (const targetUser of targetUsers) {
      // Always link directly to the movie detail on Director even if it isn't on the recipient's current shelves
      const linkableMovieId: number | null =
        senderCanSeeMovie && storedMovieId ? storedMovieId : null;

      const recommendation = await createRecommendation(req.user!.id, {
        toUserId: targetUser.id,
        movieId: storedMovieId,
        title,
        year,
        posterUrl,
        imdbId,
        imdbUrl,
        platformId,
        platformUrl,
        message,
      });
      createdRecommendations.push(recommendation);

      const { emailStatus } = await deliverRecommendationEmail(
        req,
        recommendation,
        targetUser,
        { id: req.user!.id, name: req.user!.name },
        linkableMovieId,
        'sent'
      );
      if (emailStatus === 'sent') emailSentCount += 1;
      else if (emailStatus === 'failed') emailFailedCount += 1;
      else emailUnavailableCount += 1;
    }

    const emailStatus: 'sent' | 'unavailable' | 'failed' =
      emailSentCount > 0 ? 'sent' : emailFailedCount > 0 ? 'failed' : 'unavailable';

    res.status(201).json({
      recommendation: createdRecommendations[0],
      recommendations: createdRecommendations,
      count: createdRecommendations.length,
      emailSent: emailSentCount > 0,
      emailSentCount,
      emailFailedCount,
      emailUnavailableCount,
      emailStatus,
    });
  } catch (err) {
    logger.error('Failed to send recommendation', err, { userId: req.user?.id });
    res.status(500).json({ error: 'Unable to send recommendation.' });
  }
});

app.post('/api/recommendations/:id/resend', authRequired, async (req: AuthenticatedRequest, res) => {
  const recId = Number(req.params.id);
  if (!Number.isInteger(recId) || recId <= 0) {
    res.status(400).json({ error: 'Invalid recommendation ID.' });
    return;
  }
  try {
    const rec = await getRecommendationById(recId);
    if (!rec) {
      res.status(404).json({ error: 'Suggestion not found.' });
      return;
    }
    const isAdmin = req.user!.role === 'admin';
    if (rec.fromUserId !== req.user!.id && !isAdmin) {
      logger.warn('Recommendation resend denied', { recId, userId: req.user!.id });
      res.status(403).json({ error: 'Only the sender or an administrator can resend this suggestion.' });
      return;
    }
    const targetUser = await getUserById(rec.toUserId);
    if (!targetUser) {
      res.status(404).json({ error: 'Recipient account no longer exists.' });
      return;
    }

    let linkableMovieId: number | null = null;
    if (rec.movieId && rec.movieId > 0) {
      const senderCanSee =
        (await getMovieByIdForUser(rec.fromUserId, rec.movieId)) ||
        (isAdmin ? await getSuggestedMoviePreview(rec.movieId) : null);
      if (senderCanSee) {
        linkableMovieId = rec.movieId;
      }
    }

    const { emailSent, emailStatus } = await deliverRecommendationEmail(
      req,
      rec,
      targetUser,
      { id: rec.fromUserId, name: rec.fromUserName },
      linkableMovieId,
      'resent'
    );

    res.json({ recommendation: rec, emailSent, emailStatus });
  } catch (err) {
    logger.error('Failed to resend recommendation', err, { recId, userId: req.user?.id });
    res.status(500).json({ error: 'Unable to resend suggestion.' });
  }
});

app.post('/api/recommendations/:id/add-to-list', authRequired, async (req: AuthenticatedRequest, res) => {
  try {
    const recId = Number(req.params.id);
    const listId = Number(req.body?.listId);
    const { incoming } = await getRecommendationsForUser(req.user!.id);
    const rec = incoming.find((r) => r.id === recId);
    if (!rec) {
      res.status(404).json({ error: 'Recommendation not found.' });
      return;
    }
    if (!listId || !(await canUserSeeList(req.user!.id, listId))) {
      res.status(403).json({ error: 'Please select one of your available movie lists.' });
      return;
    }
    const movie = await createMovie(req.user!.id, {
      listId,
      title: rec.title,
      year: rec.year,
      posterUrl: rec.posterUrl,
      imdbId: rec.imdbId,
      imdbUrl: rec.imdbUrl,
      platformId: rec.platformId,
      platformUrl: rec.platformUrl,
      synopsis: rec.message ? `Recommended by ${rec.fromUserName}: "${rec.message}"` : '',
      watched: false,
    });
    await updateRecommendationStatus(recId, req.user!.id, 'added');
    res.status(201).json({ movie });
  } catch {
    res.status(500).json({ error: 'Unable to add recommended movie.' });
  }
});

app.post('/api/recommendations/:id/dismiss', authRequired, async (req: AuthenticatedRequest, res) => {
  const recId = Number(req.params.id);
  const ok = await updateRecommendationStatus(recId, req.user!.id, 'dismissed');
  if (!ok) {
    res.status(404).json({ error: 'Recommendation not found.' });
    return;
  }
  res.json({ dismissed: true });
});

app.delete('/api/recommendations/:id', authRequired, async (req: AuthenticatedRequest, res) => {
  const recId = Number(req.params.id);
  try {
    const ok = await deleteRecommendation(recId, req.user!.id, req.user!.role === 'admin');
    if (!ok) {
      logger.warn('Recommendation delete denied', { recId, userId: req.user!.id });
      res.status(403).json({ error: 'Unable to delete recommendation.' });
      return;
    }
    logger.info('Recommendation deleted', { recId, userId: req.user!.id });
    res.json({ deleted: true });
  } catch (err) {
    logger.error('Failed to delete recommendation', err, { recId, userId: req.user!.id });
    res.status(500).json({ error: 'Unable to delete recommendation.' });
  }
});

// ---------- LOOKUPS: IMDB, BARCODE, STREAMING SHARE LINK ----------
app.get('/api/lookup/imdb', authRequired, async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q : '';
  const matches = await searchImdbByTitle(query);
  res.json({ matches });
});

app.get('/api/lookup/imdb/:id', authRequired, async (req, res) => {
  const rawId = typeof req.params.id === 'string' ? req.params.id : '';
  const cleanId = extractImdbIdFromInput(rawId);
  if (!cleanId) {
    res.status(400).json({ error: 'Enter a valid IMDb ID (for example: tt1190080).' });
    return;
  }
  const movie = await lookupImdbById(cleanId);
  if (!movie) {
    res.status(404).json({ error: `No IMDb record found for ${cleanId}.` });
    return;
  }
  res.json({ movie });
});

app.get('/api/lookup/barcode', authRequired, async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const result = await lookupBarcode(code);
  res.json(result);
});

app.post('/api/lookup/share-link', authRequired, async (req, res) => {
  try {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const platforms = await getAllPlatforms();
    const parsed = await parseStreamingShareLink(url, platforms);
    res.json(parsed);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to read that share link.',
    });
  }
});

// ---------- ADMIN ROUTES (VPN / LAN GUARDED + ADMIN ROLE REQUIRED) ----------
app.use('/api/admin', vpnGuardForAdmin, authRequired, requireAdmin);

app.get('/api/admin/overview', async (req, res) => {
  const [users, platforms, recommendationEmailTemplate, socialShareSettings] = await Promise.all([
    getAllUsers(),
    getAllPlatforms(),
    getStoredRecommendationEmailTemplate(),
    getStoredSocialShareSettings(),
  ]);
  const storage = getStorageStatus();
  res.json({
    version: getBuildVersion(),
    storageDriver: storage.driver,
    mysqlConfigured: storage.mysqlConfigured,
    smtpConfigured: isSmtpConfigured(),
    emailVerificationRequired: isEmailVerificationRequired(),
    adminVpnEnforced: config.adminVpnEnforce,
    clientIp: getClientIp(req),
    allowedCidrs: config.adminAllowedCidrs,
    userCount: users.length,
    platformCount: platforms.length,
    users,
    platforms,
    recommendationEmailTemplate,
    defaultRecommendationEmailTemplate: DEFAULT_RECOMMENDATION_EMAIL_TEMPLATE,
    socialShareSettings,
    defaultSocialShareSettings: DEFAULT_SOCIAL_SHARE_SETTINGS,
  });
});

app.put('/api/admin/email-templates/recommendation', async (req: AuthenticatedRequest, res) => {
  try {
    const rawSubject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
    const rawBody = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!rawSubject) {
      res.status(400).json({ error: 'Email subject cannot be empty.' });
      return;
    }
    if (!rawBody) {
      res.status(400).json({ error: 'Email body cannot be empty.' });
      return;
    }
    if (rawSubject.length > MAX_EMAIL_SUBJECT_LENGTH) {
      res.status(400).json({ error: `Email subject must be ${MAX_EMAIL_SUBJECT_LENGTH} characters or fewer.` });
      return;
    }
    if (rawBody.length > MAX_EMAIL_BODY_LENGTH) {
      res.status(400).json({ error: `Email body must be ${MAX_EMAIL_BODY_LENGTH} characters or fewer.` });
      return;
    }
    const template = normalizeRecommendationEmailTemplate({ subject: rawSubject, body: rawBody });
    await setAppSetting(RECOMMENDATION_EMAIL_TEMPLATE_KEY, JSON.stringify(template));
    logger.info('Recommendation email template updated', { adminId: req.user?.id });
    res.json({ template, message: 'Recommendation email template saved.' });
  } catch (err) {
    logger.error('Failed to update recommendation email template', err, { adminId: req.user?.id });
    res.status(500).json({ error: 'Unable to save email template.' });
  }
});

app.post('/api/admin/email-templates/recommendation/reset', async (req: AuthenticatedRequest, res) => {
  try {
    await deleteAppSetting(RECOMMENDATION_EMAIL_TEMPLATE_KEY);
    logger.info('Recommendation email template reset to default', { adminId: req.user?.id });
    res.json({
      template: DEFAULT_RECOMMENDATION_EMAIL_TEMPLATE,
      message: 'Recommendation email template reset to default.',
    });
  } catch (err) {
    logger.error('Failed to reset recommendation email template', err, { adminId: req.user?.id });
    res.status(500).json({ error: 'Unable to reset email template.' });
  }
});

app.put('/api/admin/social-share', async (req: AuthenticatedRequest, res) => {
  try {
    const rawPlatforms = req.body?.platforms;
    if (!Array.isArray(rawPlatforms) || rawPlatforms.length === 0) {
      res.status(400).json({ error: 'Social sharing configuration must include platforms.' });
      return;
    }

    for (const item of rawPlatforms) {
      if (!item || typeof item !== 'object' || !isValidSocialPlatformId(item.id)) {
        res.status(400).json({ error: 'Unknown social sharing platform specified.' });
        return;
      }
      if (typeof item.enabled !== 'boolean') {
        res.status(400).json({ error: `Enabled flag for ${item.id} must be true or false.` });
        return;
      }
      const tpl = typeof item.template === 'string' ? item.template.trim() : '';
      if (!tpl) {
        res.status(400).json({ error: `Template for ${item.id} cannot be empty.` });
        return;
      }
      if (tpl.length > MAX_SOCIAL_TEMPLATE_LENGTH) {
        res.status(400).json({
          error: `Template for ${item.id} must be ${MAX_SOCIAL_TEMPLATE_LENGTH} characters or fewer.`,
        });
        return;
      }
    }

    const settings = normalizeSocialShareSettings({ platforms: rawPlatforms });
    await setAppSetting(SOCIAL_SHARE_SETTINGS_KEY, JSON.stringify(settings));
    logger.info('Social share settings updated', {
      adminId: req.user?.id,
      enabledPlatforms: settings.platforms.filter((p) => p.enabled).map((p) => p.id),
    });
    res.json({ settings, message: 'Social & messaging share settings saved.' });
  } catch (err) {
    logger.error('Failed to update social share settings', err, { adminId: req.user?.id });
    res.status(500).json({ error: 'Unable to save social sharing settings.' });
  }
});

app.post('/api/admin/social-share/reset', async (req: AuthenticatedRequest, res) => {
  try {
    await deleteAppSetting(SOCIAL_SHARE_SETTINGS_KEY);
    logger.info('Social share settings reset to defaults', { adminId: req.user?.id });
    res.json({
      settings: DEFAULT_SOCIAL_SHARE_SETTINGS,
      message: 'Social & messaging share settings reset to default.',
    });
  } catch (err) {
    logger.error('Failed to reset social share settings', err, { adminId: req.user?.id });
    res.status(500).json({ error: 'Unable to reset social sharing settings.' });
  }
});

app.post('/api/admin/platforms', async (req, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const type =
      req.body?.type === 'physical' || req.body?.type === 'digital' ? req.body.type : 'streaming';
    const baseUrl = sanitizeUrl(req.body?.baseUrl);
    if (!name) {
      res.status(400).json({ error: 'Platform name is required.' });
      return;
    }
    const platform = await createPlatform(name, type, baseUrl);
    res.status(201).json({ platform });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      res.status(409).json({ error: 'That platform already exists.' });
      return;
    }
    res.status(500).json({ error: 'Unable to add platform.' });
  }
});

app.put('/api/admin/platforms/:id', async (req, res) => {
  const id = Number(req.params.id);
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const type =
    req.body?.type === 'physical' || req.body?.type === 'digital' ? req.body.type : 'streaming';
  const baseUrl = sanitizeUrl(req.body?.baseUrl);
  if (!id || !name) {
    res.status(400).json({ error: 'Valid platform ID and name are required.' });
    return;
  }
  await updatePlatform(id, name, type, baseUrl);
  const platforms = await getAllPlatforms();
  res.json({ platform: platforms.find((p) => p.id === id) });
});

app.delete('/api/admin/platforms/:id', async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  try {
    await deletePlatform(id);
    logger.info('Platform deleted', { platformId: id, adminId: req.user?.id });
    res.json({ deleted: true });
  } catch (err) {
    logger.error('Failed to delete platform', err, { platformId: id, adminId: req.user?.id });
    res.status(500).json({ error: 'Unable to delete platform.' });
  }
});

app.post('/api/admin/users', async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const role = req.body?.role === 'admin' ? 'admin' : 'user';
    const emailVerified = req.body?.emailVerified !== undefined ? Boolean(req.body.emailVerified) : true;
    const sendVerification = Boolean(req.body?.sendVerification);

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ error: 'Please enter a display name (at least 2 characters).' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const user = await createUser(email, name, hashPassword(password), role, false, emailVerified);
    await createList(user.id, 'My Watchlist', 'Movies I want to watch next.', 'private');

    let verificationSent = false;
    let message = `Created account for ${user.name}.`;
    if (!emailVerified && sendVerification) {
      const mailResult = await issueAndSendVerificationEmail(req, user);
      verificationSent = mailResult.sent;
      if (mailResult.sent) {
        message = `Created account for ${user.name} and sent a verification email.`;
      } else if (mailResult.smtpConfigured) {
        message = `Created account for ${user.name}, but sending the verification email failed.`;
      } else {
        message = `Created account for ${user.name} as pending verification (SMTP is not configured in .env).`;
      }
    }

    res.status(201).json({ user, verificationSent, message });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      res.status(409).json({ error: 'An account with that email already exists.' });
      return;
    }
    res.status(500).json({ error: 'Unable to create user account.' });
  }
});

app.put('/api/admin/users/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const updates: {
      name?: string;
      email?: string;
      role?: 'user' | 'admin';
      emailVerified?: boolean;
      passwordHash?: string;
    } = {};

    if (req.body?.name !== undefined) {
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      if (name.length < 2) {
        res.status(400).json({ error: 'Display name must be at least 2 characters.' });
        return;
      }
      updates.name = name;
    }
    if (req.body?.email !== undefined) {
      const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      updates.email = email;
    }
    if (req.body?.role !== undefined) {
      const role = req.body.role === 'admin' ? 'admin' : 'user';
      if (id === req.user!.id && role !== 'admin') {
        res.status(400).json({ error: 'You cannot remove your own administrator role.' });
        return;
      }
      updates.role = role;
    }
    if (req.body?.emailVerified !== undefined) {
      const verified = Boolean(req.body.emailVerified);
      if (id === req.user!.id && !verified && isEmailVerificationRequired()) {
        res.status(400).json({ error: 'You cannot mark your own account unverified while verification is required.' });
        return;
      }
      updates.emailVerified = verified;
    }
    if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
      if (req.body.password.length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters.' });
        return;
      }
      updates.passwordHash = hashPassword(req.body.password);
    }

    const updated = await updateUserAdmin(id, updates);
    if (!updated) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    res.json({ user: updated, message: `Updated account for ${updated.name}.` });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      res.status(409).json({ error: 'Another account is already using that email address.' });
      return;
    }
    res.status(500).json({ error: 'Unable to update user account.' });
  }
});

app.post('/api/admin/users/:id/send-verification', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const target = await getUserById(id);
    if (!target) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (target.emailVerified) {
      res.status(400).json({ error: 'This user account is already verified.' });
      return;
    }
    if (!isSmtpConfigured()) {
      res.status(400).json({
        error: 'SMTP mail server is not configured in .env. You can mark the account verified manually instead.',
      });
      return;
    }
    const result = await issueAndSendVerificationEmail(req, target);
    if (!result.sent) {
      res.status(500).json({ error: 'Unable to send verification email. Check your SMTP settings.' });
      return;
    }
    res.json({
      verificationSent: true,
      message: `Verification email sent to ${target.email}.`,
    });
  } catch {
    res.status(500).json({ error: 'Unable to send verification email.' });
  }
});

app.put('/api/admin/users/:id/role', async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const role = req.body?.role === 'admin' ? 'admin' : 'user';
  if (id === req.user!.id && role !== 'admin') {
    res.status(400).json({ error: 'You cannot remove your own administrator role.' });
    return;
  }
  await updateUserRole(id, role);
  const users = await getAllUsers();
  res.json({ users });
});

app.delete('/api/admin/users/:id', async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (id === req.user!.id) {
    res.status(400).json({ error: 'You cannot delete your own account while signed in.' });
    return;
  }
  try {
    await deleteUser(id);
    logger.info('User account deleted', { deletedUserId: id, adminId: req.user!.id });
    res.json({ deleted: true });
  } catch (err) {
    logger.error('Failed to delete user account', err, { targetUserId: id, adminId: req.user!.id });
    res.status(500).json({ error: 'Unable to delete user account.' });
  }
});

// Ensure unmatched API routes always return JSON 404 instead of falling through to SPA index.html
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Direct /admin URL VPN / LAN guard (applies before SPA static fallback and Vite dev middleware)
app.use('/admin', vpnGuardForAdmin);

async function startServer() {
  await ensureDbReady();
  const isProd = config.nodeEnv === 'production';
  const httpServer = http.createServer(app);

  if (!isProd) {
    const enableLocalHmr =
      process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    if (!enableLocalHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableLocalHmr ? { server: httpServer } : false,
        ws: enableLocalHmr ? undefined : false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const candidateDist = [
      path.resolve(process.cwd(), 'dist'),
      path.resolve(__dirname, '../dist'),
      path.resolve(__dirname, 'dist'),
    ];
    const distDir = candidateDist.find((p) => fs.existsSync(path.join(p, 'index.html'))) || candidateDist[0];
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      logger.error(
        `Port ${config.port} is already in use on 0.0.0.0. Stop the process using that port or set a different PORT in .env (and restart PM2 with --update-env).`,
        err
      );
    } else {
      logger.error('Server error', err);
    }
    process.exit(1);
  });

  httpServer.listen(config.port, '0.0.0.0', () => {
    const storage = getStorageStatus();
    logger.info('Server started', {
      version: getBuildVersion(),
      host: '0.0.0.0',
      port: config.port,
      env: isProd ? 'production' : 'development',
      storage: storage.driver,
      smtpConfigured: isSmtpConfigured(),
      adminVpnEnforced: config.adminVpnEnforce,
    });
  });
}

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', reason);
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', err);
  process.exit(1);
});

startServer().catch((err) => {
  logger.error('Failed to start server', err);
  process.exit(1);
});
