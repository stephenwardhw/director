import type { Movie, MovieList, Platform, Recommendation, User, UserGroup } from '../types';

const CACHE_KEY = 'director_offline_library_v1';

export interface OfflineLibrarySnapshot {
  savedAt: string;
  lists: MovieList[];
  movies: Movie[];
  platforms: Platform[];
  groups: UserGroup[];
  users: User[];
  recommendations: { incoming: Recommendation[]; sent: Recommendation[] };
}

export function saveOfflineSnapshot(snapshot: Omit<OfflineLibrarySnapshot, 'savedAt'>) {
  try {
    const payload: OfflineLibrarySnapshot = {
      ...snapshot,
      savedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOfflineSnapshot(): OfflineLibrarySnapshot | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineLibrarySnapshot;
    if (!parsed || !Array.isArray(parsed.movies) || !Array.isArray(parsed.lists)) return null;
    return parsed;
  } catch {
    return null;
  }
}
