import crypto from 'node:crypto';
import { getAppSetting, setAppSetting } from './db.ts';

const SHARE_SECRET_KEY = 'security.share_secret';

let cachedSecret: string | null = null;

async function getShareSecret(): Promise<string> {
  if (cachedSecret) return cachedSecret;
  const envSecret = (process.env.DIRECTOR_SHARE_SECRET || '').trim();
  if (envSecret.length >= 16) {
    cachedSecret = envSecret;
    return cachedSecret;
  }

  const stored = await getAppSetting(SHARE_SECRET_KEY);
  if (stored && stored.length >= 32) {
    cachedSecret = stored;
    return cachedSecret;
  }

  const generated = crypto.randomBytes(32).toString('hex');
  await setAppSetting(SHARE_SECRET_KEY, generated);
  cachedSecret = generated;
  return cachedSecret;
}

export async function signMovieShareToken(movieId: number): Promise<string> {
  const secret = await getShareSecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`director:movie:${movieId}`)
    .digest('base64url')
    .slice(0, 32);
}

export async function verifyMovieShareToken(
  movieId: number,
  token: string | undefined | null
): Promise<boolean> {
  if (!token || typeof token !== 'string') return false;
  const clean = token.trim();
  if (!clean || clean.length > 128) return false;
  const expected = await signMovieShareToken(movieId);
  const a = Buffer.from(clean, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
