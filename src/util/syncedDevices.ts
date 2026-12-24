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
 * Only host names with window buckets from more than one origin are changed.
 * This computer keeps the plain name. If all of them are synced, the first one by
 * bucket id does: the one whose data the plain name stood for before they were
 * told apart. A computer that syncs in later can still take that place.
 */
export function separateSameNameDevices(buckets: IBucket[]): IBucket[] {
  const origins = new Map<string, Set<string>>();
  buckets.forEach(b => {
    if (b.type !== 'currentwindow' || !b.hostname || b.hostname === 'unknown') return;
    if (!origins.has(b.hostname)) origins.set(b.hostname, new Set());
    origins.get(b.hostname).add(bucketOrigin(b.id));
  });
  return buckets.map(b => {
    const shared = origins.get(b.hostname);
    if (!shared || shared.size < 2) return b;
    const source = bucketOrigin(b.id);
    if (!source || source === [...shared].sort()[0]) return b;
    return { ...b, hostname: `${b.hostname} (synced from ${source})` };
  });
}
