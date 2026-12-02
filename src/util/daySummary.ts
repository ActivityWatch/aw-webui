/**
 * Layout math for the day-summary strip.
 *
 * Pure and framework-free: it takes one day of chronological, categorized
 * events and returns the readings the strip and its numeric line need. The
 * strip is only useful when it shows duration totals and fragmentation, the
 * two things the interactive timeline rounds away, so both are computed here
 * and not left to the renderer.
 *
 * Ported from the measured prototype in
 * `scripts/research/render-day-summary.py` (Bob's brain repo). Its outputs are
 * the reference: `test/unit/daySummary.test.ts` checks this module against
 * recorded prototype results.
 *
 * Events are passed as seconds since local midnight, not `Date`, so the math
 * is timezone-free and directly comparable to the prototype. Use
 * `daySeconds()` to map a real timestamp.
 */

export interface DaySummaryEvent {
  /** Event start, seconds since local midnight. */
  start_s: number;
  duration_s: number;
  app: string;
  category: string;
}

export interface CategoryTotal {
  category: string;
  seconds: number;
  /** Share of active time, one decimal. */
  pct: number;
}

/** A run of consecutive events in the same category, for the strip. */
export interface CategorySegment {
  start_s: number;
  duration_s: number;
  category: string;
}

export interface DaySummary {
  total_s: number;
  events: number;
  switches: number;
  switches_per_active_hour: number;
  /** Share of active time spent in blocks shorter than five minutes. */
  short_block_pct: number;
  by_category: CategoryTotal[];
  segments: CategorySegment[];
  /** Observed active window, padded to whole hours like the prototype. */
  window: {
    first_h: number;
    last_h: number;
    start_s: number;
    end_s: number;
  };
}

const SHORT_BLOCK_S = 5 * 60;

export const UNCATEGORIZED = 'Uncategorized';

/** Seconds since local midnight for a timestamp. */
export function daySeconds(date: Date): number {
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
}

/**
 * A raw event as returned by `daySummaryQuery` (aw-server / aw-client shape).
 * Only the fields the summary reads are declared; the rest is ignored.
 */
export interface RawDaySummaryEvent {
  timestamp: string;
  duration: number;
  data?: {
    app?: string;
    $category?: string[];
  };
}

/**
 * Map chronological aw-server events to the summary's input.
 *
 * `$category` is a category path (`["Work", "Programming"]`); the strip groups
 * by its top-level class, matching what the activity view shows.
 *
 * Pass `dayStart` (the selected day's start-of-day instant) whenever the day is
 * not local midnight: the activity view's default day starts at 04:00, so a
 * midnight-relative mapping would put post-midnight events before the evening
 * ones and turn a two-hour span into twenty-two. Without it, local midnight is
 * used.
 */
export function daySummaryEventsFromQuery(
  raw: RawDaySummaryEvent[],
  dayStart?: Date
): DaySummaryEvent[] {
  const base = dayStart ? dayStart.getTime() : null;
  return raw.map(e => {
    const start = new Date(e.timestamp);
    return {
      start_s: base === null ? daySeconds(start) : (start.getTime() - base) / 1000,
      duration_s: e.duration,
      app: e.data?.app ?? '',
      category: e.data?.$category?.[0] ?? UNCATEGORIZED,
    };
  });
}

/** Compact duration, matching the prototype's `h m` / `m` formatting. */
export function formatDuration(seconds: number): string {
  const totalMinutes = Math.floor(Math.max(0, seconds) / 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

function endSeconds(e: DaySummaryEvent): number {
  return e.start_s + e.duration_s;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Compute the day summary.
 *
 * The active window is the observed span between the first start and the last
 * end, not the sum of durations: summing ends is the bug the prototype's test
 * pins (it makes fragmentation look near zero on a real day).
 */
export function summarizeDay(events: DaySummaryEvent[]): DaySummary {
  if (events.length === 0) {
    return {
      total_s: 0,
      events: 0,
      switches: 0,
      switches_per_active_hour: 0,
      short_block_pct: 0,
      by_category: [],
      segments: [],
      window: { first_h: 0, last_h: 0, start_s: 0, end_s: 0 },
    };
  }

  const total_s = events.reduce((sum, e) => sum + e.duration_s, 0);

  const byCategorySeconds = new Map<string, number>();
  for (const e of events) {
    byCategorySeconds.set(e.category, (byCategorySeconds.get(e.category) ?? 0) + e.duration_s);
  }
  // Descending by duration; Map preserves insertion order, so ties keep the
  // order they first appeared, matching the prototype's stable sort.
  const by_category: CategoryTotal[] = Array.from(byCategorySeconds.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([category, seconds]) => ({
      category,
      seconds,
      pct: round1((seconds * 100) / Math.max(1, total_s)),
    }));

  const ordered = [...events].sort((a, b) => a.start_s - b.start_s);

  let switches = 0;
  let prevApp: string | null = null;
  for (const e of ordered) {
    // Stopwatch records carry no app: their time counts, but they are not a
    // switch away from the app on either side.
    if (e.app && e.app !== prevApp) {
      switches += 1;
      prevApp = e.app;
    }
  }

  const short_s = events.reduce(
    (sum, e) => (e.duration_s < SHORT_BLOCK_S ? sum + e.duration_s : sum),
    0
  );

  const start_s = Math.min(...events.map(e => e.start_s));
  const end_s = Math.max(...events.map(endSeconds));
  const active_s = Math.max(1, end_s - start_s);
  const short_block_pct = Math.floor((short_s * 100) / Math.max(1, total_s));
  // `active_s` is already floored at one second, so a sub-hour day divides by
  // its true fraction of an hour instead of being inflated to a full hour.
  const switches_per_active_hour = round2(switches / (active_s / 3600));

  const first_h = Math.max(0, Math.floor(start_s / 3600) - 1);
  const last_h = Math.min(24, Math.floor(end_s / 3600) + 2);

  const segments: CategorySegment[] = [];
  for (const e of ordered) {
    const last = segments[segments.length - 1];
    const lastEnd = last ? last.start_s + last.duration_s : 0;
    // Only merge same-category records whose ranges touch or overlap. Merging
    // across an inactive gap would paint the gap as activity.
    if (last && last.category === e.category && e.start_s <= lastEnd) {
      last.duration_s = Math.max(lastEnd, endSeconds(e)) - last.start_s;
    } else {
      segments.push({
        start_s: e.start_s,
        duration_s: e.duration_s,
        category: e.category,
      });
    }
  }

  return {
    total_s,
    events: events.length,
    switches,
    switches_per_active_hour,
    short_block_pct,
    by_category,
    segments,
    window: { first_h, last_h, start_s, end_s },
  };
}
