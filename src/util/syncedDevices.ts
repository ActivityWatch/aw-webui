// aw-sync keeps another computer's host name on its buckets and marks them only
// in the bucket id ("-synced-from-<computer>"). When two computers share a host
// name, their buckets would therefore count as one device, and views that read
// one window bucket per host would leave out the other computer's time.

import { IBucket } from '~/util/interfaces';

const SYNC_MARKER = '-synced-from-';

/** Which computer a bucket was synced from; '' for a bucket recorded here. */
export function bucketOrigin(bucketId: string): string {
  const idx = bucketId.indexOf(SYNC_MARKER);
  return idx === -1 ? '' : bucketId.slice(idx + SYNC_MARKER.length);
}

/**
 * Give each computer behind a shared host name a host name of its own.
 *
 * Only host names whose buckets come from more than one computer are changed. A
 * synced computer counts if it has a window or AFK bucket (an AFK bucket alone
 * would be matched to another computer's windows); this one counts with any
 * bucket, or its AFK data would be matched to the other one's windows.
 * This computer keeps the plain name, also when it has buckets of that host name
 * but no window bucket. If all of them are synced, the first one by
 * bucket id does: the one whose data the plain name stood for before they were
 * told apart. A computer that syncs in later can still take that place.
 */
export function separateSameNameDevices(buckets: IBucket[]): IBucket[] {
  const origins = new Map<string, Set<string>>();
  const named = (b: IBucket) => !!b.hostname && b.hostname !== 'unknown';
  buckets.forEach(b => {
    if (b.type !== 'currentwindow' || !named(b)) return;
    if (!origins.has(b.hostname)) origins.set(b.hostname, new Set());
    origins.get(b.hostname).add(bucketOrigin(b.id));
  });
  // A synced computer with only an AFK bucket would still be paired with
  // another computer's windows, so it counts too (on host names with windows).
  buckets.forEach(b => {
    if (b.type === 'afkstatus' && named(b)) origins.get(b.hostname)?.add(bucketOrigin(b.id));
  });
  // Buckets recorded here (afk, browser, ...) belong to this computer even
  // without a window bucket, so it keeps the plain name ahead of a synced one.
  buckets.forEach(b => {
    if (!bucketOrigin(b.id)) origins.get(b.hostname)?.add('');
  });
  return buckets.map(b => {
    const shared = origins.get(b.hostname);
    if (!shared || shared.size < 2) return b;
    const source = bucketOrigin(b.id);
    const keeper = shared.has('') ? '' : [...shared].sort()[0];
    // A computer that is not counted (e.g. browser buckets only) is left as it is.
    if (source === keeper || !shared.has(source)) return b;
    return { ...b, hostname: `${b.hostname} (synced from ${source})` };
  });
}
