import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Film,
  List as ListIcon,
  RotateCcw,
  Search,
  Star,
  X,
} from 'lucide-react';
import { safeExternalUrl } from '../lib/api';
import { collectUniqueGenres, parseGenres } from '../lib/genres';
import type { Movie, MovieList, Platform } from '../types';
import {
  PAGE_SIZE_OPTIONS,
  PaginationBar,
  type PageSizeOption,
} from './PaginationBar';

type DateRangeFilter = 'all' | '7d' | '30d' | '90d' | 'year' | 'no-date';
type WatchedSortOption = 'watched-desc' | 'watched-asc' | 'title-asc' | 'year-desc' | 'rating-desc';
type WatchedViewMode = 'list' | 'calendar';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function toLocalDayKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseDayKey(key: string): Date | null {
  const parts = key.split('-').map((p) => Number(p));
  if (parts.length !== 3 || !parts.every((n) => Number.isFinite(n))) return null;
  const dt = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function formatDayHeading(dayKey: string): string {
  const dt = parseDayKey(dayKey);
  if (!dt) return dayKey;
  return dt.toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

interface WatchedLogPanelProps {
  movies: Movie[];
  lists: MovieList[];
  platforms: Platform[];
  onOpenMovie: (movie: Movie) => void;
  onUnmarkWatched: (movie: Movie) => void;
  onUpdateWatchedDate: (movie: Movie, newDateIso: string) => Promise<void>;
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dateInputToIso(value: string): string | null {
  const parts = value.split('-').map((p) => Number(p));
  if (parts.length !== 3 || !parts.every((n) => Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
}

function formatWatchedDate(iso: string | null): string {
  if (!iso) return 'Date not recorded';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Date not recorded';
  return dt.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export const WatchedLogPanel: React.FC<WatchedLogPanelProps> = ({
  movies,
  lists,
  platforms,
  onOpenMovie,
  onUnmarkWatched,
  onUpdateWatchedDate,
}) => {
  const [search, setSearch] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [listFilter, setListFilter] = useState<number | 'all'>('all');
  const [genreFilter, setGenreFilter] = useState<string>('all');
  const [platformFilter, setPlatformFilter] = useState<number | 'all'>('all');
  const [sortBy, setSortBy] = useState<WatchedSortOption>('watched-desc');
  const [pageSize, setPageSize] = useState<PageSizeOption>(() => {
    try {
      const saved = window.localStorage.getItem('director.watchedPageSize');
      if (saved === 'all') return 'all';
      const parsed = Number(saved);
      if (PAGE_SIZE_OPTIONS.includes(parsed as PageSizeOption)) {
        return parsed as PageSizeOption;
      }
    } catch {
      // Ignore storage errors
    }
    return 25;
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [viewMode, setViewMode] = useState<WatchedViewMode>(() => {
    try {
      const saved = window.localStorage.getItem('director.watchedViewMode');
      if (saved === 'list' || saved === 'calendar') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'list';
  });
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [showUndated, setShowUndated] = useState(false);
  const [editingDateId, setEditingDateId] = useState<number | null>(null);
  const [savingDateId, setSavingDateId] = useState<number | null>(null);
  const selectedDayPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem('director.watchedPageSize', String(pageSize));
    } catch {
      // Ignore storage errors
    }
  }, [pageSize]);

  useEffect(() => {
    try {
      window.localStorage.setItem('director.watchedViewMode', viewMode);
    } catch {
      // Ignore storage errors
    }
  }, [viewMode]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, dateRange, listFilter, genreFilter, platformFilter, sortBy, pageSize]);

  const watchedMovies = useMemo(() => movies.filter((m) => m.watched), [movies]);

  const availableGenres = useMemo(
    () => collectUniqueGenres(watchedMovies.map((m) => m.genre)),
    [watchedMovies]
  );

  const stats = useMemo(() => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    let thisMonth = 0;
    let totalMinutes = 0;
    for (const m of watchedMovies) {
      if (m.runtimeMinutes && m.runtimeMinutes > 0) {
        totalMinutes += m.runtimeMinutes;
      }
      if (m.watchedAt) {
        const ts = new Date(m.watchedAt).getTime();
        if (!Number.isNaN(ts) && ts >= startOfMonth) {
          thisMonth += 1;
        }
      }
    }
    return {
      total: watchedMovies.length,
      thisMonth,
      totalHours: Math.round((totalMinutes / 60) * 10) / 10,
    };
  }, [watchedMovies]);

  const filteredMovies = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const currentYear = new Date().getFullYear();

    const list = watchedMovies.filter((m) => {
      if (listFilter !== 'all') {
        const memberIds = m.listIds && m.listIds.length > 0 ? m.listIds : [m.listId];
        if (!memberIds.includes(listFilter)) return false;
      }
      if (platformFilter !== 'all' && m.platformId !== platformFilter) {
        return false;
      }
      if (genreFilter !== 'all') {
        const movieGenres = parseGenres(m.genre).map((g) => g.toLowerCase());
        if (!movieGenres.includes(genreFilter.toLowerCase())) return false;
      }
      if (dateRange !== 'all') {
        if (dateRange === 'no-date') {
          if (m.watchedAt) return false;
        } else {
          if (!m.watchedAt) return false;
          const ts = new Date(m.watchedAt).getTime();
          if (Number.isNaN(ts)) return false;
          if (dateRange === '7d' && now - ts > 7 * 86400000) return false;
          if (dateRange === '30d' && now - ts > 30 * 86400000) return false;
          if (dateRange === '90d' && now - ts > 90 * 86400000) return false;
          if (dateRange === 'year' && new Date(m.watchedAt).getFullYear() !== currentYear) return false;
        }
      }
      if (q) {
        const shelfText = (m.listNames && m.listNames.length > 0 ? m.listNames : [m.listName]).join(' ');
        const haystack = `${m.title} ${m.year || ''} ${m.director} ${m.genre} ${m.platformName} ${shelfText}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'title-asc') return a.title.localeCompare(b.title);
      if (sortBy === 'year-desc') return (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title);
      if (sortBy === 'rating-desc') {
        const ar = a.userReview?.rating ?? a.avgRating ?? -1;
        const br = b.userReview?.rating ?? b.avgRating ?? -1;
        return br - ar || a.title.localeCompare(b.title);
      }
      const ta = a.watchedAt ? new Date(a.watchedAt).getTime() : 0;
      const tb = b.watchedAt ? new Date(b.watchedAt).getTime() : 0;
      if (sortBy === 'watched-asc') {
        if (!ta && !tb) return a.title.localeCompare(b.title);
        if (!ta) return 1;
        if (!tb) return -1;
        return ta - tb;
      }
      // watched-desc
      if (!ta && !tb) return a.title.localeCompare(b.title);
      if (!ta) return 1;
      if (!tb) return -1;
      return tb - ta;
    });

    return sorted;
  }, [watchedMovies, search, dateRange, listFilter, genreFilter, platformFilter, sortBy]);

  const totalPages =
    pageSize === 'all' ? 1 : Math.max(1, Math.ceil(filteredMovies.length / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedMovies = useMemo(() => {
    if (pageSize === 'all') return filteredMovies;
    const start = (safePage - 1) * pageSize;
    return filteredMovies.slice(start, start + pageSize);
  }, [filteredMovies, pageSize, safePage]);

  const hasFilters =
    Boolean(search.trim()) ||
    dateRange !== 'all' ||
    listFilter !== 'all' ||
    genreFilter !== 'all' ||
    platformFilter !== 'all';

  const clearFilters = () => {
    setSearch('');
    setDateRange('all');
    setListFilter('all');
    setGenreFilter('all');
    setPlatformFilter('all');
  };

  const todayKey = toDateInputValue(new Date().toISOString());
  const todayMax = todayKey;

  const { moviesByDay, undatedMovies, latestDatedMonth } = useMemo(() => {
    const map = new Map<string, Movie[]>();
    const undated: Movie[] = [];
    let latestTs = 0;
    let latestMonth: { year: number; month: number } | null = null;

    for (const m of filteredMovies) {
      const key = toDateInputValue(m.watchedAt);
      if (!key) {
        undated.push(m);
        continue;
      }
      const existing = map.get(key);
      if (existing) existing.push(m);
      else map.set(key, [m]);

      const dt = new Date(m.watchedAt!);
      const ts = dt.getTime();
      if (!Number.isNaN(ts) && ts > latestTs) {
        latestTs = ts;
        latestMonth = { year: dt.getFullYear(), month: dt.getMonth() };
      }
    }

    map.forEach((dayList) => {
      dayList.sort((a, b) => a.title.localeCompare(b.title));
    });

    return { moviesByDay: map, undatedMovies: undated, latestDatedMonth: latestMonth };
  }, [filteredMovies]);

  const calendarCells = useMemo(() => {
    const { year, month } = calendarMonth;
    const firstOfMonth = new Date(year, month, 1);
    const startWeekday = firstOfMonth.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();

    const cells: Array<{
      dayKey: string;
      dayNumber: number;
      inCurrentMonth: boolean;
      movies: Movie[];
    }> = [];

    for (let i = startWeekday - 1; i >= 0; i -= 1) {
      const dayNum = prevMonthDays - i;
      const dt = new Date(year, month - 1, dayNum);
      const key = toLocalDayKey(dt.getFullYear(), dt.getMonth(), dt.getDate());
      cells.push({
        dayKey: key,
        dayNumber: dayNum,
        inCurrentMonth: false,
        movies: moviesByDay.get(key) || [],
      });
    }

    for (let d = 1; d <= daysInMonth; d += 1) {
      const key = toLocalDayKey(year, month, d);
      cells.push({
        dayKey: key,
        dayNumber: d,
        inCurrentMonth: true,
        movies: moviesByDay.get(key) || [],
      });
    }

    const remainder = cells.length % 7;
    if (remainder !== 0) {
      const trailing = 7 - remainder;
      for (let d = 1; d <= trailing; d += 1) {
        const dt = new Date(year, month + 1, d);
        const key = toLocalDayKey(dt.getFullYear(), dt.getMonth(), dt.getDate());
        cells.push({
          dayKey: key,
          dayNumber: d,
          inCurrentMonth: false,
          movies: moviesByDay.get(key) || [],
        });
      }
    }

    return cells;
  }, [calendarMonth, moviesByDay]);

  const monthWatchedCount = useMemo(() => {
    const prefix = `${calendarMonth.year}-${String(calendarMonth.month + 1).padStart(2, '0')}-`;
    let total = 0;
    moviesByDay.forEach((list, key) => {
      if (key.startsWith(prefix)) total += list.length;
    });
    return total;
  }, [calendarMonth, moviesByDay]);

  const monthLabel = useMemo(() => {
    return new Date(calendarMonth.year, calendarMonth.month, 1).toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });
  }, [calendarMonth]);

  const shiftMonth = (delta: number) => {
    setCalendarMonth((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
    setSelectedDayKey(null);
  };

  const jumpToMonth = (year: number, month: number, dayKey?: string) => {
    setCalendarMonth({ year, month });
    setSelectedDayKey(dayKey ?? null);
  };

  const handleSelectDay = (dayKey: string, inCurrentMonth: boolean) => {
    setSelectedDayKey(dayKey);
    if (!inCurrentMonth) {
      const dt = parseDayKey(dayKey);
      if (dt) setCalendarMonth({ year: dt.getFullYear(), month: dt.getMonth() });
    }
    window.requestAnimationFrame(() => {
      const el = selectedDayPanelRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.top > window.innerHeight - 100 || rect.bottom < 0) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  };

  const selectedDayMovies = selectedDayKey ? moviesByDay.get(selectedDayKey) || [] : [];

  const monthInputValue = `${calendarMonth.year}-${String(calendarMonth.month + 1).padStart(2, '0')}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl md:text-4xl tracking-wide text-[#f4efe6] leading-tight">
            Watched Log
          </h1>
          <p className="text-sm text-[#b8ae9e]">
            Your personal viewing history — every movie you&apos;ve marked watched and when you watched it.
          </p>
        </div>

        <div className="flex items-center gap-6 text-sm shrink-0">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#8f8576]">Watched</div>
            <div className="font-mono text-xl font-semibold text-[#f4efe6] tabular-nums">
              {stats.total}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#8f8576]">This Month</div>
            <div className="font-mono text-xl font-semibold text-[#f0c078] tabular-nums">
              {stats.thisMonth}
            </div>
          </div>
          {stats.totalHours > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[#8f8576]">Runtime</div>
              <div className="font-mono text-xl font-semibold text-[#f4efe6] tabular-nums">
                {stats.totalHours}h
              </div>
            </div>
          )}
        </div>
      </div>

      {/* View mode & Search / filters */}
      <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/10 p-3.5 space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#8f8576] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search watched movies by title, director, genre, shelf, or platform…"
              aria-label="Search watched movies"
              className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 pl-10 pr-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Watched view mode"
            className="inline-flex items-center self-start sm:self-auto rounded-lg bg-[#14110f] border border-[#f4efe6]/14 p-1 shrink-0"
          >
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-pressed={viewMode === 'list'}
              className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'list'
                  ? 'bg-[#2e241b] text-[#f0c078]'
                  : 'text-[#8f8576] hover:text-[#f4efe6]'
              }`}
            >
              <ListIcon className="w-3.5 h-3.5" />
              List
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              aria-pressed={viewMode === 'calendar'}
              className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'calendar'
                  ? 'bg-[#2e241b] text-[#f0c078]'
                  : 'text-[#8f8576] hover:text-[#f4efe6]'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              Calendar
            </button>
          </div>
        </div>

        <div
          className={`grid grid-cols-2 sm:grid-cols-3 gap-2 ${
            viewMode === 'calendar' ? 'lg:grid-cols-4' : 'lg:grid-cols-6'
          }`}
        >
          <select
            aria-label="Filter by date watched"
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value as DateRangeFilter)}
            className="min-h-[38px] rounded-lg bg-[#14110f] border border-[#f4efe6]/12 px-2.5 text-xs text-[#f4efe6]"
          >
            <option value="all">All dates</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
            <option value="year">This year</option>
            <option value="no-date">Date not recorded</option>
          </select>

          <select
            aria-label="Filter by shelf"
            value={listFilter}
            onChange={(e) =>
              setListFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
            }
            className="min-h-[38px] rounded-lg bg-[#14110f] border border-[#f4efe6]/12 px-2.5 text-xs text-[#f4efe6]"
          >
            <option value="all">All shelves</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by genre"
            value={genreFilter}
            onChange={(e) => setGenreFilter(e.target.value)}
            className="min-h-[38px] rounded-lg bg-[#14110f] border border-[#f4efe6]/12 px-2.5 text-xs text-[#f4efe6]"
          >
            <option value="all">All genres</option>
            {availableGenres.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by platform"
            value={platformFilter}
            onChange={(e) =>
              setPlatformFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
            }
            className="min-h-[38px] rounded-lg bg-[#14110f] border border-[#f4efe6]/12 px-2.5 text-xs text-[#f4efe6]"
          >
            <option value="all">All platforms</option>
            {platforms.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {viewMode === 'list' && (
            <>
              <select
                aria-label="Sort watched movies"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as WatchedSortOption)}
                className="min-h-[38px] rounded-lg bg-[#14110f] border border-[#f4efe6]/12 px-2.5 text-xs text-[#f4efe6]"
              >
                <option value="watched-desc">Watched (Newest)</option>
                <option value="watched-asc">Watched (Oldest)</option>
                <option value="title-asc">Title (A–Z)</option>
                <option value="year-desc">Year (Newest)</option>
                <option value="rating-desc">Rating (High–Low)</option>
              </select>

              <select
                aria-label="Items per page"
                value={String(pageSize)}
                onChange={(e) =>
                  setPageSize(
                    e.target.value === 'all' ? 'all' : (Number(e.target.value) as PageSizeOption)
                  )
                }
                className="min-h-[38px] rounded-lg bg-[#14110f] border border-[#f4efe6]/12 px-2.5 text-xs text-[#f4efe6]"
              >
                {PAGE_SIZE_OPTIONS.map((opt) => (
                  <option key={String(opt)} value={String(opt)}>
                    {opt === 'all' ? 'Show: All' : `Show: ${opt} / page`}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        {hasFilters && (
          <div className="flex items-center justify-between gap-2 text-xs text-[#a59b8b]">
            <span>
              Showing <span className="font-mono text-[#f4efe6]">{filteredMovies.length}</span> of{' '}
              <span className="font-mono text-[#f4efe6]">{watchedMovies.length}</span> watched movies
            </span>
            <button
              type="button"
              onClick={clearFilters}
              className="text-[#f0c078] hover:underline inline-flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              Clear filters
            </button>
          </div>
        )}
      </div>

      {/* Results list */}
      {watchedMovies.length === 0 ? (
        <div className="rounded-xl border border-[#f4efe6]/10 bg-[#1a1613] p-8 text-center space-y-2">
          <Film className="w-7 h-7 text-[#d4943a]/70 mx-auto" />
          <p className="text-sm font-medium text-[#f4efe6]">No watched movies yet</p>
          <p className="text-xs text-[#a59b8b]">
            Mark any movie as watched from your shelves or movie details to start building your personal watch log.
          </p>
        </div>
      ) : filteredMovies.length === 0 ? (
        <div className="rounded-xl border border-[#f4efe6]/10 bg-[#1a1613] p-8 text-center space-y-2">
          <p className="text-sm text-[#d8cfc0]">No watched movies match your current search or filters.</p>
          <button
            type="button"
            onClick={clearFilters}
            className="text-xs font-medium text-[#f0c078] hover:underline"
          >
            Reset filters
          </button>
        </div>
      ) : viewMode === 'calendar' ? (
        <div className="space-y-4">
          {/* Calendar card */}
          <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 overflow-hidden">
            {/* Month toolbar */}
            <div className="px-4 py-3 border-b border-[#f4efe6]/10 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  aria-label="Previous month"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-[#14110f] border border-[#f4efe6]/12 text-[#d8cfc0] hover:text-[#f4efe6] hover:border-[#d4943a]/50 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  aria-label="Next month"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-[#14110f] border border-[#f4efe6]/12 text-[#d8cfc0] hover:text-[#f4efe6] hover:border-[#d4943a]/50 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <h2 className="ml-1 font-display text-xl sm:text-2xl tracking-wide text-[#f4efe6]">
                  {monthLabel}
                </h2>
                <span className="ml-1 text-xs font-mono text-[#f0c078] tabular-nums">
                  {monthWatchedCount} watched
                </span>
              </div>

              <div className="flex items-center gap-2">
                {monthWatchedCount === 0 && latestDatedMonth && (
                  <button
                    type="button"
                    onClick={() => jumpToMonth(latestDatedMonth.year, latestDatedMonth.month)}
                    className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-[#f0c078] hover:underline"
                  >
                    Jump to latest
                  </button>
                )}
                <input
                  type="month"
                  aria-label="Jump to month"
                  value={monthInputValue}
                  onChange={(e) => {
                    const [y, m] = e.target.value.split('-').map((p) => Number(p));
                    if (Number.isInteger(y) && Number.isInteger(m) && m >= 1 && m <= 12) {
                      jumpToMonth(y, m - 1);
                    }
                  }}
                  className="min-h-[34px] rounded-lg bg-[#14110f] border border-[#f4efe6]/12 px-2 text-xs font-mono text-[#d8cfc0] focus:border-[#d4943a] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    jumpToMonth(now.getFullYear(), now.getMonth(), todayKey);
                  }}
                  className="min-h-[34px] px-3 rounded-lg bg-[#14110f] border border-[#f4efe6]/12 text-xs font-medium text-[#d8cfc0] hover:text-[#f4efe6] hover:border-[#d4943a]/50 transition-colors"
                >
                  Today
                </button>
              </div>
            </div>

            {/* Weekday header */}
            <div className="grid grid-cols-7 border-b border-[#f4efe6]/10 bg-[#14110f]/60">
              {WEEKDAY_LABELS.map((label) => (
                <div
                  key={label}
                  className="py-2 text-center text-[11px] font-medium uppercase tracking-wider text-[#8f8576]"
                >
                  <span className="hidden sm:inline">{label}</span>
                  <span className="sm:hidden">{label.slice(0, 1)}</span>
                </div>
              ))}
            </div>

            {/* Calendar grid */}
            <div className="grid grid-cols-7 divide-x divide-y divide-[#f4efe6]/8">
              {calendarCells.map((cell) => {
                const isToday = cell.dayKey === todayKey;
                const isSelected = cell.dayKey === selectedDayKey;
                const count = cell.movies.length;
                const visibleDesktopMovies = cell.movies.slice(0, 3);
                const extraCount = count - visibleDesktopMovies.length;

                return (
                  <div
                    key={cell.dayKey}
                    role="button"
                    tabIndex={0}
                    aria-label={`${formatDayHeading(cell.dayKey)}${count > 0 ? `, ${count} watched` : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectDay(cell.dayKey, cell.inCurrentMonth)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectDay(cell.dayKey, cell.inCurrentMonth);
                      }
                    }}
                    className={`min-h-[58px] sm:min-h-[112px] p-1.5 sm:p-2 flex flex-col cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#d4943a] ${
                      isSelected
                        ? 'bg-[#2b221a]'
                        : cell.inCurrentMonth
                          ? 'bg-[#1a1613] hover:bg-[#221c18]'
                          : 'bg-[#14110f]/60 hover:bg-[#1a1613]/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`inline-flex items-center justify-center min-w-[24px] h-6 px-1 rounded-full font-mono text-xs tabular-nums ${
                          isToday
                            ? 'bg-[#d4943a] text-[#14110f] font-bold'
                            : cell.inCurrentMonth
                              ? 'text-[#f4efe6]'
                              : 'text-[#6f665a]'
                        }`}
                      >
                        {cell.dayNumber}
                      </span>
                      {count > 0 && (
                        <span className="sm:hidden inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#d4943a]/25 text-[#f0c078] font-mono text-[10px] font-semibold tabular-nums">
                          {count}
                        </span>
                      )}
                    </div>

                    {/* Desktop movie chips */}
                    {count > 0 && (
                      <div className="hidden sm:flex flex-col gap-1 mt-1.5 min-w-0">
                        {visibleDesktopMovies.map((m) => {
                          const poster = safeExternalUrl(m.posterUrl);
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenMovie(m);
                              }}
                              title={`${m.title}${m.year ? ` (${m.year})` : ''}`}
                              className="w-full flex items-center gap-1.5 rounded bg-[#14110f]/90 hover:bg-[#2e241b] border border-[#f4efe6]/10 hover:border-[#d4943a]/50 p-1 text-left transition-colors min-w-0"
                            >
                              <span className="w-4 h-6 shrink-0 rounded-[2px] overflow-hidden bg-[#241e19] flex items-center justify-center">
                                {poster ? (
                                  <img
                                    src={poster}
                                    alt=""
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Film className="w-2.5 h-2.5 text-[#d4943a]/70" />
                                )}
                              </span>
                              <span className="text-[11px] leading-tight text-[#f4efe6] truncate">
                                {m.title}
                              </span>
                            </button>
                          );
                        })}
                        {extraCount > 0 && (
                          <div className="text-[10px] font-mono text-[#f0c078] px-1">
                            +{extraCount} more
                          </div>
                        )}
                      </div>
                    )}

                    {/* Mobile dot indicator for compact cells */}
                    {count > 0 && (
                      <div className="sm:hidden mt-auto pt-1 flex items-center justify-center gap-0.5">
                        {Array.from({ length: Math.min(count, 4) }).map((_, idx) => (
                          <span
                            key={idx}
                            className="w-1.5 h-1.5 rounded-full bg-[#d4943a]"
                            aria-hidden="true"
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Selected day details */}
          {selectedDayKey && (
            <div
              ref={selectedDayPanelRef}
              className="rounded-xl bg-[#1a1613] border border-[#d4943a]/30 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-lg sm:text-xl tracking-wide text-[#f4efe6]">
                    {formatDayHeading(selectedDayKey)}
                  </h3>
                  <p className="text-xs text-[#a59b8b]">
                    {selectedDayMovies.length === 0
                      ? 'No movies logged on this date.'
                      : `${selectedDayMovies.length} ${selectedDayMovies.length === 1 ? 'movie' : 'movies'} watched`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDayKey(null)}
                  aria-label="Close day details"
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#a59b8b] hover:text-[#f4efe6] hover:bg-[#2a231d]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {selectedDayMovies.length > 0 && (
                <div className="divide-y divide-[#f4efe6]/8">
                  {selectedDayMovies.map((m) => {
                    const poster = safeExternalUrl(m.posterUrl);
                    const shelfLabel =
                      m.listNames && m.listNames.length > 0 ? m.listNames.join(', ') : m.listName;
                    const displayRating = m.userReview?.rating ?? m.avgRating;
                    const isEditingDate = editingDateId === m.id;
                    const isSavingDate = savingDateId === m.id;

                    return (
                      <div
                        key={m.id}
                        className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenMovie(m)}
                          className="flex items-center gap-3 min-w-0 text-left group flex-1"
                        >
                          <div className="w-10 h-[58px] shrink-0 rounded overflow-hidden bg-[#241e19] border border-[#f4efe6]/10 flex items-center justify-center">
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
                            <div className="font-semibold text-sm text-[#f4efe6] group-hover:text-[#f0c078] transition-colors truncate">
                              {m.title}
                              {m.year && (
                                <span className="ml-2 text-xs font-mono font-normal text-[#8f8576] tabular-nums">
                                  {m.year}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#8f8576] truncate">
                              {[m.director, m.genre, m.platformName, shelfLabel]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                            {displayRating !== null && (
                              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-mono text-[#e3a84f] tabular-nums">
                                <Star className="w-3 h-3 fill-[#e3a84f]" />
                                {Number(displayRating).toFixed(1)}
                              </div>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          {isEditingDate ? (
                            <input
                              type="date"
                              max={todayMax}
                              defaultValue={toDateInputValue(m.watchedAt) || todayMax}
                              disabled={isSavingDate}
                              autoFocus
                              aria-label={`Edit watched date for ${m.title}`}
                              onBlur={() => setEditingDateId(null)}
                              onChange={(e) => {
                                const iso = dateInputToIso(e.target.value);
                                if (!iso) return;
                                setSavingDateId(m.id);
                                void onUpdateWatchedDate(m, iso).finally(() => {
                                  setSavingDateId(null);
                                  setEditingDateId(null);
                                });
                              }}
                              className="min-h-[32px] rounded bg-[#14110f] border border-[#d4943a]/60 px-2 text-xs font-mono text-[#f4efe6]"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => setEditingDateId(m.id)}
                              className="min-h-[32px] px-2.5 rounded-lg text-xs text-[#d8cfc0] hover:text-[#f0c078] hover:bg-[#2a231d] border border-[#f4efe6]/10 inline-flex items-center gap-1.5"
                            >
                              <Calendar className="w-3.5 h-3.5 text-[#d4943a]" />
                              Change date
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onUnmarkWatched(m)}
                            aria-label={`Unmark ${m.title} as watched`}
                            className="min-h-[32px] px-2.5 rounded-lg text-xs text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d] inline-flex items-center gap-1.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Unmark</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Movies without a recorded date */}
          {undatedMovies.length > 0 && (
            <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/10 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowUndated((v) => !v)}
                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[#221c18] transition-colors"
              >
                <span className="text-xs text-[#b8ae9e]">
                  <span className="font-mono font-semibold text-[#f4efe6]">
                    {undatedMovies.length}
                  </span>{' '}
                  watched {undatedMovies.length === 1 ? 'movie has' : 'movies have'} no recorded date
                </span>
                <span className="text-xs font-medium text-[#f0c078]">
                  {showUndated ? 'Hide' : 'Show & set dates'}
                </span>
              </button>
              {showUndated && (
                <div className="border-t border-[#f4efe6]/8 divide-y divide-[#f4efe6]/8 px-4">
                  {undatedMovies.map((m) => {
                    const isEditingDate = editingDateId === m.id;
                    const isSavingDate = savingDateId === m.id;
                    return (
                      <div
                        key={m.id}
                        className="py-2.5 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenMovie(m)}
                          className="text-sm font-medium text-[#f4efe6] hover:text-[#f0c078] truncate text-left"
                        >
                          {m.title}
                          {m.year && (
                            <span className="ml-1.5 text-xs font-mono text-[#8f8576]">
                              {m.year}
                            </span>
                          )}
                        </button>
                        {isEditingDate ? (
                          <input
                            type="date"
                            max={todayMax}
                            defaultValue={todayMax}
                            disabled={isSavingDate}
                            autoFocus
                            aria-label={`Set watched date for ${m.title}`}
                            onBlur={() => setEditingDateId(null)}
                            onChange={(e) => {
                              const iso = dateInputToIso(e.target.value);
                              if (!iso) return;
                              setSavingDateId(m.id);
                              void onUpdateWatchedDate(m, iso).finally(() => {
                                setSavingDateId(null);
                                setEditingDateId(null);
                              });
                            }}
                            className="min-h-[32px] rounded bg-[#14110f] border border-[#d4943a]/60 px-2 text-xs font-mono text-[#f4efe6]"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => setEditingDateId(m.id)}
                            className="min-h-[32px] px-2.5 rounded-lg text-xs text-[#f0c078] hover:bg-[#2a231d] border border-[#f4efe6]/10 inline-flex items-center gap-1.5 shrink-0"
                          >
                            <Calendar className="w-3.5 h-3.5" />
                            Set date
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
        <div className="overflow-x-auto rounded-xl bg-[#1a1613] border border-[#f4efe6]/12">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-[#f4efe6]/10 text-xs text-[#a59b8b]">
              <tr>
                <th className="py-3 px-4 font-medium">Movie</th>
                <th className="py-3 px-4 font-medium whitespace-nowrap">Date Watched</th>
                <th className="py-3 px-4 font-medium hidden md:table-cell">Shelf</th>
                <th className="py-3 px-4 font-medium hidden sm:table-cell">Rating</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f4efe6]/8">
              {paginatedMovies.map((m) => {
                const poster = safeExternalUrl(m.posterUrl);
                const shelfLabel =
                  m.listNames && m.listNames.length > 0 ? m.listNames.join(', ') : m.listName;
                const displayRating = m.userReview?.rating ?? m.avgRating;
                const isEditingDate = editingDateId === m.id;
                const isSavingDate = savingDateId === m.id;

                return (
                  <tr key={m.id} className="hover:bg-[#221c18] transition-colors">
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => onOpenMovie(m)}
                        className="flex items-center gap-3 min-w-0 text-left group"
                      >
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
                          <div className="font-semibold text-[#f4efe6] group-hover:text-[#f0c078] transition-colors truncate">
                            {m.title}
                            {m.year && (
                              <span className="ml-2 text-xs font-mono font-normal text-[#8f8576] tabular-nums">
                                {m.year}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#8f8576] truncate">
                            {[m.director, m.genre, m.platformName].filter(Boolean).join(' · ') || shelfLabel}
                          </div>
                        </div>
                      </button>
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      {isEditingDate ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="date"
                            max={todayMax}
                            defaultValue={toDateInputValue(m.watchedAt) || todayMax}
                            disabled={isSavingDate}
                            autoFocus
                            aria-label={`Edit watched date for ${m.title}`}
                            onBlur={() => setEditingDateId(null)}
                            onChange={(e) => {
                              const iso = dateInputToIso(e.target.value);
                              if (!iso) return;
                              setSavingDateId(m.id);
                              void onUpdateWatchedDate(m, iso).finally(() => {
                                setSavingDateId(null);
                                setEditingDateId(null);
                              });
                            }}
                            className="min-h-[32px] rounded bg-[#14110f] border border-[#d4943a]/60 px-2 text-xs font-mono text-[#f4efe6]"
                          />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setEditingDateId(m.id)}
                          title="Click to edit date watched"
                          className="inline-flex items-center gap-1.5 text-xs text-[#d8cfc0] hover:text-[#f0c078] transition-colors"
                        >
                          <Calendar className="w-3.5 h-3.5 text-[#d4943a] shrink-0" />
                          <span className="font-mono tabular-nums">{formatWatchedDate(m.watchedAt)}</span>
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-4 hidden md:table-cell text-xs text-[#b8ae9e]">
                      {shelfLabel}
                    </td>
                    <td className="py-2.5 px-4 hidden sm:table-cell whitespace-nowrap">
                      {displayRating !== null ? (
                        <span className="inline-flex items-center gap-1 text-xs font-mono text-[#e3a84f] tabular-nums">
                          <Star className="w-3.5 h-3.5 fill-[#e3a84f]" />
                          {Number(displayRating).toFixed(1)}
                        </span>
                      ) : (
                        <span className="text-xs text-[#6f665a]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onUnmarkWatched(m)}
                        title="Remove from your watched log"
                        aria-label={`Unmark ${m.title} as watched`}
                        className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d] inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Unmark</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <PaginationBar
          totalItems={filteredMovies.length}
          currentPage={safePage}
          pageSize={pageSize}
          onPageChange={(p) => {
            setCurrentPage(p);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onViewAll={() => setPageSize('all')}
        />
        </>
      )}
    </div>
  );
};
