import type { SocialPlatformConfig, SocialPlatformId, SocialShareSettings } from '../types';
import { safeExternalUrl } from './api';

export interface SocialPlatformMeta {
  id: SocialPlatformId;
  label: string;
  category: 'messaging' | 'social';
  /** If true, the web destination doesn't accept prefilled text without an app ID, so copy first. */
  copiesFirst?: boolean;
  hint?: string;
  destinationLabel: string;
}

export const SOCIAL_PLATFORM_META: Record<SocialPlatformId, SocialPlatformMeta> = {
  whatsapp: {
    id: 'whatsapp',
    label: 'WhatsApp',
    category: 'messaging',
    destinationLabel: 'WhatsApp',
    hint: 'Opens WhatsApp Web or the app with your message prefilled.',
  },
  messenger: {
    id: 'messenger',
    label: 'Messenger',
    category: 'messaging',
    copiesFirst: true,
    destinationLabel: 'Messenger',
    hint: 'Facebook Messenger does not allow prefilled web text without an app ID, so clicking copies your message and opens Messenger for you to paste.',
  },
  telegram: {
    id: 'telegram',
    label: 'Telegram',
    category: 'messaging',
    destinationLabel: 'Telegram',
    hint: 'Opens Telegram with the link and message ready to send.',
  },
  sms: {
    id: 'sms',
    label: 'SMS / Messages',
    category: 'messaging',
    destinationLabel: 'Messages',
    hint: 'Opens your device text messaging app with the message prefilled.',
  },
  facebook: {
    id: 'facebook',
    label: 'Facebook',
    category: 'social',
    destinationLabel: 'Facebook',
    hint: 'Opens Facebook share dialog with the movie link and quote.',
  },
  x: {
    id: 'x',
    label: 'X (Twitter)',
    category: 'social',
    destinationLabel: 'X',
    hint: 'Opens a new post composer on X with your text.',
  },
  bluesky: {
    id: 'bluesky',
    label: 'Bluesky',
    category: 'social',
    destinationLabel: 'Bluesky',
    hint: 'Opens Bluesky compose screen with your post prefilled.',
  },
  threads: {
    id: 'threads',
    label: 'Threads',
    category: 'social',
    destinationLabel: 'Threads',
    hint: 'Opens Threads compose screen with your post prefilled.',
  },
  reddit: {
    id: 'reddit',
    label: 'Reddit',
    category: 'social',
    destinationLabel: 'Reddit',
    hint: 'Opens Reddit link submission with the movie URL and title.',
  },
};

export const SOCIAL_SHARE_PLACEHOLDERS: Array<{ token: string; label: string }> = [
  { token: '{{senderName}}', label: 'Your name' },
  { token: '{{movieTitle}}', label: 'Movie title' },
  { token: '{{movieYear}}', label: 'Release year' },
  { token: '{{movieTitleWithYear}}', label: 'Title (Year)' },
  { token: '{{messageBlock}}', label: 'Quoted note (if added)' },
  { token: '{{message}}', label: 'Raw note text' },
  { token: '{{movieUrl}}', label: 'Link to movie on Director' },
  { token: '{{platformBlock}}', label: 'Formatted watch line' },
  { token: '{{platformName}}', label: 'Platform name' },
  { token: '{{platformUrl}}', label: 'Streaming URL' },
  { token: '{{imdbBlock}}', label: 'Formatted IMDb line' },
  { token: '{{imdbUrl}}', label: 'IMDb link' },
];

export interface SocialTemplateVariables {
  senderName: string;
  movieTitle: string;
  movieYear?: number | null;
  movieUrl?: string;
  message?: string;
  platformName?: string;
  platformUrl?: string;
  imdbId?: string;
  imdbUrl?: string;
}

export const SAMPLE_SOCIAL_VARS: SocialTemplateVariables = {
  senderName: 'Alex',
  movieTitle: 'Blade Runner',
  movieYear: 1982,
  movieUrl: 'https://director.example.com/?movieId=42',
  message: 'Think you will love the cinematography and score.',
  platformName: 'Max',
  platformUrl: 'https://www.max.com',
  imdbId: 'tt0083658',
  imdbUrl: 'https://www.imdb.com/title/tt0083658/',
};

export const FALLBACK_SOCIAL_SHARE_SETTINGS: SocialShareSettings = {
  platforms: [
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      enabled: true,
      template:
        'Check out {{movieTitleWithYear}} on Director! {{messageBlock}}{{movieUrl}}\n{{platformBlock}}{{imdbBlock}}',
    },
    {
      id: 'messenger',
      label: 'Messenger',
      enabled: true,
      template:
        'Thought you might like {{movieTitleWithYear}}! {{messageBlock}}{{movieUrl}}\n{{platformBlock}}{{imdbBlock}}',
    },
    {
      id: 'telegram',
      label: 'Telegram',
      enabled: true,
      template:
        'Movie suggestion: {{movieTitleWithYear}} {{messageBlock}}\n{{platformBlock}}{{imdbBlock}}',
    },
    {
      id: 'sms',
      label: 'SMS / Messages',
      enabled: true,
      template:
        'Watch {{movieTitleWithYear}}! {{messageBlock}}{{movieUrl}} {{imdbUrl}}',
    },
    {
      id: 'facebook',
      label: 'Facebook',
      enabled: true,
      template:
        'Recommending {{movieTitleWithYear}} on Director. {{messageBlock}}{{imdbBlock}}',
    },
    {
      id: 'x',
      label: 'X (Twitter)',
      enabled: true,
      template:
        'Recommending {{movieTitleWithYear}}! {{messageBlock}}{{movieUrl}} {{imdbUrl}}',
    },
    {
      id: 'bluesky',
      label: 'Bluesky',
      enabled: true,
      template:
        'Recommending {{movieTitleWithYear}}! {{messageBlock}}{{movieUrl}} {{imdbUrl}}',
    },
    {
      id: 'threads',
      label: 'Threads',
      enabled: true,
      template:
        'Movie pick: {{movieTitleWithYear}}. {{messageBlock}}{{movieUrl}} {{imdbUrl}}',
    },
    {
      id: 'reddit',
      label: 'Reddit',
      enabled: false,
      template: 'Movie recommendation: {{movieTitleWithYear}}',
    },
  ],
};

function safeHttpHref(raw: string | undefined): string {
  const checked = safeExternalUrl(raw);
  if (!checked) return '';
  return checked.startsWith('http://') || checked.startsWith('https://') ? checked : '';
}

export function resolveImdbUrl(imdbUrl?: string, imdbId?: string): string {
  const direct = safeHttpHref(imdbUrl);
  if (direct) return direct;
  const cleanId = (imdbId || '').trim();
  if (/^tt\d+$/i.test(cleanId)) {
    return `https://www.imdb.com/title/${cleanId}/`;
  }
  return '';
}

export function renderSocialTemplate(
  template: string,
  vars: SocialTemplateVariables
): { text: string; primaryUrl: string } {
  const yearStr = vars.movieYear ? String(vars.movieYear) : '';
  const movieTitleWithYear = yearStr ? `${vars.movieTitle} (${yearStr})` : vars.movieTitle;
  const cleanMessage = (vars.message || '').trim();
  const cleanPlatformName = (vars.platformName || '').trim();
  const cleanPlatformUrl = safeHttpHref(vars.platformUrl);
  const cleanImdbUrl = resolveImdbUrl(vars.imdbUrl, vars.imdbId);
  const cleanMovieUrl = safeHttpHref(vars.movieUrl);

  const messageBlock = cleanMessage ? `"${cleanMessage}" ` : '';
  let platformBlock = '';
  if (cleanPlatformName && cleanPlatformUrl) {
    platformBlock = `Watch on ${cleanPlatformName}: ${cleanPlatformUrl}\n`;
  } else if (cleanPlatformName) {
    platformBlock = `Watch on ${cleanPlatformName}\n`;
  } else if (cleanPlatformUrl) {
    platformBlock = `Stream: ${cleanPlatformUrl}\n`;
  }
  const imdbBlock = cleanImdbUrl ? `IMDb: ${cleanImdbUrl}\n` : '';

  const tokens: Record<string, string> = {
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
  };

  const text = template
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) =>
      Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : match
    )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  const primaryUrl = cleanMovieUrl || cleanImdbUrl || cleanPlatformUrl;
  return { text, primaryUrl };
}

export function buildSocialShareUrl(
  platformId: SocialPlatformId,
  text: string,
  primaryUrl: string
): string {
  const encodedText = encodeURIComponent(text);
  const encodedUrl = encodeURIComponent(primaryUrl);

  switch (platformId) {
    case 'whatsapp':
      return `https://wa.me/?text=${encodedText}`;
    case 'messenger':
      return 'https://www.messenger.com/';
    case 'telegram':
      return primaryUrl
        ? `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`
        : `https://t.me/share/url?text=${encodedText}`;
    case 'sms':
      return `sms:?&body=${encodedText}`;
    case 'facebook':
      return primaryUrl
        ? `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}&quote=${encodedText}`
        : `https://www.facebook.com/sharer/sharer.php?quote=${encodedText}`;
    case 'x':
      return `https://twitter.com/intent/tweet?text=${encodedText}`;
    case 'bluesky':
      return `https://bsky.app/intent/compose?text=${encodedText}`;
    case 'threads':
      return `https://www.threads.net/intent/post?text=${encodedText}`;
    case 'reddit':
      return primaryUrl
        ? `https://www.reddit.com/submit?url=${encodedUrl}&title=${encodedText}`
        : `https://www.reddit.com/submit?title=${encodedText}`;
    default:
      return '';
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-9999px';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function getEnabledSocialPlatforms(
  settings: SocialShareSettings | null | undefined
): SocialPlatformConfig[] {
  const list = settings?.platforms ?? FALLBACK_SOCIAL_SHARE_SETTINGS.platforms;
  return list.filter((p) => p.enabled);
}
