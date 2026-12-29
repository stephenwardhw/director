import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  MessageCircle,
  MessageSquare,
  Send,
  Share2,
  Smartphone,
} from 'lucide-react';
import type { SocialPlatformConfig, SocialPlatformId, SocialShareSettings } from '../types';
import {
  SOCIAL_PLATFORM_META,
  type SocialTemplateVariables,
  buildSocialShareUrl,
  copyTextToClipboard,
  getEnabledSocialPlatforms,
  renderSocialTemplate,
} from '../lib/socialShare';

interface SocialShareButtonsProps {
  settings: SocialShareSettings | null;
  publicBaseUrl: string;
  movieId?: number | null;
  movieShareToken?: string;
  senderName: string;
  movieTitle: string;
  movieYear?: number | null;
  message?: string;
  platformName?: string;
  platformUrl?: string;
  imdbId?: string;
  imdbUrl?: string;
  heading?: string;
}

function getPlatformIcon(id: SocialPlatformId) {
  switch (id) {
    case 'whatsapp':
      return MessageCircle;
    case 'messenger':
      return MessageSquare;
    case 'telegram':
      return Send;
    case 'sms':
      return Smartphone;
    default:
      return ExternalLink;
  }
}

export const SocialShareButtons: React.FC<SocialShareButtonsProps> = ({
  settings,
  publicBaseUrl,
  movieId,
  movieShareToken,
  senderName,
  movieTitle,
  movieYear,
  message,
  platformName,
  platformUrl,
  imdbId,
  imdbUrl,
  heading = 'Share via messaging & social',
}) => {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const enabledPlatforms = useMemo(() => getEnabledSocialPlatforms(settings), [settings]);
  const hasTitle = movieTitle.trim().length > 0;

  const baseUrl = useMemo(() => {
    const clean = (publicBaseUrl || '').trim().replace(/\/+$/, '');
    if (clean) return clean;
    try {
      return window.location.origin;
    } catch {
      return '';
    }
  }, [publicBaseUrl]);

  const movieUrl = useMemo(() => {
    if (!baseUrl) return '';
    if (movieId && movieId > 0) {
      const tokenPart = movieShareToken ? `&s=${encodeURIComponent(movieShareToken)}` : '';
      return `${baseUrl}/?movieId=${encodeURIComponent(String(movieId))}${tokenPart}`;
    }
    return `${baseUrl}/?tab=picks`;
  }, [baseUrl, movieId, movieShareToken]);

  const vars: SocialTemplateVariables = useMemo(
    () => ({
      senderName,
      movieTitle: movieTitle.trim() || 'Movie',
      movieYear: movieYear ?? null,
      movieUrl,
      message,
      platformName,
      platformUrl,
      imdbId,
      imdbUrl,
    }),
    [senderName, movieTitle, movieYear, movieUrl, message, platformName, platformUrl, imdbId, imdbUrl]
  );

  const renderedByPlatform = useMemo(() => {
    const map = new Map<SocialPlatformId, { text: string; primaryUrl: string; shareUrl: string }>();
    for (const p of enabledPlatforms) {
      const { text, primaryUrl } = renderSocialTemplate(p.template, vars);
      map.set(p.id, {
        text,
        primaryUrl,
        shareUrl: buildSocialShareUrl(p.id, text, primaryUrl),
      });
    }
    return map;
  }, [enabledPlatforms, vars]);

  if (enabledPlatforms.length === 0) {
    return null;
  }

  const defaultCopyText =
    renderedByPlatform.get('whatsapp')?.text ||
    renderedByPlatform.get(enabledPlatforms[0].id)?.text ||
    '';

  const handleCopy = async (text: string, key: string, messageText: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setFeedback(messageText);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } else {
      setFeedback('Could not copy automatically — open Preview to copy manually.');
    }
  };

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleNativeShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: movieYear ? `${movieTitle.trim()} (${movieYear})` : movieTitle.trim(),
        text: defaultCopyText,
        url: movieUrl || undefined,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  const renderPlatformLink = (plat: SocialPlatformConfig) => {
    const meta = SOCIAL_PLATFORM_META[plat.id];
    const rendered = renderedByPlatform.get(plat.id);
    if (!rendered || !rendered.shareUrl) return null;
    const Icon = getPlatformIcon(plat.id);
    const isCopied = copiedKey === plat.id;

    return (
      <a
        key={plat.id}
        href={rendered.shareUrl}
        target={plat.id === 'sms' ? undefined : '_blank'}
        rel={plat.id === 'sms' ? undefined : 'noopener noreferrer'}
        aria-disabled={!hasTitle}
        title={meta.hint || `Share on ${plat.label}`}
        onClick={(e) => {
          if (!hasTitle) {
            e.preventDefault();
            setFeedback('Enter a movie title first to share.');
            return;
          }
          if (meta.copiesFirst) {
            void handleCopy(
              rendered.text,
              plat.id,
              `Copied message for ${plat.label} — paste it into your chat.`
            );
          } else {
            setFeedback(null);
          }
        }}
        className={`inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
          !hasTitle
            ? 'bg-[#1a1613]/60 border-[#f4efe6]/8 text-[#6f665a] cursor-not-allowed'
            : meta.category === 'messaging'
              ? 'bg-[#1f1a16] border-[#d4943a]/30 text-[#f0c078] hover:bg-[#2a221b] hover:text-[#f4efe6]'
              : 'bg-[#1a1613] border-[#f4efe6]/14 text-[#d8cfc0] hover:bg-[#26201b] hover:text-[#f4efe6]'
        }`}
      >
        {isCopied ? (
          <Check className="w-3.5 h-3.5 text-[#9dd0a7] shrink-0" />
        ) : (
          <Icon className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{plat.label}</span>
      </a>
    );
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#b8ae9e]">{heading}</span>
        <button
          type="button"
          disabled={!hasTitle}
          onClick={() => setPreviewOpen((v) => !v)}
          className="text-[11px] text-[#8f8576] hover:text-[#f0c078] disabled:opacity-50"
        >
          {previewOpen ? 'Hide text' : 'Preview text'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {enabledPlatforms.map(renderPlatformLink)}

        {canNativeShare && (
          <button
            type="button"
            disabled={!hasTitle}
            onClick={() => void handleNativeShare()}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg border border-[#f4efe6]/14 bg-[#1a1613] text-xs font-medium text-[#d8cfc0] hover:bg-[#26201b] hover:text-[#f4efe6] disabled:opacity-50 whitespace-nowrap"
          >
            <Share2 className="w-3.5 h-3.5 shrink-0" />
            <span>More…</span>
          </button>
        )}

        <button
          type="button"
          disabled={!hasTitle}
          onClick={() =>
            void handleCopy(defaultCopyText, 'copy', 'Copied share message to clipboard.')
          }
          className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg border border-[#f4efe6]/12 bg-[#14110f] text-xs font-medium text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#241e19] disabled:opacity-50 whitespace-nowrap"
        >
          {copiedKey === 'copy' ? (
            <Check className="w-3.5 h-3.5 text-[#9dd0a7] shrink-0" />
          ) : (
            <Copy className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{copiedKey === 'copy' ? 'Copied' : 'Copy text'}</span>
        </button>
      </div>

      {feedback && (
        <p className="text-[11px] text-[#f0c888]">{feedback}</p>
      )}

      {previewOpen && hasTitle && (
        <div className="rounded-lg border border-[#f4efe6]/10 bg-[#14110f] p-3 text-xs text-[#d8cfc0] whitespace-pre-line break-words">
          {defaultCopyText}
        </div>
      )}
    </div>
  );
};
