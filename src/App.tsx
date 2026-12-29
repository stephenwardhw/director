import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckSquare,
  ChevronDown,
  Copy,
  Disc3,
  ExternalLink,
  Film,
  History,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List as ListIcon,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  ScanBarcode,
  Search,
  Share2,
  Shield,
  Sparkles,
  Star,
  Trash2,
  Tv,
  Upload,
  User as UserIcon,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { AddMovieModal } from './components/AddMovieModal';
import { AdminPanel } from './components/AdminPanel';
import { AuthScreen } from './components/AuthScreen';
import { ConfirmDialog } from './components/ConfirmDialog';
import { CsvImportModal } from './components/CsvImportModal';
import { DirectorIcon } from './components/DirectorIcon';
import { DuplicatesModal, findDuplicateGroups } from './components/DuplicatesModal';
import { ListsAndGroupsPanel } from './components/ListsAndGroupsPanel';
import { MarkWatchedModal } from './components/MarkWatchedModal';
import { MovieDetailModal } from './components/MovieDetailModal';
import { MovieShelfCard } from './components/MovieShelfCard';
import {
  PAGE_SIZE_OPTIONS,
  PaginationBar,
  type PageSizeOption,
} from './components/PaginationBar';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ProfileModal } from './components/ProfileModal';
import { RecommendationsPanel } from './components/RecommendationsPanel';
import { WatchedLogPanel } from './components/WatchedLogPanel';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { ApiError, apiRequest, safeExternalUrl, setSessionToken } from './lib/api';
import { collectUniqueGenres, parseGenres } from './lib/genres';
import { loadOfflineSnapshot, saveOfflineSnapshot } from './lib/offlineCache';
import type {
  BootstrapInfo,
  Movie,
  MovieList,
  Platform,
  Recommendation,
  SharedViewer,
  SocialShareSettings,
  User,
  UserGroup,
} from './types';

type ActiveTab = 'shelves' | 'lists' | 'watched' | 'picks';
type OwnershipFilter = 'all' | 'mine' | 'shared';
type WatchFilter = 'all' | 'unwatched' | 'watched';
type SortOption =
  | 'default'
  | 'title-asc'
  | 'title-desc'
  | 'year-desc'
  | 'year-asc'
  | 'rating-desc'
  | 'rating-asc'
  | 'genre-asc'
  | 'platform-asc'
  | 'runtime-desc';

const SORT_OPTIONS: ReadonlyArray<{ id: SortOption; label: string }> = [
  { id: 'default', label: 'Sort: Added' },
  { id: 'title-asc', label: 'Title (A–Z)' },
  { id: 'title-desc', label: 'Title (Z–A)' },
  { id: 'year-desc', label: 'Year (Newest)' },
  { id: 'year-asc', label: 'Year (Oldest)' },
  { id: 'rating-desc', label: 'Rating (High–Low)' },
  { id: 'rating-asc', label: 'Rating (Low–High)' },
  { id: 'genre-asc', label: 'Genre (A–Z)' },
  { id: 'platform-asc', label: 'Platform (A–Z)' },
  { id: 'runtime-desc', label: 'Runtime (Longest)' },
];

const STANDARD_GENRES = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Documentary',
  'Drama',
  'Family',
  'Fantasy',
  'Film Noir',
  'History',
  'Horror',
  'Musical',
  'Mystery',
  'Romance',
  'Sci-Fi',
  'Thriller',
  'War',
  'Western',
];

function sortTitleKey(title: string): string {
  return title.trim().replace(/^(the|a|an)\s+/i, '').toLowerCase();
}

function chunkArray<T>(items: T[], size: number): T[][] {
  if (size <= 0) return [items];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

interface DeepLinkParams {
  movieId: number | null;
  shareToken: string | null;
  recId: number | null;
  tab: ActiveTab | null;
}

function parseDeepLinkFromLocation(): DeepLinkParams {
  const empty: DeepLinkParams = { movieId: null, shareToken: null, recId: null, tab: null };
  if (typeof window === 'undefined') return empty;

  let rawQuery = window.location.search || '';
  if (!rawQuery && window.location.hash.includes('?')) {
    rawQuery = window.location.hash.slice(window.location.hash.indexOf('?'));
  }
  if (!rawQuery) return empty;

  // Guard against HTML-entity-escaped ampersands copied from email markup
  const normalized = rawQuery.replace(/&amp;/gi, '&');
  const params = new URLSearchParams(normalized);
  const lookup = new Map<string, string>();
  params.forEach((value, key) => {
    const cleanKey = key.trim().toLowerCase();
    if (!lookup.has(cleanKey)) lookup.set(cleanKey, value);
  });

  const rawMovieId = lookup.get('movieid');
  const parsedMovieId = rawMovieId ? Number.parseInt(rawMovieId, 10) : NaN;
  const movieId = Number.isInteger(parsedMovieId) && parsedMovieId > 0 ? parsedMovieId : null;

  const rawShare = lookup.get('s');
  const shareToken = rawShare && rawShare.trim() ? rawShare.trim() : null;

  const rawRecId = lookup.get('recid');
  const parsedRecId = rawRecId ? Number.parseInt(rawRecId, 10) : NaN;
  const recId = Number.isInteger(parsedRecId) && parsedRecId > 0 ? parsedRecId : null;

  const rawTab = (lookup.get('tab') || '').trim().toLowerCase();
  const tab: ActiveTab | null =
    rawTab === 'picks' || rawTab === 'lists' || rawTab === 'watched' || rawTab === 'shelves'
      ? rawTab
      : null;

  return { movieId, shareToken, recId, tab };
}

function clearDeepLinkParamsFromUrl(keys: string[]) {
  try {
    const url = new URL(window.location.href);
    const keySet = new Set(keys.map((k) => k.toLowerCase()));
    let changed = false;
    for (const k of Array.from(url.searchParams.keys())) {
      if (keySet.has(k.toLowerCase())) {
        url.searchParams.delete(k);
        changed = true;
      }
    }
    if (url.hash.includes('?')) {
      const qIdx = url.hash.indexOf('?');
      const hashBase = url.hash.slice(0, qIdx);
      const hashParams = new URLSearchParams(url.hash.slice(qIdx + 1).replace(/&amp;/gi, '&'));
      let hashChanged = false;
      for (const k of Array.from(hashParams.keys())) {
        if (keySet.has(k.toLowerCase())) {
          hashParams.delete(k);
          hashChanged = true;
        }
      }
      if (hashChanged) {
        const nextQuery = hashParams.toString();
        url.hash = nextQuery ? `${hashBase}?${nextQuery}` : hashBase;
        changed = true;
      }
    }
    if (changed) {
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // Ignore history API errors
  }
}

function useShelfColumns() {
  const [cols, setCols] = useState(5);
  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      if (w >= 1280) setCols(6);
      else if (w >= 1024) setCols(5);
      else if (w >= 768) setCols(4);
      else if (w >= 640) setCols(3);
      else setCols(2);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return cols;
}

export default function App() {
  const isOnline = useOnlineStatus();
  const shelfCols = useShelfColumns();

  const [bootstrap, setBootstrap] = useState<BootstrapInfo | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [resetToken, setResetToken] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('resetToken');
  });
  const [verifyToken, setVerifyToken] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('verifyToken');
  });
  const initialDeepLink = useMemo(() => parseDeepLinkFromLocation(), []);
  const [pendingMovieId, setPendingMovieId] = useState<number | null>(initialDeepLink.movieId);
  const [pendingShareToken, setPendingShareToken] = useState<string | null>(initialDeepLink.shareToken);
  const [pendingRecId, setPendingRecId] = useState<number | null>(initialDeepLink.recId);
  const [pendingTab, setPendingTab] = useState<ActiveTab | null>(initialDeepLink.tab);
  const handlingDeepLinkRef = useRef<number | null>(null);

  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');
  const [activeTab, setActiveTab] = useState<ActiveTab>('shelves');

  useEffect(() => {
    const syncFromLocation = () => {
      setPathname(window.location.pathname || '/');
      const next = parseDeepLinkFromLocation();
      if (next.movieId !== null) {
        handlingDeepLinkRef.current = null;
        setPendingMovieId(next.movieId);
        setPendingShareToken(next.shareToken);
        setPendingRecId(next.recId);
      }
      if (next.tab !== null) {
        setPendingTab(next.tab);
      }
    };
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, []);

  const navigatePath = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
    window.scrollTo({ top: 0 });
  }, []);

  const isAdminRoute = /^\/admin(?:\/|$)/i.test(pathname);
  const [lists, setLists] = useState<MovieList[]>([]);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [groups, setGroups] = useState<UserGroup[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [recommendations, setRecommendations] = useState<{
    incoming: Recommendation[];
    sent: Recommendation[];
  }>({ incoming: [], sent: [] });
  const [socialShareSettings, setSocialShareSettings] = useState<SocialShareSettings | null>(null);
  const [publicBaseUrl, setPublicBaseUrl] = useState('');
  const [markWatchedTarget, setMarkWatchedTarget] = useState<{
    movie: Movie;
    contextListId?: number;
    sharedUsers: SharedViewer[];
    sharedShelfNames: string[];
  } | null>(null);
  const [markingWatched, setMarkingWatched] = useState(false);

  const [loadingData, setLoadingData] = useState(false);
  const [libraryLoadedOnce, setLibraryLoadedOnce] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [usingCachedData, setUsingCachedData] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [ownershipFilter, setOwnershipFilter] = useState<OwnershipFilter>('all');
  const [selectedListId, setSelectedListId] = useState<number | 'all'>('all');
  const [watchFilter, setWatchFilter] = useState<WatchFilter>('all');
  const [genreFilter, setGenreFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortOption>(() => {
    try {
      const saved = window.localStorage.getItem('director.sortBy') as SortOption | null;
      if (saved && SORT_OPTIONS.some((o) => o.id === saved)) return saved;
    } catch {
      // Ignore storage errors
    }
    return 'default';
  });
  const [viewMode, setViewMode] = useState<'shelf' | 'list'>(() => {
    try {
      const saved = window.localStorage.getItem('director.viewMode');
      if (saved === 'list' || saved === 'shelf') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'shelf';
  });
  const handleSetViewMode = (mode: 'shelf' | 'list') => {
    setViewMode(mode);
    try {
      window.localStorage.setItem('director.viewMode', mode);
    } catch {
      // Ignore storage errors
    }
  };
  const [pageSize, setPageSize] = useState<PageSizeOption>(() => {
    try {
      const saved = window.localStorage.getItem('director.pageSize');
      if (saved === 'all') return 'all';
      const num = Number(saved);
      if (num === 25 || num === 50 || num === 100 || num === 250 || num === 1000) return num;
    } catch {
      // Ignore storage access errors
    }
    return 25;
  });
  const [lastNumericPageSize, setLastNumericPageSize] = useState<Exclude<PageSizeOption, 'all'>>(25);
  const [shelfPages, setShelfPages] = useState<Record<number, number>>({});
  const [listViewPage, setListViewPage] = useState(1);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addModalMode, setAddModalMode] = useState<'manual' | 'link' | 'barcode'>('manual');
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [duplicatesModalOpen, setDuplicatesModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [editingMovie, setEditingMovie] = useState<Movie | null>(null);
  const [detailMovie, setDetailMovie] = useState<Movie | null>(null);
  const [detailContextListId, setDetailContextListId] = useState<number | undefined>(undefined);
  const [collapsedShelfIds, setCollapsedShelfIds] = useState<Set<number>>(() => {
    try {
      const raw = window.localStorage.getItem('director.collapsedShelves');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return new Set(parsed.map((id) => Number(id)).filter((n) => Number.isInteger(n) && n > 0));
        }
      }
    } catch {
      // Ignore storage errors
    }
    return new Set();
  });

  const persistCollapsedShelves = useCallback((next: Set<number>) => {
    const ids = Array.from(next);
    try {
      window.localStorage.setItem('director.collapsedShelves', JSON.stringify(ids));
    } catch {
      // Ignore storage errors
    }
    void apiRequest<{ user: User }>('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify({ collapsedListIds: ids }),
    })
      .then((res) => {
        if (res?.user) {
          setUser((prev) =>
            prev ? { ...prev, collapsedListIds: res.user.collapsedListIds } : prev
          );
        }
      })
      .catch(() => {
        // Keep local cache if offline; will sync on next online change
      });
  }, []);

  useEffect(() => {
    if (!user) return;
    if (Array.isArray(user.collapsedListIds)) {
      const serverSet = new Set(
        user.collapsedListIds.map((id) => Number(id)).filter((n) => Number.isInteger(n) && n > 0)
      );
      setCollapsedShelfIds(serverSet);
      try {
        window.localStorage.setItem(
          'director.collapsedShelves',
          JSON.stringify(Array.from(serverSet))
        );
      } catch {
        // Ignore storage errors
      }
    }
    // Only re-hydrate when switching signed-in account
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const toggleShelfCollapsed = (listId: number) => {
    const next = new Set(collapsedShelfIds);
    if (next.has(listId)) next.delete(listId);
    else next.add(listId);
    setCollapsedShelfIds(next);
    persistCollapsedShelves(next);
  };

  const setAllShelvesCollapsed = (listIds: number[], shouldCollapse: boolean) => {
    const next = new Set(collapsedShelfIds);
    for (const id of listIds) {
      if (shouldCollapse) next.add(id);
      else next.delete(id);
    }
    setCollapsedShelfIds(next);
    persistCollapsedShelves(next);
  };

  const [selectMode, setSelectMode] = useState(false);
  const [selectedMovieIds, setSelectedMovieIds] = useState<Set<number>>(new Set());
  const [bulkPlatformId, setBulkPlatformId] = useState<string>('');
  const [bulkGenre, setBulkGenre] = useState<string>('');
  const [bulkCustomGenre, setBulkCustomGenre] = useState<string>('');
  const [bulkAddListId, setBulkAddListId] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const bootstrapPromise = apiRequest<BootstrapInfo>('/api/bootstrap')
      .then((info) => {
        if (!cancelled) setBootstrap(info);
      })
      .catch(() => {
        if (!cancelled) {
          setBootstrap({
            version: '1.0.0',
            needsSetup: false,
            requiresSetupKey: false,
            smtpConfigured: false,
            emailVerificationRequired: false,
            adminVpnEnforced: false,
            adminVpnAllowed: true,
            storageDriver: 'memory',
            mysqlConfigured: false,
          });
        }
      });

    const sessionPromise = apiRequest<{ user: User }>('/api/auth/me')
      .then((res) => {
        if (!cancelled && res?.user) {
          setUser(res.user);
        }
      })
      .catch(() => {
        // No active session cookie; remain on sign-in screen
      });

    void Promise.all([bootstrapPromise, sessionPromise]).finally(() => {
      if (!cancelled) setCheckingSession(false);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const loadLibrary = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    else setLoadingData(true);
    setDataNotice(null);

    try {
      const [listsRes, moviesRes, platformsRes, groupsRes, usersRes, recsRes, shareRes] = await Promise.all([
        apiRequest<{ lists: MovieList[] }>('/api/lists'),
        apiRequest<{ movies: Movie[] }>('/api/movies'),
        apiRequest<{ platforms: Platform[] }>('/api/platforms'),
        apiRequest<{ groups: UserGroup[] }>('/api/groups'),
        apiRequest<{ users: User[] }>('/api/users'),
        apiRequest<{ incoming: Recommendation[]; sent: Recommendation[] }>('/api/recommendations'),
        apiRequest<{ socialShare: SocialShareSettings; publicBaseUrl: string }>('/api/share-config').catch(() => null),
      ]);

      setLists(listsRes.lists);
      setMovies(moviesRes.movies);
      setPlatforms(platformsRes.platforms);
      setGroups(groupsRes.groups);
      setUsers(usersRes.users);
      setRecommendations(recsRes);
      if (shareRes) {
        setSocialShareSettings(shareRes.socialShare);
        setPublicBaseUrl(shareRes.publicBaseUrl);
      }
      setUsingCachedData(false);

      saveOfflineSnapshot({
        lists: listsRes.lists,
        movies: moviesRes.movies,
        platforms: platformsRes.platforms,
        groups: groupsRes.groups,
        users: usersRes.users,
        recommendations: recsRes,
      });

      if (isManualRefresh) {
        setDataNotice('Library refreshed.');
        window.setTimeout(() => setDataNotice(null), 2500);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSessionToken(null);
        setUser(null);
        return;
      }
      const cached = loadOfflineSnapshot();
      if (cached) {
        setLists(cached.lists);
        setMovies(cached.movies);
        setPlatforms(cached.platforms);
        setGroups(cached.groups);
        setUsers(cached.users);
        setRecommendations(cached.recommendations);
        setUsingCachedData(true);
        setDataNotice(`Showing offline snapshot saved ${new Date(cached.savedAt).toLocaleString()}.`);
      } else {
        setDataNotice('Unable to refresh library. Check your connection and try again.');
      }
    } finally {
      setLoadingData(false);
      setLibraryLoadedOnce(true);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void loadLibrary(false);
    } else {
      setLibraryLoadedOnce(false);
    }
  }, [user, loadLibrary]);

  // Open deep-linked movie or tab (e.g. from suggestion emails) once library data is loaded.
  // Keep URL parameters intact until the movie detail resolves so any service-worker reload preserves the link.
  useEffect(() => {
    if (!user || isAdminRoute || !libraryLoadedOnce || loadingData) return;

    if (pendingMovieId !== null) {
      if (handlingDeepLinkRef.current === pendingMovieId) return;
      handlingDeepLinkRef.current = pendingMovieId;

      const targetId = pendingMovieId;
      const shareToken = pendingShareToken;
      const recId = pendingRecId;
      const target = movies.find((m) => m.id === targetId);

      if (target) {
        setDetailContextListId(undefined);
        setDetailMovie(target);
        setPendingMovieId(null);
        setPendingShareToken(null);
        setPendingRecId(null);
        handlingDeepLinkRef.current = null;
        return;
      }

      const qs = new URLSearchParams();
      if (shareToken) qs.set('s', shareToken);
      if (recId) qs.set('recId', String(recId));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      apiRequest<{ movie?: Movie }>(`/api/movies/${targetId}${suffix}`)
        .then((res) => {
          if (!res?.movie || !res.movie.id) {
            throw new Error('Missing movie detail payload.');
          }
          setDetailContextListId(undefined);
          setDetailMovie(res.movie);
        })
        .catch(() => {
          clearDeepLinkParamsFromUrl(['movieId', 's', 'recId', 'amp;s', 'amp;recId']);
          setActiveTab('picks');
          setDataNotice('That movie link is not on your current shelves. Check Recommended For You below.');
        })
        .finally(() => {
          setPendingMovieId(null);
          setPendingShareToken(null);
          setPendingRecId(null);
          handlingDeepLinkRef.current = null;
        });
      return;
    }

    if (pendingTab !== null) {
      clearDeepLinkParamsFromUrl(['tab', 'recId', 'amp;recId']);
      setActiveTab(pendingTab);
      setPendingTab(null);
    }
  }, [
    user,
    isAdminRoute,
    libraryLoadedOnce,
    loadingData,
    movies,
    pendingMovieId,
    pendingShareToken,
    pendingRecId,
    pendingTab,
  ]);

  const handleOpenMovieById = useCallback(
    async (movieId: number, recId?: number | null) => {
      const local = movies.find((m) => m.id === movieId);
      if (local) {
        setDetailContextListId(undefined);
        setDetailMovie(local);
        return;
      }
      const qs = new URLSearchParams();
      if (recId && recId > 0) qs.set('recId', String(recId));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      try {
        const res = await apiRequest<{ movie?: Movie }>(`/api/movies/${movieId}${suffix}`);
        if (!res?.movie || !res.movie.id) {
          throw new Error('Missing movie detail payload.');
        }
        setDetailContextListId(undefined);
        setDetailMovie(res.movie);
      } catch {
        setDataNotice('Unable to load details for that suggested movie.');
      }
    },
    [movies]
  );

  const handleLogout = () => {
    void apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {
      // Ignore network errors while clearing local state
    });
    if (typeof window !== 'undefined' && 'caches' in window) {
      void window.caches.delete('director-api-cache').catch(() => {});
    }
    setSessionToken(null);
    setUser(null);
    setActiveTab('shelves');
    setLists([]);
    setMovies([]);
    setSelectMode(false);
    setSelectedMovieIds(new Set());
    setBulkPlatformId('');
  };

  const applyWatchedUpdate = async (
    movie: Movie,
    nextWatched: boolean,
    contextListId?: number,
    coViewerIds?: number[],
    watchedAtIso?: string
  ) => {
    const previousWatched = movie.watched;
    const previousWatchedAt = movie.watchedAt;
    const wasChangedForMe = previousWatched !== nextWatched;

    setMovies((prev) =>
      prev.map((m) =>
        m.id === movie.id
          ? {
              ...m,
              watched: nextWatched,
              watchedAt: nextWatched ? (watchedAtIso || m.watchedAt || new Date().toISOString()) : null,
            }
          : m
      )
    );
    if (detailMovie?.id === movie.id) {
      setDetailMovie((prev) =>
        prev
          ? {
              ...prev,
              watched: nextWatched,
              watchedAt: nextWatched ? (watchedAtIso || prev.watchedAt || new Date().toISOString()) : null,
            }
          : null
      );
    }

    try {
      const res = await apiRequest<{
        movie: Movie;
        markedUserCount?: number;
      }>(`/api/movies/${movie.id}/watched`, {
        method: 'PUT',
        body: JSON.stringify({
          watched: nextWatched,
          ...(contextListId ? { listId: contextListId } : {}),
          ...(coViewerIds && coViewerIds.length > 0 ? { coViewerIds } : {}),
          ...(watchedAtIso ? { watchedAt: watchedAtIso } : {}),
        }),
      });
      setMovies((prev) => prev.map((m) => (m.id === movie.id ? res.movie : m)));
      if (detailMovie?.id === movie.id) setDetailMovie(res.movie);

      if (wasChangedForMe) {
        const memberListIds = new Set(
          movie.listIds && movie.listIds.length > 0 ? movie.listIds : [movie.listId]
        );
        setLists((prev) =>
          prev.map((l) =>
            memberListIds.has(l.id)
              ? {
                  ...l,
                  watchedCount: Math.max(0, l.watchedCount + (nextWatched ? 1 : -1)),
                }
              : l
          )
        );
      }

      if (nextWatched && (res.markedUserCount ?? 1) > 1) {
        setDataNotice(
          `Marked "${movie.title}" as watched for you and ${(res.markedUserCount ?? 1) - 1} shared ${
            (res.markedUserCount ?? 1) - 1 === 1 ? 'viewer' : 'viewers'
          }.`
        );
        window.setTimeout(() => setDataNotice(null), 4000);
      }
    } catch (err) {
      // Revert if request fails
      setMovies((prev) =>
        prev.map((m) =>
          m.id === movie.id
            ? { ...m, watched: previousWatched, watchedAt: previousWatchedAt }
            : m
        )
      );
      if (detailMovie?.id === movie.id) {
        setDetailMovie((prev) =>
          prev ? { ...prev, watched: previousWatched, watchedAt: previousWatchedAt } : null
        );
      }
      setDataNotice(
        err instanceof ApiError ? err.message : 'Could not update watched status while offline.'
      );
    }
  };

  const handleToggleWatched = async (movie: Movie, contextListId?: number) => {
    if (!user) return;
    if (movie.watched) {
      // Unmarking only clears the current user's own watched state
      await applyWatchedUpdate(movie, false, contextListId);
      return;
    }

    const memberListIds = movie.listIds && movie.listIds.length > 0 ? movie.listIds : [movie.listId];
    const hasSharedShelf = contextListId
      ? lists.some((l) => l.id === contextListId && l.shareScope !== 'private')
      : lists.some((l) => memberListIds.includes(l.id) && l.shareScope !== 'private');

    if (!hasSharedShelf) {
      await applyWatchedUpdate(movie, true, contextListId);
      return;
    }

    try {
      const query = contextListId ? `?listId=${encodeURIComponent(String(contextListId))}` : '';
      const info = await apiRequest<{
        sharedUsers: SharedViewer[];
        sharedShelfNames: string[];
      }>(`/api/movies/${movie.id}/shared-viewers${query}`);
      if (info.sharedUsers.length > 0) {
        setMarkWatchedTarget({
          movie,
          contextListId,
          sharedUsers: info.sharedUsers,
          sharedShelfNames: info.sharedShelfNames,
        });
        return;
      }
    } catch {
      // Fall back to marking watched just for the current user if shared viewer lookup fails
    }

    await applyWatchedUpdate(movie, true, contextListId);
  };

  const handleConfirmMarkWatched = async (
    selectedCoViewerIds: number[],
    watchedDateIso: string
  ) => {
    if (!markWatchedTarget) return;
    setMarkingWatched(true);
    try {
      await applyWatchedUpdate(
        markWatchedTarget.movie,
        true,
        markWatchedTarget.contextListId,
        selectedCoViewerIds,
        watchedDateIso
      );
      setMarkWatchedTarget(null);
    } finally {
      setMarkingWatched(false);
    }
  };

  const handleUpdateWatchedDate = async (movie: Movie, newDateIso: string) => {
    await applyWatchedUpdate(movie, true, undefined, undefined, newDateIso);
  };

  const openAddModal = (mode: 'manual' | 'link' | 'barcode') => {
    setEditingMovie(null);
    setAddModalMode(mode);
    setAddModalOpen(true);
  };

  const toggleMovieSelected = (movieId: number) => {
    setSelectedMovieIds((prev) => {
      const next = new Set(prev);
      if (next.has(movieId)) next.delete(movieId);
      else next.add(movieId);
      return next;
    });
  };

  const setMultipleSelected = (ids: number[], shouldSelect: boolean) => {
    setSelectedMovieIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (shouldSelect) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedMovieIds(new Set());
    setBulkPlatformId('');
    setBulkGenre('');
    setBulkCustomGenre('');
    setBulkAddListId('');
    setBulkDeleteConfirmOpen(false);
  };

  const ownedLists = useMemo(
    () => (user ? lists.filter((l) => l.ownerId === user.id) : []),
    [lists, user]
  );

  const handleBulkAddToList = async () => {
    const ids = Array.from(selectedMovieIds);
    const targetListId = Number(bulkAddListId);
    if (ids.length === 0 || !Number.isInteger(targetListId) || targetListId <= 0) return;
    setBulkBusy(true);
    setDataNotice(null);
    try {
      const res = await apiRequest<{ added: number; alreadyPresent: number; failed: number }>(
        '/api/movies/bulk-add-to-list',
        {
          method: 'POST',
          body: JSON.stringify({ movieIds: ids, listId: targetListId }),
        }
      );
      await loadLibrary(false);
      exitSelectMode();
      const targetName = ownedLists.find((l) => l.id === targetListId)?.name || 'your list';
      const parts: string[] = [];
      parts.push(`Added ${res.added} ${res.added === 1 ? 'movie' : 'movies'} to "${targetName}"`);
      if (res.alreadyPresent > 0) parts.push(`${res.alreadyPresent} already there`);
      if (res.failed > 0) parts.push(`${res.failed} skipped`);
      setDataNotice(`${parts.join(' · ')}.`);
      window.setTimeout(() => setDataNotice(null), 4000);
    } catch (err) {
      setDataNotice(
        err instanceof ApiError ? err.message : 'Unable to add selected movies to that list.'
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkGenreChange = async () => {
    const ids = Array.from(selectedMovieIds);
    if (ids.length === 0 || bulkGenre === '') return;
    const nextGenre =
      bulkGenre === '__none__'
        ? ''
        : bulkGenre === '__custom__'
          ? bulkCustomGenre.trim()
          : bulkGenre;
    if (bulkGenre === '__custom__' && !nextGenre) {
      setDataNotice('Enter a custom genre name first.');
      return;
    }
    setBulkBusy(true);
    setDataNotice(null);
    try {
      const res = await apiRequest<{ updated: number; failed: number }>('/api/movies/bulk-genre', {
        method: 'POST',
        body: JSON.stringify({ movieIds: ids, genre: nextGenre }),
      });
      await loadLibrary(false);
      exitSelectMode();
      setDataNotice(
        nextGenre
          ? `Updated genre to "${nextGenre}" for ${res.updated} ${res.updated === 1 ? 'movie' : 'movies'}${
              res.failed > 0 ? ` (${res.failed} skipped)` : ''
            }.`
          : `Cleared genre for ${res.updated} ${res.updated === 1 ? 'movie' : 'movies'}${
              res.failed > 0 ? ` (${res.failed} skipped)` : ''
            }.`
      );
      window.setTimeout(() => setDataNotice(null), 4000);
    } catch (err) {
      setDataNotice(
        err instanceof ApiError ? err.message : 'Unable to update genre for selected movies.'
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkPlatformChange = async () => {
    const ids = Array.from(selectedMovieIds);
    if (ids.length === 0 || bulkPlatformId === '') return;
    setBulkBusy(true);
    setDataNotice(null);
    try {
      const targetPlatformId = bulkPlatformId === 'none' ? null : Number(bulkPlatformId);
      const res = await apiRequest<{ updated: number; failed: number }>(
        '/api/movies/bulk-platform',
        {
          method: 'POST',
          body: JSON.stringify({ movieIds: ids, platformId: targetPlatformId }),
        }
      );
      await loadLibrary(false);
      exitSelectMode();
      const platName =
        targetPlatformId === null
          ? 'Unassigned'
          : platforms.find((p) => p.id === targetPlatformId)?.name || 'selected platform';
      setDataNotice(
        `Updated platform to "${platName}" for ${res.updated} ${res.updated === 1 ? 'movie' : 'movies'}${
          res.failed > 0 ? ` (${res.failed} skipped)` : ''
        }.`
      );
      window.setTimeout(() => setDataNotice(null), 4000);
    } catch (err) {
      setDataNotice(
        err instanceof ApiError ? err.message : 'Unable to update platform for selected movies.'
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkPosterRetry = async () => {
    const ids = Array.from(selectedMovieIds);
    if (ids.length === 0) return;
    setBulkBusy(true);
    setDataNotice(`Scanning IMDb posters for ${ids.length} ${ids.length === 1 ? 'movie' : 'movies'}…`);
    try {
      const res = await apiRequest<{
        updated: number;
        notFound: number;
        failed: number;
      }>('/api/movies/bulk-posters', {
        method: 'POST',
        body: JSON.stringify({ movieIds: ids }),
      });
      await loadLibrary(false);
      exitSelectMode();
      const parts = [
        `Updated posters for ${res.updated} ${res.updated === 1 ? 'movie' : 'movies'}`,
      ];
      if (res.notFound > 0) parts.push(`${res.notFound} not found`);
      if (res.failed > 0) parts.push(`${res.failed} skipped`);
      setDataNotice(`${parts.join(' · ')}.`);
      window.setTimeout(() => setDataNotice(null), 5000);
    } catch (err) {
      setDataNotice(
        err instanceof ApiError ? err.message : 'Unable to retry poster scan for selected movies.'
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkDeleteConfirm = async () => {
    const ids = Array.from(selectedMovieIds);
    if (ids.length === 0) {
      setBulkDeleteConfirmOpen(false);
      return;
    }
    setBulkBusy(true);
    setDataNotice(null);
    try {
      const res = await apiRequest<{ deleted: number; deletedIds: number[]; failed: number }>(
        '/api/movies/bulk-delete',
        {
          method: 'POST',
          body: JSON.stringify({ movieIds: ids }),
        }
      );
      const removed = new Set(res.deletedIds);
      setMovies((prev) => prev.filter((m) => !removed.has(m.id)));
      setBulkDeleteConfirmOpen(false);
      exitSelectMode();
      await loadLibrary(false);
      setDataNotice(
        `Deleted ${res.deleted} ${res.deleted === 1 ? 'movie' : 'movies'}${
          res.failed > 0 ? ` (${res.failed} could not be deleted — permission denied or missing)` : ''
        }.`
      );
      window.setTimeout(() => setDataNotice(null), 4500);
    } catch (err) {
      setBulkDeleteConfirmOpen(false);
      setDataNotice(
        err instanceof ApiError ? err.message : 'Unable to delete selected movies.'
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const pendingRecsCount = recommendations.incoming.filter((r) => r.status === 'pending').length;
  const duplicateGroupCount = useMemo(
    () => findDuplicateGroups(movies, true).length,
    [movies]
  );

  const filteredLists = useMemo(() => {
    return lists.filter((l) => {
      if (ownershipFilter === 'mine' && l.isSharedWithMe) return false;
      if (ownershipFilter === 'shared' && !l.isSharedWithMe) return false;
      if (selectedListId !== 'all' && l.id !== selectedListId) return false;
      return true;
    });
  }, [lists, ownershipFilter, selectedListId]);

  const availableGenres = useMemo(
    () => collectUniqueGenres([...STANDARD_GENRES, ...movies.map((m) => m.genre)]),
    [movies]
  );

  const libraryGenres = useMemo(
    () => collectUniqueGenres(movies.map((m) => m.genre)),
    [movies]
  );

  const filteredMovies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = movies.filter((m) => {
      const movieListIds = m.listIds && m.listIds.length > 0 ? m.listIds : [m.listId];
      if (selectedListId !== 'all' && !movieListIds.includes(selectedListId)) return false;
      if (watchFilter === 'watched' && !m.watched) return false;
      if (watchFilter === 'unwatched' && m.watched) return false;
      if (genreFilter === '__none__' && parseGenres(m.genre).length > 0) return false;
      if (
        genreFilter !== 'all' &&
        genreFilter !== '__none__' &&
        !parseGenres(m.genre).some((g) => g.toLowerCase() === genreFilter.toLowerCase())
      ) {
        return false;
      }
      if (q) {
        const hay = `${m.title} ${m.director} ${m.genre} ${m.platformName} ${m.physicalLocation} ${m.year || ''} ${m.barcode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'default') return list;

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'title-asc':
          return sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
        case 'title-desc':
          return sortTitleKey(b.title).localeCompare(sortTitleKey(a.title));
        case 'year-desc':
          if (a.year === null && b.year === null) return sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
          if (a.year === null) return 1;
          if (b.year === null) return -1;
          return b.year - a.year || sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
        case 'year-asc':
          if (a.year === null && b.year === null) return sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
          if (a.year === null) return 1;
          if (b.year === null) return -1;
          return a.year - b.year || sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
        case 'rating-desc':
          if (a.avgRating === null && b.avgRating === null) return sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
          if (a.avgRating === null) return 1;
          if (b.avgRating === null) return -1;
          return b.avgRating - a.avgRating || sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
        case 'rating-asc':
          if (a.avgRating === null && b.avgRating === null) return sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
          if (a.avgRating === null) return 1;
          if (b.avgRating === null) return -1;
          return a.avgRating - b.avgRating || sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
        case 'genre-asc': {
          const ga = a.genre.trim().toLowerCase();
          const gb = b.genre.trim().toLowerCase();
          if (!ga && !gb) return sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
          if (!ga) return 1;
          if (!gb) return -1;
          return ga.localeCompare(gb) || sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
        }
        case 'platform-asc': {
          const pa = (a.platformName || '').trim().toLowerCase();
          const pb = (b.platformName || '').trim().toLowerCase();
          if (!pa && !pb) return sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
          if (!pa) return 1;
          if (!pb) return -1;
          return pa.localeCompare(pb) || sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
        }
        case 'runtime-desc':
          if (a.runtimeMinutes === null && b.runtimeMinutes === null) return sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
          if (a.runtimeMinutes === null) return 1;
          if (b.runtimeMinutes === null) return -1;
          return b.runtimeMinutes - a.runtimeMinutes || sortTitleKey(a.title).localeCompare(sortTitleKey(b.title));
        default:
          return 0;
      }
    });
    return sorted;
  }, [movies, selectedListId, watchFilter, genreFilter, searchQuery, sortBy]);

  const handleSortChange = (next: SortOption) => {
    setSortBy(next);
    try {
      window.localStorage.setItem('director.sortBy', next);
    } catch {
      // Ignore storage errors
    }
    setShelfPages({});
    setListViewPage(1);
  };

  const handlePageSizeChange = (next: PageSizeOption) => {
    setPageSize(next);
    if (next !== 'all') {
      setLastNumericPageSize(next);
    }
    try {
      window.localStorage.setItem('director.pageSize', String(next));
    } catch {
      // Ignore storage errors
    }
    setShelfPages({});
    setListViewPage(1);
  };

  useEffect(() => {
    setShelfPages({});
    setListViewPage(1);
  }, [searchQuery, watchFilter, genreFilter, ownershipFilter, selectedListId, sortBy]);

  const paginatedListViewMovies = useMemo(() => {
    if (pageSize === 'all') return filteredMovies;
    const totalPages = Math.max(1, Math.ceil(filteredMovies.length / pageSize));
    const safePage = Math.min(Math.max(1, listViewPage), totalPages);
    const start = (safePage - 1) * pageSize;
    return filteredMovies.slice(start, start + pageSize);
  }, [filteredMovies, pageSize, listViewPage]);

  if (!bootstrap || checkingSession) {
    return (
      <div className="min-h-dvh flex items-center justify-center">
        <div className="flex items-center gap-3 text-[#b8ae9e]">
          <DirectorIcon className="w-8 h-8" />
          <span className="font-display text-xl tracking-wider uppercase text-[#f4efe6]">Director</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        bootstrap={bootstrap}
        initialResetToken={resetToken}
        initialVerifyToken={verifyToken}
        onAuthenticated={(authenticatedUser) => {
          setUser(authenticatedUser);
          setBootstrap((prev) => (prev ? { ...prev, needsSetup: false } : prev));
        }}
        onClearResetToken={() => {
          setResetToken(null);
          const url = new URL(window.location.href);
          url.searchParams.delete('resetToken');
          window.history.replaceState({}, '', `${url.pathname}${url.search}`);
        }}
        onClearVerifyToken={() => {
          setVerifyToken(null);
          const url = new URL(window.location.href);
          url.searchParams.delete('verifyToken');
          window.history.replaceState({}, '', `${url.pathname}${url.search}`);
        }}
      />
    );
  }

  if (isAdminRoute) {
    const handleBackToLibrary = (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
        e.preventDefault();
        navigatePath('/');
      }
    };

    if (!bootstrap.adminVpnAllowed) {
      return (
        <div className="min-h-dvh flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#1a1613] border border-[#d4943a]/35 p-8 text-center shadow-2xl">
            <Shield className="w-10 h-10 text-[#d4943a] mx-auto mb-3" />
            <div className="text-xs font-semibold uppercase tracking-wider text-[#f0c078] mb-2">
              VPN or Local Network Required
            </div>
            <h1 className="font-display text-2xl tracking-wide text-[#f4efe6]">
              Admin Access Restricted
            </h1>
            <p className="mt-2.5 text-sm text-[#b8ae9e] leading-relaxed">
              Administration pages at <span className="font-mono text-[#f4efe6]">/admin</span> are restricted to approved local network or VPN addresses.
            </p>
            <a
              href="/"
              onClick={handleBackToLibrary}
              className="mt-6 min-h-[42px] px-5 rounded-lg bg-[#d4943a] text-[#14110f] text-sm font-semibold hover:bg-[#e3a84f] transition-colors inline-flex items-center gap-2"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Library
            </a>
          </div>
        </div>
      );
    }

    if (user.role !== 'admin') {
      return (
        <div className="min-h-dvh flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#1a1613] border border-[#d4943a]/35 p-8 text-center shadow-2xl">
            <Shield className="w-10 h-10 text-[#d4943a] mx-auto mb-3" />
            <div className="text-xs font-semibold uppercase tracking-wider text-[#f0c078] mb-2">
              Administrator Only
            </div>
            <h1 className="font-display text-2xl tracking-wide text-[#f4efe6]">
              Access Denied
            </h1>
            <p className="mt-2.5 text-sm text-[#b8ae9e] leading-relaxed">
              Your account ({user.name}) does not have administrator permissions to view <span className="font-mono text-[#f4efe6]">/admin</span>.
            </p>
            <a
              href="/"
              onClick={handleBackToLibrary}
              className="mt-6 min-h-[42px] px-5 rounded-lg bg-[#d4943a] text-[#14110f] text-sm font-semibold hover:bg-[#e3a84f] transition-colors inline-flex items-center gap-2"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Library
            </a>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-dvh flex flex-col pb-12">
        <header className="sticky top-0 z-30 pt-safe border-b border-[#d4943a]/25 bg-[#14110f]/95 backdrop-blur-md">
          <div className="max-w-[1440px] mx-auto h-12 sm:h-14 md:h-16 px-safe sm:px-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <a
                href="/"
                onClick={handleBackToLibrary}
                className="flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-offset-4"
              >
                <DirectorIcon className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
                <span className="font-display text-lg sm:text-2xl tracking-wider uppercase text-[#f4efe6]">
                  Director
                </span>
              </a>
              <span className="text-[#f4efe6]/20" aria-hidden="true">/</span>
              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#f0c078] whitespace-nowrap">
                <Shield className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                Admin
              </span>
            </div>

            <div className="flex items-center gap-2 sm:gap-4 shrink-0">
              <button
                type="button"
                onClick={() => setProfileModalOpen(true)}
                className="min-h-[34px] px-2.5 rounded-md text-xs font-medium text-[#d8cfc0] hover:text-[#f4efe6] hover:bg-[#241e19] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <UserIcon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Profile</span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[34px] px-2.5 rounded-md text-xs font-medium text-[#d8cfc0] hover:text-[#f4efe6] hover:bg-[#241e19] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
              <a
                href="/"
                onClick={handleBackToLibrary}
                className="min-h-[34px] sm:min-h-[38px] px-3 sm:px-4 rounded-md sm:rounded-lg bg-[#d4943a] text-[#14110f] text-xs sm:text-sm font-semibold hover:bg-[#e3a84f] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span className="sm:hidden">Library</span>
                <span className="hidden sm:inline">Back to Library</span>
              </a>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 pt-5 sm:pt-8">
          <AdminPanel
            currentUser={user}
            onDataChanged={() => loadLibrary(false)}
          />
        </main>

        <footer className="max-w-[1440px] w-full mx-auto px-3 sm:px-6 mt-12 pt-5 border-t border-[#f4efe6]/8">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8f8576]">
            <span>Director Administration · v{bootstrap.version}</span>
            <span>
              VPN Guard: {bootstrap.adminVpnEnforced ? 'Enforced' : 'Optional (.env)'}
            </span>
          </div>
        </footer>

        <ProfileModal
          open={profileModalOpen}
          user={user}
          version={bootstrap.version}
          onClose={() => setProfileModalOpen(false)}
          onUserUpdated={(updatedUser) => {
            setUser(updatedUser);
            setUsers((prev) =>
              prev.map((u) => (u.id === updatedUser.id ? updatedUser : u))
            );
          }}
          onSignOut={handleLogout}
        />
      </div>
    );
  }

  return (
    <div className="min-h-dvh flex flex-col pb-20 md:pb-10">
      {/* Top Bar Contract: 3 zones — [Brand] — [Nav Links] — [1 Primary Action] */}
      <header className="sticky top-0 z-30 pt-safe border-b border-[#f4efe6]/10 bg-[#14110f]/95 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto h-12 sm:h-14 md:h-16 px-safe sm:px-6 flex items-center justify-between gap-3 sm:gap-8">
          {/* Zone 1: Brand icon + single-line wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('shelves')}
            className="flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-offset-4"
          >
            <DirectorIcon className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
            <span className="font-display text-lg sm:text-2xl tracking-wider uppercase text-[#f4efe6]">
              Director
            </span>
          </button>

          {/* Zone 2: Clean single-line navigation links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('shelves')}
              className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors ${
                activeTab === 'shelves'
                  ? 'border-[#d4943a] text-[#f4efe6]'
                  : 'border-transparent text-[#b8ae9e] hover:text-[#f4efe6]'
              }`}
            >
              Shelves
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('lists')}
              className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors ${
                activeTab === 'lists'
                  ? 'border-[#d4943a] text-[#f4efe6]'
                  : 'border-transparent text-[#b8ae9e] hover:text-[#f4efe6]'
              }`}
            >
              Lists &amp; Groups
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('watched')}
              className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors ${
                activeTab === 'watched'
                  ? 'border-[#d4943a] text-[#f4efe6]'
                  : 'border-transparent text-[#b8ae9e] hover:text-[#f4efe6]'
              }`}
            >
              Watched
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('picks')}
              className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors ${
                activeTab === 'picks'
                  ? 'border-[#d4943a] text-[#f4efe6]'
                  : 'border-transparent text-[#b8ae9e] hover:text-[#f4efe6]'
              }`}
            >
              Picks{pendingRecsCount > 0 ? ` (${pendingRecsCount})` : ''}
            </button>
            {user.role === 'admin' && bootstrap.adminVpnAllowed && (
              <a
                href="/admin"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                    e.preventDefault();
                    navigatePath('/admin');
                  }
                }}
                className="whitespace-nowrap shrink-0 pb-0.5 border-b-2 border-transparent text-[#b8ae9e] hover:text-[#f4efe6] transition-colors inline-flex items-center gap-1.5"
              >
                <Shield className="w-3.5 h-3.5" />
                Admin
              </a>
            )}
            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                profileModalOpen
                  ? 'border-[#d4943a] text-[#f4efe6]'
                  : 'border-transparent text-[#b8ae9e] hover:text-[#f4efe6]'
              }`}
            >
              <UserIcon className="w-3.5 h-3.5" />
              Profile
            </button>
          </nav>

          {/* Zone 3: Single primary action */}
          <button
            type="button"
            onClick={() => openAddModal('manual')}
            disabled={lists.length === 0}
            className="min-h-[34px] sm:min-h-[38px] px-2.5 sm:px-4 rounded-md sm:rounded-lg bg-[#d4943a] text-[#14110f] text-xs sm:text-sm font-semibold hover:bg-[#e3a84f] transition-colors inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5]" />
            Add Movie
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 pt-3 sm:pt-6 md:pt-8">
        {(!isOnline || usingCachedData) && (
          <div className="mb-5 rounded-lg border border-[#d4943a]/35 bg-[#d4943a]/10 px-4 py-2.5 text-xs text-[#f0c888] flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>Offline mode — showing cached movie shelves. Changes sync once back online.</span>
          </div>
        )}

        {dataNotice && !usingCachedData && (
          <div className="mb-5 rounded-lg border border-[#f4efe6]/12 bg-[#1e1915] px-4 py-2.5 text-xs text-[#e8dfcf]">
            {dataNotice}
          </div>
        )}

        {activeTab === 'shelves' && (
          <div className="space-y-5 sm:space-y-8">
            {/* Workspace Toolbar */}
            <section className="space-y-2.5 sm:space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-end justify-between gap-2 sm:gap-4">
                <div>
                  <h1 className="font-display text-2xl sm:text-3xl md:text-4xl tracking-wide text-[#f4efe6] leading-tight">
                    Movie Shelves
                  </h1>
                  <p className="mt-0.5 text-xs sm:text-sm text-[#a59b8b] font-mono tabular-nums">
                    {movies.length} {movies.length === 1 ? 'title' : 'titles'} · {lists.length}{' '}
                    {lists.length === 1 ? 'shelf' : 'shelves'} ·{' '}
                    {movies.filter((m) => m.watched).length} watched
                  </p>
                </div>

                {/* Secondary quick actions — single compact swipe strip on mobile */}
                <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar sm:flex-wrap sm:overflow-visible -mx-3 px-3 sm:mx-0 sm:px-0">
                  <button
                    type="button"
                    onClick={() => void loadLibrary(true)}
                    disabled={refreshing}
                    title="Refresh to see updates from other users"
                    className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg bg-[#1f1a16] border border-[#f4efe6]/14 text-[11px] sm:text-xs font-medium text-[#f4efe6] hover:bg-[#2b231c] transition-colors inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                  {user.interfaceMode === 'advanced' && (
                    <button
                      type="button"
                      onClick={() => openAddModal('barcode')}
                      disabled={lists.length === 0}
                      className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg bg-[#1f1a16] border border-[#f4efe6]/14 text-[11px] sm:text-xs font-medium text-[#f4efe6] hover:bg-[#2b231c] transition-colors inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <ScanBarcode className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#d4943a]" />
                      <span className="sm:hidden">Scan</span>
                      <span className="hidden sm:inline">Scan Box</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openAddModal('link')}
                    disabled={lists.length === 0}
                    className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg bg-[#1f1a16] border border-[#f4efe6]/14 text-[11px] sm:text-xs font-medium text-[#f4efe6] hover:bg-[#2b231c] transition-colors inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Link2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#d4943a]" />
                    <span className="sm:hidden">Link</span>
                    <span className="hidden sm:inline">Share Link</span>
                  </button>
                  {user.interfaceMode === 'advanced' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setCsvModalOpen(true)}
                        disabled={lists.length === 0}
                        className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg bg-[#1f1a16] border border-[#f4efe6]/14 text-[11px] sm:text-xs font-medium text-[#f4efe6] hover:bg-[#2b231c] transition-colors inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <Upload className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#d4943a]" />
                        <span className="sm:hidden">CSV</span>
                        <span className="hidden sm:inline">Import CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDuplicatesModalOpen(true)}
                        disabled={movies.length < 2}
                        className={`min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg border text-[11px] sm:text-xs font-medium transition-colors inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 ${
                          duplicateGroupCount > 0
                            ? 'bg-[#2a2117] border-[#d4943a]/50 text-[#f0c078] hover:bg-[#362a1d]'
                            : 'bg-[#1f1a16] border-[#f4efe6]/14 text-[#f4efe6] hover:bg-[#2b231c]'
                        }`}
                      >
                        <Copy className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#d4943a]" />
                        <span className="sm:hidden">Dupes</span>
                        <span className="hidden sm:inline">Duplicates</span>
                        {duplicateGroupCount > 0 ? ` (${duplicateGroupCount})` : ''}
                      </button>
                    </>
                  )}
                  <PWAInstallButton />
                </div>
              </div>

              {/* Search & Filter Row */}
              <div className="flex flex-col lg:flex-row lg:items-center gap-2 sm:gap-2.5">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#8f8576] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, director, platform, shelf…"
                    className="w-full min-h-[36px] sm:min-h-[40px] rounded-md sm:rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 pl-9 sm:pl-10 pr-3 text-xs sm:text-sm text-[#f4efe6] placeholder:text-[#786e60] focus:border-[#d4943a] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  {/* Ownership segmented control */}
                  <div className="inline-flex items-center p-0.5 sm:p-1 rounded-md sm:rounded-lg bg-[#1a1613] border border-[#f4efe6]/10">
                    {(
                      [
                        { id: 'all', label: 'All Shelves', shortLabel: 'All' },
                        { id: 'mine', label: 'My Lists', shortLabel: 'Mine' },
                        { id: 'shared', label: 'Shared', shortLabel: 'Shared' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setOwnershipFilter(opt.id);
                          setSelectedListId('all');
                        }}
                        className={`min-h-[28px] sm:min-h-[30px] px-2 sm:px-2.5 rounded text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                          ownershipFilter === opt.id
                            ? opt.id === 'shared'
                              ? 'bg-[#203636] text-[#9de0e0]'
                              : 'bg-[#2e241b] text-[#f4efe6]'
                            : 'text-[#a59b8b] hover:text-[#f4efe6]'
                        }`}
                      >
                        <span className="sm:hidden">{opt.shortLabel}</span>
                        <span className="hidden sm:inline">{opt.label}</span>
                      </button>
                    ))}
                  </div>

                  {/* Watch status filter */}
                  <select
                    aria-label="Filter by watch status"
                    value={watchFilter}
                    onChange={(e) => setWatchFilter(e.target.value as WatchFilter)}
                    className="min-h-[32px] sm:min-h-[36px] rounded-md sm:rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                  >
                    <option value="all">All Status</option>
                    <option value="unwatched">To Watch</option>
                    <option value="watched">Watched</option>
                  </select>

                  {/* Genre filter */}
                  <select
                    aria-label="Filter by genre"
                    value={genreFilter}
                    onChange={(e) => setGenreFilter(e.target.value)}
                    className="min-h-[32px] sm:min-h-[36px] rounded-md sm:rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#f4efe6] focus:border-[#d4943a] focus:outline-none max-w-[130px] sm:max-w-none"
                  >
                    <option value="all">All Genres</option>
                    <option value="__none__">No genre</option>
                    {libraryGenres.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>

                  {/* Sort selector */}
                  <select
                    aria-label="Sort movies"
                    value={sortBy}
                    onChange={(e) => handleSortChange(e.target.value as SortOption)}
                    className="min-h-[32px] sm:min-h-[36px] rounded-md sm:rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#f4efe6] focus:border-[#d4943a] focus:outline-none max-w-[138px] sm:max-w-none"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {/* Page size selector */}
                  <select
                    aria-label="Movies per page"
                    value={String(pageSize)}
                    onChange={(e) => {
                      const val = e.target.value;
                      handlePageSizeChange(val === 'all' ? 'all' : (Number(val) as PageSizeOption));
                    }}
                    className="min-h-[32px] sm:min-h-[36px] rounded-md sm:rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 px-2 sm:px-2.5 text-[11px] sm:text-xs font-mono text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                  >
                    {PAGE_SIZE_OPTIONS.map((opt) => (
                      <option key={String(opt)} value={String(opt)}>
                        {opt === 'all' ? 'All' : `${opt}/pg`}
                      </option>
                    ))}
                  </select>

                  {/* View All / Paginate toggle */}
                  <button
                    type="button"
                    onClick={() =>
                      handlePageSizeChange(pageSize === 'all' ? lastNumericPageSize : 'all')
                    }
                    className={`min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg border text-[11px] sm:text-xs font-medium whitespace-nowrap transition-colors ${
                      pageSize === 'all'
                        ? 'bg-[#2e241b] border-[#d4943a]/60 text-[#f0c078]'
                        : 'bg-[#1a1613] border-[#f4efe6]/12 text-[#d8cfc0] hover:bg-[#2a221c] hover:text-[#f4efe6]'
                    }`}
                  >
                    {pageSize === 'all' ? `Paginate (${lastNumericPageSize})` : 'View All'}
                  </button>

                  {/* Bulk select toggle */}
                  <button
                    type="button"
                    disabled={filteredMovies.length === 0 && !selectMode}
                    onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                    className={`min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg border text-[11px] sm:text-xs font-medium whitespace-nowrap inline-flex items-center gap-1 sm:gap-1.5 transition-colors disabled:opacity-50 ${
                      selectMode
                        ? 'bg-[#2e241b] border-[#d4943a]/70 text-[#f0c078]'
                        : 'bg-[#1a1613] border-[#f4efe6]/12 text-[#d8cfc0] hover:bg-[#2a221c] hover:text-[#f4efe6]'
                    }`}
                  >
                    <CheckSquare className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                    {selectMode ? 'Done' : 'Select'}
                  </button>

                  {/* View mode toggle */}
                  <div className="inline-flex items-center p-0.5 sm:p-1 rounded-md sm:rounded-lg bg-[#1a1613] border border-[#f4efe6]/10">
                    <button
                      type="button"
                      onClick={() => handleSetViewMode('shelf')}
                      aria-label="Shelf poster view"
                      title="Shelf view"
                      className={`min-h-[28px] px-2 sm:min-h-[30px] sm:px-2.5 inline-flex items-center gap-1.5 rounded text-[11px] sm:text-xs font-medium transition-colors ${
                        viewMode === 'shelf' ? 'bg-[#2e241b] text-[#f0c078]' : 'text-[#8f8576] hover:text-[#f4efe6]'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      <span className="hidden sm:inline">Shelf</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetViewMode('list')}
                      aria-label="Catalog list view"
                      title="List view"
                      className={`min-h-[28px] px-2 sm:min-h-[30px] sm:px-2.5 inline-flex items-center gap-1.5 rounded text-[11px] sm:text-xs font-medium transition-colors ${
                        viewMode === 'list' ? 'bg-[#2e241b] text-[#f0c078]' : 'text-[#8f8576] hover:text-[#f4efe6]'
                      }`}
                    >
                      <ListIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      <span className="hidden sm:inline">List</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Bulk Actions Bar */}
              {selectMode && (
                <div className="rounded-lg sm:rounded-xl bg-[#1f1a16] border border-[#d4943a]/40 px-3 py-2 sm:px-4 sm:py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] sm:text-xs">
                    <span className="font-mono tabular-nums font-semibold text-[#f0c078]">
                      {selectedMovieIds.size} selected
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setMultipleSelected(
                          filteredMovies.slice(0, 500).map((m) => m.id),
                          true
                        )
                      }
                      className="text-[#d8cfc0] hover:text-[#f4efe6] underline underline-offset-2 whitespace-nowrap"
                    >
                      Select filtered ({Math.min(filteredMovies.length, 500)})
                    </button>
                    {(() => {
                      const missingIds = filteredMovies
                        .filter((m) => !m.posterUrl.trim())
                        .slice(0, 500)
                        .map((m) => m.id);
                      if (missingIds.length === 0) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => setSelectedMovieIds(new Set(missingIds))}
                          className="text-[#f0c078] hover:text-[#f4efe6] underline underline-offset-2 whitespace-nowrap"
                        >
                          Select missing posters ({missingIds.length})
                        </button>
                      );
                    })()}
                    {selectedMovieIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedMovieIds(new Set())}
                        className="text-[#a59b8b] hover:text-[#f4efe6] underline underline-offset-2 whitespace-nowrap"
                      >
                        Clear
                      </button>
                    )}
                    {filteredMovies.length > 500 && (
                      <span className="text-[#8f8576]">(max 500 per action)</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <select
                      aria-label="Choose platform for selected movies"
                      value={bulkPlatformId}
                      disabled={bulkBusy || selectedMovieIds.size === 0}
                      onChange={(e) => setBulkPlatformId(e.target.value)}
                      className="min-h-[32px] sm:min-h-[36px] rounded-md sm:rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#f4efe6] focus:border-[#d4943a] focus:outline-none disabled:opacity-50"
                    >
                      <option value="">Platform…</option>
                      <option value="none">Unassigned</option>
                      {platforms.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.name} ({p.type})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={bulkBusy || selectedMovieIds.size === 0 || bulkPlatformId === ''}
                      onClick={() => void handleBulkPlatformChange()}
                      className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg bg-[#d4943a] text-[#14110f] text-[11px] sm:text-xs font-semibold hover:bg-[#e3a84f] disabled:opacity-50 whitespace-nowrap"
                    >
                      {bulkBusy ? 'Working…' : 'Set Platform'}
                    </button>
                    <select
                      aria-label="Choose genre for selected movies"
                      value={bulkGenre}
                      disabled={bulkBusy || selectedMovieIds.size === 0}
                      onChange={(e) => setBulkGenre(e.target.value)}
                      className="min-h-[32px] sm:min-h-[36px] rounded-md sm:rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#f4efe6] focus:border-[#d4943a] focus:outline-none disabled:opacity-50"
                    >
                      <option value="">Genre…</option>
                      <option value="__none__">Clear genre</option>
                      {availableGenres.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                      <option value="__custom__">Custom genre…</option>
                    </select>
                    {bulkGenre === '__custom__' && (
                      <input
                        type="text"
                        aria-label="Custom genre name"
                        value={bulkCustomGenre}
                        disabled={bulkBusy || selectedMovieIds.size === 0}
                        onChange={(e) => setBulkCustomGenre(e.target.value)}
                        placeholder="Type genre…"
                        className="min-h-[32px] sm:min-h-[36px] w-32 rounded-md sm:rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-2.5 text-[11px] sm:text-xs text-[#f4efe6] placeholder:text-[#786e60] focus:border-[#d4943a] focus:outline-none disabled:opacity-50"
                      />
                    )}
                    <button
                      type="button"
                      disabled={
                        bulkBusy ||
                        selectedMovieIds.size === 0 ||
                        bulkGenre === '' ||
                        (bulkGenre === '__custom__' && !bulkCustomGenre.trim())
                      }
                      onClick={() => void handleBulkGenreChange()}
                      className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg bg-[#d4943a] text-[#14110f] text-[11px] sm:text-xs font-semibold hover:bg-[#e3a84f] disabled:opacity-50 whitespace-nowrap"
                    >
                      {bulkBusy ? 'Working…' : 'Set Genre'}
                    </button>
                    {ownedLists.length > 0 && (
                      <>
                        <select
                          aria-label="Choose one of your lists to add selected movies"
                          value={bulkAddListId}
                          disabled={bulkBusy || selectedMovieIds.size === 0}
                          onChange={(e) => setBulkAddListId(e.target.value)}
                          className="min-h-[32px] sm:min-h-[36px] max-w-[140px] rounded-md sm:rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-2 sm:px-2.5 text-[11px] sm:text-xs text-[#f4efe6] focus:border-[#d4943a] focus:outline-none disabled:opacity-50"
                        >
                          <option value="">My List…</option>
                          {ownedLists.map((l) => (
                            <option key={l.id} value={String(l.id)}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={bulkBusy || selectedMovieIds.size === 0 || bulkAddListId === ''}
                          onClick={() => void handleBulkAddToList()}
                          className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg bg-[#1e3131] border border-[#5ea3a3]/50 text-[#9ee0e0] text-[11px] sm:text-xs font-semibold hover:bg-[#274040] disabled:opacity-50 whitespace-nowrap"
                        >
                          {bulkBusy ? 'Adding…' : 'Add to List'}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={bulkBusy || selectedMovieIds.size === 0}
                      onClick={() => void handleBulkPosterRetry()}
                      className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg bg-[#2b221a] border border-[#d4943a]/40 text-[#f0c078] text-[11px] sm:text-xs font-semibold hover:bg-[#3a2e23] disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <ImageIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                      {bulkBusy ? 'Scanning…' : 'Posters'}
                    </button>
                    <button
                      type="button"
                      disabled={bulkBusy || selectedMovieIds.size === 0}
                      onClick={() => setBulkDeleteConfirmOpen(true)}
                      className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-md sm:rounded-lg bg-[#a62d2d] text-white text-[11px] sm:text-xs font-semibold hover:bg-[#be3737] disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Trash2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                      Delete
                    </button>
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={exitSelectMode}
                      aria-label="Exit bulk selection mode"
                      className="min-h-[32px] min-w-[32px] sm:min-h-[36px] sm:min-w-[36px] rounded-md sm:rounded-lg bg-[#2a231d] text-[#d8cfc0] hover:bg-[#3a2f26] flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* Shelf Filter Chips (interactive jump buttons) */}
            {lists.length > 1 && (
              <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-3 px-3 sm:mx-0 sm:px-0">
                <button
                  type="button"
                  onClick={() => setSelectedListId('all')}
                  className={`min-h-[28px] sm:min-h-[32px] px-2.5 sm:px-3 rounded-md sm:rounded-lg text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                    selectedListId === 'all'
                      ? 'bg-[#2e241b] border-[#d4943a]/50 text-[#f4efe6]'
                      : 'bg-[#1a1613] border-[#f4efe6]/10 text-[#a59b8b] hover:text-[#f4efe6]'
                  }`}
                >
                  All ({lists.length})
                </button>
                {lists
                  .filter((l) =>
                    ownershipFilter === 'mine'
                      ? !l.isSharedWithMe
                      : ownershipFilter === 'shared'
                        ? l.isSharedWithMe
                        : true
                  )
                  .map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => setSelectedListId(l.id)}
                      className={`min-h-[28px] sm:min-h-[32px] px-2.5 sm:px-3 rounded-md sm:rounded-lg text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 border inline-flex items-center gap-1 transition-colors ${
                        selectedListId === l.id
                          ? l.isSharedWithMe
                            ? 'bg-[#203636] border-[#5ea3a3]/70 text-[#d8f4f4]'
                            : 'bg-[#2e241b] border-[#d4943a]/60 text-[#f4efe6]'
                          : l.isSharedWithMe
                            ? 'bg-[#162021] border-[#5ea3a3]/30 text-[#96caca] hover:text-[#e1f6f6]'
                            : 'bg-[#1a1613] border-[#f4efe6]/10 text-[#b8ae9e] hover:text-[#f4efe6]'
                      }`}
                    >
                      {l.isSharedWithMe && <Share2 className="w-3 h-3" />}
                      {l.name}
                    </button>
                  ))}
                {viewMode === 'shelf' && filteredLists.length > 1 && (() => {
                  const visibleIds = filteredLists.map((l) => l.id);
                  const allCollapsed = visibleIds.every((id) => collapsedShelfIds.has(id));
                  return (
                    <button
                      type="button"
                      onClick={() => setAllShelvesCollapsed(visibleIds, !allCollapsed)}
                      className="min-h-[28px] sm:min-h-[32px] px-2.5 sm:px-3 rounded-md sm:rounded-lg text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 border border-[#f4efe6]/12 bg-[#1a1613] text-[#d8cfc0] hover:text-[#f4efe6] hover:bg-[#26201a] inline-flex items-center gap-1 transition-colors ml-auto"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform duration-200 ${
                          allCollapsed ? '-rotate-90' : ''
                        }`}
                      />
                      {allCollapsed ? 'Expand all' : 'Collapse all'}
                    </button>
                  );
                })()}
              </div>
            )}

            {/* Loading / Empty / Rental Store Shelves */}
            {loadingData ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="aspect-[2/3] rounded bg-[#1f1a16] animate-pulse" />
                ))}
              </div>
            ) : lists.length === 0 ? (
              <div className="rounded-2xl border border-[#f4efe6]/10 bg-[#1a1613] p-10 text-center">
                <Film className="w-10 h-10 text-[#d4943a]/70 mx-auto" />
                <h2 className="mt-4 font-display text-2xl text-[#f4efe6]">Build your first movie shelf</h2>
                <p className="mt-2 text-sm text-[#a59b8b]">
                  Create a list in Lists &amp; Groups to start shelving movies you want to watch.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('lists')}
                  className="mt-5 min-h-[42px] px-5 rounded-lg bg-[#d4943a] text-[#14110f] text-sm font-semibold hover:bg-[#e3a84f]"
                >
                  Open Lists &amp; Groups
                </button>
              </div>
            ) : viewMode === 'shelf' ? (
              <div className="space-y-4 sm:space-y-12">
                {filteredLists.map((list) => {
                  const isCollapsed = collapsedShelfIds.has(list.id);
                  const shelfMovies = filteredMovies.filter((m) =>
                    (m.listIds && m.listIds.length > 0 ? m.listIds : [m.listId]).includes(list.id)
                  );
                  const totalShelfPages =
                    pageSize === 'all' ? 1 : Math.max(1, Math.ceil(shelfMovies.length / pageSize));
                  const currentShelfPage = Math.min(
                    Math.max(1, shelfPages[list.id] || 1),
                    totalShelfPages
                  );
                  const visibleShelfMovies =
                    pageSize === 'all'
                      ? shelfMovies
                      : shelfMovies.slice(
                          (currentShelfPage - 1) * pageSize,
                          currentShelfPage * pageSize
                        );
                  const rows = chunkArray(visibleShelfMovies, shelfCols);

                  return (
                    <section key={list.id} className={isCollapsed ? '' : 'space-y-3 sm:space-y-6'}>
                      {/* Video Store Aisle Plaque Header */}
                      <div
                        className={`flex items-center justify-between gap-2 pb-2 sm:pb-3 border-b ${
                          list.isSharedWithMe ? 'border-[#5ea3a3]/35' : 'border-[#d4943a]/28'
                        }`}
                      >
                        <button
                          type="button"
                          aria-expanded={!isCollapsed}
                          aria-controls={`shelf-content-${list.id}`}
                          onClick={() => toggleShelfCollapsed(list.id)}
                          className="group flex items-center sm:items-start gap-1.5 sm:gap-2 text-left min-w-0 flex-1 py-0.5"
                        >
                          <ChevronDown
                            className={`w-4 h-4 sm:w-5 sm:h-5 sm:mt-1.5 shrink-0 transition-transform duration-200 ${
                              isCollapsed
                                ? '-rotate-90 text-[#8f8576] group-hover:text-[#f4efe6]'
                                : list.isSharedWithMe
                                  ? 'text-[#7ec2c2]'
                                  : 'text-[#d4943a]'
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-x-2 sm:gap-x-3 gap-y-0.5 min-w-0">
                              <h2
                                className={`font-display text-lg sm:text-3xl tracking-wide leading-tight truncate group-hover:opacity-90 ${
                                  list.isSharedWithMe ? 'text-[#d8f3f3]' : 'text-[#f4efe6]'
                                }`}
                              >
                                {list.name}
                              </h2>
                              {list.isSharedWithMe && (
                                <span className="sm:hidden text-[10px] font-medium text-[#7ec2c2] shrink-0">
                                  Shared
                                </span>
                              )}
                              <span
                                className={`hidden sm:inline text-xs font-medium shrink-0 ${
                                  list.isSharedWithMe ? 'text-[#7ec2c2]' : 'text-[#e3a84f]'
                                }`}
                              >
                                {list.isSharedWithMe
                                  ? list.sharedReason
                                  : list.shareScope === 'private'
                                    ? 'My Private Shelf'
                                    : list.sharedReason}
                              </span>
                            </div>
                            {!isCollapsed && list.description && (
                              <p className="hidden sm:block mt-1 text-sm text-[#a59b8b]">
                                {list.description}
                              </p>
                            )}
                          </div>
                        </button>
                        <div className="flex items-center gap-2 sm:gap-3 text-[11px] sm:text-xs font-mono tabular-nums text-[#a59b8b] shrink-0">
                          {selectMode && !isCollapsed && visibleShelfMovies.length > 0 && (() => {
                            const visibleIds = visibleShelfMovies.map((m) => m.id);
                            const allSelected = visibleIds.every((id) => selectedMovieIds.has(id));
                            return (
                              <button
                                type="button"
                                onClick={() => setMultipleSelected(visibleIds, !allSelected)}
                                className="font-sans text-[#f0c078] hover:text-[#f4efe6] underline underline-offset-2 whitespace-nowrap"
                              >
                                <span className="sm:hidden">{allSelected ? 'Clear' : 'All'}</span>
                                <span className="hidden sm:inline">
                                  {allSelected ? 'Clear shelf' : 'Select shelf'}
                                </span>
                              </button>
                            );
                          })()}
                          <span className="sm:hidden whitespace-nowrap">
                            {isCollapsed
                              ? `${shelfMovies.length}`
                              : `${shelfMovies.length} · ${list.watchedCount}/${list.movieCount}`}
                          </span>
                          <span className="hidden sm:inline whitespace-nowrap">
                            {isCollapsed
                              ? `${shelfMovies.length} ${shelfMovies.length === 1 ? 'item' : 'items'} · hidden`
                              : `${
                                  pageSize !== 'all' && shelfMovies.length > visibleShelfMovies.length
                                    ? `${visibleShelfMovies.length} of ${shelfMovies.length}`
                                    : shelfMovies.length
                                } shown`}{' '}
                            · {list.watchedCount}/{list.movieCount} watched
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleShelfCollapsed(list.id)}
                            aria-label={isCollapsed ? `Expand ${list.name}` : `Collapse ${list.name}`}
                            className="hidden sm:inline-flex items-center font-sans min-h-[28px] px-2 rounded-md border border-[#f4efe6]/12 bg-[#1a1613] text-[11px] font-medium text-[#d8cfc0] hover:text-[#f4efe6] hover:bg-[#26201a] transition-colors whitespace-nowrap"
                          >
                            {isCollapsed ? 'Expand' : 'Collapse'}
                          </button>
                        </div>
                      </div>

                      {!isCollapsed && (
                        <div id={`shelf-content-${list.id}`}>
                          {shelfMovies.length === 0 ? (
                            <div>
                              <div className="py-10 text-center text-sm text-[#8f8576]">
                                {searchQuery || watchFilter !== 'all'
                                  ? 'No movies on this shelf match your current filter.'
                                  : 'This shelf is empty. Add your first movie case.'}
                              </div>
                              <div
                                className={`rental-shelf-plank ${
                                  list.isSharedWithMe ? 'rental-shelf-plank-shared' : ''
                                }`}
                                aria-hidden="true"
                              />
                            </div>
                          ) : (
                            <div className="space-y-10">
                              {rows.map((row, rowIndex) => (
                                <div key={`${list.id}-row-${rowIndex}`}>
                                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-5 gap-y-6 px-1 sm:px-2 pb-3 items-end">
                                    {row.map((movie) => (
                                      <MovieShelfCard
                                        key={movie.id}
                                        movie={movie}
                                        isSharedShelf={list.isSharedWithMe}
                                        selectMode={selectMode}
                                        selected={selectedMovieIds.has(movie.id)}
                                        canEdit={user.role === 'admin' || movie.addedBy === user.id}
                                        onToggleSelect={(m) => toggleMovieSelected(m.id)}
                                        onOpen={(m) => {
                                          setDetailContextListId(list.id);
                                          setDetailMovie(m);
                                        }}
                                        onToggleWatched={(m) => void handleToggleWatched(m, list.id)}
                                      />
                                    ))}
                                  </div>
                                  <div
                                    className={`rental-shelf-plank ${
                                      list.isSharedWithMe ? 'rental-shelf-plank-shared' : ''
                                    }`}
                                    aria-hidden="true"
                                  />
                                </div>
                              ))}
                              <PaginationBar
                                totalItems={shelfMovies.length}
                                currentPage={currentShelfPage}
                                pageSize={pageSize}
                                isSharedShelf={list.isSharedWithMe}
                                onPageChange={(page) =>
                                  setShelfPages((prev) => ({ ...prev, [list.id]: page }))
                                }
                                onViewAll={() => handlePageSizeChange('all')}
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            ) : (
              /* Compact Catalog List View */
              <div className="space-y-4">
                <div className="overflow-x-auto rounded-xl bg-[#1a1613] border border-[#f4efe6]/12">
                  <table className="w-full text-sm text-left">
                    <thead className="border-b border-[#f4efe6]/10 text-xs text-[#a59b8b]">
                      <tr>
                        {selectMode && (
                          <th className="py-3 px-4 font-medium w-12">
                            {(() => {
                              const pageIds = paginatedListViewMovies.map((m) => m.id);
                              const allChecked =
                                pageIds.length > 0 && pageIds.every((id) => selectedMovieIds.has(id));
                              return (
                                <button
                                  type="button"
                                  aria-label={allChecked ? 'Deselect visible movies' : 'Select visible movies'}
                                  onClick={() => setMultipleSelected(pageIds, !allChecked)}
                                  className={`w-6 h-6 rounded border flex items-center justify-center ${
                                    allChecked
                                      ? 'bg-[#d4943a] border-[#f0c078] text-[#14110f]'
                                      : 'border-[#f4efe6]/40 text-transparent'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                                </button>
                              );
                            })()}
                          </th>
                        )}
                        <th className="py-3 px-4 font-medium w-12">Seen</th>
                        <th className="py-3 px-4 font-medium">Title</th>
                        <th className="py-3 px-4 font-medium hidden sm:table-cell">Shelf</th>
                        <th className="py-3 px-4 font-medium hidden md:table-cell">Platform / Location</th>
                        <th className="py-3 px-4 font-medium text-right">Rating</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f4efe6]/8">
                      {paginatedListViewMovies.map((m) => {
                        const platLink = safeExternalUrl(m.platformUrl);
                        const memberIds = m.listIds && m.listIds.length > 0 ? m.listIds : [m.listId];
                        const isShared = memberIds.some(
                          (lid) => lists.find((l) => l.id === lid)?.isSharedWithMe
                        );
                        const shelfLabel =
                          m.listNames && m.listNames.length > 0
                            ? m.listNames.join(', ')
                            : m.listName;
                        const isSelected = selectedMovieIds.has(m.id);
                        const poster = safeExternalUrl(m.posterUrl);
                        return (
                          <tr
                            key={m.id}
                            onClick={() => {
                              if (selectMode) {
                                toggleMovieSelected(m.id);
                              } else {
                                setDetailContextListId(undefined);
                                setDetailMovie(m);
                              }
                            }}
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-[#2a2117]' : 'hover:bg-[#241e19]'
                            }`}
                          >
                            {selectMode && (
                              <td className="py-2.5 px-4">
                                <button
                                  type="button"
                                  aria-label={isSelected ? `Deselect ${m.title}` : `Select ${m.title}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleMovieSelected(m.id);
                                  }}
                                  className={`w-6 h-6 rounded border-2 flex items-center justify-center ${
                                    isSelected
                                      ? 'bg-[#d4943a] border-[#f0c078] text-[#14110f]'
                                      : 'border-[#f4efe6]/45 text-transparent'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                                </button>
                              </td>
                            )}
                            <td className="py-2.5 px-4">
                              <button
                                type="button"
                                aria-label={m.watched ? `Mark ${m.title} unwatched` : `Mark ${m.title} watched`}
                                title={
                                  m.watched
                                    ? 'Watched by you — click to mark unwatched'
                                    : isShared
                                      ? 'Mark as watched (choose who watched with you)'
                                      : 'Mark as watched'
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleWatched(m);
                                }}
                                className={`w-6 h-6 rounded border flex items-center justify-center transition-colors ${
                                  m.watched
                                    ? 'bg-[#d4943a] border-[#f0c078] text-[#14110f]'
                                    : 'border-[#f4efe6]/40 text-transparent hover:border-[#d4943a]'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              </button>
                            </td>
                            <td className="py-2 px-4">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-9 h-[52px] shrink-0 rounded overflow-hidden bg-[#241e19] border border-[#f4efe6]/10 flex items-center justify-center">
                                  {poster ? (
                                    <img
                                      src={poster}
                                      alt=""
                                      loading="lazy"
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <Film className="w-4 h-4 text-[#d4943a]/70" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#f4efe6] truncate">
                                    {m.title}
                                    {m.year && (
                                      <span className="ml-2 text-xs font-mono font-normal text-[#8f8576] tabular-nums">
                                        {m.year}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[#8f8576] truncate sm:hidden">
                                    {shelfLabel}
                                    {m.platformName ? ` · ${m.platformName}` : ''}
                                  </div>
                                  {m.director && (
                                    <div className="hidden sm:block text-[11px] text-[#8f8576] truncate">
                                      {m.director}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className={`py-2.5 px-4 hidden sm:table-cell text-xs ${isShared ? 'text-[#8ad0d0]' : 'text-[#b8ae9e]'}`}>
                              {shelfLabel}{isShared ? ' · Shared' : ''}
                            </td>
                            <td className="py-2.5 px-4 hidden md:table-cell text-xs text-[#d8cfc0]">
                              <div className="inline-flex items-center gap-1.5">
                                {m.platformType === 'physical' ? (
                                  <Disc3 className="w-3.5 h-3.5 text-[#c9b79c]" />
                                ) : (
                                  <Tv className="w-3.5 h-3.5 text-[#d4943a]" />
                                )}
                                <span>{m.platformName}</span>
                                {m.physicalLocation && (
                                  <span className="text-[#8f8576]">· {m.physicalLocation}</span>
                                )}
                                {platLink && (
                                  <a
                                    href={platLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    aria-label={`Stream ${m.title} on ${m.platformName}`}
                                    className="ml-1 inline-flex items-center gap-1 text-[#f0c078] hover:text-[#f4efe6] hover:underline font-medium whitespace-nowrap"
                                  >
                                    <Play className="w-3 h-3 fill-current" />
                                    Stream
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-[#f0c078]">
                              {m.avgRating !== null ? (
                                <span className="inline-flex items-center gap-1 justify-end">
                                  <Star className="w-3 h-3 fill-[#f0c078]" />
                                  {m.avgRating.toFixed(1)}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredMovies.length === 0 && (
                        <tr>
                          <td colSpan={selectMode ? 6 : 5} className="py-10 text-center text-sm text-[#8f8576]">
                            No movies match your current filters.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  totalItems={filteredMovies.length}
                  currentPage={listViewPage}
                  pageSize={pageSize}
                  onPageChange={(page) => setListViewPage(page)}
                  onViewAll={() => handlePageSizeChange('all')}
                />
              </div>
            )}
          </div>
        )}

        {activeTab === 'lists' && (
          <ListsAndGroupsPanel
            currentUser={user}
            lists={lists}
            groups={groups}
            users={users}
            onRefresh={() => loadLibrary(false)}
            onSelectShelf={(id) => {
              setSelectedListId(id);
              setOwnershipFilter('all');
              setActiveTab('shelves');
            }}
          />
        )}

        {activeTab === 'watched' && (
          <WatchedLogPanel
            movies={movies}
            lists={lists}
            platforms={platforms}
            onOpenMovie={(movie) => {
              setDetailContextListId(undefined);
              setDetailMovie(movie);
            }}
            onUnmarkWatched={(movie) => void handleToggleWatched(movie)}
            onUpdateWatchedDate={handleUpdateWatchedDate}
          />
        )}

        {activeTab === 'picks' && (
          <RecommendationsPanel
            currentUser={user}
            users={users}
            lists={lists}
            movies={movies}
            platforms={platforms}
            incoming={recommendations.incoming}
            sent={recommendations.sent}
            socialShareSettings={socialShareSettings}
            publicBaseUrl={publicBaseUrl}
            onRefresh={() => loadLibrary(false)}
            onOpenMovie={(movie) => {
              setDetailContextListId(undefined);
              setDetailMovie(movie);
            }}
            onOpenMovieById={(movieId, recId) => void handleOpenMovieById(movieId, recId)}
          />
        )}
      </main>

      {/* Quiet Desktop Footer with Account Controls & Build Number */}
      <footer className="hidden md:block max-w-[1440px] w-full mx-auto px-6 mt-16 pt-6 border-t border-[#f4efe6]/8">
        <div className="flex items-center justify-between gap-4 text-xs text-[#8f8576]">
          <div className="flex items-center gap-2">
            <span>Director</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">v{bootstrap.version}</span>
            <span aria-hidden="true">·</span>
            <span>Signed in as {user.name} ({user.role})</span>
            <span aria-hidden="true">·</span>
            <span className="capitalize">{user.interfaceMode || 'basic'} mode</span>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              className="inline-flex items-center gap-1.5 text-[#b8ae9e] hover:text-[#f4efe6] transition-colors"
            >
              <UserIcon className="w-3.5 h-3.5" />
              Profile
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-[#b8ae9e] hover:text-[#f4efe6] transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Tab Navigation (<= 15% sticky height, >= 44px touch targets) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[#f4efe6]/12 bg-[#14110f]/95 backdrop-blur-md pb-safe"
      >
        <div
          className={`grid ${
            (user.role === 'admin' && bootstrap.adminVpnAllowed) || user.interfaceMode === 'advanced'
              ? 'grid-cols-6'
              : 'grid-cols-5'
          } h-16 items-center`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('shelves')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
              activeTab === 'shelves' ? 'text-[#e3a84f]' : 'text-[#a59b8b]'
            }`}
          >
            <Film className="w-5 h-5" />
            <span>Shelves</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('lists')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
              activeTab === 'lists' ? 'text-[#e3a84f]' : 'text-[#a59b8b]'
            }`}
          >
            <Users className="w-5 h-5" />
            <span>Lists</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('watched')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
              activeTab === 'watched' ? 'text-[#e3a84f]' : 'text-[#a59b8b]'
            }`}
          >
            <History className="w-5 h-5" />
            <span>Watched</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('picks')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
              activeTab === 'picks' ? 'text-[#e3a84f]' : 'text-[#a59b8b]'
            }`}
          >
            <Sparkles className="w-5 h-5" />
            <span>Picks{pendingRecsCount > 0 ? ` (${pendingRecsCount})` : ''}</span>
          </button>
          {user.role === 'admin' && bootstrap.adminVpnAllowed ? (
            <a
              href="/admin"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                  e.preventDefault();
                  navigatePath('/admin');
                }
              }}
              className="min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[#a59b8b]"
            >
              <Shield className="w-5 h-5" />
              <span>Admin</span>
            </a>
          ) : user.interfaceMode === 'advanced' ? (
            <button
              type="button"
              onClick={() => openAddModal('barcode')}
              className="min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[#a59b8b]"
            >
              <ScanBarcode className="w-5 h-5" />
              <span>Scan</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setProfileModalOpen(true)}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
              profileModalOpen ? 'text-[#e3a84f]' : 'text-[#a59b8b]'
            }`}
          >
            <UserIcon className="w-5 h-5" />
            <span>Profile</span>
          </button>
        </div>
      </nav>

      {/* Modals */}
      <AddMovieModal
        open={addModalOpen}
        lists={lists}
        platforms={platforms}
        existingGenres={libraryGenres}
        defaultListId={selectedListId === 'all' ? lists[0]?.id : selectedListId}
        initialMode={addModalMode}
        interfaceMode={user.interfaceMode || 'basic'}
        editingMovie={editingMovie}
        onClose={() => {
          setAddModalOpen(false);
          setEditingMovie(null);
        }}
        onSaved={() => {
          void loadLibrary(false);
        }}
      />

      <MovieDetailModal
        movie={detailMovie}
        currentUser={user}
        users={users}
        lists={lists}
        socialShareSettings={socialShareSettings}
        publicBaseUrl={publicBaseUrl}
        onClose={() => {
          clearDeepLinkParamsFromUrl(['movieId', 's', 'recId', 'amp;s', 'amp;recId']);
          setDetailMovie(null);
          setDetailContextListId(undefined);
        }}
        onEdit={(m) => {
          clearDeepLinkParamsFromUrl(['movieId', 's', 'recId', 'amp;s', 'amp;recId']);
          setDetailMovie(null);
          setDetailContextListId(undefined);
          setEditingMovie(m);
          setAddModalMode('manual');
          setAddModalOpen(true);
        }}
        onToggleWatched={(m) => void handleToggleWatched(m, detailContextListId)}
        onListsChanged={(updatedMovie) => {
          setMovies((prev) =>
            prev.map((m) => (m.id === updatedMovie.id ? updatedMovie : m))
          );
          setDetailMovie((prev) =>
            prev && (prev.id === updatedMovie.id || prev.isSuggestedOnly) ? updatedMovie : prev
          );
          void loadLibrary(false);
        }}
        onDeleted={(deletedId) => {
          clearDeepLinkParamsFromUrl(['movieId', 's', 'recId', 'amp;s', 'amp;recId']);
          setMovies((prev) => prev.filter((m) => m.id !== deletedId));
          setSelectedMovieIds((prev) => {
            if (!prev.has(deletedId)) return prev;
            const next = new Set(prev);
            next.delete(deletedId);
            return next;
          });
          void loadLibrary(false);
        }}
        onReviewChanged={(movieId, avgRating, reviewCount) => {
          setMovies((prev) =>
            prev.map((m) => (m.id === movieId ? { ...m, avgRating, reviewCount } : m))
          );
          setDetailMovie((prev) =>
            prev && prev.id === movieId ? { ...prev, avgRating, reviewCount } : prev
          );
        }}
        onRecommendationSent={() => void loadLibrary(false)}
      />

      <MarkWatchedModal
        open={Boolean(markWatchedTarget)}
        movie={markWatchedTarget?.movie || null}
        currentUser={user}
        sharedUsers={markWatchedTarget?.sharedUsers || []}
        sharedShelfNames={markWatchedTarget?.sharedShelfNames || []}
        busy={markingWatched}
        onConfirm={(ids, dateIso) => void handleConfirmMarkWatched(ids, dateIso)}
        onCancel={() => {
          if (!markingWatched) setMarkWatchedTarget(null);
        }}
      />

      <CsvImportModal
        open={csvModalOpen}
        lists={lists}
        platforms={platforms}
        defaultListId={selectedListId === 'all' ? lists[0]?.id : selectedListId}
        onClose={() => setCsvModalOpen(false)}
        onImported={() => loadLibrary(false)}
      />

      <DuplicatesModal
        open={duplicatesModalOpen}
        movies={movies}
        lists={lists}
        currentUser={user}
        onClose={() => setDuplicatesModalOpen(false)}
        onEditMovie={(m) => {
          setDuplicatesModalOpen(false);
          setEditingMovie(m);
          setAddModalMode('manual');
          setAddModalOpen(true);
        }}
        onChanged={() => loadLibrary(false)}
      />

      <ProfileModal
        open={profileModalOpen}
        user={user}
        version={bootstrap.version}
        onClose={() => setProfileModalOpen(false)}
        onUserUpdated={(updatedUser) => {
          setUser(updatedUser);
          setUsers((prev) =>
            prev.map((u) => (u.id === updatedUser.id ? updatedUser : u))
          );
        }}
        onSignOut={handleLogout}
      />

      <ConfirmDialog
        open={bulkDeleteConfirmOpen}
        title={`Delete ${selectedMovieIds.size} ${selectedMovieIds.size === 1 ? 'movie' : 'movies'}?`}
        description="Selected movies and their ratings will be permanently removed from your shelves. Movies you do not have permission to delete will be skipped."
        confirmLabel={`Delete ${selectedMovieIds.size}`}
        busy={bulkBusy}
        onConfirm={() => void handleBulkDeleteConfirm()}
        onCancel={() => {
          if (!bulkBusy) setBulkDeleteConfirmOpen(false);
        }}
      />
    </div>
  );
}
