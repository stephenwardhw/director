import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Disc3,
  ExternalLink,
  Film,
  ListPlus,
  MapPin,
  Pencil,
  Play,
  Send,
  Star,
  Trash2,
  Tv,
  User as UserIcon,
  X,
} from 'lucide-react';
import { ApiError, apiRequest, safeExternalUrl } from '../lib/api';
import { getEnabledSocialPlatforms } from '../lib/socialShare';
import type { Movie, MovieList, MovieReview, SocialShareSettings, User } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { SocialShareButtons } from './SocialShareButtons';

interface MovieDetailModalProps {
  movie: Movie | null;
  currentUser: User;
  users: User[];
  lists: MovieList[];
  socialShareSettings?: SocialShareSettings | null;
  publicBaseUrl?: string;
  onClose: () => void;
  onEdit: (movie: Movie) => void;
  onToggleWatched: (movie: Movie) => void;
  onListsChanged: (movie: Movie) => void;
  onDeleted: (movieId: number) => void;
  onReviewChanged: (movieId: number, avgRating: number | null, reviewCount: number) => void;
  onRecommendationSent: () => void;
}

export const MovieDetailModal: React.FC<MovieDetailModalProps> = ({
  movie,
  currentUser,
  users,
  lists,
  socialShareSettings = null,
  publicBaseUrl = '',
  onClose,
  onEdit,
  onToggleWatched,
  onListsChanged,
  onDeleted,
  onReviewChanged,
  onRecommendationSent,
}) => {
  const [reviews, setReviews] = useState<MovieReview[]>([]);
  const [avgRating, setAvgRating] = useState<number | null>(null);
  const [reviewCount, setReviewCount] = useState(0);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [savingReview, setSavingReview] = useState(false);

  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestUserIds, setSuggestUserIds] = useState<number[]>([]);
  const [suggestMsg, setSuggestMsg] = useState('');
  const [sendingSuggest, setSendingSuggest] = useState(false);
  const [myListsOpen, setMyListsOpen] = useState(false);
  const [draftOwnedListIds, setDraftOwnedListIds] = useState<number[]>([]);
  const [savingMyLists, setSavingMyLists] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [confirmDeleteMovie, setConfirmDeleteMovie] = useState(false);
  const [reviewToDelete, setReviewToDelete] = useState<MovieReview | null>(null);
  const [deleting, setDeleting] = useState(false);

  const modalScrollRef = useRef<HTMLDivElement | null>(null);
  const myListsFormRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (!myListsOpen) return;
    const raf = window.requestAnimationFrame(() => {
      const formEl = myListsFormRef.current;
      const scrollEl = modalScrollRef.current;
      if (!formEl) return;
      if (!scrollEl) {
        formEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      const containerRect = scrollEl.getBoundingClientRect();
      const formRect = formEl.getBoundingClientRect();
      const isFullyVisible =
        formRect.top >= containerRect.top + 8 && formRect.bottom <= containerRect.bottom - 8;
      if (isFullyVisible) return;

      const padding = 16;
      let targetTop = scrollEl.scrollTop;
      if (formRect.height <= containerRect.height - padding * 2) {
        if (formRect.bottom > containerRect.bottom - padding) {
          targetTop += formRect.bottom - (containerRect.bottom - padding);
        } else if (formRect.top < containerRect.top + padding) {
          targetTop -= containerRect.top + padding - formRect.top;
        }
      } else {
        targetTop += formRect.top - (containerRect.top + padding);
      }
      scrollEl.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [myListsOpen]);

  const otherUsers = users.filter((u) => u.id !== currentUser.id);
  const ownedLists = lists.filter((l) => l.ownerId === currentUser.id);
  const hasEnabledSocial = getEnabledSocialPlatforms(socialShareSettings).length > 0;

  useEffect(() => {
    if (!movie) return;
    setError(null);
    setNotice(null);
    setSuggestOpen(false);
    setSuggestMsg('');
    setMyListsOpen(false);
    const memberIds = movie.listIds && movie.listIds.length > 0 ? movie.listIds : [movie.listId];
    const ownedSet = new Set(lists.filter((l) => l.ownerId === currentUser.id).map((l) => l.id));
    setDraftOwnedListIds(memberIds.filter((id) => ownedSet.has(id)));
    setSuggestUserIds(otherUsers[0] ? [otherUsers[0].id] : []);
    setAvgRating(movie.avgRating);
    setReviewCount(movie.reviewCount);
    setRating(movie.userReview?.rating || 5);
    setComment(movie.userReview?.comment || '');

    if (movie.isSuggestedOnly) {
      setReviews([]);
      setLoadingReviews(false);
      return;
    }

    setLoadingReviews(true);
    apiRequest<{ reviews: MovieReview[]; avgRating: number | null; reviewCount: number }>(
      `/api/movies/${movie.id}/reviews`
    )
      .then((res) => {
        setReviews(res.reviews);
        setAvgRating(res.avgRating);
        setReviewCount(res.reviewCount);
        const mine = res.reviews.find((r) => r.userId === currentUser.id);
        if (mine) {
          setRating(mine.rating);
          setComment(mine.comment);
        }
      })
      .catch(() => {
        setReviews([]);
      })
      .finally(() => setLoadingReviews(false));
  }, [movie?.id, movie?.isSuggestedOnly, currentUser.id]);

  if (!movie) return null;

  const poster = safeExternalUrl(movie.posterUrl);
  const platformLink = safeExternalUrl(movie.platformUrl);
  const imdbLink = safeExternalUrl(movie.imdbUrl);

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingReview(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        reviews: MovieReview[];
        avgRating: number | null;
        reviewCount: number;
      }>(`/api/movies/${movie.id}/reviews`, {
        method: 'POST',
        body: JSON.stringify({ rating, comment }),
      });
      setReviews(res.reviews);
      setAvgRating(res.avgRating);
      setReviewCount(res.reviewCount);
      onReviewChanged(movie.id, res.avgRating, res.reviewCount);
      setNotice('Review saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save review.');
    } finally {
      setSavingReview(false);
    }
  };

  const handleDeleteMovieConfirmed = async () => {
    setDeleting(true);
    try {
      await apiRequest(`/api/movies/${movie.id}`, { method: 'DELETE' });
      setConfirmDeleteMovie(false);
      onDeleted(movie.id);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete movie.');
      setConfirmDeleteMovie(false);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteReviewConfirmed = async () => {
    if (!reviewToDelete) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/reviews/${reviewToDelete.id}`, { method: 'DELETE' });
      const res = await apiRequest<{
        reviews: MovieReview[];
        avgRating: number | null;
        reviewCount: number;
      }>(`/api/movies/${movie.id}/reviews`);
      setReviews(res.reviews);
      setAvgRating(res.avgRating);
      setReviewCount(res.reviewCount);
      onReviewChanged(movie.id, res.avgRating, res.reviewCount);
      if (reviewToDelete.userId === currentUser.id) {
        setComment('');
        setRating(5);
      }
      setReviewToDelete(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete review.');
      setReviewToDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const toggleSuggestUser = (id: number) => {
    setSuggestUserIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSendSuggest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (suggestUserIds.length === 0) return;
    setSendingSuggest(true);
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
          toUserIds: suggestUserIds,
          movieId: movie.id,
          title: movie.title,
          year: movie.year,
          posterUrl: movie.posterUrl,
          imdbId: movie.imdbId,
          imdbUrl: movie.imdbUrl,
          platformId: movie.platformId,
          platformUrl: movie.platformUrl,
          message: suggestMsg.trim(),
        }),
      });
      const total = res.count ?? suggestUserIds.length;
      const emailed = res.emailSentCount ?? (res.emailStatus === 'sent' ? total : 0);
      setSuggestOpen(false);
      setSuggestMsg('');
      if (total === 1) {
        if (emailed === 1) {
          setNotice('Movie recommendation sent and emailed.');
        } else if (res.emailStatus === 'failed') {
          setNotice('Movie recommendation saved, though the email could not be sent.');
        } else {
          setNotice('Movie recommendation sent.');
        }
      } else if (emailed > 0) {
        setNotice(`Sent suggestion to ${total} users (${emailed} emailed).`);
      } else {
        setNotice(`Sent suggestion to ${total} users.`);
      }
      onRecommendationSent();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to send recommendation.');
    } finally {
      setSendingSuggest(false);
    }
  };

  const isSuggestedOnly = Boolean(movie.isSuggestedOnly);
  const movieMemberIds = isSuggestedOnly
    ? []
    : movie.listIds && movie.listIds.length > 0
      ? movie.listIds
      : [movie.listId];
  const ownedListIdSet = new Set(ownedLists.map((l) => l.id));
  const currentOwnedIds = movieMemberIds.filter((id) => ownedListIdSet.has(id));
  const otherUsersListCount = movieMemberIds.filter((id) => !ownedListIdSet.has(id)).length;
  const isOtherUsersMovie = movie.addedBy !== currentUser.id;
  const canEdit = !isSuggestedOnly && (currentUser.role === 'admin' || movie.addedBy === currentUser.id);
  const wouldLeaveEmpty = !isSuggestedOnly && draftOwnedListIds.length === 0 && otherUsersListCount === 0;

  const openMyListsPanel = () => {
    setSuggestOpen(false);
    setError(null);
    setNotice(null);
    if (!myListsOpen) {
      setDraftOwnedListIds(currentOwnedIds);
    }
    setMyListsOpen((v) => !v);
  };

  const toggleDraftOwnedList = (listId: number) => {
    setDraftOwnedListIds((prev) =>
      prev.includes(listId) ? prev.filter((id) => id !== listId) : [...prev, listId]
    );
  };

  const handleSaveMyLists = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSuggestedOnly && draftOwnedListIds.length === 0) {
      setError('Select at least one of your lists to add this movie.');
      return;
    }
    if (wouldLeaveEmpty) {
      setError('A movie must stay in at least one list. Delete it if you want to remove it completely.');
      return;
    }
    setSavingMyLists(true);
    setError(null);
    setNotice(null);
    try {
      const res = isSuggestedOnly
        ? await apiRequest<{ movie: Movie }>('/api/movies', {
            method: 'POST',
            body: JSON.stringify({
              listIds: draftOwnedListIds,
              title: movie.title,
              year: movie.year,
              director: movie.director,
              genre: movie.genre,
              runtimeMinutes: movie.runtimeMinutes,
              synopsis: movie.synopsis,
              posterUrl: movie.posterUrl,
              imdbId: movie.imdbId,
              imdbUrl: movie.imdbUrl,
              platformId: movie.platformId,
              platformUrl: movie.platformUrl,
              watched: false,
            }),
          })
        : await apiRequest<{ movie: Movie }>(`/api/movies/${movie.id}/my-lists`, {
            method: 'PUT',
            body: JSON.stringify({ listIds: draftOwnedListIds }),
          });
      onListsChanged(res.movie);
      setMyListsOpen(false);
      setNotice(
        draftOwnedListIds.length === 0
          ? 'Removed from your lists.'
          : draftOwnedListIds.length === 1
            ? 'Saved to your list.'
            : `Saved to ${draftOwnedListIds.length} of your lists.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update your lists.');
    } finally {
      setSavingMyLists(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 pt-safe flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label={movie.title}
      >
        <div className="w-full sm:max-w-3xl max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#1a1613] border border-[#f4efe6]/12 shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#f4efe6]/10 shrink-0">
            <span className="text-xs font-medium text-[#b8ae9e] truncate">
              {movie.listNames && movie.listNames.length > 0 ? movie.listNames.join(', ') : movie.listName}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close movie details"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div ref={modalScrollRef} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
            {error && (
              <div className="rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-4 py-2.5 text-sm text-[#f7b2b2]">
                {error}
              </div>
            )}
            {notice && (
              <div className="rounded-lg border border-[#d4943a]/35 bg-[#d4943a]/10 px-4 py-2.5 text-sm text-[#f0c888]">
                {notice}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-6">
              <div className="w-36 sm:w-44 shrink-0 mx-auto sm:mx-0">
                <div className="aspect-[2/3] w-full rounded overflow-hidden movie-case border border-[#f4efe6]/14 bg-[#241e19]">
                  {poster ? (
                    <img
                      src={poster}
                      alt={`${movie.title} poster`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-[#2d231c] to-[#14110f]">
                      <Film className="w-8 h-8 text-[#d4943a]/70 mb-2" />
                      <span className="font-display text-lg text-[#f4efe6]">{movie.title}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex-1 min-w-0">
                <h2 className="font-display text-3xl sm:text-4xl leading-tight tracking-wide text-[#f4efe6]">
                  {movie.title}
                </h2>
                <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#b8ae9e]">
                  {movie.year && <span className="font-mono tabular-nums">{movie.year}</span>}
                  {movie.runtimeMinutes && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{movie.runtimeMinutes} min</span>
                    </>
                  )}
                  {movie.genre && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{movie.genre}</span>
                    </>
                  )}
                  {movie.director && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Dir. {movie.director}</span>
                    </>
                  )}
                </div>

                {/* Average rating readout */}
                <div className="mt-4 flex items-center gap-2 text-sm">
                  <Star className="w-4 h-4 text-[#e3a84f] fill-[#e3a84f]" />
                  <span className="font-mono tabular-nums font-semibold text-[#f4efe6]">
                    {avgRating !== null ? avgRating.toFixed(1) : '—'}
                  </span>
                  <span className="text-xs text-[#a59b8b]">
                    {reviewCount === 0
                      ? 'No ratings yet'
                      : `${reviewCount} ${reviewCount === 1 ? 'review' : 'reviews'}`}
                  </span>
                </div>

                {movie.synopsis && (
                  <p className="mt-4 text-sm leading-relaxed text-[#d8cfc0]">{movie.synopsis}</p>
                )}

                {/* Availability & physical location */}
                <div className="mt-5 space-y-2 text-sm text-[#d8cfc0]">
                  <div className="flex items-center gap-2">
                    {movie.platformType === 'physical' ? (
                      <Disc3 className="w-4 h-4 text-[#d4943a]" />
                    ) : (
                      <Tv className="w-4 h-4 text-[#d4943a]" />
                    )}
                    <span className="font-medium">{movie.platformName}</span>
                    {platformLink && (
                      <a
                        href={platformLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-1 inline-flex items-center gap-1 text-xs text-[#f0c078] hover:underline truncate"
                      >
                        {(() => {
                          try {
                            return new URL(platformLink).hostname.replace(/^www\./, '');
                          } catch {
                            return 'Open stream';
                          }
                        })()}
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    )}
                  </div>
                  {movie.physicalLocation && (
                    <div className="flex items-center gap-2 text-xs text-[#b8ae9e]">
                      <MapPin className="w-3.5 h-3.5" />
                      <span>{movie.physicalLocation}</span>
                    </div>
                  )}
                  {movie.barcode && (
                    <div className="text-xs font-mono text-[#8f8576] tabular-nums">
                      Barcode: {movie.barcode}
                    </div>
                  )}
                  <div className="flex items-center gap-2 text-xs text-[#a59b8b]">
                    <UserIcon className="w-3.5 h-3.5 shrink-0 text-[#8f8576]" />
                    <span>
                      Created by{' '}
                      <span className="font-medium text-[#e8dfcf]">{movie.addedByName}</span>
                      {movie.addedBy === currentUser.id && (
                        <span className="text-[#8f8576]"> (you)</span>
                      )}
                    </span>
                  </div>
                </div>

                {/* Action buttons */}
                <div className="mt-6 flex flex-wrap items-center gap-2">
                  {platformLink && (
                    <a
                      href={platformLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-4 rounded-lg text-xs font-semibold bg-[#d4943a] text-[#14110f] hover:bg-[#e3a84f] inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Stream Now
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}

                  {!isSuggestedOnly && (
                    <button
                      type="button"
                      onClick={() => onToggleWatched(movie)}
                      className={`min-h-[42px] px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                        movie.watched && !platformLink
                          ? 'bg-[#d4943a] text-[#14110f] hover:bg-[#e3a84f]'
                          : movie.watched
                            ? 'bg-[#2e241b] text-[#f0c078] border border-[#d4943a]/50 hover:bg-[#3a2d22]'
                            : 'bg-[#2a231d] text-[#f4efe6] border border-[#f4efe6]/15 hover:bg-[#382f27]'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                      {movie.watched ? 'Watched' : 'Mark Watched'}
                    </button>
                  )}

                  {imdbLink && (
                    <a
                      href={imdbLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-3.5 rounded-lg text-xs font-medium text-[#f0c078] bg-[#2a231d] hover:bg-[#382f27] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      IMDb
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={openMyListsPanel}
                    className={`min-h-[42px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      currentOwnedIds.length === 0 && isOtherUsersMovie
                        ? 'bg-[#1e3131] border border-[#5ea3a3]/55 text-[#9ee0e0] hover:bg-[#274040]'
                        : myListsOpen
                          ? 'bg-[#2e241b] border border-[#d4943a]/55 text-[#f0c078]'
                          : 'bg-[#2a231d] border border-[#f4efe6]/12 text-[#f4efe6] hover:bg-[#382f27]'
                    }`}
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    {currentOwnedIds.length > 0
                      ? `My Lists (${currentOwnedIds.length})`
                      : 'Add to My Lists'}
                  </button>

                  {(otherUsers.length > 0 || hasEnabledSocial) && (
                    <button
                      type="button"
                      onClick={() => {
                        setMyListsOpen(false);
                        setSuggestOpen((v) => !v);
                      }}
                      className="min-h-[42px] px-3.5 rounded-lg text-xs font-medium text-[#f4efe6] bg-[#2a231d] hover:bg-[#382f27] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Suggest
                    </button>
                  )}

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => onEdit(movie)}
                      className="min-h-[42px] px-3.5 rounded-lg text-xs font-medium text-[#f4efe6] bg-[#2a231d] hover:bg-[#382f27] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  )}

                  {!isSuggestedOnly && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteMovie(true)}
                      className="min-h-[42px] px-3.5 rounded-lg text-xs font-medium text-[#f49f9f] bg-[#9f2b2b]/20 hover:bg-[#9f2b2b]/35 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )}
                </div>

                {myListsOpen && (
                  <form
                    ref={myListsFormRef}
                    onSubmit={handleSaveMyLists}
                    className="mt-4 scroll-mt-4 rounded-xl bg-[#14110f] border border-[#d4943a]/25 p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#f0c078]">
                        Save to your lists
                      </span>
                      {otherUsersListCount > 0 && (
                        <span className="text-[11px] text-[#8f8576]">
                          Other users&apos; lists stay unchanged
                        </span>
                      )}
                    </div>

                    {ownedLists.length === 0 ? (
                      <p className="text-xs text-[#a59b8b]">
                        You don&apos;t have any lists yet. Create a shelf in Lists &amp; Groups first.
                      </p>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {ownedLists.map((l) => {
                          const checked = draftOwnedListIds.includes(l.id);
                          return (
                            <button
                              key={l.id}
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              onClick={() => toggleDraftOwnedList(l.id)}
                              className={`w-full px-3 py-2 rounded-lg text-left text-sm flex items-center gap-2.5 border transition-colors ${
                                checked
                                  ? 'bg-[#2b221a] border-[#d4943a]/40 text-[#f4efe6] font-medium'
                                  : 'bg-[#1a1613] border-[#f4efe6]/10 text-[#d8cfc0] hover:bg-[#231d18]'
                              }`}
                            >
                              <span
                                className={`w-4 h-4 rounded border shrink-0 flex items-center justify-center ${
                                  checked
                                    ? 'bg-[#d4943a] border-[#d4943a] text-[#14110f]'
                                    : 'border-[#f4efe6]/30 bg-[#14110f]'
                                }`}
                                aria-hidden="true"
                              >
                                {checked && <Check className="w-3 h-3 stroke-[3]" />}
                              </span>
                              <span className="truncate flex-1">{l.name}</span>
                              {l.shareScope !== 'private' && (
                                <span className="text-[10px] text-[#a59b8b] shrink-0">
                                  Shared
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {wouldLeaveEmpty && ownedLists.length > 0 && (
                      <p className="text-[11px] text-[#f0a29a]">
                        Keep at least one list selected (or delete the movie to remove it completely).
                      </p>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setMyListsOpen(false)}
                        className="px-3 py-1.5 text-xs text-[#b8ae9e] hover:text-[#f4efe6]"
                      >
                        Cancel
                      </button>
                      {ownedLists.length > 0 && (
                        <button
                          type="submit"
                          disabled={
                            savingMyLists ||
                            wouldLeaveEmpty ||
                            (isSuggestedOnly && draftOwnedListIds.length === 0)
                          }
                          className="px-4 py-1.5 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] disabled:opacity-50"
                        >
                          {savingMyLists ? 'Saving…' : isSuggestedOnly ? 'Add to Shelf' : 'Save Lists'}
                        </button>
                      )}
                    </div>
                  </form>
                )}

                {suggestOpen && (otherUsers.length > 0 || hasEnabledSocial) && (
                  <div className="mt-4 rounded-xl bg-[#14110f] border border-[#f4efe6]/12 p-3.5 space-y-3.5">
                    {otherUsers.length > 0 && (
                      <form onSubmit={handleSendSuggest} className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-medium text-[#f0c078]">
                            Suggest to {suggestUserIds.length > 0 ? `(${suggestUserIds.length} selected)` : 'users'}
                          </div>
                          {otherUsers.length > 1 && (
                            <div className="flex items-center gap-2 text-[11px]">
                              <button
                                type="button"
                                onClick={() => setSuggestUserIds(otherUsers.map((u) => u.id))}
                                className="text-[#f0c078] hover:underline"
                              >
                                All
                              </button>
                              <button
                                type="button"
                                onClick={() => setSuggestUserIds([])}
                                className="text-[#a59b8b] hover:text-[#f4efe6]"
                              >
                                Clear
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="max-h-36 overflow-y-auto rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 divide-y divide-[#f4efe6]/6">
                          {otherUsers.map((u) => {
                            const checked = suggestUserIds.includes(u.id);
                            return (
                              <label
                                key={u.id}
                                className="flex items-center gap-2.5 px-3 py-2 text-xs text-[#f4efe6] hover:bg-[#241e19] cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleSuggestUser(u.id)}
                                  className="w-4 h-4 accent-[#d4943a] shrink-0"
                                />
                                <span className="truncate font-medium">{u.name}</span>
                                <span className="truncate text-[#8f8576]">{u.email}</span>
                              </label>
                            );
                          })}
                        </div>
                        <input
                          type="text"
                          value={suggestMsg}
                          onChange={(e) => setSuggestMsg(e.target.value)}
                          placeholder="Optional note (e.g. Think you'll love the soundtrack)"
                          className="w-full min-h-[40px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a]"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSuggestOpen(false)}
                            className="px-3 py-1.5 text-xs text-[#b8ae9e] hover:text-[#f4efe6]"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={sendingSuggest || suggestUserIds.length === 0}
                            className="px-4 py-1.5 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] disabled:opacity-50"
                          >
                            {sendingSuggest
                              ? 'Sending…'
                              : suggestUserIds.length > 1
                                ? `Send to ${suggestUserIds.length} Users`
                                : 'Send Suggestion'}
                          </button>
                        </div>
                      </form>
                    )}

                    {hasEnabledSocial && (
                      <div className={otherUsers.length > 0 ? 'pt-3 border-t border-[#f4efe6]/10 space-y-2.5' : 'space-y-2.5'}>
                        {otherUsers.length === 0 && (
                          <input
                            type="text"
                            value={suggestMsg}
                            onChange={(e) => setSuggestMsg(e.target.value)}
                            placeholder="Optional note (e.g. Think you'll love the soundtrack)"
                            className="w-full min-h-[40px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a]"
                          />
                        )}
                        <SocialShareButtons
                          settings={socialShareSettings}
                          publicBaseUrl={publicBaseUrl}
                          movieId={movie.id}
                          movieShareToken={movie.shareToken}
                          senderName={currentUser.name}
                          movieTitle={movie.title}
                          movieYear={movie.year}
                          message={suggestMsg}
                          platformName={movie.platformName}
                          platformUrl={movie.platformUrl}
                          imdbId={movie.imdbId}
                          imdbUrl={movie.imdbUrl}
                          heading={otherUsers.length > 0 ? 'Or share via messaging & social' : 'Share via messaging & social'}
                        />
                        {otherUsers.length === 0 && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => setSuggestOpen(false)}
                              className="px-3 py-1 text-xs text-[#b8ae9e] hover:text-[#f4efe6]"
                            >
                              Close
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Ratings & Reviews */}
            {isSuggestedOnly ? (
              <section className="pt-4 border-t border-[#f4efe6]/10">
                <p className="text-xs text-[#a59b8b]">
                  This movie isn&apos;t on any of your shelves yet. Click <span className="text-[#f0c078] font-medium">Add to My Lists</span> above to save it to your library, track whether you&apos;ve watched it, and add reviews.
                </p>
              </section>
            ) : (
            <section className="pt-5 border-t border-[#f4efe6]/10 space-y-4">
              <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">Ratings &amp; Reviews</h3>

              <form onSubmit={handleSaveReview} className="rounded-xl bg-[#14110f] border border-[#f4efe6]/10 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-medium text-[#d8cfc0]">Your rating</span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((starVal) => (
                      <button
                        key={starVal}
                        type="button"
                        onClick={() => setRating(starVal)}
                        aria-label={`Rate ${starVal} out of 5 stars`}
                        className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded hover:bg-[#2a231d]"
                      >
                        <Star
                          className={`w-5 h-5 ${
                            starVal <= rating
                              ? 'text-[#e3a84f] fill-[#e3a84f]'
                              : 'text-[#5b5247]'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Write a quick review or impression…"
                  className="w-full rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3 py-2 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none resize-none"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingReview}
                    className="min-h-[40px] px-4 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] transition-colors disabled:opacity-50"
                  >
                    {savingReview ? 'Saving…' : 'Save Review'}
                  </button>
                </div>
              </form>

              {loadingReviews ? (
                <p className="text-xs text-[#a59b8b]">Loading reviews…</p>
              ) : reviews.length === 0 ? (
                <p className="text-xs text-[#a59b8b]">Be the first to rate this movie.</p>
              ) : (
                <div className="divide-y divide-[#f4efe6]/8">
                  {reviews.map((rev) => (
                    <div key={rev.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-[#f4efe6]">{rev.userName}</span>
                          <span aria-hidden="true" className="text-[#6f665a]">·</span>
                          <span className="inline-flex items-center gap-0.5 text-[#e3a84f] font-mono tabular-nums">
                            <Star className="w-3 h-3 fill-[#e3a84f]" />
                            {rev.rating}/5
                          </span>
                          <span aria-hidden="true" className="text-[#6f665a]">·</span>
                          <span className="text-[#8f8576] tabular-nums">
                            {new Date(rev.updatedAt).toLocaleDateString()}
                          </span>
                        </div>
                        {rev.comment && (
                          <p className="mt-1.5 text-sm text-[#d8cfc0] leading-relaxed">{rev.comment}</p>
                        )}
                      </div>
                      {(rev.userId === currentUser.id || currentUser.role === 'admin') && (
                        <button
                          type="button"
                          onClick={() => setReviewToDelete(rev)}
                          aria-label="Delete review"
                          className="shrink-0 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#a59b8b] hover:text-[#f49f9f] hover:bg-[#9f2b2b]/20"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteMovie}
        title="Delete Movie"
        description={`Remove "${movie.title}" and all of its reviews from "${movie.listName}"? This cannot be undone.`}
        busy={deleting}
        onConfirm={() => void handleDeleteMovieConfirmed()}
        onCancel={() => setConfirmDeleteMovie(false)}
      />

      <ConfirmDialog
        open={Boolean(reviewToDelete)}
        title="Delete Review"
        description="Permanently remove this rating and review from the database?"
        busy={deleting}
        onConfirm={() => void handleDeleteReviewConfirmed()}
        onCancel={() => setReviewToDelete(null)}
      />
    </>
  );
};
