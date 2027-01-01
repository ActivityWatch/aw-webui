// A device usually has one window and one AFK bucket, but not always: somebody
// moved to another window watcher (aw-watcher-window-hyprland, then the bundled
// one), or imported an old computer's history under this computer's host name.
// Reading only the first bucket then shows an empty day while everything is
// recorded, so queries take all of them.

/** One bucket, or several of the same kind on one device; the first has priority. */
export type BucketIds = string | string[];

/** What to pass on as `bid_window` or `bid_afk`; undefined if there is no bucket. */
export function toBucketIds(ids: string[]): BucketIds | undefined {
  return ids.length > 1 ? [...ids] : ids[0];
}

interface HostBucket {
  id: string;
  type?: string;
  hostname?: string;
  data?: Record<string, any>;
}

const hostOf = (b: HostBucket) => b.hostname || b.data?.hostname || 'unknown';

/**
 * The browser buckets whose addresses may be put on the window events of `host`.
 * Old extensions didn't know the hostname. Their buckets are used only if `buckets`
 * (all there are, not only the selected ones) hold a single desktop: with several,
 * nobody knows whose pages they are.
 */
export function browserBucketIds(host: string, buckets: HostBucket[]): string[] {
  const browsers = buckets.filter(b => b.type === 'web.tab.current');
  const own = browsers.filter(b => hostOf(b) === host);
  const desktops = new Set(
    buckets
      .filter(b => b.type === 'currentwindow' && !b.id.startsWith('aw-watcher-android'))
      .map(hostOf)
  );
  const usable =
    own.length || desktops.size > 1 ? own : browsers.filter(b => hostOf(b) === 'unknown');
  return usable.map(b => b.id);
}
