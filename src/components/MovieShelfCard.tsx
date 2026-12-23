import React, { useEffect, useState } from 'react';
import { Check, Disc3, Film, Play, Star, Tv } from 'lucide-react';
import { safeExternalUrl } from '../lib/api';
import type { Movie } from '../types';

interface MovieShelfCardProps {
  movie: Movie;
  isSharedShelf?: boolean;
  selectMode?: boolean;
  selected?: boolean;
  canEdit?: boolean;
  onToggleSelect?: (movie: Movie) => void;
  onOpen: (movie: Movie) => void;
  onToggleWatched: (movie: Movie) => void;
}

const SLEEVE_GRADIENTS = [
  'from-[#2d231c] via-[#1c1612] to-[#120e0b]',
  'from-[#1e282e] via-[#161c21] to-[#0f1316]',
  'from-[#2d2124] via-[#1c1518] to-[#120d10]',
  'from-[#232920] via-[#171c16] to-[#10140f]',
];

export const MovieShelfCard: React.FC<MovieShelfCardProps> = ({
  movie,
  isSharedShelf = false,
  selectMode = false,
  selected = false,
  canEdit = true,
  onToggleSelect,
  onOpen,
  onToggleWatched,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [movie.posterUrl]);
  const poster = safeExternalUrl(movie.posterUrl);
  const streamLink = safeExternalUrl(movie.platformUrl);
  const showFallback = !poster || imgFailed;
  const grad = SLEEVE_GRADIENTS[movie.id % SLEEVE_GRADIENTS.length];

  return (
    <article className="group relative flex flex-col w-full">
      {/* Upright rental store case */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => (selectMode && onToggleSelect ? onToggleSelect(movie) : onOpen(movie))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (selectMode && onToggleSelect) onToggleSelect(movie);
            else onOpen(movie);
          }
        }}
        className={`relative aspect-[2/3] w-full rounded-[3px] overflow-hidden cursor-pointer movie-case border transition-all ${
          selected
            ? 'border-[#d4943a] ring-2 ring-[#d4943a]/70'
            : isSharedShelf
              ? 'border-[#5ea3a3]/25'
              : 'border-[#f4efe6]/12'
        } bg-[#1c1815]`}
      >
        {showFallback ? (
          <div className={`w-full h-full bg-gradient-to-br ${grad} p-3 flex flex-col justify-between`}>
            <div className="flex items-center justify-between text-[10px] font-mono text-[#b8ae9e]/80">
              <span>{movie.year || 'FILM'}</span>
              <Film className="w-3.5 h-3.5 text-[#d4943a]/70" />
            </div>
            <div className="my-auto text-center px-1">
              <p className="font-display text-lg leading-tight tracking-wide text-[#f4efe6] line-clamp-4">
                {movie.title}
              </p>
              {movie.director && (
                <p className="mt-1.5 text-[11px] text-[#b8ae9e] truncate">{movie.director}</p>
              )}
            </div>
            <div className="pt-2 border-t border-[#f4efe6]/10 text-[10px] text-[#d4943a]/90 text-center truncate">
              {movie.platformName}
            </div>
          </div>
        ) : (
          <img
            src={poster}
            alt={`${movie.title} poster`}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        )}

        {/* Plastic rental case spine & sheen */}
        <div className="pointer-events-none absolute inset-0 movie-case-sheen" />

        {/* Subtle bottom scrim when watched or rated */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />

        {/* Top-left bulk selection checkbox when select mode is active */}
        {selectMode && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect?.(movie);
            }}
            aria-label={selected ? `Deselect ${movie.title}` : `Select ${movie.title}`}
            className="absolute top-0 left-0 min-w-[40px] min-h-[40px] flex items-start justify-start p-2 z-10 focus-visible:outline-offset-[-2px]"
          >
            <span
              className={`w-6 h-6 rounded border-2 flex items-center justify-center transition-colors shadow-md ${
                selected
                  ? 'bg-[#d4943a] border-[#f0c078] text-[#14110f]'
                  : 'bg-black/75 border-[#f4efe6]/70 text-transparent hover:border-[#d4943a]'
              }`}
            >
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            </span>
          </button>
        )}

        {/* Top-right watched indicator (interactive only for creator or admin) */}
        {canEdit ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (selectMode && onToggleSelect) {
                onToggleSelect(movie);
                return;
              }
              onToggleWatched(movie);
            }}
            aria-label={movie.watched ? `Mark ${movie.title} as unwatched` : `Mark ${movie.title} as watched`}
            title={movie.watched ? 'Watched — click to mark unwatched' : 'Mark as watched'}
            className={`absolute top-0 right-0 min-w-[40px] min-h-[40px] flex items-start justify-end p-2 focus-visible:outline-offset-[-2px] ${
              selectMode ? 'opacity-40 pointer-events-none' : ''
            }`}
          >
            <span
              className={`w-6 h-6 rounded border flex items-center justify-center transition-colors shadow-md ${
                movie.watched
                  ? 'bg-[#d4943a] border-[#f0c078] text-[#14110f]'
                  : 'bg-black/65 border-[#f4efe6]/55 text-transparent hover:border-[#d4943a]'
              }`}
            >
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            </span>
          </button>
        ) : movie.watched ? (
          <div
            title="Watched"
            className="pointer-events-none absolute top-0 right-0 p-2"
          >
            <span className="w-6 h-6 rounded border bg-[#d4943a]/90 border-[#f0c078] text-[#14110f] flex items-center justify-center shadow-md">
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            </span>
          </div>
        ) : null}

        {/* Bottom rating / watched text inside sleeve */}
        <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 text-[11px] font-medium">
          <span className="truncate text-[#f4efe6]/95 drop-shadow">
            {movie.watched ? 'Watched' : movie.year || 'Unwatched'}
          </span>
          {movie.avgRating !== null && (
            <span className="inline-flex items-center gap-1 text-[#f0c078] font-mono tabular-nums shrink-0 drop-shadow">
              <Star className="w-3 h-3 fill-[#f0c078]" />
              {movie.avgRating.toFixed(1)}
            </span>
          )}
        </div>
      </div>

      {/* Case title & unboxed metadata below the shelf edge */}
      <div className="mt-2.5 px-0.5">
        <button
          type="button"
          onClick={() => (selectMode && onToggleSelect ? onToggleSelect(movie) : onOpen(movie))}
          className="text-left w-full text-sm font-semibold leading-snug text-[#f4efe6] hover:text-[#e3a84f] transition-colors truncate block"
        >
          {movie.title}
        </button>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-[#a59b8b]">
          <div className="flex items-center gap-1.5 min-w-0">
            {movie.platformType === 'physical' ? (
              <Disc3 className="w-3 h-3 shrink-0 text-[#c9b79c]" />
            ) : (
              <Tv className="w-3 h-3 shrink-0 text-[#d4943a]/85" />
            )}
            <span className="truncate">{movie.platformName}</span>
          </div>
          {streamLink && (
            <a
              href={streamLink}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              title={`Stream ${movie.title}`}
              aria-label={`Stream ${movie.title}`}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#f0c078] hover:text-[#f4efe6] shrink-0 whitespace-nowrap transition-colors"
            >
              <Play className="w-3 h-3 fill-current" />
              Stream
            </a>
          )}
        </div>
      </div>
    </article>
  );
};
