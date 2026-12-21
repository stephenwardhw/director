import { config } from './config.ts';
import type { ImdbMatch, Platform } from './types.ts';

const ALLOWED_SHARE_HOST_SUFFIXES = [
  'netflix.com',
  'primevideo.com',
  'amazon.com',
  'tv.apple.com',
  'max.com',
  'hbomax.com',
  'disneyplus.com',
  'hulu.com',
  'criterionchannel.com',
  'criterion.com',
  'mubi.com',
  'tubitv.com',
  'peacocktv.com',
  'paramountplus.com',
  'imdb.com',
  'letterboxd.com',
  'plex.tv',
  'justwatch.com',
  'kanopy.com',
  'themoviedb.org',
];

const PLATFORM_DOMAIN_MAP: Array<{ suffix: string; name: string }> = [
  { suffix: 'netflix.com', name: 'Netflix' },
  { suffix: 'primevideo.com', name: 'Amazon Prime Video' },
  { suffix: 'amazon.com', name: 'Amazon Prime Video' },
  { suffix: 'tv.apple.com', name: 'Apple TV+' },
  { suffix: 'max.com', name: 'Max' },
  { suffix: 'hbomax.com', name: 'Max' },
  { suffix: 'disneyplus.com', name: 'Disney+' },
  { suffix: 'hulu.com', name: 'Hulu' },
  { suffix: 'criterionchannel.com', name: 'The Criterion Channel' },
  { suffix: 'criterion.com', name: 'The Criterion Channel' },
  { suffix: 'mubi.com', name: 'MUBI' },
  { suffix: 'tubitv.com', name: 'Tubi' },
  { suffix: 'peacocktv.com', name: 'Peacock' },
  { suffix: 'paramountplus.com', name: 'Paramount+' },
];

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isAllowedShareHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return ALLOWED_SHARE_HOST_SUFFIXES.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number.parseInt(num, 10)));
}

function extractMetaContent(html: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, 'i'),
  ];
  for (const rx of patterns) {
    const m = html.match(rx);
    if (m?.[1]) return decodeHtmlEntities(m[1].trim());
  }
  return '';
}

function cleanStreamingTitle(raw: string): string {
  return raw
    .replace(/^Watch\s+/i, '')
    .replace(/\s*\|\s*(Netflix|Prime Video|Apple TV\+?|Max|Disney\+|Hulu|IMDb|MUBI|Tubi|Peacock|Paramount\+|The Criterion Channel|Letterboxd).*$/i, '')
    .replace(/\s*-\s*(Netflix|Prime Video|Apple TV\+?|Max|Disney\+|Hulu|IMDb|MUBI|Tubi|Peacock|Paramount\+|Stream online).*$/i, '')
    .replace(/\s*\(\d{4}\)\s*$/g, '')
    .trim();
}

function guessTitleFromUrl(u: URL): string {
  const segments = u.pathname.split('/').filter(Boolean);
  const skip = new Set(['title', 'movie', 'movies', 'film', 'films', 'detail', 'dp', 'watch', 'en', 'us', 'gb', 'video']);
  for (const seg of [...segments].reverse()) {
    if (skip.has(seg.toLowerCase())) continue;
    if (/^tt\d+$/i.test(seg)) continue;
    if (/^\d+$/.test(seg)) continue;
    if (/^[a-z0-9]{10,}$/i.test(seg) && !seg.includes('-')) continue;
    const cleaned = decodeURIComponent(seg)
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 2) {
      return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
    }
  }
  return '';
}

export async function searchImdbByTitle(query: string): Promise<ImdbMatch[]> {
  const clean = query.trim();
  if (!clean || clean.length < 2) return [];

  const results: ImdbMatch[] = [];
  const seen = new Set<string>();

  // 1. Optional OMDb API if user configured OMDB_API_KEY in .env
  if (config.omdbApiKey) {
    try {
      const omdbUrl = new URL('https://www.omdbapi.com/');
      omdbUrl.searchParams.set('apikey', config.omdbApiKey);
      omdbUrl.searchParams.set('s', clean);
      omdbUrl.searchParams.set('type', 'movie');
      const res = await fetch(omdbUrl.toString(), { signal: AbortSignal.timeout(5500) });
      if (res.ok) {
        const data = (await res.json()) as {
          Search?: Array<{ imdbID: string; Title: string; Year: string; Poster: string; Type: string }>;
        };
        for (const item of data.Search || []) {
          if (!item.imdbID || seen.has(item.imdbID)) continue;
          seen.add(item.imdbID);
          const yr = Number.parseInt(item.Year, 10);
          results.push({
            imdbId: item.imdbID,
            title: item.Title,
            year: Number.isNaN(yr) ? null : yr,
            stars: '',
            posterUrl: item.Poster && item.Poster !== 'N/A' ? item.Poster : '',
            imdbUrl: `https://www.imdb.com/title/${item.imdbID}/`,
            type: item.Type || 'movie',
          });
        }
      }
    } catch {
      // Fall through to IMDb public suggestion feed
    }
  }

  // 2. Public IMDb suggestion endpoint (no key required)
  try {
    const firstChar = clean.toLowerCase().replace(/[^a-z0-9]/g, '')[0] || 'a';
    const suggestUrl = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(clean)}.json`;
    const res = await fetch(suggestUrl, {
      headers: { 'User-Agent': 'DirectorMovieLibrary/1.0' },
      signal: AbortSignal.timeout(5500),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        d?: Array<{
          id?: string;
          l?: string;
          y?: number;
          s?: string;
          q?: string;
          i?: { imageUrl?: string };
        }>;
      };
      for (const item of data.d || []) {
        if (!item.id || !item.id.startsWith('tt') || seen.has(item.id)) continue;
        seen.add(item.id);
        results.push({
          imdbId: item.id,
          title: item.l || clean,
          year: typeof item.y === 'number' ? item.y : null,
          stars: item.s || '',
          posterUrl: item.i?.imageUrl && isSafeHttpUrl(item.i.imageUrl) ? item.i.imageUrl : '',
          imdbUrl: `https://www.imdb.com/title/${item.id}/`,
          type: item.q || 'feature',
        });
      }
    }
  } catch {
    // Graceful empty list if network is unavailable
  }

  return results.slice(0, 12);
}

const imdbPosterCache = new Map<string, string>();
const MAX_IMDB_POSTER_CACHE = 1000;

export async function lookupImdbPosterById(
  imdbId: string,
  options?: { bypassCache?: boolean }
): Promise<string> {
  const cleanId = imdbId.trim().toLowerCase();
  if (!/^tt\d{6,10}$/.test(cleanId)) return '';

  if (!options?.bypassCache) {
    const cached = imdbPosterCache.get(cleanId);
    if (cached !== undefined) return cached;
  }

  let posterUrl = '';

  // 1. Optional OMDb exact ID lookup (uses i=, not s=)
  if (config.omdbApiKey) {
    try {
      const omdbUrl = new URL('https://www.omdbapi.com/');
      omdbUrl.searchParams.set('apikey', config.omdbApiKey);
      omdbUrl.searchParams.set('i', cleanId);
      const res = await fetch(omdbUrl.toString(), { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const data = (await res.json()) as { Poster?: string };
        if (data.Poster && data.Poster !== 'N/A' && isSafeHttpUrl(data.Poster)) {
          posterUrl = data.Poster;
        }
      }
    } catch {
      // Fall through to IMDb public suggestion endpoint
    }
  }

  // 2. Public IMDb suggestion endpoint (pick exact match with poster, or first result with poster)
  if (!posterUrl) {
    try {
      const firstChar = cleanId[0] || 't';
      const suggestUrl = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(cleanId)}.json`;
      const res = await fetch(suggestUrl, {
        headers: { 'User-Agent': 'DirectorMovieLibrary/1.0' },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          d?: Array<{ id?: string; i?: { imageUrl?: string } }>;
        };
        const items = data.d || [];
        const withPoster = items.filter(
          (item) => item.i?.imageUrl && isSafeHttpUrl(item.i.imageUrl)
        );
        const exact = withPoster.find((item) => item.id?.toLowerCase() === cleanId);
        const chosen = exact || withPoster[0];
        if (chosen?.i?.imageUrl) {
          posterUrl = chosen.i.imageUrl;
        }
      }
    } catch {
      // Graceful fallback to empty poster URL
    }
  }

  if (imdbPosterCache.size >= MAX_IMDB_POSTER_CACHE) {
    const oldestKey = imdbPosterCache.keys().next().value;
    if (oldestKey) imdbPosterCache.delete(oldestKey);
  }
  imdbPosterCache.set(cleanId, posterUrl);
  return posterUrl;
}

export interface ImdbDetailResult {
  imdbId: string;
  title: string;
  year: number | null;
  director: string;
  genre: string;
  runtimeMinutes: number | null;
  synopsis: string;
  posterUrl: string;
  imdbUrl: string;
}

export function extractImdbIdFromInput(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  const keyed = value.match(/(?:^|[|,;\s])imdb(?:id|_id)?\s*[=:]\s*(tt\d{6,10})(?=$|[|,;\s/])/i);
  if (keyed?.[1]) return keyed[1].toLowerCase();
  const standalone = value.match(/\b(tt\d{6,10})\b/i);
  return standalone?.[1] ? standalone[1].toLowerCase() : '';
}

export async function lookupImdbById(rawId: string): Promise<ImdbDetailResult | null> {
  const cleanId = extractImdbIdFromInput(rawId);
  if (!cleanId) return null;

  const result: ImdbDetailResult = {
    imdbId: cleanId,
    title: '',
    year: null,
    director: '',
    genre: '',
    runtimeMinutes: null,
    synopsis: '',
    posterUrl: '',
    imdbUrl: `https://www.imdb.com/title/${cleanId}/`,
  };

  // 1. Optional OMDb exact ID lookup (richer metadata: director, genre, runtime, plot)
  if (config.omdbApiKey) {
    try {
      const omdbUrl = new URL('https://www.omdbapi.com/');
      omdbUrl.searchParams.set('apikey', config.omdbApiKey);
      omdbUrl.searchParams.set('i', cleanId);
      omdbUrl.searchParams.set('plot', 'short');
      const res = await fetch(omdbUrl.toString(), { signal: AbortSignal.timeout(5500) });
      if (res.ok) {
        const data = (await res.json()) as {
          Response?: string;
          Title?: string;
          Year?: string;
          Director?: string;
          Genre?: string;
          Runtime?: string;
          Plot?: string;
          Poster?: string;
        };
        if (data.Response === 'True') {
          if (data.Title && data.Title !== 'N/A') result.title = data.Title.trim();
          const yr = Number.parseInt(String(data.Year || ''), 10);
          if (Number.isFinite(yr) && yr >= 1888 && yr <= 2050) result.year = yr;
          if (data.Director && data.Director !== 'N/A') result.director = data.Director.trim();
          if (data.Genre && data.Genre !== 'N/A') result.genre = data.Genre.trim();
          const rtMatch = String(data.Runtime || '').match(/(\d+)/);
          if (rtMatch?.[1]) {
            const rt = Number.parseInt(rtMatch[1], 10);
            if (Number.isFinite(rt) && rt > 0 && rt <= 2000) result.runtimeMinutes = rt;
          }
          if (data.Plot && data.Plot !== 'N/A') result.synopsis = data.Plot.trim();
          if (data.Poster && data.Poster !== 'N/A' && isSafeHttpUrl(data.Poster)) {
            result.posterUrl = data.Poster;
          }
        }
      }
    } catch {
      // Fall through to IMDb public suggestion endpoint
    }
  }

  // 2. Public IMDb suggestion endpoint (no key required) to fill missing title/year/poster
  if (!result.title || !result.posterUrl) {
    try {
      const firstChar = cleanId[0] || 't';
      const suggestUrl = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(cleanId)}.json`;
      const res = await fetch(suggestUrl, {
        headers: { 'User-Agent': 'DirectorMovieLibrary/1.0' },
        signal: AbortSignal.timeout(5500),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          d?: Array<{
            id?: string;
            l?: string;
            y?: number;
            i?: { imageUrl?: string };
          }>;
        };
        const items = data.d || [];
        const exact = items.find((item) => item.id?.toLowerCase() === cleanId);
        const match = exact || items[0];
        if (match) {
          if (!result.title && match.l) result.title = match.l.trim();
          if (!result.year && typeof match.y === 'number') result.year = match.y;
          if (!result.posterUrl && match.i?.imageUrl && isSafeHttpUrl(match.i.imageUrl)) {
            result.posterUrl = match.i.imageUrl;
          }
        }
      }
    } catch {
      // Ignore network error if OMDb already returned partial data
    }
  }

  if (!result.title && !result.posterUrl) return null;
  return result;
}

export async function lookupBarcode(barcode: string): Promise<{
  barcode: string;
  detectedTitle: string;
  format: string;
  matches: ImdbMatch[];
}> {
  const cleanCode = barcode.replace(/[^0-9A-Za-z]/g, '').trim();
  if (!cleanCode) {
    return { barcode: '', detectedTitle: '', format: '', matches: [] };
  }

  let detectedTitle = '';
  let format = '';

  try {
    const apiUrl = new URL('https://api.upcitemdb.com/prod/trial/lookup');
    apiUrl.searchParams.set('upc', cleanCode);
    const res = await fetch(apiUrl.toString(), {
      headers: { 'User-Agent': 'DirectorMovieLibrary/1.0' },
      signal: AbortSignal.timeout(5500),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        items?: Array<{ title?: string; description?: string }>;
      };
      const first = data.items?.[0];
      if (first?.title) {
        if (/4k|ultra\s*hd|uhd/i.test(first.title)) format = '4K UHD Disc';
        else if (/blu-?ray/i.test(first.title)) format = 'Blu-ray Shelf';
        else if (/dvd/i.test(first.title)) format = 'DVD Collection';

        detectedTitle = first.title
          .replace(/\b(4k|ultra hd|uhd|blu-?ray|dvd|digital copy|widescreen|special edition|collector's edition|steelbook|region \d|bonus)\b/gi, '')
          .replace(/[\[\]()]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      }
    }
  } catch {
    // Network unreachable or rate-limited; return empty matches so user can enter title
  }

  const matches = detectedTitle ? await searchImdbByTitle(detectedTitle) : [];
  return {
    barcode: cleanCode,
    detectedTitle,
    format,
    matches,
  };
}

export function extractFirstHttpUrl(rawInput: string): string | null {
  if (typeof rawInput !== 'string') return null;
  const matches = rawInput.match(/https?:\/\/[^\s<>"'`]+/gi);
  if (!matches) return null;
  for (const candidate of matches) {
    // Strip common trailing punctuation added by share sheets or sentences
    const cleaned = candidate.replace(/[.,;!?)>\]]+$/g, '').trim();
    if (isSafeHttpUrl(cleaned)) {
      return cleaned;
    }
  }
  return null;
}

export async function parseStreamingShareLink(
  rawUrl: string,
  platforms: Platform[]
): Promise<{
  title: string;
  year: number | null;
  synopsis: string;
  posterUrl: string;
  imdbId: string;
  imdbUrl: string;
  platformId: number | null;
  platformName: string;
  platformUrl: string;
  matches: ImdbMatch[];
}> {
  const extracted = extractFirstHttpUrl(rawUrl);
  if (!extracted || !isSafeHttpUrl(extracted)) {
    throw new Error('No valid http:// or https:// URL was found in the pasted text.');
  }
  const parsed = new URL(extracted);
  const host = parsed.hostname.toLowerCase();

  let matchedPlatformName = '';
  for (const entry of PLATFORM_DOMAIN_MAP) {
    if (host === entry.suffix || host.endsWith(`.${entry.suffix}`)) {
      matchedPlatformName = entry.name;
      break;
    }
  }
  const matchedPlatform = matchedPlatformName
    ? platforms.find((p) => p.name.toLowerCase() === matchedPlatformName.toLowerCase()) || null
    : null;

  const imdbIdMatch = extracted.match(/\b(tt\d{7,10})\b/i);
  const imdbId = imdbIdMatch ? imdbIdMatch[1].toLowerCase() : '';
  const imdbUrl = imdbId ? `https://www.imdb.com/title/${imdbId}/` : '';

  let title = '';
  let year: number | null = null;
  let synopsis = '';
  let posterUrl = '';

  // Only perform server-side metadata fetch for allowlisted streaming domains
  if (isAllowedShareHost(host)) {
    try {
      const res = await fetch(parsed.toString(), {
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; DirectorMovieLibrary/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(5500),
      });
      if (res.ok) {
        const html = (await res.text()).slice(0, 250000);
        const ogTitle = extractMetaContent(html, 'og:title') || extractMetaContent(html, 'twitter:title');
        const htmlTitleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        const rawTitle = ogTitle || (htmlTitleMatch?.[1] ? decodeHtmlEntities(htmlTitleMatch[1]) : '');
        if (rawTitle) {
          const yearInTitle = rawTitle.match(/\b(19\d{2}|20\d{2})\b/);
          if (yearInTitle) year = Number.parseInt(yearInTitle[1], 10);
          title = cleanStreamingTitle(rawTitle);
        }
        const ogDesc = extractMetaContent(html, 'og:description') || extractMetaContent(html, 'description');
        if (ogDesc) synopsis = ogDesc.slice(0, 600);
        const ogImg = extractMetaContent(html, 'og:image') || extractMetaContent(html, 'twitter:image');
        if (ogImg && isSafeHttpUrl(ogImg)) posterUrl = ogImg;
      }
    } catch {
      // Fallback to URL slug parsing
    }
  }

  if (!title) {
    title = guessTitleFromUrl(parsed);
  }

  const matches = title ? await searchImdbByTitle(title) : imdbId ? await searchImdbByTitle(imdbId) : [];
  const best = (imdbId ? matches.find((m) => m.imdbId === imdbId) : null) || matches[0];

  return {
    title: title || best?.title || '',
    year: year ?? best?.year ?? null,
    synopsis,
    posterUrl: posterUrl || best?.posterUrl || '',
    imdbId: imdbId || best?.imdbId || '',
    imdbUrl: imdbUrl || best?.imdbUrl || '',
    platformId: matchedPlatform?.id ?? null,
    platformName: matchedPlatform?.name || matchedPlatformName,
    platformUrl: parsed.toString(),
    matches,
  };
}
