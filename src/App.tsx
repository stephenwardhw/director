import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Disc3,
  ExternalLink,
  Film,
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
  Tv,
  Upload,
  Users,
  WifiOff,
} from 'lucide-react';
import { AddMovieModal } from './components/AddMovieModal';
import { AdminPanel } from './components/AdminPanel';
import { AuthScreen } from './components/AuthScreen';
import { CsvImportModal } from './components/CsvImportModal';
import { DirectorIcon } from './components/DirectorIcon';
import { ListsAndGroupsPanel } from './components/ListsAndGroupsPanel';
import { MovieDetailModal } from './components/MovieDetailModal';
import { MovieShelfCard } from './components/MovieShelfCard';
import {
  PAGE_SIZE_OPTIONS,
  PaginationBar,
  type PageSizeOption,
} from './components/PaginationBar';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RecommendationsPanel } from './components/RecommendationsPanel';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { ApiError, apiRequest, safeExternalUrl, setSessionToken } from './lib/api';
import { loadOfflineSnapshot, saveOfflineSnapshot } from './lib/offlineCache';
import type {
  BootstrapInfo,
  Movie,
  MovieList,
  Platform,
  Recommendation,
  User,
  UserGroup,
} from './types';

type ActiveTab = 'shelves' | 'lists' | 'picks' | 'admin';
type OwnershipFilter = 'all' | 'mine' | 'shared';
type WatchFilter = 'all' | 'unwatched' | 'watched';

function chunkArray<T>(items: T[], size: number): T[][] {
  if (size <= 0) return [items];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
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

  const [activeTab, setActiveTab] = useState<ActiveTab>('shelves');
  const [lists, setLists] = useState<MovieList[]>([]);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [groups, setGroups] = useState<UserGroup[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [recommendations, setRecommendations] = useState<{
    incoming: Recommendation[];
    sent: Recommendation[];
  }>({ incoming: [], sent: [] });

  const [loadingData, setLoadingData] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [usingCachedData, setUsingCachedData] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [ownershipFilter, setOwnershipFilter] = useState<OwnershipFilter>('all');
  const [selectedListId, setSelectedListId] = useState<number | 'all'>('all');
  const [watchFilter, setWatchFilter] = useState<WatchFilter>('all');
  const [viewMode, setViewMode] = useState<'shelf' | 'list'>('shelf');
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
  const [editingMovie, setEditingMovie] = useState<Movie | null>(null);
  const [detailMovie, setDetailMovie] = useState<Movie | null>(null);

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
      const [listsRes, moviesRes, platformsRes, groupsRes, usersRes, recsRes] = await Promise.all([
        apiRequest<{ lists: MovieList[] }>('/api/lists'),
        apiRequest<{ movies: Movie[] }>('/api/movies'),
        apiRequest<{ platforms: Platform[] }>('/api/platforms'),
        apiRequest<{ groups: UserGroup[] }>('/api/groups'),
        apiRequest<{ users: User[] }>('/api/users'),
        apiRequest<{ incoming: Recommendation[]; sent: Recommendation[] }>('/api/recommendations'),
      ]);

      setLists(listsRes.lists);
      setMovies(moviesRes.movies);
      setPlatforms(platformsRes.platforms);
      setGroups(groupsRes.groups);
      setUsers(usersRes.users);
      setRecommendations(recsRes);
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
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void loadLibrary(false);
    }
  }, [user, loadLibrary]);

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
  };

  const handleToggleWatched = async (movie: Movie) => {
    const nextWatched = !movie.watched;
    setMovies((prev) =>
      prev.map((m) => (m.id === movie.id ? { ...m, watched: nextWatched } : m))
    );
    if (detailMovie?.id === movie.id) {
      setDetailMovie((prev) => (prev ? { ...prev, watched: nextWatched } : null));
    }
    try {
      const res = await apiRequest<{ movie: Movie }>(`/api/movies/${movie.id}`, {
        method: 'PUT',
        body: JSON.stringify({ watched: nextWatched }),
      });
      setMovies((prev) => prev.map((m) => (m.id === movie.id ? res.movie : m)));
      if (detailMovie?.id === movie.id) setDetailMovie(res.movie);
      setLists((prev) =>
        prev.map((l) =>
          l.id === movie.listId
            ? {
                ...l,
                watchedCount: Math.max(0, l.watchedCount + (nextWatched ? 1 : -1)),
              }
            : l
        )
      );
    } catch {
      // Revert if request fails
      setMovies((prev) =>
        prev.map((m) => (m.id === movie.id ? { ...m, watched: movie.watched } : m))
      );
      if (detailMovie?.id === movie.id) {
        setDetailMovie((prev) => (prev ? { ...prev, watched: movie.watched } : null));
      }
      setDataNotice('Could not update watched status while offline.');
    }
  };

  const openAddModal = (mode: 'manual' | 'link' | 'barcode') => {
    setEditingMovie(null);
    setAddModalMode(mode);
    setAddModalOpen(true);
  };

  const pendingRecsCount = recommendations.incoming.filter((r) => r.status === 'pending').length;

  const filteredLists = useMemo(() => {
    return lists.filter((l) => {
      if (ownershipFilter === 'mine' && l.isSharedWithMe) return false;
      if (ownershipFilter === 'shared' && !l.isSharedWithMe) return false;
      if (selectedListId !== 'all' && l.id !== selectedListId) return false;
      return true;
    });
  }, [lists, ownershipFilter, selectedListId]);

  const filteredMovies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return movies.filter((m) => {
      if (selectedListId !== 'all' && m.listId !== selectedListId) return false;
      if (watchFilter === 'watched' && !m.watched) return false;
      if (watchFilter === 'unwatched' && m.watched) return false;
      if (q) {
        const hay = `${m.title} ${m.director} ${m.genre} ${m.platformName} ${m.physicalLocation} ${m.year || ''} ${m.barcode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [movies, selectedListId, watchFilter, searchQuery]);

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
  }, [searchQuery, watchFilter, ownershipFilter, selectedListId]);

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

  return (
    <div className="min-h-dvh flex flex-col pb-20 md:pb-10">
      {/* Top Bar Contract: 3 zones — [Brand] — [Nav Links] — [1 Primary Action] */}
      <header className="sticky top-0 z-30 h-16 border-b border-[#f4efe6]/10 bg-[#14110f]/95 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand icon + single-line wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('shelves')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-offset-4"
          >
            <DirectorIcon className="w-8 h-8 shrink-0" />
            <span className="font-display text-xl sm:text-2xl tracking-wider uppercase text-[#f4efe6]">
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
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors ${
                  activeTab === 'admin'
                    ? 'border-[#d4943a] text-[#f4efe6]'
                    : 'border-transparent text-[#b8ae9e] hover:text-[#f4efe6]'
                }`}
              >
                Admin
              </button>
            )}
          </nav>

          {/* Zone 3: Single primary action */}
          <button
            type="button"
            onClick={() => openAddModal('manual')}
            disabled={lists.length === 0}
            className="min-h-[40px] px-4 rounded-lg bg-[#d4943a] text-[#14110f] text-xs sm:text-sm font-semibold hover:bg-[#e3a84f] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            Add Movie
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-6 sm:pt-8">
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
          <div className="space-y-8">
            {/* Workspace Toolbar */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-3xl sm:text-4xl tracking-wide text-[#f4efe6]">
                    Movie Shelves
                  </h1>
                  <p className="mt-1 text-sm text-[#a59b8b] font-mono tabular-nums">
                    {movies.length} {movies.length === 1 ? 'title' : 'titles'} · {lists.length}{' '}
                    {lists.length === 1 ? 'shelf' : 'shelves'} ·{' '}
                    {movies.filter((m) => m.watched).length} watched
                  </p>
                </div>

                {/* Secondary quick actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadLibrary(true)}
                    disabled={refreshing}
                    title="Refresh to see updates from other users"
                    className="min-h-[40px] px-3 rounded-lg bg-[#1f1a16] border border-[#f4efe6]/14 text-xs font-medium text-[#f4efe6] hover:bg-[#2b231c] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => openAddModal('barcode')}
                    disabled={lists.length === 0}
                    className="min-h-[40px] px-3 rounded-lg bg-[#1f1a16] border border-[#f4efe6]/14 text-xs font-medium text-[#f4efe6] hover:bg-[#2b231c] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <ScanBarcode className="w-3.5 h-3.5 text-[#d4943a]" />
                    Scan Box
                  </button>
                  <button
                    type="button"
                    onClick={() => openAddModal('link')}
                    disabled={lists.length === 0}
                    className="min-h-[40px] px-3 rounded-lg bg-[#1f1a16] border border-[#f4efe6]/14 text-xs font-medium text-[#f4efe6] hover:bg-[#2b231c] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Link2 className="w-3.5 h-3.5 text-[#d4943a]" />
                    Share Link
                  </button>
                  <button
                    type="button"
                    onClick={() => setCsvModalOpen(true)}
                    disabled={lists.length === 0}
                    className="min-h-[40px] px-3 rounded-lg bg-[#1f1a16] border border-[#f4efe6]/14 text-xs font-medium text-[#f4efe6] hover:bg-[#2b231c] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#d4943a]" />
                    Import CSV
                  </button>
                  <PWAInstallButton />
                </div>
              </div>

              {/* Search & Filter Row */}
              <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-[#8f8576] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, director, platform, or shelf location…"
                    className="w-full min-h-[42px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 pl-10 pr-3 text-sm text-[#f4efe6] placeholder:text-[#786e60] focus:border-[#d4943a] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Ownership segmented control */}
                  <div className="inline-flex items-center p-1 rounded-lg bg-[#1a1613] border border-[#f4efe6]/10">
                    {(
                      [
                        { id: 'all', label: 'All Shelves' },
                        { id: 'mine', label: 'My Lists' },
                        { id: 'shared', label: 'Shared' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setOwnershipFilter(opt.id);
                          setSelectedListId('all');
                        }}
                        className={`min-h-[32px] px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          ownershipFilter === opt.id
                            ? opt.id === 'shared'
                              ? 'bg-[#203636] text-[#9de0e0]'
                              : 'bg-[#2e241b] text-[#f4efe6]'
                            : 'text-[#a59b8b] hover:text-[#f4efe6]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Watch status filter */}
                  <select
                    aria-label="Filter by watch status"
                    value={watchFilter}
                    onChange={(e) => setWatchFilter(e.target.value as WatchFilter)}
                    className="min-h-[40px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 px-3 text-xs text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                  >
                    <option value="all">All Status</option>
                    <option value="unwatched">To Watch</option>
                    <option value="watched">Watched</option>
                  </select>

                  {/* Page size selector */}
                  <select
                    aria-label="Movies per page"
                    value={String(pageSize)}
                    onChange={(e) => {
                      const val = e.target.value;
                      handlePageSizeChange(val === 'all' ? 'all' : (Number(val) as PageSizeOption));
                    }}
                    className="min-h-[40px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 px-3 text-xs font-mono text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                  >
                    {PAGE_SIZE_OPTIONS.map((opt) => (
                      <option key={String(opt)} value={String(opt)}>
                        {opt === 'all' ? 'All movies' : `${opt} / page`}
                      </option>
                    ))}
                  </select>

                  {/* View All / Paginate toggle */}
                  <button
                    type="button"
                    onClick={() =>
                      handlePageSizeChange(pageSize === 'all' ? lastNumericPageSize : 'all')
                    }
                    className={`min-h-[40px] px-3 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                      pageSize === 'all'
                        ? 'bg-[#2e241b] border-[#d4943a]/60 text-[#f0c078]'
                        : 'bg-[#1a1613] border-[#f4efe6]/12 text-[#d8cfc0] hover:bg-[#2a221c] hover:text-[#f4efe6]'
                    }`}
                  >
                    {pageSize === 'all' ? `Paginate (${lastNumericPageSize})` : 'View All'}
                  </button>

                  {/* View mode toggle */}
                  <div className="inline-flex items-center p-1 rounded-lg bg-[#1a1613] border border-[#f4efe6]/10">
                    <button
                      type="button"
                      onClick={() => setViewMode('shelf')}
                      aria-label="Shelf poster view"
                      className={`min-h-[32px] min-w-[34px] flex items-center justify-center rounded-md transition-colors ${
                        viewMode === 'shelf' ? 'bg-[#2e241b] text-[#f0c078]' : 'text-[#8f8576] hover:text-[#f4efe6]'
                      }`}
                    >
                      <LayoutGrid className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('list')}
                      aria-label="Catalog list view"
                      className={`min-h-[32px] min-w-[34px] flex items-center justify-center rounded-md transition-colors ${
                        viewMode === 'list' ? 'bg-[#2e241b] text-[#f0c078]' : 'text-[#8f8576] hover:text-[#f4efe6]'
                      }`}
                    >
                      <ListIcon className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Shelf Filter Chips (interactive jump buttons) */}
            {lists.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedListId('all')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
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
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border inline-flex items-center gap-1.5 transition-colors ${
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
              <div className="space-y-14">
                {filteredLists.map((list) => {
                  const shelfMovies = filteredMovies.filter((m) => m.listId === list.id);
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
                    <section key={list.id} className="space-y-6">
                      {/* Video Store Aisle Plaque Header */}
                      <div
                        className={`flex flex-wrap items-center justify-between gap-3 pb-3 border-b ${
                          list.isSharedWithMe ? 'border-[#5ea3a3]/35' : 'border-[#d4943a]/28'
                        }`}
                      >
                        <div>
                          <div className="flex flex-wrap items-baseline gap-3">
                            <h2
                              className={`font-display text-2xl sm:text-3xl tracking-wide ${
                                list.isSharedWithMe ? 'text-[#d8f3f3]' : 'text-[#f4efe6]'
                              }`}
                            >
                              {list.name}
                            </h2>
                            <span
                              className={`text-xs font-medium ${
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
                          {list.description && (
                            <p className="mt-1 text-sm text-[#a59b8b]">{list.description}</p>
                          )}
                        </div>
                        <div className="text-xs font-mono tabular-nums text-[#a59b8b]">
                          {pageSize !== 'all' && shelfMovies.length > visibleShelfMovies.length
                            ? `${visibleShelfMovies.length} of ${shelfMovies.length}`
                            : shelfMovies.length}{' '}
                          shown · {list.watchedCount}/{list.movieCount} watched
                        </div>
                      </div>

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
                                    onOpen={(m) => setDetailMovie(m)}
                                    onToggleWatched={(m) => void handleToggleWatched(m)}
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
                        const isShared = lists.find((l) => l.id === m.listId)?.isSharedWithMe;
                        return (
                          <tr
                            key={m.id}
                            onClick={() => setDetailMovie(m)}
                            className="hover:bg-[#241e19] cursor-pointer transition-colors"
                          >
                            <td className="py-2.5 px-4">
                              <button
                                type="button"
                                aria-label={m.watched ? `Mark ${m.title} unwatched` : `Mark ${m.title} watched`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleWatched(m);
                                }}
                                className={`w-6 h-6 rounded border flex items-center justify-center ${
                                  m.watched
                                    ? 'bg-[#d4943a] border-[#f0c078] text-[#14110f]'
                                    : 'border-[#f4efe6]/40 text-transparent'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              </button>
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-[#f4efe6]">
                                {m.title}
                                {m.year && (
                                  <span className="ml-2 text-xs font-mono font-normal text-[#8f8576] tabular-nums">
                                    {m.year}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className={`py-2.5 px-4 hidden sm:table-cell text-xs ${isShared ? 'text-[#8ad0d0]' : 'text-[#b8ae9e]'}`}>
                              {m.listName}{isShared ? ' · Shared' : ''}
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
                          <td colSpan={5} className="py-10 text-center text-sm text-[#8f8576]">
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

        {activeTab === 'picks' && (
          <RecommendationsPanel
            currentUser={user}
            users={users}
            lists={lists}
            movies={movies}
            platforms={platforms}
            incoming={recommendations.incoming}
            sent={recommendations.sent}
            onRefresh={() => loadLibrary(false)}
          />
        )}

        {activeTab === 'admin' && (
          <AdminPanel
            currentUser={user}
            onDataChanged={() => loadLibrary(false)}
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
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 text-[#b8ae9e] hover:text-[#f4efe6] transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </footer>

      {/* Mobile Bottom Tab Navigation (<= 15% sticky height, >= 44px touch targets) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[#f4efe6]/12 bg-[#14110f]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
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
            onClick={() => setActiveTab('picks')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
              activeTab === 'picks' ? 'text-[#e3a84f]' : 'text-[#a59b8b]'
            }`}
          >
            <Sparkles className="w-5 h-5" />
            <span>Picks{pendingRecsCount > 0 ? ` (${pendingRecsCount})` : ''}</span>
          </button>
          {user.role === 'admin' && bootstrap.adminVpnAllowed ? (
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
                activeTab === 'admin' ? 'text-[#e3a84f]' : 'text-[#a59b8b]'
              }`}
            >
              <Shield className="w-5 h-5" />
              <span>Admin</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openAddModal('barcode')}
              className="min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[#a59b8b]"
            >
              <ScanBarcode className="w-5 h-5" />
              <span>Scan</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[#a59b8b]"
          >
            <LogOut className="w-5 h-5" />
            <span>Sign Out</span>
          </button>
        </div>
      </nav>

      {/* Modals */}
      <AddMovieModal
        open={addModalOpen}
        lists={lists}
        platforms={platforms}
        defaultListId={selectedListId === 'all' ? lists[0]?.id : selectedListId}
        initialMode={addModalMode}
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
        onClose={() => setDetailMovie(null)}
        onEdit={(m) => {
          setDetailMovie(null);
          setEditingMovie(m);
          setAddModalMode('manual');
          setAddModalOpen(true);
        }}
        onToggleWatched={(m) => void handleToggleWatched(m)}
        onDeleted={(deletedId) => {
          setMovies((prev) => prev.filter((m) => m.id !== deletedId));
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

      <CsvImportModal
        open={csvModalOpen}
        lists={lists}
        platforms={platforms}
        defaultListId={selectedListId === 'all' ? lists[0]?.id : selectedListId}
        onClose={() => setCsvModalOpen(false)}
        onImported={() => loadLibrary(false)}
      />
    </div>
  );
}
