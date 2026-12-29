import React, { useMemo, useState } from 'react';
import { Disc3, ExternalLink, Film, Play, Plus, RotateCw, Search, Send, Trash2, Tv, X } from 'lucide-react';
import { ApiError, apiRequest, safeExternalUrl } from '../lib/api';
import { getEnabledSocialPlatforms } from '../lib/socialShare';
import type {
  Movie,
  MovieList,
  Platform,
  Recommendation,
  SocialShareSettings,
  User,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { SocialShareButtons } from './SocialShareButtons';

interface RecommendationsPanelProps {
  currentUser: User;
  users: User[];
  lists: MovieList[];
  movies: Movie[];
  platforms: Platform[];
  incoming: Recommendation[];
  sent: Recommendation[];
  socialShareSettings?: SocialShareSettings | null;
  publicBaseUrl?: string;
  onRefresh: () => Promise<void>;
  onOpenMovie?: (movie: Movie) => void;
  onOpenMovieById?: (movieId: number, recId?: number | null) => void;
}

export const RecommendationsPanel: React.FC<RecommendationsPanelProps> = ({
  currentUser,
  users,
  lists,
  movies,
  platforms,
  incoming,
  sent,
  socialShareSettings = null,
  publicBaseUrl = '',
  onRefresh,
  onOpenMovie,
  onOpenMovieById,
}) => {
  const otherUsers = users.filter((u) => u.id !== currentUser.id);
  const hasEnabledSocial = getEnabledSocialPlatforms(socialShareSettings).length > 0;
  const myLists = lists.filter((l) => !l.isSharedWithMe);
  const targetLists = myLists.length > 0 ? myLists : lists;

  const [targetListByRec, setTargetListByRec] = useState<Record<number, number>>({});
  const [toUserIds, setToUserIds] = useState<number[]>(otherUsers[0] ? [otherUsers[0].id] : []);

  const toggleRecipient = (id: number) => {
    setToUserIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // Optional existing library movie picker
  const [libraryQuery, setLibraryQuery] = useState('');
  const [selectedLibraryMovie, setSelectedLibraryMovie] = useState<Movie | null>(null);

  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [platformId, setPlatformId] = useState('');
  const [platformUrl, setPlatformUrl] = useState('');
  const [posterUrl, setPosterUrl] = useState('');
  const [imdbId, setImdbId] = useState('');
  const [imdbUrl, setImdbUrl] = useState('');
  const [message, setMessage] = useState('');

  const [busy, setBusy] = useState(false);
  const [resendingId, setResendingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recToDelete, setRecToDelete] = useState<Recommendation | null>(null);

  // Deduplicate visible movies by title + year so the picker is easy to scan
  const uniqueLibraryMovies = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    const sorted = [...movies].sort((a, b) => a.title.localeCompare(b.title));
    if (!q) return sorted.slice(0, 40);
    return sorted
      .filter((m) =>
        `${m.title} ${m.year || ''} ${m.director} ${m.platformName} ${m.listName}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 40);
  }, [movies, libraryQuery]);

  const applyLibraryMovie = (movie: Movie) => {
    setSelectedLibraryMovie(movie);
    setTitle(movie.title);
    setYear(movie.year ? String(movie.year) : '');
    setPlatformId(movie.platformId ? String(movie.platformId) : '');
    setPlatformUrl(movie.platformUrl || '');
    setPosterUrl(movie.posterUrl || '');
    setImdbId(movie.imdbId || '');
    setImdbUrl(movie.imdbUrl || '');
    setLibraryQuery('');
  };

  const clearSelectedLibraryMovie = () => {
    setSelectedLibraryMovie(null);
    setPosterUrl('');
    setImdbId('');
    setImdbUrl('');
  };

  const handleAddToWatchlist = async (rec: Recommendation) => {
    const chosenListId = targetListByRec[rec.id] || targetLists[0]?.id;
    if (!chosenListId) {
      setError('Create a movie list first before adding a recommendation.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/recommendations/${rec.id}/add-to-list`, {
        method: 'POST',
        body: JSON.stringify({ listId: chosenListId }),
      });
      setNotice(`Added "${rec.title}" to your shelf.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to add movie.');
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = async (recId: number) => {
    setBusy(true);
    try {
      await apiRequest(`/api/recommendations/${recId}/dismiss`, { method: 'POST' });
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to dismiss.');
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (toUserIds.length === 0 || !title.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        count?: number;
        emailSentCount?: number;
        emailFailedCount?: number;
        emailStatus?: 'sent' | 'unavailable' | 'failed';
      }>('/api/recommendations', {
        method: 'POST',
        body: JSON.stringify({
          toUserIds,
          movieId: selectedLibraryMovie?.id ?? undefined,
          title: title.trim(),
          year: year ? Number(year) : null,
          platformId: platformId ? Number(platformId) : null,
          platformUrl: platformUrl.trim(),
          posterUrl: posterUrl.trim(),
          imdbId: imdbId.trim(),
          imdbUrl: imdbUrl.trim(),
          message: message.trim(),
        }),
      });
      const total = res.count ?? toUserIds.length;
      const emailed = res.emailSentCount ?? (res.emailStatus === 'sent' ? total : 0);
      setSelectedLibraryMovie(null);
      setLibraryQuery('');
      setTitle('');
      setYear('');
      setPlatformId('');
      setPlatformUrl('');
      setPosterUrl('');
      setImdbId('');
      setImdbUrl('');
      setMessage('');
      if (total === 1) {
        if (emailed === 1) {
          setNotice('Suggestion sent and notification email delivered.');
        } else if (res.emailStatus === 'failed') {
          setNotice('Suggestion saved, though the notification email could not be sent.');
        } else {
          setNotice('Suggestion sent.');
        }
      } else if (emailed > 0) {
        setNotice(`Sent suggestion to ${total} users (${emailed} emailed).`);
      } else {
        setNotice(`Sent suggestion to ${total} users.`);
      }
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to send suggestion.');
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async (rec: Recommendation) => {
    setResendingId(rec.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ emailSent?: boolean; emailStatus?: 'sent' | 'unavailable' | 'failed' }>(
        `/api/recommendations/${rec.id}/resend`,
        { method: 'POST' }
      );
      if (res.emailStatus === 'sent') {
        setNotice(`Resent "${rec.title}" to ${rec.toUserName}.`);
      } else if (res.emailStatus === 'unavailable') {
        setError('SMTP is not configured in .env, so the suggestion email could not be resent.');
      } else {
        setError(`Could not resend the email for "${rec.title}". Check SMTP settings and PM2 logs.`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to resend suggestion.');
    } finally {
      setResendingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!recToDelete) return;
    setBusy(true);
    try {
      await apiRequest(`/api/recommendations/${recToDelete.id}`, { method: 'DELETE' });
      setRecToDelete(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Delete failed.');
      setRecToDelete(null);
    } finally {
      setBusy(false);
    }
  };

  const pendingIncoming = incoming.filter((r) => r.status === 'pending');

  return (
    <div className="space-y-10">
      {error && (
        <div className="rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-4 py-3 text-sm text-[#f7b2b2]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-[#d4943a]/35 bg-[#d4943a]/10 px-4 py-3 text-sm text-[#f0c888]">
          {notice}
        </div>
      )}

      {/* Incoming recommendations */}
      <section className="space-y-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl tracking-wide text-[#f4efe6]">Recommended For You</h2>
          <p className="text-sm text-[#b8ae9e]">Movies suggested by friends and family. Add any pick straight to your watchlist.</p>
        </div>

        {pendingIncoming.length === 0 ? (
          <div className="rounded-xl border border-[#f4efe6]/10 bg-[#1a1613] p-6 text-sm text-[#a59b8b]">
            No pending movie suggestions right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pendingIncoming.map((rec) => {
              const poster = safeExternalUrl(rec.posterUrl);
              const imdb = safeExternalUrl(rec.imdbUrl);
              const streamUrl = safeExternalUrl(rec.platformUrl);
              const platObj = rec.platformId
                ? platforms.find((p) => p.id === rec.platformId)
                : undefined;
              return (
                <div
                  key={rec.id}
                  className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-4 flex gap-4"
                >
                  <div className="w-20 shrink-0 aspect-[2/3] rounded overflow-hidden bg-[#241e19] flex items-center justify-center">
                    {poster ? (
                      <img
                        src={poster}
                        alt={rec.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Film className="w-6 h-6 text-[#d4943a]/70" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-display text-xl text-[#f4efe6] leading-tight">
                          {rec.movieId && (onOpenMovieById || onOpenMovie) ? (
                            <button
                              type="button"
                              onClick={() => {
                                const match = movies.find((m) => m.id === rec.movieId);
                                if (match && onOpenMovie) onOpenMovie(match);
                                else if (rec.movieId && onOpenMovieById) {
                                  onOpenMovieById(rec.movieId, rec.id);
                                }
                              }}
                              title={`View details for ${rec.title}`}
                              className="text-left text-[#f4efe6] hover:text-[#f0c078] hover:underline underline-offset-2 transition-colors"
                            >
                              {rec.title}
                              {rec.year ? ` (${rec.year})` : ''}
                            </button>
                          ) : (
                            <>
                              {rec.title}
                              {rec.year ? ` (${rec.year})` : ''}
                            </>
                          )}
                        </h3>
                        <button
                          type="button"
                          onClick={() => void handleDismiss(rec.id)}
                          aria-label="Dismiss recommendation"
                          className="p-1.5 rounded text-[#8f8576] hover:text-[#f4efe6] hover:bg-[#2a231d]"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="mt-1 text-xs text-[#f0c078]">
                        Suggested by {rec.fromUserName}
                      </p>
                      {(rec.platformName || streamUrl) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#d8cfc0]">
                          {rec.platformName && (
                            <span className="inline-flex items-center gap-1.5">
                              {platObj?.type === 'physical' ? (
                                <Disc3 className="w-3.5 h-3.5 text-[#c9b79c]" />
                              ) : (
                                <Tv className="w-3.5 h-3.5 text-[#d4943a]" />
                              )}
                              <span>{rec.platformName}</span>
                            </span>
                          )}
                          {streamUrl && (
                            <a
                              href={streamUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#f0c078] hover:text-[#f4efe6] font-semibold hover:underline"
                            >
                              <Play className="w-3 h-3 fill-current" />
                              Stream
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      )}
                      {rec.message && (
                        <p className="mt-2 text-sm text-[#d8cfc0] italic">&ldquo;{rec.message}&rdquo;</p>
                      )}
                      {imdb && (
                        <a
                          href={imdb}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 text-xs text-[#b8ae9e] hover:text-[#f0c078]"
                        >
                          View on IMDb
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Select destination watchlist"
                        value={targetListByRec[rec.id] || targetLists[0]?.id || ''}
                        onChange={(e) =>
                          setTargetListByRec((prev) => ({ ...prev, [rec.id]: Number(e.target.value) }))
                        }
                        className="flex-1 min-w-[120px] min-h-[38px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-2.5 text-xs text-[#f4efe6]"
                      >
                        {targetLists.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={busy || targetLists.length === 0}
                        onClick={() => void handleAddToWatchlist(rec)}
                        className="min-h-[38px] px-3.5 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Send a suggestion */}
      <section className="pt-4 border-t border-[#f4efe6]/10 grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSend}
          className="lg:col-span-5 rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-5 space-y-4"
        >
          <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">Suggest a Movie</h3>
          {otherUsers.length === 0 && !hasEnabledSocial ? (
            <p className="text-sm text-[#a59b8b]">
              Invite or register another user account to send movie recommendations.
            </p>
          ) : (
            <>
              {otherUsers.length > 0 && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-[#d8cfc0]">
                    Send to {toUserIds.length > 0 ? `(${toUserIds.length} selected)` : '*'}
                  </label>
                  {otherUsers.length > 1 && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setToUserIds(otherUsers.map((u) => u.id))}
                        className="text-[#f0c078] hover:underline"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => setToUserIds([])}
                        className="text-[#a59b8b] hover:text-[#f4efe6]"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>
                <div className="max-h-40 overflow-y-auto rounded-lg bg-[#14110f] border border-[#f4efe6]/14 divide-y divide-[#f4efe6]/6">
                  {otherUsers.map((u) => {
                    const checked = toUserIds.includes(u.id);
                    return (
                      <label
                        key={u.id}
                        className="flex items-center gap-2.5 px-3 py-2 text-xs text-[#f4efe6] hover:bg-[#1f1a16] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRecipient(u.id)}
                          className="w-4 h-4 accent-[#d4943a] shrink-0"
                        />
                        <span className="font-medium truncate">{u.name}</span>
                        <span className="text-[#8f8576] truncate">{u.email}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              )}

              {/* Pick from existing database */}
              {movies.length > 0 && (
                <div className="space-y-2 rounded-lg bg-[#14110f] border border-[#f4efe6]/10 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="rec-library-search" className="text-xs font-medium text-[#d8cfc0]">
                      Pick from library (optional)
                    </label>
                    {selectedLibraryMovie && (
                      <button
                        type="button"
                        onClick={clearSelectedLibraryMovie}
                        className="text-[11px] text-[#a59b8b] hover:text-[#f4efe6] underline underline-offset-2"
                      >
                        Unlink
                      </button>
                    )}
                  </div>

                  {selectedLibraryMovie ? (
                    <div className="flex items-center gap-2.5 text-xs text-[#f0c888]">
                      {safeExternalUrl(selectedLibraryMovie.posterUrl) && (
                        <img
                          src={safeExternalUrl(selectedLibraryMovie.posterUrl)!}
                          alt={selectedLibraryMovie.title}
                          referrerPolicy="no-referrer"
                          className="w-8 h-12 rounded object-cover shrink-0 border border-[#f4efe6]/12"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-[#f4efe6] truncate">
                          {selectedLibraryMovie.title}
                          {selectedLibraryMovie.year ? ` (${selectedLibraryMovie.year})` : ''}
                        </div>
                        <div className="text-[11px] text-[#a59b8b] truncate">
                          {selectedLibraryMovie.listName}
                          {selectedLibraryMovie.platformName ? ` · ${selectedLibraryMovie.platformName}` : ''}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#8f8576] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="rec-library-search"
                          type="search"
                          value={libraryQuery}
                          onChange={(e) => setLibraryQuery(e.target.value)}
                          placeholder="Search saved movies to suggest…"
                          className="w-full min-h-[38px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 pl-9 pr-3 text-xs text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                        />
                      </div>
                      {(libraryQuery.trim().length > 0 || movies.length <= 12) && (
                        <div className="max-h-40 overflow-y-auto divide-y divide-[#f4efe6]/8 rounded-lg border border-[#f4efe6]/10 bg-[#1a1613]">
                          {uniqueLibraryMovies.length === 0 ? (
                            <div className="px-3 py-2.5 text-xs text-[#8f8576]">
                              No saved movies match &ldquo;{libraryQuery}&rdquo;.
                            </div>
                          ) : (
                            uniqueLibraryMovies.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => applyLibraryMovie(m)}
                                className="w-full px-3 py-2 text-left hover:bg-[#2a221c] flex items-center justify-between gap-2 transition-colors"
                              >
                                <span className="text-xs font-medium text-[#f4efe6] truncate">
                                  {m.title}
                                  {m.year ? ` (${m.year})` : ''}
                                </span>
                                <span className="text-[11px] text-[#a59b8b] shrink-0 truncate max-w-[140px]">
                                  {m.platformName || m.listName}
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-[#d8cfc0] mb-1">Movie Title *</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Movie title"
                    className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#d8cfc0] mb-1">Year</label>
                  <input
                    type="number"
                    min={1888}
                    max={2035}
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    placeholder="2024"
                    className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 font-mono text-sm text-[#f4efe6]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="rec-platform" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                    Streaming Platform
                  </label>
                  <select
                    id="rec-platform"
                    value={platformId}
                    onChange={(e) => setPlatformId(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-2.5 text-sm text-[#f4efe6]"
                  >
                    <option value="">Not specified</option>
                    {platforms.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="rec-platform-url" className="block text-xs font-medium text-[#d8cfc0]">
                      Streaming URL
                    </label>
                    {safeExternalUrl(platformUrl) && (
                      <a
                        href={safeExternalUrl(platformUrl)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[#f0c078] hover:underline"
                      >
                        Test
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <input
                    id="rec-platform-url"
                    type="url"
                    value={platformUrl}
                    onChange={(e) => setPlatformUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#d8cfc0] mb-1">Message</label>
                <textarea
                  rows={2}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Why they might enjoy it…"
                  className="w-full rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 py-2 text-sm text-[#f4efe6] resize-none"
                />
              </div>
              {otherUsers.length > 0 && (
                <button
                  type="submit"
                  disabled={busy || toUserIds.length === 0}
                  className="w-full min-h-[44px] rounded-lg bg-[#d4943a] text-[#14110f] text-sm font-semibold hover:bg-[#e3a84f] inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  {toUserIds.length > 1
                    ? `Send to ${toUserIds.length} Users`
                    : 'Send Recommendation'}
                </button>
              )}

              {hasEnabledSocial && (
                <div className={otherUsers.length > 0 ? 'pt-3 border-t border-[#f4efe6]/10' : ''}>
                  <SocialShareButtons
                    settings={socialShareSettings}
                    publicBaseUrl={publicBaseUrl}
                    movieId={selectedLibraryMovie?.id ?? null}
                    movieShareToken={selectedLibraryMovie?.shareToken}
                    senderName={currentUser.name}
                    movieTitle={title}
                    movieYear={year ? Number(year) : null}
                    message={message}
                    platformName={
                      platformId
                        ? platforms.find((p) => String(p.id) === platformId)?.name || ''
                        : selectedLibraryMovie?.platformName || ''
                    }
                    platformUrl={platformUrl}
                    imdbId={imdbId}
                    imdbUrl={imdbUrl}
                    heading={
                      otherUsers.length > 0
                        ? 'Or share via messaging & social'
                        : 'Share via messaging & social'
                    }
                  />
                </div>
              )}
            </>
          )}
        </form>

        <div className="lg:col-span-7 space-y-3">
          <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">Sent Suggestions</h3>
          {sent.length === 0 ? (
            <p className="text-sm text-[#a59b8b]">You haven&apos;t sent any movie suggestions yet.</p>
          ) : (
            <div className="divide-y divide-[#f4efe6]/8 rounded-xl bg-[#1a1613] border border-[#f4efe6]/12">
              {sent.map((rec) => {
                const streamUrl = safeExternalUrl(rec.platformUrl);
                const linkedMovie = (() => {
                  if (rec.movieId) {
                    const byId = movies.find((m) => m.id === rec.movieId);
                    if (byId) return byId;
                  }
                  if (rec.imdbId) {
                    const needle = rec.imdbId.trim().toLowerCase();
                    const byImdb = movies.find((m) => m.imdbId && m.imdbId.trim().toLowerCase() === needle);
                    if (byImdb) return byImdb;
                  }
                  const titleNeedle = rec.title.trim().toLowerCase();
                  return movies.find(
                    (m) =>
                      m.title.trim().toLowerCase() === titleNeedle &&
                      (rec.year == null || m.year === rec.year)
                  );
                })();
                return (
                  <div key={rec.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#f4efe6] truncate">
                        {(linkedMovie && onOpenMovie) || (rec.movieId && onOpenMovieById) ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (linkedMovie && onOpenMovie) onOpenMovie(linkedMovie);
                              else if (rec.movieId && onOpenMovieById) {
                                onOpenMovieById(rec.movieId, rec.id);
                              }
                            }}
                            title={`View details for ${rec.title}`}
                            className="text-left text-[#f4efe6] hover:text-[#f0c078] hover:underline underline-offset-2 transition-colors truncate max-w-full"
                          >
                            {rec.title}
                            {rec.year ? ` (${rec.year})` : ''}
                          </button>
                        ) : (
                          <>
                            {rec.title}
                            {rec.year ? ` (${rec.year})` : ''}
                          </>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#a59b8b]">
                        <span>To {rec.toUserName} · {rec.status}</span>
                        {rec.platformName && (
                          <span className="text-[#d8cfc0]">· {rec.platformName}</span>
                        )}
                        {streamUrl && (
                          <a
                            href={streamUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#f0c078] hover:text-[#f4efe6] font-medium hover:underline"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            Stream
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={resendingId === rec.id}
                        onClick={() => void handleResend(rec)}
                        aria-label={`Resend suggestion for ${rec.title} to ${rec.toUserName}`}
                        title={`Resend email to ${rec.toUserName}`}
                        className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-[#f0c078] hover:text-[#f4efe6] hover:bg-[#2a231d] border border-[#f4efe6]/10 inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <RotateCw className={`w-3.5 h-3.5 ${resendingId === rec.id ? 'animate-spin' : ''}`} />
                        <span className="hidden sm:inline">
                          {resendingId === rec.id ? 'Sending…' : 'Resend'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRecToDelete(rec)}
                        aria-label="Delete suggestion"
                        className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#a59b8b] hover:text-[#f49f9f] hover:bg-[#9f2b2b]/20"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(recToDelete)}
        title="Delete Recommendation"
        description={`Remove your recommendation of "${recToDelete?.title}"?`}
        busy={busy}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setRecToDelete(null)}
      />
    </div>
  );
};
