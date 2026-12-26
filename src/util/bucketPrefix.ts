/**
 * Bucket selections that can cover the same watcher on several devices.
 *
 * A selection ending with `_` is a prefix and selects every bucket whose id
 * starts with it, e.g. `aw-watcher-media-player_` for that watcher on all
 * hosts. This is the same convention `queryBucket()` in `src/queries.ts` uses.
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

/** Bucket ids a selection covers: every match for a prefix, else the id itself. */
export function bucketsForSelection(selection: string, buckets: BucketLike[]): string[] {
  if (!selection) return [];
  if (!isBucketPrefix(selection)) return [selection];
  return buckets
    .map(b => b.id)
    .filter(id => id.startsWith(selection))
    .sort();
}

/**
 * Prefixes worth offering as "all devices" choices: those shared by at least
 * two buckets, plus `selected` if it is a prefix, so a saved selection stays
 * visible even when it currently matches fewer buckets. Sorted, with the
 * number of buckets each one covers.
 */
export function bucketPrefixChoices(
  buckets: BucketLike[],
  selected = ''
): { prefix: string; count: number }[] {
  const prefixes = new Set<string>();
  for (const bucket of buckets) {
    const prefix = bucketPrefix(bucket);
    if (prefix) prefixes.add(prefix);
  }
  if (isBucketPrefix(selected)) prefixes.add(selected);
  // Count what loading the prefix would actually include.
  return [...prefixes]
    .map(prefix => ({ prefix, count: bucketsForSelection(prefix, buckets).length }))
    .filter(({ prefix, count }) => count >= 2 || prefix === selected)
    .sort((a, b) => a.prefix.localeCompare(b.prefix));
}
