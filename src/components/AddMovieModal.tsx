import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ExternalLink, Link2, Plus, ScanBarcode, Search, X } from 'lucide-react';
import { ApiError, apiRequest, safeExternalUrl } from '../lib/api';
import {
  MAX_GENRE_LENGTH,
  collectUniqueGenres,
  formatGenres,
  mergeGenres,
  parseGenres,
} from '../lib/genres';
import type { ImdbMatch, InterfaceMode, Movie, MovieList, Platform } from '../types';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface AddMovieModalProps {
  open: boolean;
  lists: MovieList[];
  platforms: Platform[];
  existingGenres?: string[];
  defaultListId?: number | null;
  initialMode?: 'manual' | 'link' | 'barcode';
  interfaceMode?: InterfaceMode;
  editingMovie?: Movie | null;
  onClose: () => void;
  onSaved: (movie: Movie) => void;
}

export const AddMovieModal: React.FC<AddMovieModalProps> = ({
  open,
  lists,
  platforms,
  existingGenres = [],
  defaultListId,
  initialMode = 'manual',
  interfaceMode = 'basic',
  editingMovie = null,
  onClose,
  onSaved,
}) => {
  const isAdvanced = interfaceMode === 'advanced';
  const [entryMode, setEntryMode] = useState<'manual' | 'link' | 'barcode'>(
    !isAdvanced && initialMode === 'barcode' ? 'manual' : initialMode
  );
  const [selectedListIds, setSelectedListIds] = useState<number[]>(() => {
    const fallback = defaultListId || lists[0]?.id;
    return fallback ? [fallback] : [];
  });
  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [director, setDirector] = useState('');
  const [genre, setGenre] = useState('');
  const [runtimeMinutes, setRuntimeMinutes] = useState('');
  const [synopsis, setSynopsis] = useState('');
  const [posterUrl, setPosterUrl] = useState('');
  const [imdbId, setImdbId] = useState('');
  const [imdbUrl, setImdbUrl] = useState('');
  const [platformId, setPlatformId] = useState<string>('');
  const [platformUrl, setPlatformUrl] = useState('');
  const [physicalLocation, setPhysicalLocation] = useState('');
  const [barcode, setBarcode] = useState('');
  const [watched, setWatched] = useState(false);

  const [imdbMatches, setImdbMatches] = useState<ImdbMatch[]>([]);
  const [searchingImdb, setSearchingImdb] = useState(false);
  const [lookingUpImdbId, setLookingUpImdbId] = useState(false);
  const [shareLinkInput, setShareLinkInput] = useState('');
  const [parsingLink, setParsingLink] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState('');
  const [lookingUpBarcode, setLookingUpBarcode] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);
  const [genreMenuOpen, setGenreMenuOpen] = useState(false);
  const [genreInput, setGenreInput] = useState('');
  const [listsMenuOpen, setListsMenuOpen] = useState(false);
  const genreContainerRef = useRef<HTMLDivElement | null>(null);
  const listsContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!genreMenuOpen) return;
    const handleOutside = (event: PointerEvent) => {
      if (
        genreContainerRef.current &&
        !genreContainerRef.current.contains(event.target as Node)
      ) {
        setGenreMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [genreMenuOpen]);

  useEffect(() => {
    if (!listsMenuOpen) return;
    const handleOutside = (event: PointerEvent) => {
      if (
        listsContainerRef.current &&
        !listsContainerRef.current.contains(event.target as Node)
      ) {
        setListsMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [listsMenuOpen]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setStatusNote(null);
    setImdbMatches([]);
    setMoreDetailsOpen(false);
    setGenreMenuOpen(false);
    setGenreInput('');
    setListsMenuOpen(false);
    setEntryMode(
      editingMovie ? 'manual' : !isAdvanced && initialMode === 'barcode' ? 'manual' : initialMode
    );

    if (editingMovie) {
      const initialIds =
        editingMovie.listIds && editingMovie.listIds.length > 0
          ? Array.from(new Set(editingMovie.listIds))
          : editingMovie.listId
            ? [editingMovie.listId]
            : [];
      setSelectedListIds(initialIds);
      setTitle(editingMovie.title);
      setYear(editingMovie.year ? String(editingMovie.year) : '');
      setDirector(editingMovie.director);
      setGenre(formatGenres(parseGenres(editingMovie.genre)));
      setRuntimeMinutes(editingMovie.runtimeMinutes ? String(editingMovie.runtimeMinutes) : '');
      setSynopsis(editingMovie.synopsis);
      setPosterUrl(editingMovie.posterUrl);
      setImdbId(editingMovie.imdbId);
      setImdbUrl(editingMovie.imdbUrl);
      setPlatformId(editingMovie.platformId ? String(editingMovie.platformId) : '');
      setPlatformUrl(editingMovie.platformUrl);
      setPhysicalLocation(editingMovie.physicalLocation);
      setBarcode(editingMovie.barcode);
      setWatched(editingMovie.watched);
    } else {
      const fallback = defaultListId || lists[0]?.id;
      setSelectedListIds(fallback ? [fallback] : []);
      setTitle('');
      setYear('');
      setDirector('');
      setGenre('');
      setRuntimeMinutes('');
      setSynopsis('');
      setPosterUrl('');
      setImdbId('');
      setImdbUrl('');
      setPlatformId(platforms[0]?.id ? String(platforms[0].id) : '');
      setPlatformUrl('');
      setPhysicalLocation('');
      setBarcode('');
      setWatched(false);
      setShareLinkInput('');
      setBarcodeInput('');
    }
  }, [open, editingMovie, defaultListId, initialMode, isAdvanced, lists, platforms]);

  if (!open) return null;

  const selectedPlatform = platforms.find((p) => String(p.id) === platformId);

  const applyImdbMatch = (match: ImdbMatch) => {
    setTitle(match.title);
    if (match.year) setYear(String(match.year));
    if (match.posterUrl) setPosterUrl(match.posterUrl);
    setImdbId(match.imdbId);
    setImdbUrl(match.imdbUrl);
    setStatusNote(`Selected IMDb record: ${match.title}${match.year ? ` (${match.year})` : ''}`);
  };

  const handleImdbSearch = async () => {
    if (!title.trim()) {
      setError('Enter a movie title before searching IMDb.');
      return;
    }
    setError(null);
    setStatusNote(null);
    setSearchingImdb(true);
    try {
      const res = await apiRequest<{ matches: ImdbMatch[] }>(
        `/api/lookup/imdb?q=${encodeURIComponent(title.trim())}`
      );
      setImdbMatches(res.matches);
      if (res.matches.length === 0) {
        setStatusNote('No IMDb matches found. You can still save the movie details manually.');
      } else if (res.matches.length === 1) {
        applyImdbMatch(res.matches[0]);
      } else {
        setStatusNote(`Found ${res.matches.length} IMDb matches. Pick the right one below.`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to search IMDb right now.');
    } finally {
      setSearchingImdb(false);
    }
  };

  const handleImdbIdLookup = async () => {
    const raw = imdbId.trim();
    const keyed = raw.match(/(?:^|[|,;\s])imdb(?:id|_id)?\s*[=:]\s*(tt\d{6,10})(?=$|[|,;\s/])/i);
    const standalone = raw.match(/\b(tt\d{6,10})\b/i);
    const cleanId = (keyed?.[1] || standalone?.[1] || '').toLowerCase();
    if (!cleanId) {
      setError('Enter a valid IMDb ID (for example: tt1190080) or paste an IMDb URL.');
      return;
    }
    setError(null);
    setStatusNote(null);
    setLookingUpImdbId(true);
    try {
      const res = await apiRequest<{
        movie: {
          imdbId: string;
          title: string;
          year: number | null;
          director: string;
          genre: string;
          runtimeMinutes: number | null;
          synopsis: string;
          posterUrl: string;
          imdbUrl: string;
        };
      }>(`/api/lookup/imdb/${encodeURIComponent(cleanId)}`);

      const m = res.movie;
      setImdbId(m.imdbId);
      setImdbUrl(m.imdbUrl);
      if (m.title) setTitle(m.title);
      if (m.year) setYear(String(m.year));
      if (m.director) setDirector(m.director);
      if (m.genre) setGenre(formatGenres(parseGenres(m.genre)));
      if (m.runtimeMinutes) setRuntimeMinutes(String(m.runtimeMinutes));
      if (m.synopsis) setSynopsis(m.synopsis);
      if (m.posterUrl) setPosterUrl(m.posterUrl);
      setImdbMatches([]);
      setStatusNote(
        `Loaded details for ${m.title || m.imdbId}${m.year ? ` (${m.year})` : ''} from IMDb ID ${m.imdbId}.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Unable to look up IMDb ID ${cleanId}.`);
    } finally {
      setLookingUpImdbId(false);
    }
  };

  const handleParseShareLink = async () => {
    if (!shareLinkInput.trim()) {
      setError('Paste a streaming service share link first.');
      return;
    }
    setError(null);
    setStatusNote(null);
    setParsingLink(true);
    try {
      const res = await apiRequest<{
        title: string;
        year: number | null;
        synopsis: string;
        posterUrl: string;
        imdbId: string;
        imdbUrl: string;
        platformId: number | null;
        platformName: string;
        platformUrl: string;
        matches: ImdbMatch[];
      }>('/api/lookup/share-link', {
        method: 'POST',
        body: JSON.stringify({ url: shareLinkInput.trim() }),
      });

      if (res.title) setTitle(res.title);
      if (res.year) setYear(String(res.year));
      if (res.synopsis) setSynopsis(res.synopsis);
      if (res.posterUrl) setPosterUrl(res.posterUrl);
      if (res.imdbId) setImdbId(res.imdbId);
      if (res.imdbUrl) setImdbUrl(res.imdbUrl);
      if (res.platformId) setPlatformId(String(res.platformId));
      if (res.platformUrl) setPlatformUrl(res.platformUrl);
      setImdbMatches(res.matches || []);
      setStatusNote(
        res.title
          ? `Imported details for "${res.title}"${res.platformName ? ` on ${res.platformName}` : ''} and saved the streaming URL. Review and save below.`
          : 'Extracted the streaming URL. Enter the movie title below to finish.'
      );
      setEntryMode('manual');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to read that share link.');
    } finally {
      setParsingLink(false);
    }
  };

  const runBarcodeLookup = async (code: string) => {
    setScannerOpen(false);
    setBarcodeInput(code);
    setBarcode(code);
    setError(null);
    setStatusNote(null);
    setLookingUpBarcode(true);
    try {
      const res = await apiRequest<{
        barcode: string;
        detectedTitle: string;
        format: string;
        matches: ImdbMatch[];
      }>(`/api/lookup/barcode?code=${encodeURIComponent(code)}`);

      if (res.detectedTitle) setTitle(res.detectedTitle);
      if (res.format) {
        const plat = platforms.find((p) => p.name.toLowerCase() === res.format.toLowerCase());
        if (plat) setPlatformId(String(plat.id));
      }
      setImdbMatches(res.matches || []);
      if (res.matches?.length > 0) {
        applyImdbMatch(res.matches[0]);
      } else if (res.detectedTitle) {
        setStatusNote(`Barcode matched "${res.detectedTitle}". Review details below.`);
      } else {
        setStatusNote(`Barcode ${code} captured. No online title match found—type the title and search IMDb.`);
      }
      setEntryMode('manual');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Barcode lookup failed. You can fill in the title below.');
      setEntryMode('manual');
    } finally {
      setLookingUpBarcode(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || selectedListIds.length === 0) {
      setError('Movie title and at least one shelf list are required.');
      return;
    }
    const finalGenre = formatGenres(mergeGenres(parseGenres(genre), parseGenres(genreInput)));
    if (finalGenre.length > MAX_GENRE_LENGTH) {
      setError(`Genres must be ${MAX_GENRE_LENGTH} characters or fewer combined. Remove a genre and try again.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        listId: selectedListIds[0],
        listIds: selectedListIds,
        title: title.trim(),
        year: year ? Number(year) : null,
        director: director.trim(),
        genre: finalGenre,
        runtimeMinutes: runtimeMinutes ? Number(runtimeMinutes) : null,
        synopsis: synopsis.trim(),
        posterUrl: posterUrl.trim(),
        imdbId: imdbId.trim(),
        imdbUrl: imdbUrl.trim(),
        platformId: platformId ? Number(platformId) : null,
        platformUrl: platformUrl.trim(),
        physicalLocation: physicalLocation.trim(),
        barcode: barcode.trim(),
        watched,
      };
      const res = editingMovie
        ? await apiRequest<{ movie: Movie }>(`/api/movies/${editingMovie.id}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : await apiRequest<{ movie: Movie }>('/api/movies', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
      onSaved(res.movie);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save movie.');
    } finally {
      setSaving(false);
    }
  };

  const previewPoster = safeExternalUrl(posterUrl);
  const moreDetailsFilledCount = [
    year,
    runtimeMinutes,
    director,
    imdbId,
    imdbUrl,
    posterUrl,
    barcode,
  ].filter((v) => v.trim().length > 0).length;

  return (
    <>
      <div
        className="fixed inset-0 z-50 pt-safe flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label={editingMovie ? 'Edit Movie' : 'Add Movie'}
      >
        <div className="w-full sm:max-w-2xl max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#1a1613] border border-[#f4efe6]/12 shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#f4efe6]/10 shrink-0">
            <h2 className="font-display text-2xl tracking-wide text-[#f4efe6]">
              {editingMovie ? 'Edit Movie Details' : 'Add Movie to Shelf'}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {!editingMovie && (
            <div className="px-5 pt-4 shrink-0">
              <div
                className={`grid ${isAdvanced ? 'grid-cols-3' : 'grid-cols-2'} gap-1 p-1 rounded-lg bg-[#14110f] border border-[#f4efe6]/10`}
              >
                <button
                  type="button"
                  onClick={() => setEntryMode('manual')}
                  className={`min-h-[40px] px-2 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                    entryMode === 'manual'
                      ? 'bg-[#2b221a] text-[#f4efe6]'
                      : 'text-[#a59b8b] hover:text-[#f4efe6]'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" />
                  Search IMDb
                </button>
                <button
                  type="button"
                  onClick={() => setEntryMode('link')}
                  className={`min-h-[40px] px-2 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                    entryMode === 'link'
                      ? 'bg-[#2b221a] text-[#f4efe6]'
                      : 'text-[#a59b8b] hover:text-[#f4efe6]'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Share Link
                </button>
                {isAdvanced && (
                  <button
                    type="button"
                    onClick={() => setEntryMode('barcode')}
                    className={`min-h-[40px] px-2 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      entryMode === 'barcode'
                        ? 'bg-[#2b221a] text-[#f4efe6]'
                        : 'text-[#a59b8b] hover:text-[#f4efe6]'
                    }`}
                  >
                    <ScanBarcode className="w-3.5 h-3.5" />
                    Barcode
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {error && (
              <div className="rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-4 py-2.5 text-sm text-[#f7b2b2]">
                {error}
              </div>
            )}
            {statusNote && (
              <div className="rounded-lg border border-[#d4943a]/35 bg-[#d4943a]/10 px-4 py-2.5 text-sm text-[#f0c888]">
                {statusNote}
              </div>
            )}

            {entryMode === 'link' && !editingMovie && (
              <div className="rounded-xl bg-[#14110f] border border-[#f4efe6]/10 p-4 space-y-3">
                <p className="text-sm text-[#d8cfc0]">
                  Paste a link or full share text from Netflix, Prime Video, Apple TV+, Max, Disney+, Hulu, MUBI, Criterion Channel, Letterboxd, or IMDb. Any text outside the URL is ignored automatically, and the clean URL is saved to the Streaming URL field.
                </p>
                <div className="flex flex-col sm:flex-row gap-2 items-stretch">
                  <textarea
                    rows={2}
                    value={shareLinkInput}
                    onChange={(e) => setShareLinkInput(e.target.value)}
                    placeholder={'Check out this movie! https://www.netflix.com/title/...'}
                    className="flex-1 min-h-[54px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3.5 py-2.5 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none resize-none"
                  />
                  <button
                    type="button"
                    disabled={parsingLink}
                    onClick={() => void handleParseShareLink()}
                    className="min-h-[44px] px-4 rounded-lg bg-[#d4943a] text-[#14110f] font-semibold text-sm hover:bg-[#e3a84f] transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    {parsingLink ? 'Importing…' : 'Import Link'}
                  </button>
                </div>
              </div>
            )}

            {isAdvanced && entryMode === 'barcode' && !editingMovie && (
              <div className="rounded-xl bg-[#14110f] border border-[#f4efe6]/10 p-4 space-y-4">
                <p className="text-sm text-[#d8cfc0]">
                  Scan the UPC/EAN barcode on a Blu-ray, 4K UHD, or DVD case with your camera, or enter the digits manually.
                </p>
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="w-full min-h-[48px] rounded-lg bg-[#d4943a] text-[#14110f] font-semibold text-sm hover:bg-[#e3a84f] transition-colors inline-flex items-center justify-center gap-2"
                >
                  <ScanBarcode className="w-4 h-4" />
                  Open Camera Scanner
                </button>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="Enter barcode digits manually"
                    className="flex-1 min-h-[44px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3.5 font-mono text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={lookingUpBarcode || !barcodeInput.trim()}
                    onClick={() => void runBarcodeLookup(barcodeInput.trim())}
                    className="min-h-[44px] px-4 rounded-lg bg-[#2b221a] text-[#f4efe6] border border-[#f4efe6]/14 text-sm font-medium hover:bg-[#3a2e23] transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    {lookingUpBarcode ? 'Searching…' : 'Look Up'}
                  </button>
                </div>
              </div>
            )}

            <form id="movie-editor-form" onSubmit={handleSave} className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-4">
                {previewPoster && (
                  <div className="w-24 sm:w-28 shrink-0">
                    <img
                      src={previewPoster}
                      alt="Movie poster preview"
                      referrerPolicy="no-referrer"
                      className="w-full aspect-[2/3] object-cover rounded border border-[#f4efe6]/14"
                    />
                  </div>
                )}
                <div className="flex-1 space-y-3">
                  <div>
                    <label htmlFor="movie-title" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                      Title *
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="movie-title"
                        type="text"
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="Movie title"
                        className="flex-1 min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={searchingImdb}
                        onClick={() => void handleImdbSearch()}
                        className="min-h-[42px] px-3 rounded-lg bg-[#2b221a] border border-[#d4943a]/35 text-xs font-medium text-[#f0c078] hover:bg-[#3b2e23] transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        {searchingImdb ? 'Searching…' : 'IMDb Lookup'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(() => {
                      const listMap = new Map(lists.map((l) => [l.id, l]));
                      const selectedListSet = new Set(selectedListIds);
                      const selectedLists = selectedListIds
                        .map((id) => listMap.get(id))
                        .filter((l): l is MovieList => Boolean(l));

                      const toggleListId = (id: number) => {
                        setSelectedListIds((prev) => {
                          if (prev.includes(id)) {
                            if (prev.length <= 1) return prev;
                            return prev.filter((x) => x !== id);
                          }
                          return [...prev, id];
                        });
                      };

                      const summaryLabel =
                        selectedLists.length === 0
                          ? 'Select shelf lists…'
                          : selectedLists.length === 1
                            ? `${selectedLists[0].name}${selectedLists[0].isSharedWithMe ? ' (Shared)' : ''}`
                            : `${selectedLists.length} lists selected`;

                      return (
                        <div ref={listsContainerRef} className="relative">
                          <label htmlFor="movie-lists-trigger" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                            Shelf Lists *
                          </label>
                          <button
                            id="movie-lists-trigger"
                            type="button"
                            aria-haspopup="listbox"
                            aria-expanded={listsMenuOpen}
                            aria-controls="movie-lists-listbox"
                            onClick={() => setListsMenuOpen((prev) => !prev)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape' && listsMenuOpen) {
                                e.stopPropagation();
                                setListsMenuOpen(false);
                              }
                            }}
                            className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 pl-3 pr-2.5 text-sm text-[#f4efe6] focus:border-[#d4943a] focus:outline-none flex items-center justify-between gap-2 text-left"
                          >
                            <span className={`truncate ${selectedLists.length === 0 ? 'text-[#6f665a]' : ''}`}>
                              {summaryLabel}
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 shrink-0 text-[#a59b8b] transition-transform duration-150 ${
                                listsMenuOpen ? 'rotate-180 text-[#f0c078]' : ''
                              }`}
                            />
                          </button>

                          {listsMenuOpen && (
                            <div
                              id="movie-lists-listbox"
                              role="listbox"
                              aria-multiselectable="true"
                              className="absolute z-30 left-0 right-0 mt-1 max-h-56 overflow-y-auto rounded-lg bg-[#1f1a16] border border-[#f4efe6]/16 shadow-xl py-1"
                            >
                              {lists.map((l) => {
                                const isChecked = selectedListSet.has(l.id);
                                const isOnlySelected = isChecked && selectedListIds.length <= 1;
                                return (
                                  <button
                                    key={l.id}
                                    type="button"
                                    role="option"
                                    aria-selected={isChecked}
                                    onClick={() => toggleListId(l.id)}
                                    title={isOnlySelected ? 'A movie must belong to at least one list' : undefined}
                                    className={`w-full px-3 py-2 text-left text-sm flex items-center gap-2.5 transition-colors ${
                                      isChecked
                                        ? l.isSharedWithMe
                                          ? 'bg-[#1f2c2c] text-[#d8f3f3] font-medium'
                                          : 'bg-[#2e241b] text-[#f4efe6] font-medium'
                                        : 'text-[#e8dfcf] hover:bg-[#2a221c]'
                                    } ${isOnlySelected ? 'cursor-default' : ''}`}
                                  >
                                    <span
                                      className={`w-4 h-4 rounded border shrink-0 flex items-center justify-center transition-colors ${
                                        isChecked
                                          ? l.isSharedWithMe
                                            ? 'bg-[#5ea3a3] border-[#5ea3a3] text-[#0d1414]'
                                            : 'bg-[#d4943a] border-[#d4943a] text-[#14110f]'
                                          : 'border-[#f4efe6]/28 bg-[#14110f]'
                                      }`}
                                      aria-hidden="true"
                                    >
                                      {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                                    </span>
                                    <span className="truncate flex-1">{l.name}</span>
                                    {l.isSharedWithMe && (
                                      <span className="text-[10px] font-medium text-[#7ec2c2] shrink-0">
                                        Shared
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                              <div className="px-3 py-1.5 border-t border-[#f4efe6]/8 flex items-center justify-between text-[11px] text-[#8f8576]">
                                <span>{selectedListIds.length} selected</span>
                                <button
                                  type="button"
                                  onClick={() => setListsMenuOpen(false)}
                                  className="text-[#f0c078] hover:underline font-medium"
                                >
                                  Done
                                </button>
                              </div>
                            </div>
                          )}

                          {selectedLists.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {selectedLists.map((l) => {
                                const canRemove = selectedLists.length > 1;
                                return (
                                  <span
                                    key={l.id}
                                    className={`inline-flex items-center gap-1 rounded border py-0.5 text-xs ${
                                      l.isSharedWithMe
                                        ? 'bg-[#1c2929] border-[#5ea3a3]/35 text-[#8ad0d0]'
                                        : 'bg-[#2b221a] border-[#d4943a]/30 text-[#f0c078]'
                                    } ${canRemove ? 'pl-2 pr-1' : 'px-2'}`}
                                  >
                                    <span className="max-w-[140px] truncate">{l.name}</span>
                                    {canRemove && (
                                      <button
                                        type="button"
                                        aria-label={`Remove from ${l.name}`}
                                        onClick={() => toggleListId(l.id)}
                                        className="rounded p-0.5 text-[#a59b8b] hover:text-[#f4efe6] hover:bg-[#3b2e23] transition-colors"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    {(() => {
                      const selectedGenres = parseGenres(genre);
                      const selectedKeys = new Set(selectedGenres.map((g) => g.toLowerCase()));
                      const allOptions = collectUniqueGenres([...existingGenres, ...selectedGenres]);
                      const optionKeys = new Set(allOptions.map((g) => g.toLowerCase()));
                      const query = genreInput.trim().toLowerCase();
                      const filtered = query
                        ? allOptions.filter((g) => g.toLowerCase().includes(query))
                        : allOptions;
                      const newCandidates = parseGenres(genreInput).filter(
                        (g) => !optionKeys.has(g.toLowerCase())
                      );

                      const toggleGenre = (value: string) => {
                        const key = value.toLowerCase();
                        const next = selectedKeys.has(key)
                          ? selectedGenres.filter((g) => g.toLowerCase() !== key)
                          : mergeGenres(selectedGenres, [value]);
                        setGenre(formatGenres(next));
                      };

                      const optionByKey = new Map(
                        allOptions.map((g) => [g.toLowerCase(), g])
                      );
                      const commitNewFromInput = (raw: string) => {
                        const additions = parseGenres(raw).map(
                          (g) => optionByKey.get(g.toLowerCase()) ?? g
                        );
                        if (additions.length === 0) return;
                        setGenre(formatGenres(mergeGenres(selectedGenres, additions)));
                        setGenreInput('');
                      };

                      const combinedLength = formatGenres(
                        mergeGenres(selectedGenres, parseGenres(genreInput))
                      ).length;

                      return (
                        <div ref={genreContainerRef} className="relative">
                          <label htmlFor="movie-genre" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                            Genres
                          </label>
                          <div className="relative">
                            <input
                              id="movie-genre"
                              type="text"
                              role="combobox"
                              aria-expanded={genreMenuOpen}
                              aria-controls="movie-genre-listbox"
                              aria-autocomplete="list"
                              autoComplete="off"
                              value={genreInput}
                              onFocus={() => setGenreMenuOpen(true)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape' && genreMenuOpen) {
                                  e.stopPropagation();
                                  setGenreMenuOpen(false);
                                } else if (e.key === 'Enter') {
                                  if (genreInput.trim()) {
                                    e.preventDefault();
                                    commitNewFromInput(genreInput);
                                    setGenreMenuOpen(true);
                                  } else if (genreMenuOpen) {
                                    e.preventDefault();
                                    setGenreMenuOpen(false);
                                  }
                                } else if (
                                  e.key === 'Backspace' &&
                                  !genreInput &&
                                  selectedGenres.length > 0
                                ) {
                                  setGenre(formatGenres(selectedGenres.slice(0, -1)));
                                }
                              }}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val.includes(',')) {
                                  const lastComma = val.lastIndexOf(',');
                                  commitNewFromInput(val.slice(0, lastComma));
                                  setGenreInput(val.slice(lastComma + 1).trimStart());
                                } else {
                                  setGenreInput(val);
                                }
                                if (!genreMenuOpen) setGenreMenuOpen(true);
                              }}
                              placeholder={
                                selectedGenres.length > 0
                                  ? 'Filter or add genre…'
                                  : 'Select or type genres…'
                              }
                              className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 pl-3 pr-9 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                            />
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={genreMenuOpen ? 'Hide genre options' : 'Show genre options'}
                              onClick={() => setGenreMenuOpen((prev) => !prev)}
                              className="absolute right-0 inset-y-0 w-9 flex items-center justify-center text-[#a59b8b] hover:text-[#f4efe6]"
                            >
                              <ChevronDown
                                className={`w-4 h-4 transition-transform duration-150 ${
                                  genreMenuOpen ? 'rotate-180 text-[#f0c078]' : ''
                                }`}
                              />
                            </button>
                          </div>

                          {genreMenuOpen && (
                            <div
                              id="movie-genre-listbox"
                              role="listbox"
                              aria-multiselectable="true"
                              className="absolute z-30 left-0 right-0 mt-1 max-h-56 overflow-y-auto rounded-lg bg-[#1f1a16] border border-[#f4efe6]/16 shadow-xl py-1"
                            >
                              {filtered.map((g) => {
                                const isChecked = selectedKeys.has(g.toLowerCase());
                                return (
                                  <button
                                    key={g}
                                    type="button"
                                    role="option"
                                    aria-selected={isChecked}
                                    onClick={() => toggleGenre(g)}
                                    className={`w-full px-3 py-2 text-left text-sm flex items-center gap-2.5 transition-colors ${
                                      isChecked
                                        ? 'bg-[#2e241b] text-[#f4efe6] font-medium'
                                        : 'text-[#e8dfcf] hover:bg-[#2a221c]'
                                    }`}
                                  >
                                    <span
                                      className={`w-4 h-4 rounded border shrink-0 flex items-center justify-center transition-colors ${
                                        isChecked
                                          ? 'bg-[#d4943a] border-[#d4943a] text-[#14110f]'
                                          : 'border-[#f4efe6]/28 bg-[#14110f]'
                                      }`}
                                      aria-hidden="true"
                                    >
                                      {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                                    </span>
                                    <span className="truncate">{g}</span>
                                  </button>
                                );
                              })}
                              {newCandidates.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => commitNewFromInput(newCandidates.join(', '))}
                                  className="w-full px-3 py-2 text-left text-xs text-[#f0c078] hover:bg-[#2a221c] border-t border-[#f4efe6]/8 flex items-center gap-2"
                                >
                                  <Plus className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate">
                                    Add {newCandidates.length > 1 ? 'genres' : 'genre'}:{' '}
                                    <span className="font-semibold text-[#f4efe6]">
                                      {newCandidates.map((c) => `"${c}"`).join(', ')}
                                    </span>
                                  </span>
                                </button>
                              )}
                              {filtered.length === 0 && newCandidates.length === 0 && (
                                <div className="px-3 py-2 text-xs text-[#8f8576]">
                                  No genres entered yet — type one and press Enter.
                                </div>
                              )}
                              <div className="px-3 py-1.5 border-t border-[#f4efe6]/8 flex items-center justify-between text-[11px] text-[#8f8576]">
                                <span>
                                  {selectedGenres.length} selected
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setGenreMenuOpen(false)}
                                  className="text-[#f0c078] hover:underline font-medium"
                                >
                                  Done
                                </button>
                              </div>
                            </div>
                          )}

                          {selectedGenres.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {selectedGenres.map((g) => (
                                <span
                                  key={g}
                                  className="inline-flex items-center gap-1 rounded bg-[#2b221a] border border-[#d4943a]/30 pl-2 pr-1 py-0.5 text-xs text-[#f0c078]"
                                >
                                  <span className="max-w-[140px] truncate">{g}</span>
                                  <button
                                    type="button"
                                    aria-label={`Remove genre ${g}`}
                                    onClick={() => toggleGenre(g)}
                                    className="rounded p-0.5 text-[#a59b8b] hover:text-[#f4efe6] hover:bg-[#3b2e23] transition-colors"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}

                          {combinedLength > MAX_GENRE_LENGTH && (
                            <p className="mt-1 text-[11px] text-[#f0a29a]">
                              Combined genres exceed {MAX_GENRE_LENGTH} characters ({combinedLength}/{MAX_GENRE_LENGTH}).
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>

              {/* IMDb multiple match picker */}
              {imdbMatches.length > 0 && (
                <div className="rounded-xl bg-[#14110f] border border-[#d4943a]/25 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#f0c078]">IMDb Matches</span>
                    <button
                      type="button"
                      onClick={() => setImdbMatches([])}
                      className="text-xs text-[#a59b8b] hover:text-[#f4efe6]"
                    >
                      Hide
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                    {imdbMatches.map((m) => (
                      <button
                        key={m.imdbId}
                        type="button"
                        onClick={() => applyImdbMatch(m)}
                        className={`flex items-center gap-3 p-2 rounded-lg text-left border transition-colors ${
                          imdbId === m.imdbId
                            ? 'bg-[#2b221a] border-[#d4943a]/60'
                            : 'bg-[#1a1613] border-[#f4efe6]/10 hover:border-[#d4943a]/40'
                        }`}
                      >
                        {safeExternalUrl(m.posterUrl) ? (
                          <img
                            src={safeExternalUrl(m.posterUrl)!}
                            alt={m.title}
                            referrerPolicy="no-referrer"
                            className="w-10 h-14 object-cover rounded shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-14 rounded bg-[#2a231d] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#f4efe6] truncate">{m.title}</div>
                          <div className="text-xs text-[#a59b8b] font-mono tabular-nums">
                            {m.year || '—'} · {m.imdbId}
                          </div>
                          {m.stars && (
                            <div className="text-[11px] text-[#8f8576] truncate">{m.stars}</div>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="movie-platform" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                    Platform / Format
                  </label>
                  <select
                    id="movie-platform"
                    value={platformId}
                    onChange={(e) => setPlatformId(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-2.5 text-sm text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                  >
                    <option value="">Unassigned</option>
                    {platforms.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.type})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedPlatform?.type === 'physical' && (
                  <div>
                    <label htmlFor="movie-location" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                      Physical Location
                    </label>
                    <input
                      id="movie-location"
                      type="text"
                      value={physicalLocation}
                      onChange={(e) => setPhysicalLocation(e.target.value)}
                      placeholder="Living room · Shelf A2"
                      className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                    />
                  </div>
                )}

                <div className={selectedPlatform?.type === 'physical' ? 'sm:col-span-2' : ''}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="movie-platform-url" className="block text-xs font-medium text-[#d8cfc0]">
                      Streaming URL (direct watch link)
                    </label>
                    {safeExternalUrl(platformUrl) && (
                      <a
                        href={safeExternalUrl(platformUrl)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#f0c078] hover:underline"
                      >
                        Test link
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <input
                    id="movie-platform-url"
                    type="url"
                    value={platformUrl}
                    onChange={(e) => setPlatformUrl(e.target.value)}
                    placeholder="https://... (direct link to stream this movie)"
                    className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-center gap-3 min-h-[40px] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={watched}
                  onChange={(e) => setWatched(e.target.checked)}
                  className="w-5 h-5 accent-[#d4943a] rounded"
                />
                <span className="text-sm font-medium text-[#f4efe6]">Mark as watched</span>
              </label>

              <div>
                <label htmlFor="movie-synopsis" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                  Notes / Synopsis
                </label>
                <textarea
                  id="movie-synopsis"
                  rows={2}
                  value={synopsis}
                  onChange={(e) => setSynopsis(e.target.value)}
                  placeholder="Short plot note or why you added it…"
                  className="w-full rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 py-2 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none resize-none"
                />
              </div>

              {isAdvanced && (
                <div className="rounded-xl bg-[#14110f]/60 border border-[#f4efe6]/10 overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={moreDetailsOpen}
                    aria-controls="movie-more-details"
                    onClick={() => setMoreDetailsOpen((prev) => !prev)}
                    className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#231d18]/70 transition-colors"
                  >
                    <span className="text-sm font-medium text-[#f4efe6]">More Details</span>
                    <span className="flex items-center gap-2 shrink-0">
                      {!moreDetailsOpen && moreDetailsFilledCount > 0 && (
                        <span className="text-xs font-mono tabular-nums text-[#a59b8b]">
                          {moreDetailsFilledCount} filled
                        </span>
                      )}
                      <ChevronDown
                        className={`w-4 h-4 text-[#b8ae9e] transition-transform duration-200 ${
                          moreDetailsOpen ? 'rotate-180 text-[#f0c078]' : ''
                        }`}
                      />
                    </span>
                  </button>

                  {moreDetailsOpen && (
                    <div
                      id="movie-more-details"
                      className="px-4 pb-4 pt-3 border-t border-[#f4efe6]/10 space-y-3"
                    >
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="movie-year" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                            Year
                          </label>
                          <input
                            id="movie-year"
                            type="number"
                            min={1888}
                            max={2035}
                            value={year}
                            onChange={(e) => setYear(e.target.value)}
                            placeholder="1999"
                            className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 font-mono text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label htmlFor="movie-runtime" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                            Runtime (min)
                          </label>
                          <input
                            id="movie-runtime"
                            type="number"
                            min={1}
                            max={999}
                            value={runtimeMinutes}
                            onChange={(e) => setRuntimeMinutes(e.target.value)}
                            placeholder="118"
                            className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 font-mono text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="movie-director" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                          Director
                        </label>
                        <input
                          id="movie-director"
                          type="text"
                          value={director}
                          onChange={(e) => setDirector(e.target.value)}
                          placeholder="Director name"
                          className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="movie-imdb-id" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                            IMDb ID
                          </label>
                          <div className="flex gap-2">
                            <input
                              id="movie-imdb-id"
                              type="text"
                              value={imdbId}
                              onChange={(e) => setImdbId(e.target.value)}
                              placeholder="tt1190080"
                              className="flex-1 min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 font-mono text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={lookingUpImdbId || !imdbId.trim()}
                              onClick={() => void handleImdbIdLookup()}
                              className="min-h-[42px] px-3 rounded-lg bg-[#2b221a] border border-[#d4943a]/35 text-xs font-medium text-[#f0c078] hover:bg-[#3b2e23] transition-colors whitespace-nowrap disabled:opacity-50"
                            >
                              {lookingUpImdbId ? 'Fetching…' : 'Lookup ID'}
                            </button>
                          </div>
                        </div>
                        <div>
                          <label htmlFor="movie-imdb-url" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                            IMDb Link
                          </label>
                          <div className="flex gap-2">
                            <input
                              id="movie-imdb-url"
                              type="url"
                              value={imdbUrl}
                              onChange={(e) => setImdbUrl(e.target.value)}
                              placeholder="https://www.imdb.com/title/tt..."
                              className="flex-1 min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                            />
                            {safeExternalUrl(imdbUrl) && (
                              <a
                                href={safeExternalUrl(imdbUrl)!}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="Open IMDb page"
                                className="min-w-[42px] min-h-[42px] rounded-lg bg-[#2b221a] flex items-center justify-center text-[#f0c078] hover:bg-[#3b2e23]"
                              >
                                <ExternalLink className="w-4 h-4" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="movie-poster-url" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                          Poster Image URL
                        </label>
                        <input
                          id="movie-poster-url"
                          type="text"
                          value={posterUrl}
                          onChange={(e) => setPosterUrl(e.target.value)}
                          placeholder="https://..."
                          className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label htmlFor="movie-barcode" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                          Barcode (UPC / EAN)
                        </label>
                        <input
                          id="movie-barcode"
                          type="text"
                          value={barcode}
                          onChange={(e) => setBarcode(e.target.value)}
                          placeholder="Optional physical box barcode"
                          className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 font-mono text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </form>
          </div>

          <div className="px-5 py-4 border-t border-[#f4efe6]/10 flex items-center justify-end gap-3 shrink-0 bg-[#181411]">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-lg text-sm font-medium text-[#d8cfc0] bg-[#2a231d] hover:bg-[#382f27] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="movie-editor-form"
              disabled={saving || !lists.length}
              className="min-h-[44px] px-5 rounded-lg text-sm font-semibold text-[#14110f] bg-[#d4943a] hover:bg-[#e3a84f] transition-colors disabled:opacity-50"
            >
              {saving ? 'Saving…' : editingMovie ? 'Save Changes' : 'Add to Shelf'}
            </button>
          </div>
        </div>
      </div>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => void runBarcodeLookup(code)}
      />
    </>
  );
};
