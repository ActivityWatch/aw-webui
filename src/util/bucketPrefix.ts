/**
 * Bucket selections that can cover the same watcher on several devices.
 *
 * A selection ending with `_` is a prefix and selects every bucket whose id
 * starts with it, e.g. `aw-watcher-media-player_` for that watcher on all
 * hosts. This is the same convention `queryBucket()` in `src/queries.ts` uses.
 * On a page with a device selection, a prefix covers only those devices.
 */

interface BucketLike {
  id: string;
  hostname?: string;
}

export function isBucketPrefix(selection: string): boolean {
  return selection.endsWith('_');
}

/**
 * The host-independent prefix of a bucket, e.g. `aw-watcher-afk_` for
 * `aw-watcher-afk_my_laptop` on host `my_laptop`. Uses the bucket's hostname,
 * since hostnames may contain `_` themselves. A copy made by aw-sync, e.g.
 * `aw-watcher-afk_my_laptop-synced-from-my_laptop`, has the same prefix as the
 * bucket it was copied from. Null when the id doesn't end with `_<hostname>`.
 */
export function bucketPrefix(bucket: BucketLike): string | null {
  const host = bucket.hostname;
  if (!host) return null;
  const id = bucket.id.replace(/-synced-from-.+$/, '');
  const suffix = `_${host}`;
  if (id.length <= suffix.length || !id.endsWith(suffix)) return null;
  return id.slice(0, id.length - host.length);
}

/**
 * Bucket ids a selection covers: every match for a prefix, else the id itself.
 * `hosts` limits a prefix to buckets of those devices; null means every device.
 */
export function bucketsForSelection(
  selection: string,
  buckets: BucketLike[],
  hosts: string[] | null = null
): string[] {
  if (!selection) return [];
  if (!isBucketPrefix(selection)) return [selection];
  return buckets
    .filter(b => !hosts || hosts.includes(b.hostname))
    .map(b => b.id)
    .filter(id => id.startsWith(selection))
    .sort();
}

/**
 * Prefixes worth offering as choices: those shared by at least
 * two buckets, plus `selected` if it is a prefix, so a saved selection stays
 * visible even when it currently matches fewer buckets. Sorted, with the
 * number of buckets each one covers on `hosts` (null: every device).
 */
export function bucketPrefixChoices(
  buckets: BucketLike[],
  selected = '',
  hosts: string[] | null = null
): { prefix: string; count: number }[] {
  const prefixes = new Set<string>();
  for (const bucket of buckets) {
    const prefix = bucketPrefix(bucket);
    if (prefix) prefixes.add(prefix);
  }
  if (isBucketPrefix(selected)) prefixes.add(selected);
  // Offer the same prefixes whatever the device selection is, but count what
  // loading one would actually include.
  return [...prefixes]
    .filter(prefix => prefix === selected || bucketsForSelection(prefix, buckets).length >= 2)
    .map(prefix => ({ prefix, count: bucketsForSelection(prefix, buckets, hosts).length }))
    .sort((a, b) => a.prefix.localeCompare(b.prefix));
}
