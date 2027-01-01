import _ from 'lodash';

import { BucketIds } from '~/util/bucketIds';
import { supportsMergeSubwatcherFields } from '~/util/serverCapabilities';

// TODO: Sanitize string input of buckets

// Substitute `marker` everywhere except inside double-quoted string literals.
//
// The Query Explorer's `__CATEGORIES__` placeholder is usually code, but a query
// may also search for that literal text ("RETURN = filter_keyvals(events,
// "app", ["__CATEGORIES__"])"). Replacing every occurrence injects the category
// JSON into the search string, which breaks it. Quoting rules match
// querystr_to_array, and the result is rebuilt rather than passed to
// String.replace as a pattern (category names contain `$` sequences).
export function replaceOutsideStrings(
  querystr: string,
  marker: string,
  replacement: string
): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < querystr.length; i++) {
    const char = querystr[i];
    if (char === '"') {
      if (!inString || querystr[i - 1] !== '\\') inString = !inString;
      out += char;
    } else if (!inString && querystr.startsWith(marker, i)) {
      out += replacement;
      i += marker.length - 1;
    } else {
      out += char;
    }
  }
  return out;
}

export function querystr_to_array(querystr: string): string[] {
  // Split on ';' but only when not inside a double-quoted string literal.
  // A naive .split(';') breaks category rules whose regex contains semicolons,
  // e.g. `"regex": "foo;bar"` would be shredded before reaching the server.
  const statements: string[] = [];
  let current = '';
  let inString = false;

  for (const char of querystr) {
    if (char === '"') {
      // Same rule as both servers: a quote right after a backslash never closes
      // the string, even in `\\"`, which a rule like `\"a;b\"` is sent as.
      if (!inString || !current.endsWith('\\')) inString = !inString;
      current += char;
    } else if (char === ';' && !inString) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed + ';');
      current = '';
    } else {
      current += char;
    }
  }

  const trimmed = current.trim();
  if (trimmed) statements.push(trimmed + ';');

  return statements;
}

function escape_doublequote(s: string) {
  return s.replace(/"/g, '\\"');
}

export function escapeBucketIds(ids: BucketIds): BucketIds {
  return Array.isArray(ids) ? ids.map(escape_doublequote) : escape_doublequote(ids);
}

// Both servers read a backslash before a quote as an escaped quote, so a regex
// ending in a backslash (`C:\\`) would never close its string literal and the
// whole query would fail to parse. An empty group matches the same text.
function querySafePattern(pattern: string) {
  return pattern.endsWith('\\') ? `${pattern}(?:)` : pattern;
}

// Category rules as a query literal. JSON.stringify doubles backslashes, but the
// servers don't un-double them, so undo that for regexes like '\w' to work.
export function serializeCategories(categories: Category[]): string {
  return JSON.stringify(categories, (key, value) => {
    if (key === 'regex' && value) return querySafePattern(value);
    if (key === 'fields' && value) return _.mapValues(value, querySafePattern);
    return value;
  }).replace(/\\\\/g, '\\');
}

// Hostname safe for using as a variable name
export function safeHostname(hostname: string): string {
  return hostname.replace(/[^a-zA-Z0-9_]/g, '');
}

interface Rule {
  type: string;
  regex?: string;
  ignore_case?: boolean;
  select_keys?: string[];
  fields?: Record<string, string>;
}

type Category = [string[], Rule];

export interface BaseQueryParams {
  include_audible?: boolean;
  categories: Category[];
  filter_categories: string[][];
  // Category paths to hide. Like filter_categories, each path is matched
  // exactly, so callers must pass a hidden category's descendants too.
  exclude_categories?: string[][];
  bid_browsers?: string[];
  bid_stopwatch?: string;
  return_variable_suffix?: string;
}

export interface DesktopQueryParams extends BaseQueryParams {
  bid_window: BucketIds;
  bid_afk: BucketIds;
  filter_afk: boolean;
  always_active_pattern?: string;
}

export interface AndroidQueryParams extends BaseQueryParams {
  bid_android: string;
  /** True when the bucket is an aw-import-screentime (iOS) bucket.
   *  ScreenTime events carry a "title" key; aw-watcher-android events do not.
   *  Keep false (the default) for regular Android watcher buckets so that
   *  merge_events_by_keys does not drop every event due to a missing key. */
  isIos?: boolean;
  /** Keep the raw (flooded) app events instead of pre-merging them by app.
   *  Required whenever the events are combined with other timelines, as in
   *  the multidevice query: merge_events_by_keys collapses every app into a
   *  single event at its first timestamp (with the summed duration) and
   *  returns them in arbitrary order, which union_no_overlap (it expects
   *  sorted, positioned events) then clips against the other devices. */
  keep_event_timestamps?: boolean;
}

export interface MultiQueryParams extends BaseQueryParams {
  hosts: string[];
  filter_afk: boolean;
  always_active_pattern: string;
  // This can be used to override params on a per-host basis.  Only the
  // keys present (and non-empty) are applied, so partial objects such as
  // {bid_window, bid_afk} are valid overrides.
  host_params: { [host: string]: Partial<DesktopQueryParams> | Partial<AndroidQueryParams> };
}

// Query-variable suffix for the i-th host of a multidevice query. The index
// keeps it unique: different hostnames can map to the same safeHostname()
// (e.g. "work-laptop" and "worklaptop"), and would otherwise overwrite each
// other's events.
function hostVariableSuffix(params: MultiQueryParams, i: number): string {
  return `${safeHostname(params.hosts[i])}_${i}`;
}

function get_params(
  params: MultiQueryParams,
  i: number,
  includeBrowsers = false
): DesktopQueryParams | AndroidQueryParams {
  const host = params.hosts[i];
  // Return the params for a given host, based on the self params and any overrides in host_params.
  // If no overrides are found, return the base (desktop) params.
  const host_params = params.host_params[host];

  // A host with only an android/ScreenTime bucket (no afkstatus bucket, e.g.
  // a phone synced via aw-sync) queries via the android path instead, which
  // has no afk filter — see buildMultideviceHostParams.
  if (host_params && isAndroidParams(host_params) && host_params.bid_android) {
    const bid_browsers = includeBrowsers
      ? _.map(host_params.bid_browsers || [], escape_doublequote)
      : [];
    const new_params: AndroidQueryParams = {
      ...params,
      bid_android: escape_doublequote(host_params.bid_android),
      isIos: host_params.isIos,
      bid_browsers,
      keep_event_timestamps: true,
      return_variable_suffix: hostVariableSuffix(params, i),
    };
    return new_params;
  }

  const new_params: DesktopQueryParams = {
    ...params,
    bid_window: escape_doublequote('aw-watcher-window_' + host),
    bid_afk: escape_doublequote('aw-watcher-afk_' + host),
    bid_browsers: [],
    return_variable_suffix: hostVariableSuffix(params, i),
  };

  if (host_params) {
    if (!isDesktopParams(host_params)) {
      console.error(`Invalid host_params for host ${host}: ${JSON.stringify(host_params)}`);
    }
    // Only override the params if they are defined and set to a truthy value
    const overrides = host_params as Record<string, unknown>;
    const target = new_params as unknown as Record<string, unknown>;
    Object.keys(overrides).forEach(key => {
      if (key === 'bid_browsers' && !includeBrowsers && !params.include_audible) {
        return;
      }
      const value = overrides[key];
      if (typeof value === 'string' && value.length > 0) {
        // canonicalEvents escapes always_active_pattern itself.
        target[key] = key === 'always_active_pattern' ? value : escape_doublequote(value);
      } else if (Array.isArray(value) && value.length > 0) {
        target[key] = value.map(item =>
          typeof item === 'string' ? escape_doublequote(item) : item
        );
      }
    });
  }
  return new_params;
}

function isDesktopParams(object: any): object is DesktopQueryParams {
  return 'bid_window' in object;
}

function isAndroidParams(object: any): object is AndroidQueryParams {
  return 'bid_android' in object;
}

function isMultiParams(object: any): object is MultiQueryParams {
  return 'hosts' in object;
}

// Use query_bucket directly when we have a full bucket ID (contains hostname after the prefix).
// Fall back to find_bucket only when the ID is partial (ends with '_', meaning hostname is unknown).
// This avoids find_bucket matching wrong buckets when similar names exist (e.g. host vs host.local).
// See: https://github.com/ActivityWatch/aw-webui/issues/590
function queryBucket(bid: string): string {
  if (bid.endsWith('_')) {
    return `query_bucket(find_bucket("${bid}"))`;
  }
  return `query_bucket("${bid}")`;
}

// The events of one bucket, or of several as one timeline: where they overlap the
// first one counts, the others fill its gaps. Expects escaped ids, unless `read`
// (how to read one bucket) escapes them itself.
export function floodedBuckets(ids: BucketIds, read = queryBucket): string {
  return joinTimelines(_.castArray(ids).map(bid => `flood(${read(bid)})`));
}

// The same for ids that come from the bucket list: each one is read by its exact name.
// Such an id can end in "_" (a watcher without a host name); looked up as a partial
// one, it could find the bucket of another computer. Expects ids as they are.
export function floodedExactBuckets(ids: BucketIds): string {
  return floodedBuckets(ids, id => `query_bucket(${JSON.stringify(id)})`);
}

function joinTimelines(timelines: string[]): string {
  return timelines.reduce((first, next) => `union_no_overlap(${first}, ${next})`);
}

// Constructs a query that returns a fully-detailed list of events from the merging of several sources (window, afk, web).
// Performs:
//  - AFK filtering (if filter_afk is true)
//  - Categorization (if categories specified)
//  - Filters by category (if filter_categories set)
//  - Hides categories (if exclude_categories set)
// Puts it's results in `events` and `not_afk` (if not_afk available for platform).
export function canonicalEvents(
  params: DesktopQueryParams | AndroidQueryParams,
  stopwatchExcludeCategories = params.exclude_categories
): string {
  const categories_str = params.categories ? serializeCategories(params.categories) : '';
  // Escaped here, so callers pass the pattern as the user wrote it.
  const always_active_pattern_str =
    isDesktopParams(params) && params.always_active_pattern
      ? escape_doublequote(querySafePattern(params.always_active_pattern))
      : undefined;
  const cat_filter_str = JSON.stringify(params.filter_categories);
  const hide_str =
    params.exclude_categories && params.exclude_categories.length > 0
      ? JSON.stringify(params.exclude_categories)
      : '';

  // Multidevice defers shared window filters until after the host union, but
  // hidden stopwatch sessions must never replace the window time below them.
  const stopwatch_hide_str =
    stopwatchExcludeCategories && stopwatchExcludeCategories.length > 0
      ? JSON.stringify(stopwatchExcludeCategories)
      : '';

  // For simplicity, we assume that bid_window and bid_android are exchangeable (note however it needs special treatment)
  const bid_window = isDesktopParams(params) ? params.bid_window : params.bid_android;
  const hasBrowserEvents = Boolean(
    (isDesktopParams(params) && params.bid_browsers) ||
      (isAndroidParams(params) && params.bid_browsers && params.bid_browsers.length > 0)
  );

  return [
    // Fetch window/app events
    `events = ${floodedBuckets(bid_window)};`,
    // On Android, merge events to avoid overload of events.
    // aw-watcher-android events carry "app"/"package"/"classname" but NOT "title";
    // merge_events_by_keys drops events missing any requested key, so including
    // "title" here collapses all Android watcher events to zero duration
    // (regression introduced in bf0fc84 to support iOS ScreenTime, which DOES
    // carry "title").  Only add "title" when the bucket is an iOS ScreenTime import.
    // Skipped when the events are combined with other devices' timelines
    // (see AndroidQueryParams.keep_event_timestamps).
    isAndroidParams(params) && !params.keep_event_timestamps
      ? params.isIos
        ? 'events = merge_events_by_keys(events, ["app", "title"]);'
        : 'events = merge_events_by_keys(events, ["app"]);'
      : '',
    // Snapshot the raw window/app events before the AFK, category and
    // stopwatch steps below rewrite `events`. The Activity view uses this to
    // tell a genuinely empty period apart from one that filters hid: filtered
    // active time is zero both when the bucket has no events and when the
    // user was AFK or picked a category with no matches.
    'raw_window_events = events;',
    // Fetch not-afk events. When there is no AFK bucket (bid_afk is empty),
    // emit an empty not_afk list so later references to the variable
    // (including `return_variable_suffix`, used by the multidevice query)
    // don't fail. Android/ScreenTime buckets have no afkstatus concept at
    // all (matching the single-device Android view, which treats all app
    // events as active — see appQuery's "active_events": app_events), so
    // their app/window events themselves count as not-afk instead of an
    // empty list, otherwise mobile hosts would contribute zero events to
    // the multidevice active timeline despite having counted duration.
    isDesktopParams(params)
      ? params.bid_afk
        ? `not_afk = ${floodedBuckets(params.bid_afk)};
           not_afk = filter_keyvals(not_afk, "status", ["not-afk"]);` +
          (always_active_pattern_str
            ? `not_treat_as_afk = filter_keyvals_regex(events, "app", "${always_active_pattern_str}");
               not_afk = period_union(not_afk, not_treat_as_afk);
               not_treat_as_afk = filter_keyvals_regex(events, "title", "${always_active_pattern_str}");
               not_afk = period_union(not_afk, not_treat_as_afk);`
            : '')
        : 'not_afk = [];'
      : 'not_afk = events;',
    // Fetch browser events
    isDesktopParams(params) && params.bid_browsers
      ? browserEvents(params) +
        // Include focused and audible browser events as indications of not-afk
        (params.include_audible
          ? // Self-intersect to copy: older aw-server (Python) period_union clears
            // .data in place, which would wipe url/title from browser_events.
            `audible_events = filter_keyvals(browser_events, "audible", [true]);
             audible_events = filter_period_intersect(audible_events, audible_events);
             not_afk = period_union(not_afk, audible_events);`
          : '')
      : isAndroidParams(params) && params.bid_browsers && params.bid_browsers.length > 0
      ? androidBrowserEvents(params.bid_browsers, params.isIos)
      : '',
    // Filter out window events when the user was afk
    isDesktopParams(params) && params.filter_afk
      ? 'events = filter_period_intersect(events, not_afk);'
      : '',
    // Audible tabs must extend not_afk before browser statistics are clipped.
    isDesktopParams(params) && params.filter_afk && params.bid_browsers
      ? 'browser_events = filter_period_intersect(browser_events, not_afk);'
      : '',
    // Enrich window events with browser url/$domain so URL-based category rules
    // fire on the main events stream. `merge_subwatcher_fields` was added in
    // aw-server-rust#824, which is newer than the server floor this webui
    // supports, so only emit it when the startup capability probe found it
    // (see util/serverCapabilities). Otherwise the query fails server-side with
    // VariableNotDefined and the whole Activity view breaks.
    // Must run BEFORE the stopwatch union: stopwatch events explicitly recorded
    // by the user should not be split and given browser url/$domain.
    // Incognito events are excluded — those URLs already appear in the Browser
    // section and should not reach the category engine via this path.
    // base_wins preserves the url already present in window events on macOS
    // (aw-watcher-window writes url natively for supported browsers). Copy only
    // url, then derive its fields so a preserved native URL cannot acquire a
    // different browser page's $domain.
    isDesktopParams(params) &&
    params.categories &&
    params.bid_browsers &&
    params.bid_browsers.length > 0 &&
    supportsMergeSubwatcherFields()
      ? `events = merge_subwatcher_fields(events, exclude_keyvals(browser_events, "incognito", [true]), ["url"], "base_wins");
         events = split_url_events(events);`
      : '',
    params.bid_stopwatch
      ? `stopwatch_events = query_bucket("${params.bid_stopwatch}");` +
        // With hidden categories, the union moves below: a stopwatch session
        // is usually Uncategorized, and union_no_overlap would cut the
        // window time under it out before the hide step could keep it.
        // Two timers can run at once, and union_no_overlap leaves overlap within
        // a list alone. flood with no pulsetime cuts it: the later timer wins.
        // aw-server v0.14.5 also drops the end of a long timer after a shorter one
        // inside it (fixed on aw-server-rust and aw-core master); until then the
        // window events fill that gap, so they set its category.
        // stopwatch_events keeps the full time of each timer for its own list.
        (stopwatch_hide_str ? '' : 'events = union_no_overlap(flood(stopwatch_events, 0), events);')
      : 'stopwatch_events = [];',
    // Categorize
    params.categories ? `events = categorize(events, ${categories_str});` : '',
    // Hide excluded categories. exclude_keyvals is supported by both
    // aw-server (aw-core query2) and aw-server-rust.
    // Runs before the 'Show category' filter, so the clip below depends only on
    // what is hidden, not on which categories are shown.
    // Browser and stopwatch results are returned beside events, so clip them
    // to what is left: their time overlaps only the window (or stopwatch)
    // events it came from, so this drops exactly the hidden part.
    hide_str
      ? `events = exclude_keyvals(events, "$category", ${hide_str});` +
        // Desktop browser events are already window-intersected; mobile ones
        // need not overlap an app event, so they are left as they are. Clip
        // before the stopwatch union below, so a shown stopwatch session
        // cannot keep browser time that sat under hidden window events.
        (isDesktopParams(params) && params.bid_browsers
          ? 'browser_events = filter_period_intersect(browser_events, events);'
          : '')
      : '',
    // In multidevice merged mode, window hiding is deferred, but browser
    // provenance must be checked before shown stopwatch sessions replace it.
    !hide_str && stopwatch_hide_str && isDesktopParams(params) && params.bid_browsers
      ? 'browser_visible_events = events;' +
        `browser_visible_events = exclude_keyvals(browser_visible_events, "$category", ${stopwatch_hide_str});` +
        'browser_events = filter_period_intersect(browser_events, browser_visible_events);'
      : '',
    // Stopwatch sessions are categorized and hidden on their own, then
    // unioned over the window events that stay: hiding an Uncategorized
    // session must not remove the window time under it.
    params.bid_stopwatch && stopwatch_hide_str
      ? (params.categories
          ? `stopwatch_shown = categorize(stopwatch_events, ${categories_str});`
          : 'stopwatch_shown = stopwatch_events;') +
        `stopwatch_shown = exclude_keyvals(stopwatch_shown, "$category", ${stopwatch_hide_str});` +
        'events = union_no_overlap(flood(stopwatch_shown, 0), events);' +
        'stopwatch_events = filter_period_intersect(stopwatch_events, stopwatch_shown);'
      : '',
    // Filter out selected categories. Only emit when the list is non-empty: an
    // empty allow-list would drop every event rather than skip the filter.
    params.filter_categories && params.filter_categories.length > 0
      ? `events = filter_keyvals(events, "$category", ${cat_filter_str});`
      : '',
    // "Return" events by setting variable named with return_variable if set
    params.return_variable_suffix
      ? [
          `events_${params.return_variable_suffix} = events;`,
          `not_afk_${params.return_variable_suffix} = not_afk;`,
          hasBrowserEvents
            ? `browser_events_${params.return_variable_suffix} = browser_events;`
            : `browser_events_${params.return_variable_suffix} = [];`,
        ].join('\n')
      : '',
  ].join('\n');
}

// Hide and "Show category" steps for a multidevice query, applied to `target`
// after the host-priority union. They must run on the merged events: filtering
// each host first lets a lower-priority host's overlapping event through where
// the higher-priority host's event was filtered away, so a filter or hide would
// hand time to another category. Hide runs before show, as in canonicalEvents.
function multideviceHide(params: MultiQueryParams, target: string): string {
  return params.exclude_categories && params.exclude_categories.length > 0
    ? `${target} = exclude_keyvals(${target}, "$category", ${JSON.stringify(
        params.exclude_categories
      )});`
    : '';
}

function multideviceShow(params: MultiQueryParams, target: string): string {
  return params.filter_categories && params.filter_categories.length > 0
    ? `${target} = filter_keyvals(${target}, "$category", ${JSON.stringify(
        params.filter_categories
      )});`
    : '';
}

function multideviceCategoryFilter(params: MultiQueryParams, target: string): string {
  return multideviceHide(params, target) + multideviceShow(params, target);
}

// With trackHostDurations, also records per-host durations for the
// per-device breakdown: host_cumulative_<i> is the merged duration after host
// i is added (its credited share is the difference from host i-1, so shares add
// up to the merged total), and host_raw_<i> is the host's own duration before
// overlap resolution. Both count only what the category filter and hide leave.
export function canonicalMultideviceEvents(
  params: MultiQueryParams,
  trackHostDurations = false,
  includeBrowsers = false
): string {
  // Explicit desktop category overrides replace shared settings in get_params.
  // Keep that legacy per-host mode for callers asking for different filters on
  // different devices; the UI's shared category selection uses the merged mode.
  const perHostCategories = params.hosts.some(host => {
    const overrides = params.host_params[host];
    return (
      overrides &&
      !isAndroidParams(overrides) &&
      (overrides.filter_categories?.length || overrides.exclude_categories?.length)
    );
  });
  const mergedParams = perHostCategories
    ? { ...params, filter_categories: [], exclude_categories: [] }
    : params;
  // Shared filters run after the union unless per-host filters were requested.
  const queries: string[] = _.map(params.hosts, (_hostname, i) => {
    const hostParams = get_params(params, i, includeBrowsers);
    if (perHostCategories) return canonicalEvents(hostParams);
    return canonicalEvents(
      {
        ...hostParams,
        filter_categories: [],
        exclude_categories: [],
      },
      hostParams.exclude_categories
    );
  });

  // Now we need to combine the queries to get a single series of events.
  // To do this, we can use the union_no_overlap function, which merges events
  // but avoids overlaps by giving priority according to the order of hosts.
  let query = queries.join('\n');
  query += 'events = [];';
  query += 'not_afk = [];';
  if (includeBrowsers) {
    query += 'browser_events = [];';
  }
  for (let i = 0; i < queries.length; i++) {
    const suffix = hostVariableSuffix(params, i);
    query += `
    events = union_no_overlap(events, events_${suffix});
    not_afk = union_no_overlap(not_afk, not_afk_${suffix});
    `;
    if (trackHostDurations) {
      const shown = multideviceCategoryFilter(mergedParams, 'shown_events');
      query += shown
        ? `
    shown_events = events;
    ${shown}
    host_cumulative_${i} = sum_durations(shown_events);
    raw_shown_events = events_${suffix};
    ${multideviceCategoryFilter(mergedParams, 'raw_shown_events')}
    host_raw_${i} = sum_durations(raw_shown_events);
    `
        : `
    host_cumulative_${i} = sum_durations(events);
    host_raw_${i} = sum_durations(events_${suffix});
    `;
    }
  }

  query += multideviceHide(mergedParams, 'events');
  if (includeBrowsers) {
    for (let i = 0; i < queries.length; i++) {
      const suffix = hostVariableSuffix(params, i);
      // Match canonicalEvents: only desktop browsers are clipped by category
      // hides. iOS and custom Android buckets need not overlap app periods.
      // Clip desktops before merging browsers so mobile-only time survives.
      if (mergedParams.exclude_categories?.length && isDesktopParams(get_params(params, i, true))) {
        query += `
    browser_events_${suffix} = filter_period_intersect(browser_events_${suffix}, events);
    `;
      }
      query += `
    browser_events = union_no_overlap(browser_events, browser_events_${suffix});
    `;
    }
  }
  // Show category must not narrow browser statistics, even with a hide set.
  query += multideviceShow(mergedParams, 'events');

  return query;
}

export const default_limit = 100; // Hardcoded limit per group

export function appQuery(
  appbucket: string,
  categories: Category[],
  filter_categories: string[][],
  isIos = false,
  limit = default_limit,
  exclude_categories: string[][] = []
): string[] {
  appbucket = escape_doublequote(appbucket);
  const params: AndroidQueryParams = {
    bid_android: appbucket,
    categories,
    filter_categories,
    exclude_categories,
    isIos,
  };

  // aw-watcher-android events have no "title" key; only ScreenTime (iOS) does.
  // Merging on "title" when it is absent drops every event (see canonicalEvents).
  // ScreenTime (iOS) events carry "app" and "title" but NOT "classname";
  // merging on "classname" when absent drops every event.
  const titleMergeKeys = isIos ? '["app", "title"]' : '["app", "classname"]';

  const code = `
    ${canonicalEvents(params)}

    title_events = sort_by_duration(merge_events_by_keys(events, ${titleMergeKeys}));
    app_events   = sort_by_duration(merge_events_by_keys(title_events, ["app"]));
    cat_events   = sort_by_duration(merge_events_by_keys(events, ["$category"]));
    app_cat_events = sort_by_duration(merge_events_by_keys(events, ["app", "$category"]));

    events = sort_by_timestamp(events);
    app_events  = limit_events(app_events, ${limit});
    title_events  = limit_events(title_events, ${limit});
    duration = sum_durations(events);
    RETURN  = {"app_events": app_events, "app_cat_events": app_cat_events, "title_events": title_events, "cat_events": cat_events, "duration": duration, "active_events": app_events};
  `;
  return querystr_to_array(code);
}

// Exact app names (Flatpak app IDs and similar reverse-domain identifiers) used for bucket discovery and as a
// fallback for names that don't match the regex patterns below. Process name
// variants (upper/lowercase, spacing, .exe suffix) are handled by
// browser_appname_regex using (?i) flag. See test/unit/queries.test.node.ts for
// the complete list of known app names these patterns cover.
export const browser_appnames: Record<string, string[]> = {
  // Chromium forks (Dia, Arc) run the chrome extension by default, so their
  // web events land in the chrome bucket. Reverse-domain identifiers don't
  // match the process-name regex below and have to live here (#927).
  chrome: [
    // Desktop (Flatpak / macOS bundle IDs)
    'com.google.Chrome',
    'com.google.ChromeDev',
    'org.chromium.Chromium',
    'company.thebrowser.dia',
    // Android package names — Chromium-based browsers that use the chrome extension bucket
    'com.android.chrome',
    'com.chrome.beta',
    'com.chrome.dev',
    'com.chrome.canary',
    'org.bromite.cromite', // Cromite is a Chromium fork; its extension identifies as chrome
  ],
  firefox: [
    // Desktop
    'org.mozilla.firefox',
    'io.gitlab.librewolf-community',
    'net.waterfox.waterfox',
    // Android
    'org.mozilla.fenix',
    'org.mozilla.firefox_beta',
    'org.mozilla.focus',
  ],
  opera: ['com.opera.Opera', 'com.opera.browser', 'com.opera.browser.beta'],
  brave: [
    'com.brave.Browser',
    'com.brave.browser',
    'com.brave.browser_beta',
    'com.brave.browser_nightly',
  ],
  edge: [
    'com.microsoft.Edge',
    'com.microsoft.EdgeDev',
    'com.microsoft.emmx',
    'com.microsoft.emmx.beta',
    'com.microsoft.emmx.dev',
  ],
  arc: [],
  vivaldi: ['com.vivaldi.Vivaldi', 'com.vivaldi.browser'],
  orion: ['Orion'],
  yandex: ['ru.yandex.Browser', 'ru.yandex.browser'],
  zen: ['app.zen_browser.zen'],
  floorp: ['one.ablaze.floorp'],
  helium: ['net.imput.helium'],
  safari: ['com.apple.Safari'],
};

// Returns a list of (browserName, bucketIds) pairs for found browser buckets.
// A browser has several buckets when its profiles are named in the extension settings.
function browsersWithBuckets(browserbuckets: string[]): [string, string[]][] {
  return Object.keys(browser_appnames)
    .map((browserName): [string, string[]] => {
      const prefix = `aw-watcher-web-${browserName}`;
      return [
        browserName,
        browserbuckets.filter(
          bucket_id =>
            bucket_id === prefix ||
            bucket_id.startsWith(`${prefix}_`) ||
            bucket_id.startsWith(`${prefix}-synced-from-`)
        ),
      ];
    })
    .filter(([, bucketIds]) => bucketIds.length > 0);
}

// Case-insensitive regex patterns covering all OS/platform process name variants
// (Windows .exe, Linux lowercase, macOS capitalized, versioned names like firefox-esr-esr140).
// Used with filter_keyvals_regex in addition to the exact names in browser_appnames.
// The full set of historical app names these patterns replace is documented in the unit tests.
// See: test/unit/queries.test.node.ts, https://github.com/ActivityWatch/aw-webui/issues/749
//
// Chromium forks (Arc, Dia) run the chrome build of the extension, which announces itself
// as chrome unless the user overrides the browser name in the extension settings. So by
// default their events land in the chrome bucket and their app names have to be matched
// here (#927, ActivityWatch/activitywatch#1094). Fork alternatives are $-anchored so
// names like "archive" / "Dialog" don't match.
//
// Helium is not a Chromium fork itself, but it can run the Chrome Web Store
// extension build, which reports the "Helium" app name into the chrome bucket
// the same way (#898). It's listed here rather than in browser_appname_regex.helium
// so it gets the same dedicated-bucket exclusion as Arc/Dia below.
//
// Roar is a Chromium browser that runs the Chrome Web Store extension build, so its
// events land in the chrome bucket too.
//
// Thorium says "Chromium" to the extension, also in its client hints, so its events land
// in the chrome bucket. It is "thorium.exe" on Windows and "Thorium-browser" on Linux.
//
// Comet (Perplexity) and ChatGPT Atlas say "Chrome" to the extension. Atlas has to be
// matched with its full name: "ChatGPT" alone is the chat app, not a browser.
//
// Ungoogled Chromium runs the Chrome Web Store extension build the same way as the
// other forks, so its events land in the chrome bucket too. Its process name
// ("ungoogled-chromium", "ungoogled_chromium", "Ungoogled Chromium") does not start
// with "chromium", so the base alternatives below miss it. It has no dedicated
// bucket, so it belongs with the base alternatives rather than the $-anchored,
// excludable fork list.
//
// When a dedicated fork bucket participates (today: settings-override Arc, or a
// standalone Helium bucket), only that fork is stripped from the chrome stream so
// the dedicated bucket owns those events without dropping other chrome-bucket
// forks (Dia has no dedicated bucket).
const CHROME_BASE_ALTS = ['google[-_ ]?chrome', 'chrome', 'chromium', 'ungoogled[-_ ]?chromium'];
const CHROME_FORK_ALTS: Record<string, string> = {
  arc: 'arc(\\.exe)?$',
  atlas: 'chatgpt[-_ ]?atlas(\\.exe)?$',
  comet: 'comet(\\.exe)?$',
  dia: 'dia(\\.exe)?$',
  helium: 'helium(\\.exe)?$',
  roar: 'roar(\\.exe)?$',
  thorium: 'thorium([-_ ]browser)?(\\.exe)?$',
};

export function chromeAppnameRegex(excludeForks: Iterable<string> = []): string {
  const excluded = new Set(excludeForks);
  const alts = [
    ...CHROME_BASE_ALTS,
    ...Object.entries(CHROME_FORK_ALTS)
      .filter(([name]) => !excluded.has(name))
      .map(([, alt]) => alt),
  ];
  return `(?i)^(${alts.join('|')})`;
}

// The Nix package starts Zen as zen-beta or zen-twilight.
const ZEN_APPNAME_PATTERN = '^zen([- ](browser|beta|twilight))?(\\.exe)?$';

// Firefox forks that can have a bucket of their own. The extension stores the browser
// name it first detected, and before 0.6.1 it detected these forks as firefox. So an
// updated extension still writes to the firefox bucket, and older events stay there.
const FIREFOX_FORKS = ['zen', 'floorp'];

function firefoxAppnameRegex(): string {
  return `(?i)(firefox|librewolf|waterfox|nightly|^floorp(\\.exe)?$|^one\\.ablaze\\.floorp$|${ZEN_APPNAME_PATTERN}|^app\\.zen_browser\\.zen$)`;
}

export const browser_appname_regex: Record<string, string> = {
  chrome: chromeAppnameRegex(),
  firefox: firefoxAppnameRegex(),
  opera: '(?i)(opera)',
  brave: '(?i)(brave)',
  edge: '(?i)^(microsoft[-_ ]?edge|msedge)',
  arc: '(?i)^arc(\\.exe)?$',
  vivaldi: '(?i)(vivaldi)',
  orion: '(?i)(orion)',
  yandex: '(?i)(yandex)',
  zen: `(?i)${ZEN_APPNAME_PATTERN}`,
  floorp: '(?i)(floorp)',
  helium: '(?i)(helium)',
  safari: '(?i)^safari(浏览器)?$',
};

// Returns (browserName, bucketIds) pairs for buckets named after a browser we don't know.
//
// The extension lets the user pick "Other..." and type a name ([a-z]*), e.g. waterfox,
// librewolf or thorium. "unknown" is what the extension calls a browser it can't detect,
// and also what aw-watcher-window calls an app it can't detect, so it identifies nothing.
function customBrowsersWithBuckets(browserbuckets: string[]): [string, string[]][] {
  const byName = _.groupBy(
    browserbuckets,
    bucketId => bucketId.match(/^aw-watcher-web-([a-z]+)(?:_|-synced-from-|$)/)?.[1] ?? 'unknown'
  );
  return Object.entries(byName).filter(
    ([name]) => name !== 'unknown' && !(name in browser_appnames)
  );
}

// Matches apps that have the name as a word: waterfox matches "Waterfox.exe",
// "waterfox-default" and "net.waterfox.waterfox", but dia doesn't match "Dialog".
// "browser" may be attached, as in "mullvadbrowser.exe".
function customAppnameRegex(browserName: string): string {
  return `(?i)(^|[^a-z])${browserName}(browser)?([^a-z]|$)`;
}

// Whole app names, for telling browsers from other apps. The patterns above can't do that:
// they pick a browser's windows for its web bucket, so some match anywhere in the name
// ("Krita Nightly", "Operations") or only at its start ("Chrome Remote Desktop") (#1521).
// Here a browser's name may be followed only by words for its edition or packaging, or by
// a browser's name again, as in "firefox_firefox" (snap packages).
// Names that are also ordinary words (arc, orion, zen) aren't looked for in app IDs.
const BROWSER_APPNAME = new RegExp(
  '^\\.?(' +
    '([a-z][\\w-]*\\.)*((google|ungoogled)[-_ ]?)?(chrome|chromium)|' +
    '([a-z][\\w-]*\\.)*(mozilla )?(firefox|librewolf|waterfox|opera|operasoftware|brave|vivaldi|yandex|floorp)|' +
    '(org\\.mozilla\\.)?nightly|microsoft[-_ ]?edge|msedge|' +
    'arc|chatgpt[-_ ]?atlas|comet|dia|helium|orion|roar|safari|thorium|zen' +
    ')([-_ .]{0,3}(' +
    'browser|web|internet|stable|alpha|beta|rc|dev|developer|edition|canary|unstable|nightly|snapshot|' +
    'aurora|trunk|twilight|technology|preview|testing|for|private|browsing|focus|klar|gx|neon|mini|freeworld|' +
    'lite|native|one|air|default|portable|bin|wrapped|浏览器|esr\\d*(?!\\d)|\\d+(?!\\d)|' +
    'chrome|chromium|firefox|librewolf|waterfox|opera|brave|vivaldi|floorp|edge|thorium|helium|zen' +
    '))*(\\.exe)?$',
  'i'
);

// Bundle IDs and labels that phones report (iOS Screen Time, Android), which the
// desktop patterns above miss.
const MOBILE_BROWSER_APPNAME =
  /^(com\.apple\.mobilesafari|com\.google\.chrome\.ios|com\.microsoft\.msedge|com\.duckduckgo\.mobile\.ios|edge|duckduckgo|samsung internet)$/i;

/** Whether an app name, as the watchers and phone imports report it, is a web browser's. */
export function isBrowserAppname(app: string): boolean {
  return (
    MOBILE_BROWSER_APPNAME.test(app) ||
    BROWSER_APPNAME.test(app) ||
    Object.values(browser_appnames).some(names => names.includes(app))
  );
}

// Reads a browser bucket into `variable` and collects the events the extension marked as
// focused. That is done per bucket, before profiles are merged: where two overlap the first
// one wins, also when it is the second one that has focus.
function readBrowserBucket(variable: string, bucketId: string): string {
  return `
    ${variable} = flood(query_bucket("${bucketId}"));
    focused_events = union_no_overlap(focused_events, filter_keyvals(${variable}, "focused", [true]));
    ${variable} = exclude_keyvals(${variable}, "focused", [true]);`;
}

// Returns a list of active browser events from all browser buckets. Events with `focused: true`
// count while the window watcher reports any app, the others while it reports their browser.
function browserEvents(
  params: Pick<DesktopQueryParams, 'bid_browsers'>,
  includeUrlSplit = true
): string {
  if (!params.bid_browsers.length) {
    return `
    browser_events = [];
  `;
  }

  const browsers = browsersWithBuckets(params.bid_browsers);
  const browserNames = browsers.map(([browserName]) => browserName);
  const dedicatedFirefoxForks = browserNames.includes('firefox')
    ? FIREFOX_FORKS.filter(name => browserNames.includes(name))
    : [];
  // The chrome regex matches forks so a fork without a dedicated bucket still
  // counts (#927). A settings-override Arc bucket can coexist with the default
  // chrome bucket, and then the same Arc activity would be counted by both
  // streams. The chrome stream strips only the forks that actually have a
  // dedicated bucket. Both servers provide exclude_keyvals for exact values,
  // but these app-name patterns also need case/variant-aware regex matching.
  // Dia stays on the chrome stream: it has no dedicated bucket today.
  const dedicatedChromeForks = browserNames.filter(name => name in CHROME_FORK_ALTS);

  let code = `
    browser_events = [];
    focused_events = [];
  `;

  _.each(browsers, ([browserName, [bucketId, ...otherBucketIds]]) => {
    const browser_appnames_str = JSON.stringify(browser_appnames[browserName]);
    code += readBrowserBucket(`events_${browserName}`, bucketId);
    // Each open profile records its active tab even when another profile's window has
    // focus, so the buckets can overlap. Count that time once; the first bucket wins.
    otherBucketIds.forEach(otherBucketId => {
      code += readBrowserBucket('profile_events', otherBucketId);
      code += `
       events_${browserName} = union_no_overlap(events_${browserName}, profile_events);`;
    });
    code += `
       window_${browserName} = filter_keyvals(events, "app", ${browser_appnames_str});`;

    // Add regex-based matching to cover case/spacing/versioning variants (e.g., Firefox.exe, firefox-esr-esr140).
    let pattern = browser_appname_regex[browserName];
    if (browserName === 'chrome' && dedicatedChromeForks.length > 0) {
      pattern = chromeAppnameRegex(dedicatedChromeForks);
    }

    if (pattern) {
      // JSON.stringify adds extra unnecessary escaping for backslashes (e.g. '\.' becomes '\\.')
      // which breaks regex patterns like arc(\.exe)?$ on Windows. Undo the double-escaping.
      const pattern_str = JSON.stringify(pattern).replace(/\\\\/g, '\\');
      code += `
       window_${browserName}_re = filter_keyvals_regex(events, "app", ${pattern_str});
       window_${browserName} = sort_by_timestamp(concat(window_${browserName}, window_${browserName}_re));`;
    }

    code += `
       events_${browserName} = filter_period_intersect(events_${browserName}, window_${browserName});${
      includeUrlSplit
        ? `\n       events_${browserName} = split_url_events(events_${browserName});`
        : ''
    }`;
    if (
      dedicatedFirefoxForks.length === 0 ||
      !['firefox', ...dedicatedFirefoxForks].includes(browserName)
    ) {
      code += `
       browser_events = concat(browser_events, events_${browserName});
       browser_events = sort_by_timestamp(browser_events);`;
    }
  });

  if (dedicatedFirefoxForks.length > 0) {
    // Bucket existence is not evidence of coverage in this time range. Keep the
    // forks' historical Firefox-bucket events, preferring dedicated events only
    // where the filtered streams actually overlap.
    dedicatedFirefoxForks.forEach(fork => {
      code += `
      events_firefox = union_no_overlap(events_${fork}, events_firefox);`;
    });
    code += `
      browser_events = concat(browser_events, events_firefox);
      browser_events = sort_by_timestamp(browser_events);`;
  }

  // The firefox and chrome patterns also match some of these apps (e.g. Waterfox), so
  // the same time can be covered by both buckets. Prefer the browser's own bucket.
  // With several buckets, one per named profile, the first one wins where they overlap.
  const customBrowsers = customBrowsersWithBuckets(params.bid_browsers);
  customBrowsers.forEach(([browserName, bucketIds]) => {
    const [bucketId, ...otherBucketIds] = bucketIds;
    code += readBrowserBucket(`events_${browserName}`, bucketId);
    otherBucketIds.forEach(otherBucketId => {
      code += readBrowserBucket('profile_events', otherBucketId);
      code += `
      events_${browserName} = union_no_overlap(events_${browserName}, profile_events);`;
    });
    code += `
      window_${browserName} = filter_keyvals_regex(events, "app", "${customAppnameRegex(
      browserName
    )}");
      events_${browserName} = filter_period_intersect(events_${browserName}, window_${browserName});
      events_${browserName} = split_url_events(events_${browserName});
      browser_events = union_no_overlap(events_${browserName}, browser_events);
      browser_events = sort_by_timestamp(browser_events);`;
  });

  // Buckets with no browser name to match windows by (e.g. "unknown") can only count
  // their focused events.
  const namedBuckets = _.flatMap([...browsers, ...customBrowsers], ([, bucketIds]) => bucketIds);
  _.difference(params.bid_browsers, namedBuckets).forEach(bucketId => {
    code += readBrowserBucket('profile_events', bucketId);
  });

  // Last, so that focused time is counted once where it overlaps what the windows matched,
  // also in another browser's bucket.
  if (includeUrlSplit) {
    code += `
      focused_events = split_url_events(focused_events);`;
  }
  code += `
    focused_events = filter_period_intersect(focused_events, events);
    browser_events = union_no_overlap(focused_events, browser_events);`;

  return code;
}

// Search all browser buckets for events whose url OR title matches a regex.
// Unlike browserEvents(), no window-intersection is applied — we want any URL
// the user visited in the period, not just while the browser was focused.
export function browserSearchQuery(browserBuckets: string[], pattern: string): string[] {
  if (browserBuckets.length === 0) return [];
  // JSON.stringify escapes regex backslashes twice; the AW query language only
  // needs a single backslash, so patterns like '\d' must be un-escaped to match
  // (same treatment as `categories_str` in canonicalEvents).
  // Match window search's ignore_case rule for both URL and title matches.
  const escapedPattern = JSON.stringify('(?i)' + querySafePattern(pattern)).replace(/\\\\/g, '\\');
  let code = 'browser_results = [];';
  // Use numeric indices as variable-name suffixes so every bucket is queried
  // regardless of whether its name matches a known browser — this also handles
  // multiple buckets for the same browser (e.g. two Chrome profiles).
  browserBuckets.forEach((bucketId, idx) => {
    const v = `b${idx}`;
    code += `
    events_${v} = flood(query_bucket("${escape_doublequote(bucketId)}"));
    events_${v} = split_url_events(events_${v});
    url_${v} = filter_keyvals_regex(events_${v}, "url", ${escapedPattern});
    title_${v} = filter_keyvals_regex(events_${v}, "title", ${escapedPattern});
    events_${v} = sort_by_timestamp(concat(url_${v}, title_${v}));
    browser_results = concat(browser_results, events_${v});
    browser_results = sort_by_timestamp(browser_results);`;
  });
  code += '\nRETURN = browser_results;';
  return querystr_to_array(code);
}

// `limit` caps each top list (apps, titles, urls, ...). A period queried as
// several chunks must over-fetch per chunk: the client merges the chunks and
// re-limits, and an entry outside one chunk's top `limit` loses that chunk's time.
export function fullDesktopQuery(params: DesktopQueryParams, limit = default_limit): string[] {
  // app_events comes from events, not from title_events: a window event can lack
  // "title" (the Research Edition leaves it out for everything but browsers), and
  // merging on "title" drops those events.
  return querystr_to_array(
    `
    ${canonicalEvents({
      ...params,
      // Escape `"`
      bid_window: escapeBucketIds(params.bid_window),
      bid_afk: escapeBucketIds(params.bid_afk),
      bid_browsers: _.map(params.bid_browsers, escape_doublequote),
    })}
    title_events = sort_by_duration(merge_events_by_keys(events, ["app", "title"]));
    app_events   = sort_by_duration(merge_events_by_keys(events, ["app"]));
    cat_events   = sort_by_duration(merge_events_by_keys(events, ["$category"]));
    app_cat_events = sort_by_duration(merge_events_by_keys(events, ["app", "$category"]));

    app_events  = limit_events(app_events, ${limit});
    title_events  = limit_events(title_events, ${limit});
    duration = sum_durations(events);
    raw_window_duration = sum_durations(raw_window_events);
    ` + // Browser events are retrieved in canonicalQuery
      `
    browser_events = split_url_events(browser_events);
    browser_urls = merge_events_by_keys(browser_events, ["url"]);
    browser_urls = sort_by_duration(browser_urls);
    browser_urls = limit_events(browser_urls, ${limit});
    browser_domains = merge_events_by_keys(browser_events, ["$domain"]);
    browser_domains = sort_by_duration(browser_domains);
    browser_domains = limit_events(browser_domains, ${limit});
    browser_titles = merge_events_by_keys(browser_events, ["title"]);
    browser_titles = sort_by_duration(browser_titles);
    browser_titles = limit_events(browser_titles, ${limit});
    browser_duration = sum_durations(browser_events);
    stopwatch_events = merge_events_by_keys(stopwatch_events, ["label"]);
    stopwatch_events = sort_by_duration(stopwatch_events);
    stopwatch_events = limit_events(stopwatch_events, ${limit});

    RETURN = {
        "window": {
            "app_events": app_events,
            "app_cat_events": app_cat_events,
            "title_events": title_events,
            "cat_events": cat_events,
            "active_events": not_afk,
            "duration": duration,
            "raw_duration": raw_window_duration
        },
        "browser": {
            "domains": browser_domains,
            "urls": browser_urls,
            "titles": browser_titles,
            "duration": browser_duration
        },
        "stopwatch": {
            "stopwatch_events": stopwatch_events
        }
    };`
  );
}

// Performs a query that combines data from multiple devices.
// A multidevice-variant of fullDesktopQuery (with limitations).
//
// 1. Performs one canonicalEvents query per device.
// 2. Combines the results into a single list of events using the transform union_no_overlap (which gives priority to events earlier in the list of devices).
// 3. Compute the statistics of interest.
//
// NOTE: Events from devices are picked in the order of the hostnames array, such that if overlaps are detected the conflict will be resolved by choosing events from the earlier device.
// NOTE: Desktop hosts (window+afk buckets) and android/ScreenTime-only hosts
//       (no afkstatus bucket) are both supported, per buildMultideviceHostParams.
//       Android hosts have no afk filter, matching the single-device Android view.
// Combines window/app, category, active-time, and host-attributed browser
// events across all selected devices using union_no_overlap in host order.
export function multideviceQuery(params: MultiQueryParams, limit = default_limit): string[] {
  // app_events is computed from events directly, not chained off
  // title_events: aw-watcher-android events have no "title" key, so
  // merge_events_by_keys(events, ["app", "title"]) drops them from
  // title_events entirely (see canonicalEvents). Chaining app_events off
  // title_events would silently exclude mobile hosts' app-level
  // breakdown even though their duration is counted; title breakdown
  // (which mobile hosts can't provide) stays desktop-only.
  const hostIndexes = _.range(params.hosts.length);
  const hostCumulative = hostIndexes.map(i => `host_cumulative_${i}`).join(', ');
  const hostRaw = hostIndexes.map(i => `host_raw_${i}`).join(', ');
  return querystr_to_array(
    `
    ${canonicalMultideviceEvents(params, true, true)}
    title_events = sort_by_duration(merge_events_by_keys(events, ["app", "title"]));
    app_events   = sort_by_duration(merge_events_by_keys(events, ["app"]));
    cat_events   = sort_by_duration(merge_events_by_keys(events, ["$category"]));
    app_cat_events = sort_by_duration(merge_events_by_keys(events, ["app", "$category"]));

    app_events  = limit_events(app_events, ${limit});
    title_events  = limit_events(title_events, ${limit});
    duration = sum_durations(events);

    browser_events = split_url_events(browser_events);
    browser_urls = merge_events_by_keys(browser_events, ["url"]);
    browser_urls = sort_by_duration(browser_urls);
    browser_domains = merge_events_by_keys(browser_events, ["$domain"]);
    browser_domains = sort_by_duration(browser_domains);
    browser_titles = merge_events_by_keys(browser_events, ["title"]);
    browser_titles = sort_by_duration(browser_titles);
    browser_duration = sum_durations(browser_events);

    RETURN = {
        "window": {
            "app_events": app_events,
            "app_cat_events": app_cat_events,
            "title_events": title_events,
            "cat_events": cat_events,
            "active_events": not_afk,
            "duration": duration,
            "host_cumulative_durations": [${hostCumulative}],
            "host_raw_durations": [${hostRaw}]
        },
        "browser": {
            "domains": browser_domains,
            "urls": browser_urls,
            "titles": browser_titles,
            "duration": browser_duration
        }
    };`
  );
}

// Bundle ID -> app name pairs of ScreenTime (iOS) imports, whose events carry
// the bundle ID as "app" and the human-readable name as "title". Used to show
// app names in combined (multidevice) views, like the single-device view does.
export function screentimeNamesQuery(bucketIds: string[]): string[] {
  const q = ['events = [];'];
  for (const bid of bucketIds) {
    q.push(`events = concat(events, query_bucket("${escape_doublequote(bid)}"));`);
  }
  q.push('RETURN = merge_events_by_keys(events, ["app", "title"]);');
  return q;
}

// Returns a query that yields a single event with the duration set to
// the sum of all non-afk time in the queried period
// AFK-only fallback for hosts without window/browser activity.
export function activityQuery(afkbuckets: string[]): string[] {
  let q = ['not_afk = [];'];
  for (const afkbucket of afkbuckets) {
    q = q.concat([
      `not_afk_curr = query_bucket("${escape_doublequote(afkbucket)}");`,
      `not_afk_curr = filter_keyvals(not_afk_curr, "status", ["not-afk"]);`,
      `not_afk = union_no_overlap(not_afk, not_afk_curr);`,
    ]);
  }
  q = q.concat(['not_afk = merge_events_by_keys(not_afk, ["status"]);', 'RETURN = not_afk;']);
  return q;
}

export interface ActivityQuerySource {
  bid_afk?: BucketIds;
  bid_android?: string;
  bid_window?: BucketIds;
  bid_browsers?: string[];
}

export interface ActivityQueryOptions {
  filter_afk?: boolean;
  include_audible?: boolean;
  always_active_pattern?: string;
}

export interface EditorQuerySource extends ActivityQuerySource {
  bid_editors: string[];
}

// Whether telling when the user was there takes the window bucket too: audible
// tabs and always-active apps count as being there.
export function editorQueryReadsWindows(
  source: EditorQuerySource,
  options: ActivityQueryOptions
): boolean {
  const audible = options.include_audible && source.bid_browsers?.length > 0;
  return Boolean(
    options.filter_afk !== false &&
      source.bid_afk &&
      source.bid_window &&
      source.bid_editors.length > 0 &&
      (audible || options.always_active_pattern)
  );
}

// Sets `not_afk` to when the user was at this device, by the same rules as the
// window query.
function editorNotAfk(source: EditorQuerySource, options: ActivityQueryOptions): string {
  const bid_afk = escapeBucketIds(source.bid_afk);
  const audible = options.include_audible && source.bid_browsers?.length > 0;
  if (editorQueryReadsWindows(source, options)) {
    return canonicalEvents({
      filter_afk: true,
      include_audible: audible,
      bid_window: escapeBucketIds(source.bid_window),
      bid_afk,
      bid_browsers: audible ? source.bid_browsers.map(escape_doublequote) : undefined,
      always_active_pattern: options.always_active_pattern,
      categories: null,
      filter_categories: null,
    });
  }
  return `not_afk = ${floodedBuckets(bid_afk)};
    not_afk = filter_keyvals(not_afk, "status", ["not-afk"]);`;
}

// Editor watchers also report changes nobody typed: the VS Code one sends a
// heartbeat when a program (e.g. a coding agent) edits the open file. So unless
// filter_afk is off, leave out the time away, as the window query does.
// Devices without an AFK bucket (e.g. Vim on a server) are not filtered.
export function editorActivityQuery(
  sources: EditorQuerySource[],
  options: ActivityQueryOptions = {},
  limit = default_limit
): string[] {
  const filterAfk = options.filter_afk !== false;
  let code = 'editor_events = [];';
  if (filterAfk) {
    sources.forEach((source, i) => {
      if (source.bid_afk && source.bid_editors.length > 0) {
        code += `${editorNotAfk(source, options)}
          not_afk_${i} = not_afk;`;
      }
    });
  }
  for (const bucket of _.uniq(_.flatMap(sources, s => s.bid_editors))) {
    code += `bucket_events = flood(query_bucket("${escape_doublequote(bucket)}"));`;
    // Devices without an editor bucket of their own share the one of the
    // 'unknown' host: keep its events when the user was at any of them, and all
    // of them if one cannot tell. Phones don't run these editors, so they don't count.
    const owners = _.range(sources.length).filter(
      i => !sources[i].bid_android && sources[i].bid_editors.includes(bucket)
    );
    if (filterAfk && owners.length > 0 && owners.every(i => sources[i].bid_afk)) {
      code += 'bucket_active = [];';
      for (const i of owners) {
        code += `bucket_active = period_union(bucket_active, not_afk_${i});`;
      }
      code += 'bucket_events = filter_period_intersect(bucket_events, bucket_active);';
    }
    code += 'editor_events = concat(editor_events, bucket_events);';
  }
  return querystr_to_array(`${code}
    files = sort_by_duration(merge_events_by_keys(editor_events, ["file", "language"]));
    files = limit_events(files, ${limit});
    languages = sort_by_duration(merge_events_by_keys(editor_events, ["language"]));
    languages = limit_events(languages, ${limit});
    projects = sort_by_duration(merge_events_by_keys(editor_events, ["project"]));
    projects = limit_events(projects, ${limit});
    duration = sum_durations(editor_events);
    RETURN = {"files": files, "languages": languages, "projects": projects, "duration": duration};`);
}

// History measures active evidence, independent of category filters. With AFK
// filtering disabled it measures window coverage instead. Union periods before
// returning them so overlapping evidence and devices are counted only once.
export function activeDurationQuery(
  sources: ActivityQuerySource[],
  options: ActivityQueryOptions = {}
): string[] {
  const filterAfk = options.filter_afk !== false;
  const alwaysActivePattern = options.always_active_pattern
    ? escape_doublequote(querySafePattern(options.always_active_pattern))
    : undefined;
  let code = 'history_events = [];';
  for (const source of sources) {
    if (source.bid_android) {
      // Preserve mobile intervals so overlapping devices count only once.
      code += `history_events = union_no_overlap(history_events, flood(${queryBucket(
        escape_doublequote(source.bid_android)
      )}));`;
    } else if (source.bid_window) {
      const bid_window = escapeBucketIds(source.bid_window);
      if (!filterAfk) {
        // Window coverage mode: only the flooded window bucket is needed.
        code += `events = ${floodedBuckets(bid_window)};`;
        code += 'history_events = union_no_overlap(history_events, events);';
      } else {
        const bid_afk = source.bid_afk ? escapeBucketIds(source.bid_afk) : '';
        const bid_browsers = (source.bid_browsers || []).map(escape_doublequote);
        const includeAudible = Boolean(options.include_audible) && bid_browsers.length > 0;
        const needsWindowEvents = Boolean((bid_afk && alwaysActivePattern) || includeAudible);

        if (needsWindowEvents) {
          code += `events = ${floodedBuckets(bid_window)};`;
        }
        if (bid_afk) {
          code += `
            not_afk = ${floodedBuckets(bid_afk)};
            not_afk = filter_keyvals(not_afk, "status", ["not-afk"]);
          `;
          if (alwaysActivePattern) {
            code += `
              not_treat_as_afk = filter_keyvals_regex(events, "app", "${alwaysActivePattern}");
              not_afk = period_union(not_afk, not_treat_as_afk);
              not_treat_as_afk = filter_keyvals_regex(events, "title", "${alwaysActivePattern}");
              not_afk = period_union(not_afk, not_treat_as_afk);
            `;
          }
        } else {
          code += 'not_afk = [];';
        }
        if (includeAudible) {
          code += browserEvents({ bid_browsers }, false);
          code += `
            audible_events = filter_keyvals(browser_events, "audible", [true]);
            audible_events = filter_period_intersect(audible_events, audible_events);
            not_afk = period_union(not_afk, audible_events);
          `;
        }
        code += 'history_events = union_no_overlap(history_events, not_afk);';
      }
    } else {
      // No window source means there is no app/title or browser context; retain
      // the observed AFK signal even when filter_afk is disabled.
      //
      // Built inline rather than via activityQuery, whose trailing
      // merge_events_by_keys(not_afk, ["status"]) collapses every not-afk
      // period into one event carrying the first timestamp and the summed
      // duration. That is no longer an interval, so unioning it against
      // another source's real periods trims time that was never concurrent,
      // and multidevice with an AFK-only host under-counted.
      const bid_afk = escapeBucketIds(source.bid_afk);
      code += `
        not_afk = ${floodedBuckets(bid_afk)};
        not_afk = filter_keyvals(not_afk, "status", ["not-afk"]);
      `;
      code += 'history_events = union_no_overlap(history_events, not_afk);';
    }
  }
  return querystr_to_array(code + 'RETURN = sum_durations(history_events);');
}

// Equivalent function to activityQuery, but for Android (which doesn't have an afk bucket)
export function activityQueryAndroid(androidbucket: string): string[] {
  androidbucket = escape_doublequote(androidbucket);
  return [`events = query_bucket("${androidbucket}");`, 'RETURN = sum_durations(events);'];
}

// Active-time query across several devices, used for the period-usage bars
// in multidevice mode. Desktop hosts contribute their not-afk periods,
// mobile hosts (no afkstatus bucket) their app-usage events, matching how
// the multidevice query treats them. period_union makes simultaneous use of
// two devices count once. Returns the total active duration (seconds).
export function multideviceActivityQuery(afkbuckets: string[], androidbuckets: string[]): string[] {
  let q = ['not_afk = [];'];
  for (const afkbucket of afkbuckets) {
    q = q.concat([
      `not_afk_curr = query_bucket("${escape_doublequote(afkbucket)}");`,
      `not_afk_curr = filter_keyvals(not_afk_curr, "status", ["not-afk"]);`,
      `not_afk = period_union(not_afk, not_afk_curr);`,
    ]);
  }
  for (const androidbucket of androidbuckets) {
    q = q.concat([
      `not_afk = period_union(not_afk, query_bucket("${escape_doublequote(androidbucket)}"));`,
    ]);
  }
  q = q.concat(['RETURN = sum_durations(not_afk);']);
  return q;
}

// Returns a query that yields a dict with a key "cat_events" which is an
// array of one event per category, with the duration of each event set to the sum of the category durations.
// Query for the single-pass activity-analysis context (see AISummaryView).
//
// Returns the AFK-filtered, categorized timeline plus browser domains and the
// unfiltered tracked duration, so the client can derive bounded statistics locally
// without downloading a raw, uncapped bucket. Titles and URLs stay on the device;
// see src/util/activityContext.ts for what is actually exported.
export function analysisContextQuery(params: DesktopQueryParams): string[] {
  // browser_domains is intentionally not limited here. buildActivityContext
  // computes truncation metadata (total + otherSeconds) over the full domain list;
  // a server-side cap would make the reported totals wrong. Domain events are
  // one short string per domain, so the response stays small; the client applies
  // the display limit with correct truncation accounting.
  return querystr_to_array(
    `
    ${canonicalEvents({
      ...params,
      bid_window: escapeBucketIds(params.bid_window),
      bid_afk: escapeBucketIds(params.bid_afk),
      bid_browsers: _.map(params.bid_browsers, escape_doublequote),
    })}
    events = sort_by_timestamp(events);
    browser_events = split_url_events(browser_events);
    browser_domains = sort_by_duration(merge_events_by_keys(browser_events, ["$domain"]));
    tracked_events = ${joinTimelines(
      _.castArray(escapeBucketIds(params.bid_window)).map(queryBucket)
    )};
    RETURN = {
        "events": events,
        "browser_domains": browser_domains,
        "tracked_duration": sum_durations(tracked_events)
    };`
  );
}

export function categoryQuery(
  params: MultiQueryParams | DesktopQueryParams | AndroidQueryParams
): string[] {
  // Several devices: pass their browser buckets on when they enrich the window
  // events, or the bars per hour would contradict the category totals, which
  // multideviceQuery computes with browser data.
  const q = `
  ${
    isMultiParams(params)
      ? canonicalMultideviceEvents(params, false, supportsMergeSubwatcherFields())
      : canonicalEvents(params)
  }
  cat_events   = sort_by_duration(merge_events_by_keys(events, ["$category"]));
  RETURN = { "cat_events": cat_events };
`;
  return querystr_to_array(q);
}

// Query browser buckets standalone, without requiring window/afk watchers.
// Used on Android and other platforms where only aw-watcher-web is running.
export function browserOnlyQuery(browserbuckets: string[]): string[] {
  const escaped = browserbuckets.map(escape_doublequote);

  let code = `browser_events = [];`;
  escaped.forEach((bucketId, i) => {
    code += `
    events_browser_${i} = flood(query_bucket("${bucketId}"));
    browser_events = concat(browser_events, events_browser_${i});`;
  });

  code += `
    browser_events = split_url_events(browser_events);
    browser_urls = merge_events_by_keys(browser_events, ["url"]);
    browser_urls = sort_by_duration(browser_urls);
    browser_urls = limit_events(browser_urls, ${default_limit});
    browser_domains = merge_events_by_keys(browser_events, ["$domain"]);
    browser_domains = sort_by_duration(browser_domains);
    browser_domains = limit_events(browser_domains, ${default_limit});
    browser_titles = merge_events_by_keys(browser_events, ["title"]);
    browser_titles = sort_by_duration(browser_titles);
    browser_titles = limit_events(browser_titles, ${default_limit});
    browser_duration = sum_durations(browser_events);
    RETURN = {
      "browser": {
        "domains": browser_domains,
        "urls": browser_urls,
        "titles": browser_titles,
        "duration": browser_duration
      }
    };`;

  return querystr_to_array(code);
}

// Query that blends Android app data with browser URL data (intersection).
// For each browser that has both an aw-watcher-web bucket AND matching Android
// app events, URL events are filtered to the periods when the browser was in
// the foreground on the Android device.  This mirrors how fullDesktopQuery
// blends window focus + browser URLs on desktop.
//
// Returns { browser: { domains, urls, titles, duration } } — the same shape
// as query_browser_only / fullDesktopQuery so query_browser_completed can
// consume it unchanged.
// Returns browser events for a mobile host (expects `events` to hold mobile app events).
// ScreenTime (iOS) imports do not provide a reliable browser foreground timeline, so
// their browser buckets are queried directly without package intersection.
function androidBrowserEvents(escaped_browsers: string[], isIos = false): string {
  let browser_code = `browser_events = [];`;
  if (isIos) {
    escaped_browsers.forEach((bucketId, i) => {
      browser_code += `
      events_custom_${i} = flood(query_bucket("${bucketId}"));
      events_custom_${i} = split_url_events(events_custom_${i});
      browser_events = concat(browser_events, events_custom_${i});
      browser_events = sort_by_timestamp(browser_events);`;
    });
    return browser_code;
  }

  // Unlike the desktop selector, keep every profile bucket for each browser.
  const browsers: [string, string][] = Object.keys(browser_appnames)
    .filter(browserName => browser_appnames[browserName].length > 0)
    .flatMap(browserName =>
      escaped_browsers
        .filter(
          bucketId =>
            bucketId === `aw-watcher-web-${browserName}` ||
            bucketId.startsWith(`aw-watcher-web-${browserName}_`) ||
            bucketId.startsWith(`aw-watcher-web-${browserName}-synced-from-`)
        )
        .map(bucketId => [browserName, bucketId] as [string, string])
    );

  // Mirror browserEvents() but rely on the `events` variable set by
  // canonicalEvents(AndroidQueryParams) — which holds the android app events.
  // Exact filter_keyvals matching against "package" therefore selects the
  // periods when a browser was in the foreground on the Android device, giving
  // a proper intersection rather than raw URL totals.
  _.each(browsers, ([browserName, bucketId]) => {
    const appnames_str = JSON.stringify(browser_appnames[browserName]);
    browser_code += `
      events_${browserName} = flood(query_bucket("${bucketId}"));
      window_${browserName} = filter_keyvals(events, "package", ${appnames_str});`;
    // Mobile watcher events put display labels in app and exact IDs in package.
    // Desktop substring regexes
    // can select a different browser (e.g. Firefox's "nightly" matches Brave Nightly).
    browser_code += `
      events_${browserName} = filter_period_intersect(events_${browserName}, window_${browserName});
      events_${browserName} = split_url_events(events_${browserName});
      browser_events = concat(browser_events, events_${browserName});
      browser_events = sort_by_timestamp(browser_events);`;
  });

  // A custom extension name (or aw-watcher-android-web) has no known package mapping.
  // Preserve the previous browser-only behavior for those buckets instead of dropping them.
  const matchedBuckets = new Set(browsers.map(([, bucketId]) => bucketId));
  escaped_browsers
    .filter(bucketId => !matchedBuckets.has(bucketId))
    .forEach((bucketId, i) => {
      browser_code += `
      events_custom_${i} = flood(query_bucket("${bucketId}"));
      events_custom_${i} = split_url_events(events_custom_${i});
      browser_events = concat(browser_events, events_custom_${i});
      browser_events = sort_by_timestamp(browser_events);`;
    });

  return browser_code;
}

export function androidBrowserQuery(
  bid_android: string,
  bid_browsers: string[],
  categories: Category[],
  filter_categories: string[][],
  isIos = false
): string[] {
  bid_android = escape_doublequote(bid_android);
  const escaped_browsers = bid_browsers.map(escape_doublequote);
  // keep_event_timestamps: merge_events_by_keys collapses each app into one
  // event at its first timestamp with summed duration, so URL intersection
  // would match the wrong clock times (Chrome 09:00–09:10 and 10:00–10:10
  // become a 20-minute event starting at 09:00). Same flag the multidevice
  // path uses when combining Android events with another timeline.
  // filter_categories is accepted for signature parity with appQuery but
  // must not apply here: selecting a category that excludes the browser app
  // would drop its foreground periods (and therefore its URLs) even when
  // those sites belong to the selected category. Desktop selects browser
  // periods before the category filter; the previous Android browser-only
  // query ignored it too.
  //
  // exclude_categories (the persisted hide list) is likewise not applied to
  // this path, for the same reason: browser periods here are selected by
  // package, not derived from the categorized `events` variable, so hiding a
  // category would silently drop every URL for the browser app. The desktop
  // path can clip browser_events by period instead. The UI help text
  // (`hideCategoriesHelp`) is scoped to the totals and app/category lists so
  // it does not promise more than this path delivers.
  const params: AndroidQueryParams = {
    bid_android,
    categories,
    filter_categories,
    isIos,
    keep_event_timestamps: true,
  };
  const browser_code = androidBrowserEvents(escaped_browsers, isIos);

  const code = `
    ${canonicalEvents({ ...params, filter_categories: [] })}
    ${browser_code}
    browser_urls = merge_events_by_keys(browser_events, ["url"]);
    browser_urls = sort_by_duration(browser_urls);
    browser_domains = merge_events_by_keys(browser_events, ["$domain"]);
    browser_domains = sort_by_duration(browser_domains);
    browser_titles = merge_events_by_keys(browser_events, ["title"]);
    browser_titles = sort_by_duration(browser_titles);
    browser_duration = sum_durations(browser_events);
    RETURN = {
      "browser": {
        "domains": browser_domains,
        "urls": browser_urls,
        "titles": browser_titles,
        "duration": browser_duration
      }
    };
  `;
  return querystr_to_array(code);
}

export default {
  fullDesktopQuery,
  analysisContextQuery,
  multideviceQuery,
  appQuery,
  androidBrowserQuery,
  activityQuery,
  activeDurationQuery,
  activityQueryAndroid,
  multideviceActivityQuery,
  screentimeNamesQuery,
  categoryQuery,
  editorActivityQuery,
  editorQueryReadsWindows,
  browserOnlyQuery,
};
