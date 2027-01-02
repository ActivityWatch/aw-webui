import { default_limit as DESKTOP_QUERY_EVENT_LIMIT } from '~/queries';
import { IEvent } from '~/util/interfaces';
import {
  EXACT_HOURLY_MAX_MS,
  TimePeriod,
  advanceTimeperiodStart,
  timeperiodEnd,
  timeperiodToStr,
  timeperiodsCalendarMonthsOfPeriod,
  timeperiodsDaysOfPeriod,
  timeperiodsExactDaysOfPeriod,
} from '~/util/timeperiod';

export { DESKTOP_QUERY_EVENT_LIMIT };

export interface WindowQueryResult {
  app_events?: IEvent[];
  // Per-app durations split by category, for coloring Top Applications
  app_cat_events?: IEvent[];
  title_events?: IEvent[];
  cat_events?: IEvent[];
  active_events?: IEvent[];
  duration?: number;
  // Window-bucket activity before the AFK/category filters (see queries.ts).
  raw_duration?: number;
  // Not-AFK time, and the part of it that has window events (see queries.ts).
  not_afk_duration?: number;
  not_afk_window_duration?: number;
  // Multidevice only, indexed by host (see canonicalMultideviceEvents).
  host_cumulative_durations?: number[];
  host_raw_durations?: number[];
}

export interface BrowserQueryResult {
  domains?: IEvent[];
  urls?: IEvent[];
  titles?: IEvent[];
  duration?: number;
}

export interface StopwatchQueryResult {
  stopwatch_events?: IEvent[];
}

export interface FullDesktopQueryResult {
  window?: WindowQueryResult;
  browser?: BrowserQueryResult;
  stopwatch?: StopwatchQueryResult;
}

/**
 * Periods for `fullDesktopQuery` / `multideviceQuery`.
 *
 * Axios `requestTimeout` is 30s *per request* (`settings.ts` default). The
 * month summary used to send the whole month as one TIMEINTERVAL and the
 * client aborted on large databases. Categorize is not the cost: on 50k
 * events it is 27–116 ms in release (aw-transform, 2026-08-28).
 *
 * Measured 2026-08-28 against a live 31 MB / 4-month aw-server v0.13.2
 * (41,806 window events, no browser buckets). Query shape: flood window +
 * flood AFK + filter_period_intersect + categorize (6 rules) + merge/limit.
 *
 *   July (23,195 window events) as one TIMEINTERVAL: 0.95 s
 *   Same month as 31 sequential daily requests: 0.99 s wall, max day 0.098 s
 *   Apr–Aug as one TIMEINTERVAL: 1.79 s (query_bucket+flood is 1.64 s of that)
 *
 * Per-request time drops ~10×; total wall-clock stays comparable. Sequential
 * day requests are not extra overhead — they keep each Axios call under 30 s.
 * A 168 MB / 2y reporter DB still 30s-outs the unsplitted month view; this
 * 31 MB host does not, which is why the split matches
 * `query_category_time_by_period` rather than raising the global timeout.
 *
 * A single day stays one request. Week, month, and multi-day ranges split
 * into days. A year is also split into days: month-sized chunks are the
 * timeout. Future-starting periods are dropped so we don't query incomplete days.
 *
 * Long custom ranges and the Year view (monthly barchart buckets) are split
 * into days too. Days never cross a calendar month, so their cat_events are
 * summed into the monthly barchart without a second round of month-sized
 * category queries (see categoryByPeriodFromChunks). Week-sized chunks were tried on a 1.7 GB
 * aw-server v0.14 database (2026-09-26): no faster overall, and single
 * requests reached 20 s, too close to the 30 s timeout.
 */

export function periodsForFullDesktopQuery(
  timeperiod: TimePeriod,
  now: Date = new Date()
): string[] {
  const [count, res] = timeperiod.length;
  let periods: string[];

  if (res === 'milliseconds') {
    // Exact interval: one request up to a day, clipped day chunks beyond
    periods =
      count <= EXACT_HOURLY_MAX_MS
        ? [timeperiodToStr(timeperiod)]
        : timeperiodsExactDaysOfPeriod(timeperiod).map(timeperiodToStr);
  } else if (res.startsWith('day') && count === 1) {
    periods = [timeperiodToStr(timeperiod)];
  } else if (
    res.startsWith('day') ||
    (res.startsWith('week') && count === 1) ||
    (res.startsWith('month') && count === 1)
  ) {
    periods = timeperiodsDaysOfPeriod(timeperiod).map(timeperiodToStr);
  } else if (res.startsWith('year') && count === 1) {
    const end = timeperiodEnd(timeperiod);
    periods = [];
    for (let i = 0; ; i++) {
      const d = advanceTimeperiodStart(timeperiod.start, i, 'day', timeperiod.offset);
      if (!d.isBefore(end)) break;
      periods.push(
        timeperiodToStr({ start: d.format(), length: [1, 'day'], offset: timeperiod.offset })
      );
    }
  } else {
    periods = [timeperiodToStr(timeperiod)];
  }

  return periods.filter(period => new Date(period.split('/')[0]) < now);
}

// A Map key with the same grouping as JSON.stringify(value). Most values are
// strings, which are used as they are instead of being serialized.
function groupKey(value: unknown): string {
  if (typeof value === 'string' && value[0] !== '\0') return value;
  return '\0' + JSON.stringify(value);
}

// Merges events by `keys` as lists of them are added. `result` sorts the
// merged events by duration and applies the limit.
function eventMerger(keys: string[], limit?: number) {
  // One level of Map per key: the last level holds the merged events
  const root = new Map<string, any>();
  const lastKey = keys[keys.length - 1];
  const merged: IEvent[] = [];
  return {
    add(events?: IEvent[]) {
      for (const event of events || []) {
        if (!event) continue;
        let groups = root;
        for (let i = 0; i < keys.length - 1; i++) {
          const key = groupKey(event.data?.[keys[i]]);
          let next = groups.get(key);
          if (!next) groups.set(key, (next = new Map()));
          groups = next;
        }
        const key = groupKey(event.data?.[lastKey]);
        const existing: IEvent | undefined = groups.get(key);
        const duration = event.duration || 0;
        if (!existing) {
          const group = { timestamp: event.timestamp, duration, data: { ...event.data } };
          groups.set(key, group);
          merged.push(group);
        } else {
          existing.duration += duration;
          if (event.timestamp && existing.timestamp && event.timestamp < existing.timestamp) {
            existing.timestamp = event.timestamp;
          }
        }
      }
    },
    result(): IEvent[] {
      merged.sort((a, b) => b.duration - a.duration);
      return limit === undefined ? merged : merged.slice(0, limit);
    },
  };
}

export function mergeEventsByKeys(events: IEvent[], keys: string[], limit?: number): IEvent[] {
  const merger = eventMerger(keys, limit);
  merger.add(events);
  return merger.result();
}

/**
 * Category-by-period data for the monthly barchart, built from the results of
 * the chunked desktop query (chunks never cross a calendar month) instead of
 * querying each month again.
 */
export function categoryByPeriodFromChunks(
  timeperiod: TimePeriod,
  chunks: [string, FullDesktopQueryResult][]
): Record<string, { cat_events: IEvent[] }> {
  const byPeriod: Record<string, { cat_events: IEvent[] }> = {};
  const now = new Date();
  for (const month of timeperiodsCalendarMonthsOfPeriod(timeperiod)) {
    const key = timeperiodToStr(month);
    const [start, end] = key.split('/').map(d => new Date(d));
    if (start >= now) continue;
    const events = chunks
      .filter(([period]) => {
        const chunkStart = new Date(period.split('/')[0]);
        return chunkStart >= start && chunkStart < end;
      })
      .flatMap(([, result]) => (result.window && result.window.cat_events) || []);
    byPeriod[key] = { cat_events: mergeEventsByKeys(events, ['$category']) };
  }
  return byPeriod;
}

function concatEvents(chunks: Array<IEvent[] | undefined>): IEvent[] {
  const out: IEvent[] = [];
  for (const chunk of chunks) {
    if (chunk) out.push(...chunk);
  }
  return out;
}

// Element-wise sum of per-host duration lists from the period chunks.
function sumDurationLists(lists: Array<number[] | undefined>): number[] | undefined {
  const present = lists.filter(Boolean) as number[][];
  if (present.length === 0) return undefined;
  const hostCount = Math.max(...present.map(l => l.length));
  return Array.from({ length: hostCount }, (_v, i) => sumDurations(present.map(l => l[i])));
}

function sumDurations(values: Array<number | undefined>): number {
  return values.reduce((acc: number, value) => acc + (value || 0), 0);
}

/**
 * Merges the results of the period chunks one at a time, so that a long range
 * doesn't block the page by merging everything after the last response.
 */
export function fullDesktopMerger() {
  const appEvents = eventMerger(['app'], DESKTOP_QUERY_EVENT_LIMIT);
  const appCatEvents = eventMerger(['app', '$category']);
  const titleEvents = eventMerger(['app', 'title'], DESKTOP_QUERY_EVENT_LIMIT);
  // cat_events is not limit_events'd in fullDesktopQuery
  const catEvents = eventMerger(['$category']);
  const domains = eventMerger(['$domain'], DESKTOP_QUERY_EVENT_LIMIT);
  const urls = eventMerger(['url'], DESKTOP_QUERY_EVENT_LIMIT);
  const titles = eventMerger(['title'], DESKTOP_QUERY_EVENT_LIMIT);
  const stopwatchEvents = eventMerger(['label'], DESKTOP_QUERY_EVENT_LIMIT);

  const windows: WindowQueryResult[] = [];
  const browsers: BrowserQueryResult[] = [];

  return {
    add({ window: win, browser, stopwatch }: FullDesktopQueryResult) {
      if (win) {
        windows.push(win);
        appEvents.add(win.app_events);
        appCatEvents.add(win.app_cat_events);
        titleEvents.add(win.title_events);
        catEvents.add(win.cat_events);
      }
      if (browser) {
        browsers.push(browser);
        domains.add(browser.domains);
        urls.add(browser.urls);
        titles.add(browser.titles);
      }
      if (stopwatch) stopwatchEvents.add(stopwatch.stopwatch_events);
    },

    result(): FullDesktopQueryResult {
      return {
        window: {
          app_events: appEvents.result(),
          app_cat_events: appCatEvents.result(),
          title_events: titleEvents.result(),
          cat_events: catEvents.result(),
          active_events: concatEvents(windows.map(w => w.active_events)),
          duration: sumDurations(windows.map(w => w.duration)),
          raw_duration: sumDurations(windows.map(w => w.raw_duration)),
          not_afk_duration: sumDurations(windows.map(w => w.not_afk_duration)),
          not_afk_window_duration: sumDurations(windows.map(w => w.not_afk_window_duration)),
          host_cumulative_durations: sumDurationLists(
            windows.map(w => w.host_cumulative_durations)
          ),
          host_raw_durations: sumDurationLists(windows.map(w => w.host_raw_durations)),
        },
        browser: {
          domains: domains.result(),
          urls: urls.result(),
          titles: titles.result(),
          duration: sumDurations(browsers.map(b => b.duration)),
        },
        stopwatch: {
          stopwatch_events: stopwatchEvents.result(),
        },
      };
    },
  };
}

export function mergeFullDesktopResults(results: FullDesktopQueryResult[]): FullDesktopQueryResult {
  const merger = fullDesktopMerger();
  results.forEach(result => merger.add(result));
  return merger.result();
}
