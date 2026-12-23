import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Disc3,
  Film,
  Pencil,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { ApiError, apiRequest, safeExternalUrl } from '../lib/api';
import type { Movie, MovieList, User } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface DuplicatesModalProps {
  open: boolean;
  movies: Movie[];
  lists: MovieList[];
  currentUser: User;
  onClose: () => void;
  onEditMovie: (movie: Movie) => void;
  onChanged: () => Promise<void>;
}

type MatchReason = 'IMDb ID' | 'Title & Year' | 'Title';

interface DuplicateGroup {
  key: string;
  label: string;
  reason: MatchReason;
  movies: Movie[];
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function findDuplicateGroups(movies: Movie[], includeTitleOnly: boolean): DuplicateGroup[] {
  const byImdb = new Map<string, Movie[]>();
  const byTitleYear = new Map<string, Movie[]>();
  const byTitle = new Map<string, Movie[]>();

  for (const m of movies) {
    const imdbKey = m.imdbId.trim().toLowerCase();
    if (/^tt\d{6,10}$/.test(imdbKey)) {
      const arr = byImdb.get(imdbKey) || [];
      arr.push(m);
      byImdb.set(imdbKey, arr);
    }

    const titleKey = normalizeTitleKey(m.title);
    if (titleKey) {
      if (m.year) {
        const tyKey = `${titleKey}::${m.year}`;
        const arr = byTitleYear.get(tyKey) || [];
        arr.push(m);
        byTitleYear.set(tyKey, arr);
      }
      if (includeTitleOnly) {
        const arr = byTitle.get(titleKey) || [];
        arr.push(m);
        byTitle.set(titleKey, arr);
      }
    }
  }

  const groups: DuplicateGroup[] = [];
  const seenSignatures = new Set<string>();
  const assignedMovieIds = new Set<number>();

  const pushGroup = (key: string, label: string, reason: MatchReason, list: Movie[]) => {
    if (list.length < 2) return;
    const sorted = [...list].sort((a, b) => a.id - b.id);
    const sig = sorted.map((m) => m.id).join(',');
    if (seenSignatures.has(sig)) return;
    seenSignatures.add(sig);
    for (const m of sorted) assignedMovieIds.add(m.id);
    groups.push({ key, label, reason, movies: sorted });
  };

  for (const [imdbId, list] of byImdb.entries()) {
    if (list.length >= 2) {
      const first = list[0];
      pushGroup(`imdb:${imdbId}`, `${first.title} (${imdbId})`, 'IMDb ID', list);
    }
  }

  for (const [tyKey, list] of byTitleYear.entries()) {
    const unassigned = list.filter((m) => !assignedMovieIds.has(m.id));
    if (unassigned.length >= 2) {
      const first = unassigned[0];
      pushGroup(
        `ty:${tyKey}`,
        `${first.title}${first.year ? ` (${first.year})` : ''}`,
        'Title & Year',
        unassigned
      );
    }
  }

  if (includeTitleOnly) {
    for (const [titleKey, list] of byTitle.entries()) {
      const unassigned = list.filter((m) => !assignedMovieIds.has(m.id));
      if (unassigned.length >= 2) {
        pushGroup(`t:${titleKey}`, unassigned[0].title, 'Title', unassigned);
      }
    }
  }

  return groups;
}

export const DuplicatesModal: React.FC<DuplicatesModalProps> = ({
  open,
  movies,
  lists,
  currentUser,
  onClose,
  onEditMovie,
  onChanged,
}) => {
  const [includeTitleOnly, setIncludeTitleOnly] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const listMap = useMemo(() => new Map(lists.map((l) => [l.id, l])), [lists]);
  const groups = useMemo(
    () => findDuplicateGroups(movies, includeTitleOnly),
    [movies, includeTitleOnly]
  );

  const extraCopyCount = useMemo(
    () => groups.reduce((sum, g) => sum + Math.max(0, g.movies.length - 1), 0),
    [groups]
  );

  if (!open) return null;

  const toggleSelected = (movieId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(movieId)) next.delete(movieId);
      else next.add(movieId);
      return next;
    });
  };

  const selectAllExtras = () => {
    const next = new Set<number>();
    for (const g of groups) {
      // Keep the copy with the most complete info (poster + IMDb ID + watched), tie-break earliest ID
      const ranked = [...g.movies].sort((a, b) => {
        const score = (m: Movie) =>
          (m.posterUrl ? 2 : 0) +
          (m.imdbId ? 2 : 0) +
          (m.platformUrl ? 1 : 0) +
          (m.watched ? 1 : 0) +
          (m.reviewCount > 0 ? 2 : 0);
        const diff = score(b) - score(a);
        return diff !== 0 ? diff : a.id - b.id;
      });
      for (let i = 1; i < ranked.length; i++) {
        next.add(ranked[i].id);
      }
    }
    setSelectedIds(next);
  };

  const executeDelete = async (ids: number[]) => {
    if (ids.length === 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ deleted: number; deletedIds: number[]; failed: number }>(
        '/api/movies/bulk-delete',
        {
          method: 'POST',
          body: JSON.stringify({ movieIds: ids }),
        }
      );
      const removed = new Set(res.deletedIds);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of removed) next.delete(id);
        return next;
      });
      setConfirmDeleteIds(null);
      await onChanged();
      setNotice(
        `Removed ${res.deleted} duplicate ${res.deleted === 1 ? 'copy' : 'copies'}${
          res.failed > 0 ? ` (${res.failed} could not be deleted — permission denied)` : ''
        }.`
      );
    } catch (err) {
      setConfirmDeleteIds(null);
      setError(err instanceof ApiError ? err.message : 'Unable to delete selected duplicates.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 pt-safe flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Check for Duplicate Movies"
      >
        <div className="w-full sm:max-w-3xl max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#1a1613] border border-[#f4efe6]/12 shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#f4efe6]/10 shrink-0">
            <div className="flex items-center gap-2.5">
              <Copy className="w-5 h-5 text-[#d4943a]" />
              <h2 className="font-display text-2xl tracking-wide text-[#f4efe6]">
                Check Duplicates
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close duplicates modal"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="px-5 py-3 border-b border-[#f4efe6]/8 bg-[#161210] flex flex-wrap items-center justify-between gap-3 shrink-0">
            <label className="flex items-center gap-2 text-xs text-[#d8cfc0] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeTitleOnly}
                onChange={(e) => {
                  setIncludeTitleOnly(e.target.checked);
                  setSelectedIds(new Set());
                }}
                className="w-4 h-4 accent-[#d4943a] rounded"
              />
              Also match by title only (when year or IMDb ID differs/missing)
            </label>

            {groups.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={selectAllExtras}
                  className="min-h-[34px] px-3 rounded-lg bg-[#241e19] border border-[#f4efe6]/14 text-xs font-medium text-[#f0c078] hover:bg-[#2f2720] whitespace-nowrap"
                >
                  Select Extra Copies ({extraCopyCount})
                </button>
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="min-h-[34px] px-2.5 text-xs text-[#a59b8b] hover:text-[#f4efe6]"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {error && (
              <div className="rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-4 py-2.5 text-sm text-[#f7b2b2]">
                {error}
              </div>
            )}
            {notice && (
              <div className="rounded-lg border border-[#5c8d67]/45 bg-[#26422c]/35 px-4 py-2.5 text-sm text-[#cdebd3]">
                {notice}
              </div>
            )}

            {groups.length === 0 ? (
              <div className="rounded-xl border border-[#f4efe6]/10 bg-[#14110f] p-10 text-center">
                <CheckCircle2 className="w-10 h-10 text-[#6fb07c] mx-auto" />
                <h3 className="mt-3 font-display text-2xl text-[#f4efe6]">No duplicates found</h3>
                <p className="mt-1.5 text-sm text-[#a59b8b]">
                  Scanned {movies.length} {movies.length === 1 ? 'movie' : 'movies'} across{' '}
                  {lists.length} {lists.length === 1 ? 'shelf' : 'shelves'}.
                </p>
              </div>
            ) : (
              <>
                <div className="text-xs font-mono tabular-nums text-[#a59b8b]">
                  Found {groups.length} duplicate {groups.length === 1 ? 'group' : 'groups'} ·{' '}
                  {extraCopyCount} extra {extraCopyCount === 1 ? 'copy' : 'copies'}
                </div>

                <div className="space-y-4">
                  {groups.map((group) => (
                    <section
                      key={group.key}
                      className="rounded-xl bg-[#14110f] border border-[#f4efe6]/12 overflow-hidden"
                    >
                      <div className="px-4 py-2.5 border-b border-[#f4efe6]/8 bg-[#1e1915] flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#f4efe6] truncate">
                          {group.label}
                        </h3>
                        <span className="text-[11px] font-mono text-[#f0c078] shrink-0">
                          Matched by {group.reason} · {group.movies.length} copies
                        </span>
                      </div>

                      <div className="divide-y divide-[#f4efe6]/8">
                        {group.movies.map((m) => {
                          const poster = safeExternalUrl(m.posterUrl);
                          const isSelected = selectedIds.has(m.id);
                          const memberIds = m.listIds && m.listIds.length > 0 ? m.listIds : [m.listId];
                          const isShared = memberIds.some((lid) => listMap.get(lid)?.isSharedWithMe);
                          const shelfLabel =
                            m.listNames && m.listNames.length > 0
                              ? m.listNames.join(', ')
                              : m.listName;
                          return (
                            <div
                              key={m.id}
                              className={`px-4 py-3 flex items-center gap-3 transition-colors ${
                                isSelected ? 'bg-[#2a2117]' : 'hover:bg-[#1a1613]'
                              }`}
                            >
                              <button
                                type="button"
                                aria-label={isSelected ? `Deselect ${m.title}` : `Select ${m.title}`}
                                onClick={() => toggleSelected(m.id)}
                                className={`w-6 h-6 rounded border-2 flex items-center justify-center shrink-0 ${
                                  isSelected
                                    ? 'bg-[#d4943a] border-[#f0c078] text-[#14110f]'
                                    : 'border-[#f4efe6]/45 text-transparent hover:border-[#d4943a]'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              </button>

                              {poster ? (
                                <img
                                  src={poster}
                                  alt={m.title}
                                  referrerPolicy="no-referrer"
                                  className="w-10 h-14 object-cover rounded shrink-0 border border-[#f4efe6]/10"
                                />
                              ) : (
                                <div className="w-10 h-14 rounded bg-[#231d18] border border-[#f4efe6]/10 flex items-center justify-center shrink-0">
                                  <Film className="w-4 h-4 text-[#8f8576]" />
                                </div>
                              )}

                              <div className="flex-1 min-w-0">
                                <div className="flex flex-wrap items-baseline gap-2">
                                  <span className="text-sm font-semibold text-[#f4efe6] truncate">
                                    {m.title}
                                  </span>
                                  {m.year && (
                                    <span className="text-xs font-mono text-[#8f8576]">
                                      {m.year}
                                    </span>
                                  )}
                                  {m.watched && (
                                    <span className="text-[11px] font-medium text-[#8ad09b]">
                                      Watched
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#a59b8b]">
                                  <span className={isShared ? 'text-[#8ad0d0]' : ''}>
                                    {shelfLabel}{isShared ? ' · Shared' : ''}
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    {m.platformType === 'physical' ? (
                                      <Disc3 className="w-3 h-3 text-[#c9b79c]" />
                                    ) : (
                                      <Tv className="w-3 h-3 text-[#d4943a]" />
                                    )}
                                    {m.platformName}
                                  </span>
                                  {m.imdbId && (
                                    <span className="font-mono text-[#b8ae9e]">{m.imdbId}</span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {(currentUser.role === 'admin' || m.addedBy === currentUser.id) && (
                                  <button
                                    type="button"
                                    title="Edit movie"
                                    aria-label={`Edit ${m.title}`}
                                    onClick={() => onEditMovie(m)}
                                    className="min-w-[36px] min-h-[36px] rounded-lg bg-[#241e19] text-[#d8cfc0] hover:bg-[#342b23] flex items-center justify-center"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  title="Delete this copy"
                                  aria-label={`Delete copy of ${m.title}`}
                                  disabled={busy}
                                  onClick={() => setConfirmDeleteIds([m.id])}
                                  className="min-w-[36px] min-h-[36px] rounded-lg bg-[#441e1e]/70 text-[#f3a8a8] hover:bg-[#6b2626] flex items-center justify-center disabled:opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="px-5 py-4 border-t border-[#f4efe6]/10 flex items-center justify-between gap-3 shrink-0 bg-[#181411]">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-lg text-xs font-medium text-[#d8cfc0] bg-[#2a231d] hover:bg-[#382f27]"
            >
              Close
            </button>

            {selectedIds.size > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDeleteIds(Array.from(selectedIds))}
                className="min-h-[42px] px-4 rounded-lg bg-[#a62d2d] text-white text-xs font-semibold hover:bg-[#be3737] disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Selected ({selectedIds.size})
              </button>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteIds !== null}
        title={
          confirmDeleteIds && confirmDeleteIds.length > 1
            ? `Delete ${confirmDeleteIds.length} duplicate copies?`
            : 'Delete this duplicate copy?'
        }
        description="Selected movie entries and their ratings will be permanently removed. Copies you do not have permission to delete will be skipped."
        confirmLabel={
          confirmDeleteIds && confirmDeleteIds.length > 1
            ? `Delete ${confirmDeleteIds.length}`
            : 'Delete'
        }
        busy={busy}
        onConfirm={() => {
          if (confirmDeleteIds) void executeDelete(confirmDeleteIds);
        }}
        onCancel={() => {
          if (!busy) setConfirmDeleteIds(null);
        }}
      />
    </>
  );
};
