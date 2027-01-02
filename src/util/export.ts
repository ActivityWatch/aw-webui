/**
 * Cross-platform file download utility.
 *
 * In a regular browser, uses the standard <a download> pattern.
 * In a Tauri webview, uses the dialog + fs plugins to show a native
 * save dialog and write the file directly (webviews don't support
 * the <a download> pattern).
 *
 * See: https://github.com/ActivityWatch/aw-tauri/issues/199
 */

import _ from 'lodash';
import Papa from 'papaparse';

import { IEvent } from './interfaces';
import { wallTimeInstants } from './timeperiod';

/**
 * Cells a spreadsheet would evaluate as a formula: a leading `=`, `+`, `-` or
 * `@`, also after leading whitespace (Excel and LibreOffice trim it, so
 * " =1+1" executes). Window titles come from web pages and other apps, so an
 * exported title must never run when the CSV is opened. Matches the
 * neutralization in aw-server-rust and aw-server's `/export/csv` endpoint.
 */
export const CSV_FORMULA_PATTERN = /^[ \t\r\n]*[=+\-@]/;

/** Prefix a formula-like CSV cell with `'` so spreadsheets show it as text. */
export function neutralizeCsvFormula(value: string): string {
  return CSV_FORMULA_PATTERN.test(value) ? `'${value}` : value;
}

/** Local midnight of `day` (YYYY-MM-DD) plus `days`: `new Date('YYYY-MM-DD')` would
 * be midnight UTC, a day shifted by the timezone offset. */
const localMidnight = (day: string, days: number) => {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date + days);
};

/**
 * The range of an export, in local wall time: dates (YYYY-MM-DD) and optional
 * times (HH:mm). Every field may be empty; an empty side stays open.
 */
export interface ExportRange {
  from: string;
  to: string;
  fromTime?: string | null;
  toTime?: string | null;
}

/** The date an end time refers to: the end date, else (like the Timeline) the start date. */
const endDay = (r: ExportRange) => r.to || (r.toTime ? r.from : '');

/** One instant for a local wall time, or undefined when it does not exist or happens twice (DST). */
function wallInstant(day: string, time: string): Date | undefined {
  const instants = wallTimeInstants(`${day}T${time}`);
  return instants.length === 1 ? new Date(instants[0]) : undefined;
}

/**
 * The instants bounding an export; null on an open side. Without times, whole
 * local days: from the start of `from` to the end of `to`. A time makes its
 * side exact. Undefined when a wall time cannot name one instant.
 */
export function exportRangeBounds(
  r: ExportRange
): { start: Date | null; end: Date | null } | undefined {
  let start: Date | null = null;
  let end: Date | null = null;
  if (r.from) {
    const instant = r.fromTime ? wallInstant(r.from, r.fromTime) : localMidnight(r.from, 0);
    if (!instant) return undefined;
    start = instant;
  }
  const day = endDay(r);
  if (day) {
    const instant = r.toTime ? wallInstant(day, r.toTime) : localMidnight(day, 1);
    if (!instant) return undefined;
    end = instant;
  }
  return { start, end };
}

/** Query string limiting a bucket export to the range; '' for the whole history. */
export function exportRangeQuery(r: ExportRange): string {
  const bounds = exportRangeBounds(r);
  const params = new URLSearchParams();
  if (bounds?.start) params.set('start', bounds.start.toISOString());
  if (bounds?.end) params.set('end', bounds.end.toISOString());
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** The range of an export, for its file name: `_2026-10-26_2026-10-30`, `_2026-10-26T0900_now`. */
export function exportRangeSuffix(r: ExportRange): string {
  const side = (day: string, time: string | null | undefined) =>
    time ? `${day}T${time.replace(':', '')}` : day;
  const from = r.from ? side(r.from, r.fromTime) : '';
  const day = endDay(r);
  const to = day ? side(day, r.toTime) : '';
  return from || to ? `_${from || 'start'}_${to || 'now'}` : '';
}

/**
 * CSV for the Report view's events: a header row, then one row per event.
 * PapaParse ignores the `columns` option for array rows, so the header has to
 * be passed as `fields`.
 */
export function reportEventsCsv(events: IEvent[]): string {
  return Papa.unparse(
    {
      fields: ['timestamp', 'duration', 'category', 'app', 'title'],
      data: events.map(e => [
        e.timestamp,
        e.duration,
        // PapaParse checks strings before coercing arrays to comma-separated text.
        String(e.data['$category'] ?? ''),
        e.data['app'],
        e.data['title'],
      ]),
    },
    { escapeFormulae: CSV_FORMULA_PATTERN }
  );
}

interface FileFilter {
  name: string;
  extensions: string[];
}

function isTauri(): boolean {
  return '__TAURI__' in window;
}

/**
 * Download/save a file with the given content.
 *
 * @param filename - Default filename for the download
 * @param content - File content as a string
 * @param mimeType - MIME type (e.g. 'application/json', 'text/csv')
 */
export async function downloadFile(
  filename: string,
  content: string,
  mimeType: string
): Promise<void> {
  if (isTauri()) {
    await downloadFileTauri(filename, content, mimeType);
  } else {
    downloadFileBrowser(filename, content, mimeType);
  }
}

function getFilters(mimeType: string): FileFilter[] {
  if (mimeType.includes('json')) {
    return [{ name: 'JSON', extensions: ['json'] }];
  } else if (mimeType.includes('csv')) {
    return [{ name: 'CSV', extensions: ['csv'] }];
  }
  return [];
}

async function downloadFileTauri(
  filename: string,
  content: string,
  mimeType: string
): Promise<void> {
  try {
    // These modules are only available in the Tauri runtime (injected by aw-tauri).
    // Using new Function() to bypass static analysis by webpack and rollup,
    // which would otherwise fail to resolve these packages at build time.
    // eslint-disable-next-line no-new-func
    const dynamicImport = new Function('m', 'return import(m)') as (m: string) => Promise<unknown>;
    const { save } = (await dynamicImport('@tauri-apps/plugin-dialog')) as {
      save: (opts: object) => Promise<string | null>;
    };
    const { writeTextFile } = (await dynamicImport('@tauri-apps/plugin-fs')) as {
      writeTextFile: (path: string, contents: string) => Promise<void>;
    };

    const path = await save({
      title: 'Save export',
      defaultPath: filename,
      filters: getFilters(mimeType),
    });

    if (path) {
      await writeTextFile(path, content);
    }
  } catch (e) {
    console.warn('Tauri save failed, falling back to browser download:', e);
    // Fall back to browser method if Tauri plugins aren't available
    downloadFileBrowser(filename, content, mimeType);
  }
}

function downloadFileBrowser(filename: string, content: string, mimeType: string): void {
  downloadBlobBrowser(filename, new Blob([content], { type: mimeType }));
}

function downloadBlobBrowser(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Save a Blob without JSON.parse/stringify. Large bucket exports must not be
 * inflated into a JS object graph in a WebView.
 */
export async function downloadBlob(filename: string, blob: Blob, mimeType: string): Promise<void> {
  if (isTauri()) {
    await downloadFile(filename, await blob.text(), mimeType);
    return;
  }
  downloadBlobBrowser(filename, blob);
}

/**
 * Android WebView bridge: stream the export URL natively instead of buffering
 * it in JS. Returns false when the bridge is absent (desktop/browser).
 */
export function androidExportFromUrl(url: string, filename: string): boolean {
  const bridge = typeof window === 'undefined' ? undefined : window.Android;
  if (!bridge || typeof bridge.exportFromUrl !== 'function') {
    return false;
  }
  bridge.exportFromUrl(url, filename);
  return true;
}

// `url`, and everything split_url_events makes of it. aw-core before October 2026 kept the
// query string in $options and the fragment in $identifier; now $params has the query.
const ADDRESS_FIELDS = [
  'url',
  '$protocol',
  '$domain',
  '$path',
  '$params',
  '$options',
  '$identifier',
];

/**
 * Events without the page addresses that categorization copied onto them. Reports are
 * files people send to others, and a full address can hold more than they mean to share.
 */
export function withoutAddresses<T extends { data: Record<string, any> }>(events: T[]): T[] {
  return events.map(event => ({ ...event, data: _.omit(event.data, ADDRESS_FIELDS) }));
}

/**
 * Why an export failed, in the server's words if it gave a reason. With
 * `responseType: 'blob'` the JSON body of an error is a Blob too, so
 * `response.data.message` is never set.
 */
export async function exportErrorMessage(e: any): Promise<string> {
  try {
    const { message } = JSON.parse(await e.response.data.text());
    if (message) return String(message);
  } catch {
    // No response, or one that isn't JSON: the error itself has to do.
  }
  return e instanceof Error ? e.message : String(e);
}
