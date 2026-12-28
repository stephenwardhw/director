import type { SocialPlatformConfig, SocialPlatformId, SocialShareSettings } from './types.ts';

export const SOCIAL_SHARE_SETTINGS_KEY = 'share.social_platforms';
export const MAX_SOCIAL_TEMPLATE_LENGTH = 1000;

export const SOCIAL_PLATFORM_IDS: readonly SocialPlatformId[] = [
  'whatsapp',
  'messenger',
  'telegram',
  'sms',
  'facebook',
  'x',
  'bluesky',
  'threads',
  'reddit',
] as const;

export const DEFAULT_SOCIAL_SHARE_SETTINGS: SocialShareSettings = {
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

const DEFAULT_BY_ID = new Map<SocialPlatformId, SocialPlatformConfig>(
  DEFAULT_SOCIAL_SHARE_SETTINGS.platforms.map((p) => [p.id, p])
);

export function isValidSocialPlatformId(raw: unknown): raw is SocialPlatformId {
  return typeof raw === 'string' && DEFAULT_BY_ID.has(raw as SocialPlatformId);
}

export function normalizeSocialShareSettings(
  input: Partial<SocialShareSettings> | null | undefined
): SocialShareSettings {
  const incomingById = new Map<SocialPlatformId, Partial<SocialPlatformConfig>>();
  if (Array.isArray(input?.platforms)) {
    for (const item of input.platforms) {
      if (item && isValidSocialPlatformId(item.id)) {
        incomingById.set(item.id, item);
      }
    }
  }

  const platforms: SocialPlatformConfig[] = DEFAULT_SOCIAL_SHARE_SETTINGS.platforms.map((def) => {
    const raw = incomingById.get(def.id);
    if (!raw) return { ...def };
    const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : def.enabled;
    const template =
      typeof raw.template === 'string' && raw.template.trim().length > 0
        ? raw.template.replace(/\r\n/g, '\n').trim().slice(0, MAX_SOCIAL_TEMPLATE_LENGTH)
        : def.template;
    return {
      id: def.id,
      label: def.label,
      enabled,
      template,
    };
  });

  return { platforms };
}
