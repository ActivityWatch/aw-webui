// Computers that share a host name land under one host in the web UI, which
// reads a single window bucket per host. aw-sync keeps the other computer's
// events in a bucket whose id ends in "-synced-from-<computer>", so a host with
// a local bucket and one synced from another computer of the same name is
// really several computers whose data is not all shown.
//
// Not detected: a third computer that syncs from two computers of the same
// name. aw-sync names both buckets after that name, so they share one id.

const SYNC_MARKER = '-synced-from-';

/** Where a bucket's events were recorded: this computer, or the sync source. */
export function bucketOrigin(bucketId: string): string {
  const idx = bucketId.indexOf(SYNC_MARKER);
  return idx === -1 ? '' : bucketId.slice(idx + SYNC_MARKER.length);
}

/**
 * The hosts that hold window buckets from more than one origin, i.e. where the
 * Activity view leaves some of the data out.
 */
export function hostsWithSameNameDevices(
  hosts: string[],
  bucketsWindow: (host: string) => string[]
): string[] {
  return hosts.filter(host => new Set(bucketsWindow(host).map(bucketOrigin)).size > 1);
}
