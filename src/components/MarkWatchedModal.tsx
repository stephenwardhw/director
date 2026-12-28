import React, { useEffect, useState } from 'react';
import { Calendar, Check, Users, X } from 'lucide-react';
import type { Movie, SharedViewer, User } from '../types';

interface MarkWatchedModalProps {
  open: boolean;
  movie: Movie | null;
  currentUser: User;
  sharedUsers: SharedViewer[];
  sharedShelfNames: string[];
  busy: boolean;
  onConfirm: (selectedCoViewerIds: number[], watchedDateIso: string) => void;
  onCancel: () => void;
}

function getTodayDateInputValue(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dateInputToIso(value: string): string {
  const parts = value.split('-').map((p) => Number(p));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    const [y, m, d] = parts;
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString();
    }
  }
  return new Date().toISOString();
}

export const MarkWatchedModal: React.FC<MarkWatchedModalProps> = ({
  open,
  movie,
  currentUser,
  sharedUsers,
  sharedShelfNames,
  busy,
  onConfirm,
  onCancel,
}) => {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [dateValue, setDateValue] = useState<string>(getTodayDateInputValue);

  useEffect(() => {
    if (!open || !movie) return;
    setSelectedIds([]);
    setDateValue(getTodayDateInputValue());
  }, [open, movie?.id]);

  if (!open || !movie) return null;

  const toggleUser = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const totalPeople = 1 + selectedIds.length;
  const maxDate = getTodayDateInputValue();

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mark-watched-modal-title"
    >
      <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-[#1a1613] border border-[#f4efe6]/14 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#f4efe6]/10">
          <div className="min-w-0">
            <h3
              id="mark-watched-modal-title"
              className="font-display text-2xl tracking-wide text-[#f4efe6] leading-tight"
            >
              Mark as Watched
            </h3>
            <p className="mt-1 text-xs text-[#b8ae9e] truncate">
              {movie.title}
              {movie.year ? ` (${movie.year})` : ''}
              {sharedShelfNames.length > 0 ? ` · ${sharedShelfNames.join(', ')}` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#a59b8b] hover:text-[#f4efe6] hover:bg-[#2a231d]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm(selectedIds, dateInputToIso(dateValue));
          }}
          className="p-5 space-y-4"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#d8cfc0]">
                <Users className="w-3.5 h-3.5 text-[#d4943a]" />
                <span>Who watched this with you?</span>
              </div>
              {sharedUsers.length > 1 && (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSelectedIds(sharedUsers.map((u) => u.id))}
                    className="text-[#f0c078] hover:underline"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-[#a59b8b] hover:text-[#f4efe6]"
                  >
                    Just me
                  </button>
                </div>
              )}
            </div>

            <div className="max-h-56 overflow-y-auto rounded-xl bg-[#14110f] border border-[#f4efe6]/12 divide-y divide-[#f4efe6]/6">
              {/* Current user (always marked watched) */}
              <div className="flex items-center gap-3 px-3.5 py-2.5 bg-[#241e18]/60">
                <span
                  aria-hidden="true"
                  className="w-4 h-4 rounded bg-[#d4943a] text-[#14110f] flex items-center justify-center shrink-0"
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-[#f4efe6] truncate">
                    {currentUser.name} <span className="text-xs font-normal text-[#f0c078]">(you)</span>
                  </div>
                  <div className="text-[11px] text-[#8f8576] truncate">{currentUser.email}</div>
                </div>
              </div>

              {sharedUsers.map((u) => {
                const checked = selectedIds.includes(u.id);
                return (
                  <label
                    key={u.id}
                    className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-[#1f1a16] cursor-pointer transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleUser(u.id)}
                      className="w-4 h-4 accent-[#d4943a] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[#f4efe6] truncate">{u.name}</div>
                      <div className="text-[11px] text-[#8f8576] truncate">
                        {u.watched
                          ? u.watchedAt
                            ? `Already watched · ${new Date(u.watchedAt).toLocaleDateString()}`
                            : 'Already marked watched'
                          : u.email}
                      </div>
                    </div>
                    {u.watched && (
                      <span className="text-[11px] text-[#9dd0a7] shrink-0">Watched</span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="mark-watched-date"
              className="flex items-center gap-1.5 text-xs font-medium text-[#d8cfc0] mb-1.5"
            >
              <Calendar className="w-3.5 h-3.5 text-[#d4943a]" />
              <span>Date watched</span>
            </label>
            <input
              id="mark-watched-date"
              type="date"
              max={maxDate}
              value={dateValue}
              onChange={(e) => setDateValue(e.target.value)}
              className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] font-mono"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#f4efe6]/10">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="min-h-[40px] px-4 rounded-lg bg-[#2a231d] text-xs font-medium text-[#d8cfc0] hover:bg-[#3a2f26]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[40px] px-5 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <Check className="w-4 h-4 stroke-[2.5]" />
              {busy
                ? 'Saving…'
                : totalPeople > 1
                  ? `Mark Watched (${totalPeople} users)`
                  : 'Mark Watched (Just Me)'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
