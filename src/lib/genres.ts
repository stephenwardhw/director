/**
 * Helpers for parsing, merging, deduplicating, and formatting comma-separated movie genres.
 * The backend stores `movies.genre` as a single comma-separated string (max 120 chars).
 */

export const MAX_GENRE_LENGTH = 120;

export function parseGenres(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of raw.split(',')) {
    const cleaned = part.trim().replace(/\s+/g, ' ');
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }

  return result;
}

export function formatGenres(genres: string[]): string {
  return mergeGenres([], genres).join(', ');
}

export function mergeGenres(current: string[], additions: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of [...current, ...additions]) {
    for (const part of parseGenres(raw)) {
      const key = part.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(part);
    }
  }

  return result;
}

export function collectUniqueGenres(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values) {
    for (const part of parseGenres(value)) {
      const key = part.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(part);
    }
  }

  return result.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}
