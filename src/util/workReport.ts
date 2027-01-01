import { floodedExactBuckets } from '~/queries';
import { BucketIds, toBucketIds } from '~/util/bucketIds';
import { IBucket } from '~/util/interfaces';

export interface WorkReportHostOption {
  value: string;
  text: string;
  disabled: boolean;
}

// Buckets are grouped by their hostname rather than by parsing bucket ids:
// buckets synced from another device (via aw-sync) keep their original
// hostname but carry a "-synced-from-<device>" suffix in their id, and
// Android watcher buckets don't follow the "aw-watcher-window_<host>" scheme
// at all. Querying the real bucket ids (like buildMultideviceHostParams does
// for the Activity view) keeps synced devices working.
function bucketHost(bucket: IBucket): string {
  return bucket.hostname || (bucket.data && bucket.data.hostname) || 'unknown';
}

function isDesktopWindowBucket(bucket: IBucket): boolean {
  return bucket.type === 'currentwindow' && !bucket.id.startsWith('aw-watcher-android');
}

export interface WorkReportHostBuckets {
  host: string;
  window: BucketIds;
  afk: BucketIds;
}

function getHostBuckets(buckets: IBucket[]): Map<string, { window: string[]; afk: string[] }> {
  const byHost = new Map<string, { window: string[]; afk: string[] }>();
  for (const bucket of buckets) {
    if (bucket.type !== 'currentwindow' && bucket.type !== 'afkstatus') continue;
    const host = bucketHost(bucket);
    const entry = byHost.get(host) || { window: [], afk: [] };
    if (isDesktopWindowBucket(bucket)) entry.window.push(bucket.id);
    if (bucket.type === 'afkstatus') entry.afk.push(bucket.id);
    byHost.set(host, entry);
  }
  return byHost;
}

export function getWorkReportHostOptions(buckets: IBucket[]): WorkReportHostOption[] {
  const windowHosts = [...new Set(buckets.filter(b => b.type === 'currentwindow').map(bucketHost))];
  const byHost = getHostBuckets(buckets);
  return windowHosts.map(host => {
    const entry = byHost.get(host);
    const supported = !!(entry?.window.length && entry.afk.length);
    return {
      value: host,
      text: supported ? host : `${host} (requires aw-watcher-afk)`,
      disabled: !supported,
    };
  });
}

/** The window and AFK bucket ids to query for each selected host, in selection order. */
export function getWorkReportHostBuckets(
  selectedHosts: string[],
  buckets: IBucket[]
): WorkReportHostBuckets[] {
  const byHost = getHostBuckets(buckets);
  const result: WorkReportHostBuckets[] = [];
  for (const host of selectedHosts) {
    const entry = byHost.get(host);
    if (entry && entry.window.length && entry.afk.length) {
      result.push({ host, window: toBucketIds(entry.window), afk: toBucketIds(entry.afk) });
    }
  }
  return result;
}

/**
 * The stopwatch buckets that belong to the selected hosts. The Stopwatch page saves
 * its timers under the host "unknown", so that bucket counts for a host without one
 * of its own, as in the Activity view.
 */
export function getWorkReportStopwatches(selectedHosts: string[], buckets: IBucket[]): string[] {
  const stopwatches = buckets.filter(b => b.type === 'general.stopwatch');
  const ofHost = (host: string) => stopwatches.filter(b => bucketHost(b) === host);
  const ids = selectedHosts.flatMap(host => {
    const own = ofHost(host);
    return (own.length > 0 ? own : ofHost('unknown')).map(b => b.id);
  });
  return [...new Set(ids)];
}

export function getUnsupportedWorkReportHosts(
  selectedHosts: string[],
  buckets: IBucket[]
): string[] {
  const supported = new Set(getWorkReportHostBuckets(selectedHosts, buckets).map(h => h.host));
  return selectedHosts.filter(host => !supported.has(host));
}

export function getSupportedWorkReportHosts(selectedHosts: string[], buckets: IBucket[]): string[] {
  return getWorkReportHostBuckets(selectedHosts, buckets).map(h => h.host);
}

// The categorized pieces of a stopwatch report. The browser merges them: aw-server
// through v0.13.2 keeps a timer that sits inside another event when both were in the
// list passed to union_no_overlap, and filtering only after that union also lets an
// empty stopwatch bucket change which host's time survives.
function stopwatchPieces(
  hostCount: number,
  stopwatches: string[],
  categoriesStr: string,
  categoryNames: string[][]
): string {
  const named = categoryNames.filter(name => JSON.stringify(name) !== '["Uncategorized"]');
  const timers = stopwatches
    .map(
      (id, i) => `
timers_${i} = query_bucket(${JSON.stringify(id)});
timers_${i} = categorize(timers_${i}, ${categoriesStr});
named_timers_${i} = filter_keyvals(timers_${i}, "$category", ${JSON.stringify(named)});
other_timers_${i} = filter_keyvals(timers_${i}, "$category", [["Uncategorized"]]);`
    )
    .join('');
  const list = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) => `${prefix}${i}`).join(', ');
  return `${timers}
RETURN = {"windows": [${list('events_', hostCount)}], "named_timers": [${list(
    'named_timers_',
    stopwatches.length
  )}], "other_timers": [${list('other_timers_', stopwatches.length)}]};`;
}

interface ReportEvent {
  timestamp: string;
  duration: number;
  data: { $category?: string[]; [key: string]: unknown };
}

function eventStart(event: ReportEvent): number {
  return new Date(event.timestamp).getTime();
}

function eventEnd(event: ReportEvent): number {
  return eventStart(event) + event.duration * 1000;
}

function piece(event: ReportEvent, start: number, end: number): ReportEvent | null {
  if (!(end > start)) return null;
  return {
    timestamp: new Date(start).toISOString(),
    duration: (end - start) / 1000,
    data: { ...event.data },
  };
}

function categoryOf(event: ReportEvent): string[] {
  const category = event.data && event.data.$category;
  if (
    Array.isArray(category) &&
    category.length > 0 &&
    category.every(part => typeof part === 'string')
  )
    return category;
  return ['Uncategorized'];
}

function sameCategory(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((part, i) => part === b[i]);
}

function keepCategories(events: ReportEvent[], categories: string[][]): ReportEvent[] {
  return events.filter(event => categories.some(name => sameCategory(categoryOf(event), name)));
}

// One parsed span. `clipped` is false when `event` already covers start..end, so
// the result can reuse that object instead of building a new timestamp.
interface Interval {
  start: number;
  end: number;
  event: ReportEvent;
  clipped: boolean;
}

// The event that starts later keeps the overlap. An earlier event keeps the time
// after that overlap, which flood() on current servers drops. Output stays sorted
// and non-overlapping, so each event looks up its place instead of rescanning
// every span already kept: a month of disjoint windows must not freeze the page.
function normalize(events: ReportEvent[]): Interval[] {
  const parsed: Interval[] = [];
  for (const event of events) {
    const start = eventStart(event);
    const end = eventEnd(event);
    if (end > start) parsed.push({ start, end, event, clipped: false });
  }
  parsed.sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Interval[] = [];
  for (const event of parsed) placeLaterWins(out, event);
  return out;
}

function placeLaterWins(out: Interval[], event: Interval): void {
  let lo = 0;
  let hi = out.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (out[mid].end <= event.start) lo = mid + 1;
    else hi = mid;
  }
  if (lo === out.length) {
    out.push(event);
    return;
  }
  let i = lo;
  let head: Interval | null = null;
  let tail: Interval | null = null;
  while (i < out.length && out[i].start < event.end) {
    const prev = out[i];
    if (prev.start < event.start) {
      head = { start: prev.start, end: event.start, event: prev.event, clipped: true };
    }
    if (prev.end > event.end) {
      tail = { start: event.end, end: prev.end, event: prev.event, clipped: true };
    }
    i++;
  }
  const replacement: Interval[] = [];
  if (head) replacement.push(head);
  replacement.push(event);
  if (tail) replacement.push(tail);
  out.splice(lo, i - lo, ...replacement);
}

function subtractIntervals(events: Interval[], blockers: Interval[]): Interval[] {
  const out: Interval[] = [];
  let j = 0;
  for (const event of events) {
    while (j < blockers.length && blockers[j].end <= event.start) j++;
    let cursor = event.start;
    let k = j;
    while (k < blockers.length && blockers[k].start < event.end) {
      const blocker = blockers[k];
      if (blocker.start > cursor) {
        out.push({
          start: cursor,
          end: Math.min(blocker.start, event.end),
          event: event.event,
          clipped: true,
        });
      }
      cursor = Math.max(cursor, blocker.end);
      k++;
    }
    if (cursor < event.end) {
      out.push({
        start: cursor,
        end: event.end,
        event: event.event,
        // A span produced by an earlier split does not match event's own duration.
        clipped: event.clipped || cursor !== event.start,
      });
    }
  }
  return out;
}

function mergeSorted(left: Interval[], right: Interval[]): Interval[] {
  const out: Interval[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i].start <= right[j].start) out.push(left[i++]);
    else out.push(right[j++]);
  }
  while (i < left.length) out.push(left[i++]);
  while (j < right.length) out.push(right[j++]);
  return out;
}

function toEvent(interval: Interval): ReportEvent {
  if (!interval.clipped) return interval.event;
  return piece(interval.event, interval.start, interval.end) as ReportEvent;
}

// Earlier groups win. Within one group the later event wins, and its predecessor
// keeps the tail after it.
function unionFirstWins(groups: ReportEvent[][]): Interval[] {
  let kept: Interval[] = [];
  for (const group of groups) {
    const incoming = normalize(group);
    kept = mergeSorted(kept, subtractIntervals(incoming, kept));
  }
  return kept;
}

function mergeStopwatchPieces(
  windows: ReportEvent[][],
  namedTimers: ReportEvent[][],
  otherTimers: ReportEvent[][],
  categoriesFilter: string[][] | null
): ReportEvent[] {
  const named = unionFirstWins(namedTimers);
  const hasOther = otherTimers.some(group => group.some(event => event.duration > 0));
  // The full timeline is only needed to stop an unmatched timer from covering
  // recorded time. An empty stopwatch skips it.
  const fullWindows = hasOther ? unionFirstWins(windows) : [];
  // Selected categories keep the old per-host filter, then the host union. Billing
  // keeps every category, so the first host still wins overlapping time.
  const selected =
    categoriesFilter === null
      ? hasOther
        ? fullWindows
        : unionFirstWins(windows)
      : unionFirstWins(windows.map(events => keepCategories(events, categoriesFilter)));
  const counted = mergeSorted(named, subtractIntervals(selected, named));
  const gaps = hasOther
    ? subtractIntervals(
        unionFirstWins(otherTimers),
        mergeSorted(named, subtractIntervals(fullWindows, named))
      )
    : [];
  const merged = mergeSorted(counted, gaps).map(toEvent);
  return categoriesFilter === null ? merged : keepCategories(merged, categoriesFilter);
}

// No-stopwatch queries already return {events, duration}. Stopwatch queries return
// the pieces, because merging them in the query double-counts on older servers.
export function finalizeReportResult(
  result: {
    events?: ReportEvent[];
    duration?: number;
    windows?: ReportEvent[][];
    named_timers?: ReportEvent[][];
    other_timers?: ReportEvent[][];
  } | null,
  categoriesFilter: string[][] | null = null
): { events: ReportEvent[]; duration: number } {
  if (!result || !result.windows) {
    const events = (result && result.events) || [];
    const duration =
      result && typeof result.duration === 'number'
        ? result.duration
        : events.reduce((sum, event) => sum + event.duration, 0);
    return { events, duration };
  }
  const events = mergeStopwatchPieces(
    result.windows,
    result.named_timers || [],
    result.other_timers || [],
    categoriesFilter
  );
  return { events, duration: events.reduce((sum, event) => sum + event.duration, 0) };
}

// Joins the hosts' timelines (`events_0`, `events_1`, ...) and the timers of the Stopwatch
// page into `events`. Timers count even while nobody is at the computer: that is what they
// are for (a meeting, a phone call).
// A timer that matches a category decides what its time was, as in the Activity view. One
// that matches none says nothing about the category, so it only fills time in which nothing
// else was recorded; otherwise a timer "Focus" would take away the work done under it.
function joinHostsAndTimers(
  hostCount: number,
  stopwatches: string[],
  categoriesStr: string,
  categoryNames: string[][]
): string {
  const named = categoryNames.filter(name => JSON.stringify(name) !== '["Uncategorized"]');
  // One step per statement: aw-server (Python) v0.13.2 can't parse a call inside categorize().
  // The timers with a category are picked before flood(), which cuts overlapping events:
  // the later "Focus" would end the meeting it was started in.
  const timers = stopwatches.map(
    (id, i) => `
timers_${i} = query_bucket(${JSON.stringify(id)});
timers_${i} = categorize(timers_${i}, ${categoriesStr});
named_timers_${i} = filter_keyvals(timers_${i}, "$category", ${JSON.stringify(named)});
named_timers_${i} = flood(named_timers_${i});
timers_${i} = flood(timers_${i});`
  );
  const timelines = [
    ...stopwatches.map((_, i) => `named_timers_${i}`),
    ...Array.from({ length: hostCount }, (_, hi) => `events_${hi}`),
    ...stopwatches.map((_, i) => `timers_${i}`),
  ];
  return [
    ...timers,
    '\nevents = [];',
    ...timelines.map(timeline => `\nevents = union_no_overlap(events, ${timeline});`),
  ].join('');
}

// Builds the aw-query string for the Work Time Report. Extracted from the
// component so the generated query can be snapshot-tested — that's how we
// catch arg-count regressions like flood(events, breakTime) which aw-query
// rejects with "Tried to call function flood with invalid amount of arguments".
export function buildWorkReportQuery(
  hosts: WorkReportHostBuckets[],
  categoriesStr: string,
  categoriesFilter: any[],
  stopwatches: string[] = [],
  categoryNames: string[][] = []
): string {
  let query = '';
  for (let hi = 0; hi < hosts.length; hi++) {
    const bucketIds = hosts[hi];
    query += `
            events_${hi} = ${floodedExactBuckets(bucketIds.window)};
            not_afk_${hi} = ${floodedExactBuckets(bucketIds.afk)};
            not_afk_${hi} = filter_keyvals(not_afk_${hi}, "status", ["not-afk"]);
            events_${hi} = filter_period_intersect(events_${hi}, not_afk_${hi});
            events_${hi} = categorize(events_${hi}, ${categoriesStr});`;
    // Without timers, each host is filtered before the union, as before. With
    // timers the browser does that filter after the full timeline has blocked
    // unmatched timers, so an empty bucket cannot change which host wins.
    if (stopwatches.length === 0) {
      query += `
            events_${hi} = filter_keyvals(events_${hi}, "$category", ${JSON.stringify(
        categoriesFilter
      )});`;
    }
    query += `
          `;
  }
  if (stopwatches.length === 0) {
    query += joinHostsAndTimers(hosts.length, stopwatches, categoriesStr, categoryNames);
    query += `
          duration = sum_durations(events);
          RETURN = {"events": events, "duration": duration};
        `;
  } else {
    // Merge in the browser. union_no_overlap on the server either drops the second
    // host's selected time or, through v0.13.2, counts a nested timer twice.
    query += stopwatchPieces(hosts.length, stopwatches, categoriesStr, categoryNames);
  }
  // Strip per-line trailing whitespace so the snapshot test stays stable
  // under the trailing-whitespace pre-commit hook. aw-query is whitespace-
  // tolerant so this has no runtime effect.
  return query
    .split('\n')
    .map(line => line.replace(/\s+$/, ''))
    .join('\n');
}

// Builds the aw-query string for Billing: like the Work report, but with every category.
export function buildBillingQuery(
  hosts: WorkReportHostBuckets[],
  categoriesStr: string,
  stopwatches: string[] = [],
  categoryNames: string[][] = []
): string {
  let query = '';
  for (let hi = 0; hi < hosts.length; hi++) {
    const bucketIds = hosts[hi];
    query += `
events_${hi} = ${floodedExactBuckets(bucketIds.window)};
not_afk_${hi} = ${floodedExactBuckets(bucketIds.afk)};
not_afk_${hi} = filter_keyvals(not_afk_${hi}, "status", ["not-afk"]);
events_${hi} = filter_period_intersect(events_${hi}, not_afk_${hi});
events_${hi} = categorize(events_${hi}, ${categoriesStr});`;
  }
  if (stopwatches.length === 0) {
    query += joinHostsAndTimers(hosts.length, stopwatches, categoriesStr, categoryNames);
    query += `
duration = sum_durations(events);
RETURN = {"events": events, "duration": duration};`;
  } else {
    query += stopwatchPieces(hosts.length, stopwatches, categoriesStr, categoryNames);
  }
  return query
    .split('\n')
    .map(line => line.replace(/\s+$/, ''))
    .join('\n');
}

export interface WorkSessionSummary {
  // Total length of the gaps (<= breakTimeSeconds) bridged between events.
  bridgedSeconds: number;
  // Number of work sessions, where a gap longer than breakTimeSeconds starts a new one.
  sessions: number;
}

// Groups events (with durations in seconds) into work sessions: gaps of up to
// breakTimeSeconds count as part of the same session, longer gaps are breaks.
export function summarizeWorkSessions(
  events: { timestamp: string; duration: number }[],
  breakTimeSeconds: number
): WorkSessionSummary {
  if (!events || events.length === 0) return { bridgedSeconds: 0, sessions: 0 };

  const sorted = [...events].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  let bridgedSeconds = 0;
  let sessions = 1;
  // Track the latest end so far, so an event nested inside a longer one
  // doesn't make the following gap look bigger than it is.
  let sessionEnd = new Date(sorted[0].timestamp).getTime() + sorted[0].duration * 1000;
  for (let i = 1; i < sorted.length; i++) {
    const start = new Date(sorted[i].timestamp).getTime();
    const gap = (start - sessionEnd) / 1000;
    if (gap > breakTimeSeconds) {
      sessions++;
    } else if (gap > 0) {
      bridgedSeconds += gap;
    }
    sessionEnd = Math.max(sessionEnd, start + sorted[i].duration * 1000);
  }
  return { bridgedSeconds, sessions };
}
