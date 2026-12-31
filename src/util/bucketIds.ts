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
