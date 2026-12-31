import _ from 'lodash';
import {
  canonicalEvents,
  escape_doublequote,
  escapeBucketIds,
  querystr_to_array,
  BaseQueryParams,
} from '~/queries';
import { toBucketIds } from './bucketIds';
import { IEvent } from './interfaces';
import { supportsMergeSubwatcherFields } from './serverCapabilities';

interface TimelineBucket {
  id: string;
  type: string;
  hostname?: string;
}

/** Use the Activity view's canonical stream, not independently classified raw buckets.
 * Earlier visible sources win overlaps, just as in the multidevice Activity query.
 * Like Activity's default, desktop sources are always AFK-filtered when the host has an
 * AFK bucket; the Timeline AFK switch only affects raw rows. AFK buckets remain available
 * even when the client filter hides their raw rows.
 */
export function categoryTimelineQuery(
  visible: TimelineBucket[],
  all: TimelineBucket[],
  params: BaseQueryParams & { always_active_pattern?: string }
): string[] | null {
  const sources = visible.filter(
    b => b.type === 'currentwindow' || (b.type === 'app' && b.id.startsWith('aw-import-screentime'))
  );
  if (!sources.length) return null;
  const desktops = _.uniq(
    sources
      .filter(b => b.type === 'currentwindow' && !b.id.startsWith('aw-watcher-android'))
      .map(b => b.hostname)
  );
  const queries = sources.map((bucket, i) => {
    const common = { ...params, filter_categories: [], return_variable_suffix: `timeline_${i}` };
    if (
      bucket.id.startsWith('aw-watcher-android') ||
      bucket.id.startsWith('aw-import-screentime')
    ) {
      return canonicalEvents({
        ...common,
        bid_android: escape_doublequote(bucket.id),
        isIos: bucket.id.startsWith('aw-import-screentime'),
        keep_event_timestamps: true,
      });
    }
    const afk = toBucketIds(
      all.filter(b => b.type === 'afkstatus' && b.hostname === bucket.hostname).map(b => b.id)
    );
    // Fetched only where the server can use them, as in bucketsStore.desktopCategoryBucketIds.
    const browsers = supportsMergeSubwatcherFields()
      ? all.filter(b => b.type === 'web.tab.current')
      : [];
    const own = browsers.filter(b => b.hostname === bucket.hostname);
    return canonicalEvents({
      ...common,
      bid_window: escape_doublequote(bucket.id),
      bid_afk: escapeBucketIds(afk || ''),
      filter_afk: !!afk,
      // Rules can match the address of the page. Old extensions didn't know the
      // hostname. As in Activity, their buckets are only used for a single device:
      // with several, nobody knows whose pages they hold.
      bid_browsers: (own.length || desktops.length > 1
        ? own
        : browsers.filter(b => b.hostname === 'unknown')
      ).map(b => escape_doublequote(b.id)),
    });
  });
  queries.push('events = [];');
  sources.forEach((_bucket, i) => {
    queries.push(`events = union_no_overlap(events, events_timeline_${i});`);
  });
  // Filter after resolving overlap so a hidden category cannot reveal a lower-priority device.
  if (params.filter_categories?.length) {
    const selected = _.uniqWith(
      [
        ...params.filter_categories,
        ...params.categories
          .map(([name]) => name)
          .filter(name =>
            params.filter_categories.some(parent => _.isEqual(name.slice(0, parent.length), parent))
          ),
      ],
      _.isEqual
    );
    queries.push(`events = filter_keyvals(events, "$category", ${JSON.stringify(selected)});`);
  }
  queries.push('RETURN = sort_by_timestamp(events);');
  return querystr_to_array(queries.join('\n'));
}

/** Merge touching/overlapping identical categories without filling AFK or no-data gaps.
 * Drop source IDs and payload: derived intervals must never open the raw event editor.
 */
export function mergeCategoryIntervals(events: IEvent[]): IEvent[] {
  const merged: IEvent[] = [];
  const sorted = [...events].sort((a, b) => +new Date(a.timestamp) - +new Date(b.timestamp));
  for (const event of sorted) {
    if (event.duration <= 0) continue;
    const category = event.data.$category?.length ? event.data.$category : ['Uncategorized'];
    const previous = merged[merged.length - 1];
    const start = +new Date(event.timestamp);
    const end = start + event.duration * 1000;
    const previousStart = previous && +new Date(previous.timestamp);
    const previousEnd = previous && previousStart + previous.duration * 1000;
    // < 1 ms gap counts as touching: Date truncates microsecond timestamps (as indexTimelineEvents).
    if (previous && start - previousEnd < 1 && _.isEqual(previous.data.$category, category)) {
      previous.duration = (Math.max(previousEnd, end) - previousStart) / 1000;
    } else {
      merged.push({
        timestamp: event.timestamp,
        duration: event.duration,
        data: { $category: [...category] },
      });
    }
  }
  return merged;
}
