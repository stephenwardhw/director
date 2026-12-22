import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import type { MovieList, Platform } from '../types';

interface CsvImportModalProps {
  open: boolean;
  lists: MovieList[];
  platforms: Platform[];
  defaultListId?: number | null;
  onClose: () => void;
  onImported: () => Promise<void>;
}

interface ParsedCsvMovie {
  rowNumber: number;
  title: string;
  year: number | null;
  director: string;
  genre: string;
  runtimeMinutes: number | null;
  platformName: string;
  platformUrl: string;
  physicalLocation: string;
  barcode: string;
  imdbId: string;
  imdbUrl: string;
  posterUrl: string;
  synopsis: string;
  watched: boolean;
}

const CSV_TEMPLATE = [
  'title,year,director,genre,runtimeMinutes,platform,streamingUrl,physicalLocation,barcode,imdbId,imdbUrl,posterUrl,synopsis,watched',
  '"Dune: Part Two",2024,"Denis Villeneuve","Sci-Fi",166,"Max","https://play.max.com/","","","tt15239678","https://www.imdb.com/title/tt15239678/","","Paul Atreides unites with the Fremen.",false',
  '"The Godfather",1972,"Francis Ford Coppola","Crime",175,"4K UHD Shelf","","Living Room · Shelf A1","097361157948","tt0068646","https://www.imdb.com/title/tt0068646/","","The aging patriarch transfers control of his clandestine empire.",true',
].join('\n');

function parseCsvRows(input: string): string[][] {
  const cleaned = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function parseBool(val: string): boolean {
  const norm = val.trim().toLowerCase();
  return norm === 'true' || norm === '1' || norm === 'yes' || norm === 'y' || norm === 'watched';
}

function parseYear(val: string): number | null {
  const n = Number.parseInt(val.trim(), 10);
  if (!Number.isFinite(n) || n < 1888 || n > 2050) return null;
  return n;
}

function parseRuntime(val: string): number | null {
  const n = Number.parseInt(val.trim(), 10);
  if (!Number.isFinite(n) || n <= 0 || n > 2000) return null;
  return n;
}

function extractImdbId(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  const keyed = value.match(/(?:^|[|,;\s])imdb(?:id|_id)?\s*[=:]\s*(tt\d{6,10})(?=$|[|,;\s/])/i);
  if (keyed?.[1]) return keyed[1].toLowerCase();
  const standalone = value.match(/\b(tt\d{6,10})\b/i);
  return standalone?.[1] ? standalone[1].toLowerCase() : '';
}

function detectEmbeddedImdbColumn(rows: string[][]): number {
  const headerCount = rows[0]?.length ?? 0;
  const maxSample = Math.min(rows.length, 25);
  for (let col = 0; col < headerCount; col++) {
    for (let r = 1; r < maxSample; r++) {
      const val = rows[r]?.[col] ?? '';
      if (/(?:^|[|,;\s])imdb(?:id|_id)?\s*[=:]\s*tt\d{6,10}(?=$|[|,;\s/])/i.test(val)) {
        return col;
      }
    }
  }
  return -1;
}

function mapCsvToMovies(
  csvText: string,
  imdbSourceColumnIndex: number | null
): {
  movies: ParsedCsvMovie[];
  skippedMissingTitle: number;
  hasHeader: boolean;
  rawHeaders: string[];
  autoDetectedImdbCol: number;
  extractedImdbCount: number;
} {
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    return {
      movies: [],
      skippedMissingTitle: 0,
      hasHeader: false,
      rawHeaders: [],
      autoDetectedImdbCol: -1,
      extractedImdbCount: 0,
    };
  }

  const rawHeaders = rows[0].map((h) => h.trim());
  const headers = rawHeaders.map(normalizeHeader);
  const idx = (...aliases: string[]) => headers.findIndex((h) => aliases.includes(h));

  const titleIdx = idx('title', 'movietitle', 'name', 'movie');
  if (titleIdx === -1) {
    return {
      movies: [],
      skippedMissingTitle: 0,
      hasHeader: false,
      rawHeaders,
      autoDetectedImdbCol: -1,
      extractedImdbCount: 0,
    };
  }

  const yearIdx = idx('year', 'releaseyear');
  const directorIdx = idx('director');
  const genreIdx = idx('genre', 'genres');
  const runtimeIdx = idx('runtimeminutes', 'runtime', 'minutes', 'length');
  const platformIdx = idx('platform', 'streamingplatform', 'service', 'format', 'platformname');
  const streamUrlIdx = idx('streamingurl', 'platformurl', 'streamurl', 'url', 'link', 'watchurl');
  const locationIdx = idx('physicallocation', 'location', 'shelf', 'shelflocation');
  const barcodeIdx = idx('barcode', 'upc', 'ean');
  const imdbIdIdx = idx('imdbid');
  const imdbUrlIdx = idx('imdburl', 'imdb');
  const externalIdsIdx = idx('externalids', 'externalid', 'providerids', 'providerid', 'ids', 'metadata', 'refs');
  const posterIdx = idx('posterurl', 'poster', 'image', 'imageurl');
  const synopsisIdx = idx('synopsis', 'description', 'overview', 'notes', 'plot');
  const watchedIdx = idx('watched', 'seen', 'iswatched');

  const autoDetectedImdbCol = detectEmbeddedImdbColumn(rows);
  const selectedImdbCol =
    imdbSourceColumnIndex !== null &&
    imdbSourceColumnIndex >= 0 &&
    imdbSourceColumnIndex < rawHeaders.length
      ? imdbSourceColumnIndex
      : -1;

  const cell = (r: string[], i: number) => (i >= 0 && i < r.length ? r[i].trim() : '');

  const movies: ParsedCsvMovie[] = [];
  let skippedMissingTitle = 0;
  let extractedImdbCount = 0;

  for (let r = 1; r < rows.length; r++) {
    const rawRow = rows[r];
    const title = cell(rawRow, titleIdx);
    if (!title) {
      skippedMissingTitle++;
      continue;
    }

    const rawImdbIdCell = cell(rawRow, imdbIdIdx);
    const imdbUrlRaw = cell(rawRow, imdbUrlIdx);
    const imdbFromSelected = selectedImdbCol >= 0 ? extractImdbId(cell(rawRow, selectedImdbCol)) : '';
    const imdbFromDetected = autoDetectedImdbCol >= 0 ? extractImdbId(cell(rawRow, autoDetectedImdbCol)) : '';
    const imdbFromIdCol = extractImdbId(rawImdbIdCell);
    const imdbFromUrlCol = extractImdbId(imdbUrlRaw);
    const imdbFromExternalCol = externalIdsIdx >= 0 ? extractImdbId(cell(rawRow, externalIdsIdx)) : '';

    const imdbId =
      imdbFromSelected ||
      imdbFromIdCol ||
      imdbFromUrlCol ||
      imdbFromDetected ||
      imdbFromExternalCol ||
      (rawImdbIdCell && rawImdbIdCell.length <= 32 ? rawImdbIdCell : '');

    if (/^tt\d{6,10}$/i.test(imdbId)) extractedImdbCount++;

    const imdbUrl =
      imdbUrlRaw ||
      (imdbId && /^tt\d{6,10}$/i.test(imdbId) ? `https://www.imdb.com/title/${imdbId}/` : '');

    movies.push({
      rowNumber: r + 1,
      title,
      year: yearIdx >= 0 ? parseYear(cell(rawRow, yearIdx)) : null,
      director: cell(rawRow, directorIdx),
      genre: cell(rawRow, genreIdx),
      runtimeMinutes: runtimeIdx >= 0 ? parseRuntime(cell(rawRow, runtimeIdx)) : null,
      platformName: cell(rawRow, platformIdx),
      platformUrl: cell(rawRow, streamUrlIdx),
      physicalLocation: cell(rawRow, locationIdx),
      barcode: cell(rawRow, barcodeIdx),
      imdbId,
      imdbUrl,
      posterUrl: cell(rawRow, posterIdx),
      synopsis: cell(rawRow, synopsisIdx),
      watched: watchedIdx >= 0 ? parseBool(cell(rawRow, watchedIdx)) : false,
    });
  }

  return {
    movies,
    skippedMissingTitle,
    hasHeader: true,
    rawHeaders,
    autoDetectedImdbCol,
    extractedImdbCount,
  };
}

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  open,
  lists,
  platforms,
  defaultListId,
  onClose,
  onImported,
}) => {
  const [listId, setListId] = useState<string>(() =>
    defaultListId ? String(defaultListId) : lists[0] ? String(lists[0].id) : ''
  );
  const [fileName, setFileName] = useState('');
  const [csvText, setCsvText] = useState('');
  const [imdbSourceCol, setImdbSourceCol] = useState<string>('');
  const [fetchPosters, setFetchPosters] = useState(true);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    imported: number;
    skipped: number;
    postersFetched: number;
  } | null>(null);

  React.useEffect(() => {
    if (open) {
      setListId(defaultListId ? String(defaultListId) : lists[0] ? String(lists[0].id) : '');
      setError(null);
      setResult(null);
    }
  }, [open, defaultListId, lists]);

  const parsed = useMemo(() => {
    const colIndex = imdbSourceCol !== '' ? Number.parseInt(imdbSourceCol, 10) : null;
    return mapCsvToMovies(csvText, Number.isInteger(colIndex) ? colIndex : null);
  }, [csvText, imdbSourceCol]);

  const platformNamesLower = useMemo(
    () => new Set(platforms.map((p) => p.name.trim().toLowerCase())),
    [platforms]
  );

  if (!open) return null;

  const handleDownloadTemplate = () => {
    const blob = new Blob([CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'director-movies-template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setResult(null);
    setImdbSourceCol('');
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.onerror = () => {
      setError('Unable to read that CSV file.');
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    if (!listId) {
      setError('Please choose a target shelf.');
      return;
    }
    if (!parsed.hasHeader) {
      setError('Your CSV must include a header row with a "title" column.');
      return;
    }
    if (parsed.movies.length === 0) {
      setError('No valid movie rows were found to import.');
      return;
    }
    if (parsed.movies.length > 500) {
      setError('Please import 500 movies or fewer per upload.');
      return;
    }

    setImporting(true);
    setError(null);
    try {
      const res = await apiRequest<{
        imported: number;
        skipped: number;
        postersFetched?: number;
      }>('/api/movies/bulk', {
        method: 'POST',
        body: JSON.stringify({
          listId: Number(listId),
          movies: parsed.movies,
          fetchPosters,
        }),
      });
      setResult({
        imported: res.imported,
        skipped: res.skipped + parsed.skippedMissingTitle,
        postersFetched: res.postersFetched || 0,
      });
      setCsvText('');
      setFileName('');
      setImdbSourceCol('');
      await onImported();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to import CSV movies.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 pt-safe flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Import Movies from CSV"
    >
      <div className="w-full sm:max-w-2xl max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#1a1613] border border-[#f4efe6]/12 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#f4efe6]/10 shrink-0">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-[#d4943a]" />
            <h2 className="font-display text-2xl tracking-wide text-[#f4efe6]">Import Movies from CSV</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close CSV import modal"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-4 py-2.5 text-sm text-[#f7b2b2]">
              {error}
            </div>
          )}

          {result && (
            <div className="rounded-lg border border-[#5c8d67]/45 bg-[#26422c]/35 px-4 py-3 text-sm text-[#cdebd3] flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
              <span>
                Imported <strong>{result.imported}</strong>{' '}
                {result.imported === 1 ? 'movie' : 'movies'} to the shelf
                {result.postersFetched > 0
                  ? ` · ${result.postersFetched} poster${result.postersFetched === 1 ? '' : 's'} fetched from IMDb`
                  : ''}
                {result.skipped > 0 ? ` (${result.skipped} skipped)` : ''}.
              </span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="flex-1">
              <label htmlFor="csv-target-shelf" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                Destination Shelf *
              </label>
              <select
                id="csv-target-shelf"
                value={listId}
                onChange={(e) => setListId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
              >
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}{l.isSharedWithMe ? ' (Shared)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="min-h-[42px] px-3.5 rounded-lg bg-[#241e19] border border-[#f4efe6]/14 text-xs font-medium text-[#f0c078] hover:bg-[#2e2620] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download Template
            </button>
          </div>

          <div className="rounded-xl bg-[#14110f] border border-dashed border-[#f4efe6]/20 p-4 text-center space-y-2">
            <Upload className="w-6 h-6 text-[#d4943a] mx-auto" />
            <div className="text-sm text-[#e8dfcf]">
              {fileName ? `Loaded: ${fileName}` : 'Upload a .csv file with movie rows'}
            </div>
            <p className="text-xs text-[#8f8576]">
              Required column: <span className="font-mono text-[#d8cfc0]">title</span>. Optional:{' '}
              <span className="font-mono text-[#d8cfc0]">
                year, director, genre, runtimeMinutes, platform, streamingUrl, physicalLocation, barcode, imdbId, imdbUrl, posterUrl, synopsis, watched
              </span>
            </p>
            <label className="inline-flex min-h-[40px] px-4 rounded-lg bg-[#2b221a] border border-[#f4efe6]/14 text-xs font-semibold text-[#f4efe6] hover:bg-[#3a2e23] items-center gap-1.5 cursor-pointer mt-1">
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#d4943a]" />
              Choose CSV File
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
          </div>

          <div>
            <label htmlFor="csv-paste" className="block text-xs font-medium text-[#d8cfc0] mb-1">
              Or paste CSV text directly
            </label>
            <textarea
              id="csv-paste"
              rows={4}
              value={csvText}
              onChange={(e) => {
                setResult(null);
                setError(null);
                setCsvText(e.target.value);
              }}
              placeholder="title,year,platform,streamingUrl,watched&#10;Arrival,2016,Paramount+,https://...,false"
              className="w-full rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 py-2 font-mono text-xs text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
            />
          </div>

          {csvText.trim() && (
            <div className="space-y-2">
              {!parsed.hasHeader ? (
                <p className="text-xs text-[#f7b2b2]">
                  Could not find a <span className="font-mono">title</span> column header in the first row.
                </p>
              ) : (
                <>
                  <div>
                    <label htmlFor="csv-imdb-source" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                      Embedded IMDb ID Column <span className="font-normal text-[#8f8576]">(optional)</span>
                    </label>
                    <select
                      id="csv-imdb-source"
                      value={imdbSourceCol}
                      onChange={(e) => setImdbSourceCol(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-xs text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                    >
                      <option value="">
                        {parsed.autoDetectedImdbCol >= 0
                          ? `Auto-detect (detected: ${parsed.rawHeaders[parsed.autoDetectedImdbCol] || `Column ${parsed.autoDetectedImdbCol + 1}`})`
                          : 'Auto-detect (imdbId / imdbUrl / metadata)'}
                      </option>
                      {parsed.rawHeaders.map((header, index) => (
                        <option key={`${index}-${header}`} value={String(index)}>
                          {header || `Column ${index + 1}`}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-[#8f8576]">
                      Extracts IDs like <span className="font-mono text-[#b8ae9e]">Imdb=tt1190080</span> from delimited fields such as{' '}
                      <span className="font-mono text-[#b8ae9e]">Tmdb=14161|Imdb=tt1190080|Tvdb=678</span>.
                    </p>
                  </div>

                  <label className="flex items-start gap-2.5 rounded-lg bg-[#14110f] border border-[#f4efe6]/10 px-3 py-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fetchPosters}
                      onChange={(e) => setFetchPosters(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#d4943a] rounded"
                    />
                    <span className="text-xs text-[#d8cfc0] leading-snug">
                      Auto-fetch missing posters from IMDb using each row&apos;s IMDb ID{' '}
                      <span className="text-[#8f8576]">(selects the first matching result)</span>
                    </span>
                  </label>

                  <div className="text-xs font-mono tabular-nums text-[#a59b8b]">
                    Ready to import {parsed.movies.length}{' '}
                    {parsed.movies.length === 1 ? 'movie' : 'movies'}
                    {parsed.extractedImdbCount > 0
                      ? ` · ${parsed.extractedImdbCount} IMDb ID${parsed.extractedImdbCount === 1 ? '' : 's'}`
                      : ''}
                    {parsed.skippedMissingTitle > 0
                      ? ` · ${parsed.skippedMissingTitle} missing title`
                      : ''}
                    {parsed.movies.length > 500 ? ' · limit is 500 per upload' : ''}
                  </div>
                  {parsed.movies.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-[#f4efe6]/10 bg-[#14110f]">
                      <table className="w-full text-xs text-left">
                        <thead className="border-b border-[#f4efe6]/10 text-[#a59b8b]">
                          <tr>
                            <th className="py-2 px-3 font-medium">Title</th>
                            <th className="py-2 px-3 font-medium">Year</th>
                            <th className="py-2 px-3 font-medium">IMDb ID</th>
                            <th className="py-2 px-3 font-medium">Platform</th>
                            <th className="py-2 px-3 font-medium">Stream URL</th>
                            <th className="py-2 px-3 font-medium">Watched</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f4efe6]/8">
                          {parsed.movies.slice(0, 8).map((m) => {
                            const matchedPlat =
                              m.platformName &&
                              platformNamesLower.has(m.platformName.trim().toLowerCase());
                            return (
                              <tr key={`${m.rowNumber}-${m.title}`}>
                                <td className="py-1.5 px-3 text-[#f4efe6] font-medium truncate max-w-[160px]">
                                  {m.title}
                                </td>
                                <td className="py-1.5 px-3 font-mono tabular-nums text-[#b8ae9e]">
                                  {m.year || '—'}
                                </td>
                                <td
                                  className={`py-1.5 px-3 font-mono whitespace-nowrap ${
                                    /^tt\d{6,10}$/i.test(m.imdbId) ? 'text-[#cdebd3]' : 'text-[#8f8576]'
                                  }`}
                                >
                                  {m.imdbId || '—'}
                                </td>
                                <td
                                  className={`py-1.5 px-3 truncate max-w-[120px] ${
                                    m.platformName
                                      ? matchedPlat
                                        ? 'text-[#cdebd3]'
                                        : 'text-[#f0c078]'
                                      : 'text-[#8f8576]'
                                  }`}
                                >
                                  {m.platformName || 'Unassigned'}
                                </td>
                                <td className="py-1.5 px-3 font-mono text-[#8f8576] truncate max-w-[120px]">
                                  {m.platformUrl || '—'}
                                </td>
                                <td className="py-1.5 px-3 text-[#b8ae9e]">
                                  {m.watched ? 'Yes' : 'No'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {parsed.movies.length > 8 && (
                        <div className="px-3 py-1.5 text-[11px] text-[#8f8576] border-t border-[#f4efe6]/8">
                          Showing first 8 of {parsed.movies.length} rows…
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 px-5 py-4 border-t border-[#f4efe6]/10 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-lg bg-[#2a231d] text-xs font-medium text-[#d8cfc0] hover:bg-[#3a2f26]"
          >
            {result ? 'Done' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={importing || !parsed.hasHeader || parsed.movies.length === 0 || parsed.movies.length > 500}
            onClick={() => void handleImport()}
            className="min-h-[42px] px-5 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            {importing
              ? fetchPosters && parsed.extractedImdbCount > 0
                ? 'Importing & fetching posters…'
                : 'Importing…'
              : `Import ${parsed.movies.length || ''} Movies`.trim()}
          </button>
        </div>
      </div>
    </div>
  );
};
