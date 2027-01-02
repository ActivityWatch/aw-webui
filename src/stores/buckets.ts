import _ from 'lodash';

import { IBucket } from '~/util/interfaces';
import { defineStore } from 'pinia';
import { getClient } from '~/util/awclient';
import { useServerStore } from '~/stores/server';
import { browserBucketIds, BucketIds, toBucketIds } from '~/util/bucketIds';
import { deviceHostnames } from '~/util/hostnames';
import { supportsMergeSubwatcherFields } from '~/util/serverCapabilities';
import { escape_doublequote, escapeBucketIds } from '~/queries';
import { separateSameNameDevices } from '~/util/syncedDevices';

function select_buckets(
  buckets: IBucket[],
  { host, type }: { host?: string; type?: string }
): string[] {
  return _.map(
    _.filter(
      buckets,
      bucket => (!type || bucket.type === type) && (!host || bucket.hostname == host)
    ),
    bucket => bucket['id']
  );
}

interface State {
  buckets: IBucket[];
}

export const useBucketsStore = defineStore('buckets', {
  state: (): State => ({
    buckets: [],
  }),

  getters: {
    hosts(state: State): string[] {
      // TODO: Include consideration of device_id UUID
      let hosts = _.uniq(_.map(state.buckets, bucket => bucket.hostname || bucket.data.hostname));

      // Sort priority:
      //   1. Host that matches the server's own hostname (the device the
      //      webui is running on) — almost always what the user wants by
      //      default in views like Alerts/Trends.
      //   2. Hosts that actually have the buckets we typically query against
      //      (window + AFK), so views don't pick a stale legacy hostname
      //      with only one orphan bucket and then immediately error out.
      //   3. Then by last_updated, newest first (legacy behavior).
      const serverStore = useServerStore();
      const selfHost = serverStore.info && serverStore.info.hostname;
      hosts = _.orderBy(
        hosts,
        [
          host => (host && host === selfHost ? 1 : 0),
          host => {
            const hasWindow = this.bucketsWindow(host).length > 0;
            const hasAfk = this.bucketsAFK(host).length > 0;
            return hasWindow && hasAfk ? 2 : hasWindow || hasAfk ? 1 : 0;
          },
          host => _.max(_.map(this.bucketsByHostname[host], b => b.last_updated)) || '',
        ],
        ['desc', 'desc', 'desc']
      );
      return hosts;
    },
    // Hosts to offer in device pickers (excludes the "unknown" pseudo-host).
    knownHosts(): string[] {
      return deviceHostnames(this.hosts);
    },
    // Uses device_id instead of hostname
    devices(this: State): string[] {
      // TODO: Include consideration of device_id UUID
      return _.uniq(_.map(this.buckets, bucket => bucket.device_id || bucket.data.device_id));
    },

    available(): (hostname: string) => {
      window: boolean;
      browser: boolean;
      editor: boolean;
      android: boolean;
      category: boolean;
      stopwatch: boolean;
    } {
      // Returns a map of which kinds of buckets are available
      //
      // 'window' requires ((currentwindow + afkstatus) or android) buckets
      // 'browser' requires browser buckets (aw-watcher-web); independent of window/afk
      // 'editor' requires editor buckets
      return hostname => {
        const windowAvail =
          this.bucketsWindow(hostname).length > 0 && this.bucketsAFK(hostname).length > 0;
        const androidAvail = this.bucketsAndroid(hostname).length > 0;

        return {
          window: windowAvail,
          browser: this.bucketsBrowser(hostname).length > 0,
          editor: this.bucketsEditor(hostname).length > 0,
          android: androidAvail,
          category: windowAvail || androidAvail,
          stopwatch: this.bucketsStopwatch(hostname).length > 0,
        };
      };
    },

    bucketsByType(
      this: State
    ): (host: string, type: string, fallback_unknown_host?: boolean) => string[] {
      return (host, type, fallback_unknown_host) => {
        let buckets = select_buckets(this.buckets, { host, type });
        if (fallback_unknown_host && buckets.length == 0) {
          buckets = select_buckets(this.buckets, { host: 'unknown', type });
          //console.log('fallback: ', buckets);
        }
        return buckets;
      };
    },

    // Convenience getters for bucketsByType
    bucketsAFK(): (host: string) => string[] {
      return host => this.bucketsByType(host, 'afkstatus');
    },
    bucketsWindow(): (host: string) => string[] {
      return host =>
        this.bucketsByType(host, 'currentwindow').filter(
          (id: string) => !id.startsWith('aw-watcher-android')
        );
    },
    // The window/afk bucket ids to query for a desktop host. Buckets synced
    // from another device carry a "-synced-from-<device>" suffix, so the
    // "aw-watcher-window_<host>" id only exists for local buckets. Falls back
    // to that conventional id when no matching bucket is loaded.
    desktopBucketIds(): (host: string) => { bid_window: BucketIds; bid_afk: BucketIds } {
      return host => ({
        bid_window: toBucketIds(this.bucketsWindow(host)) || 'aw-watcher-window_' + host,
        bid_afk: toBucketIds(this.bucketsAFK(host)) || 'aw-watcher-afk_' + host,
      });
    },
    // The same with the host's browser buckets, for every query that sorts time
    // into categories: rules can match the address of the page. None on servers that
    // can't use them, where fetching the browser events would only take time.
    // Escaped for canonicalEvents: a browser bucket is named after the profile, and
    // people may type a `"` there.
    desktopCategoryBucketIds(): (host: string) => {
      bid_window: BucketIds;
      bid_afk: BucketIds;
      bid_browsers: string[];
    } {
      return host => {
        const { bid_window, bid_afk } = this.desktopBucketIds(host);
        const browsers: string[] = supportsMergeSubwatcherFields()
          ? browserBucketIds(host, this.buckets)
          : [];
        return {
          bid_window: escapeBucketIds(bid_window),
          bid_afk: escapeBucketIds(bid_afk),
          bid_browsers: browsers.map(escape_doublequote),
        };
      };
    },
    bucketsAndroid(): (host: string) => string[] {
      return host => {
        const android = this.bucketsByType(host, 'currentwindow').filter((id: string) =>
          id.startsWith('aw-watcher-android')
        );
        // aw-import-screentime uses bucket type 'app'; filter by name prefix to avoid
        // matching unrelated 'app'-type buckets from other sources.
        const ios = this.bucketsByType(host, 'app').filter((id: string) =>
          id.startsWith('aw-import-screentime')
        );
        return [...android, ...ios];
      };
    },
    bucketsEditor(): (host: string) => string[] {
      // fallback to a bucket with 'unknown' host, if one exists.
      // TODO: This needs a fix so we can get rid of this workaround.
      return host => this.bucketsByType(host, 'app.editor.activity', true);
    },
    bucketsBrowser(): (host: string) => string[] {
      // fallback to a bucket with 'unknown' host, if one exists.
      // TODO: This needs a fix so we can get rid of this workaround.
      return host => this.bucketsByType(host, 'web.tab.current', true);
    },
    bucketsStopwatch(): (host: string) => string[] {
      // fallback to a bucket with 'unknown' host, if one exists.
      // TODO: This needs a fix so we can get rid of this workaround.
      return (host: string) => this.bucketsByType(host, 'general.stopwatch', true);
    },

    getBucket(this: State): (id: string) => IBucket {
      return id => _.filter(this.buckets, b => b.id === id)[0];
    },
    bucketsByHostname(this: State): Record<string, IBucket[]> {
      return _.groupBy(this.buckets, 'hostname');
    },

    // Group all buckets by their device.
    // Returns a dict with buckets by device/host (hostname or device_id)
    //
    // First element will be the current hostname/device, if present.
    // Others sorted by last_updated.
    bucketsByDevice: function () {
      let devices = _.mapValues(
        _.groupBy(this.buckets, b => b.hostname || b.device_id),
        d => {
          const hostnames = _.uniq(_.map(d, b => b.hostname || b.data.hostname));
          const device_ids = _.uniq(_.map(d, b => b.data.device_id || b.hostname));
          // Prefer a real UUID over a hostname fallback: if any device_id in the
          // group differs from the hostname, use that one. A mixed group (some
          // buckets without data.device_id) would otherwise surface the hostname
          // fallback first and hide the ID label in the Buckets view.
          // Prefer a real UUID-shaped device_id, then anything that isn't one
          // of the group's hostnames (case-insensitively: data.hostname can
          // differ in case from bucket.hostname), then the first entry.
          const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          const hostnameSet = new Set(hostnames.map(h => (h || '').toLowerCase()));
          const device_id =
            device_ids.find(id => UUID_RE.test(id)) ||
            device_ids.find(id => !hostnameSet.has(id.toLowerCase())) ||
            device_ids[0];
          return {
            buckets: d,
            device_id,
            device_ids,
            hostname: hostnames[0],
            hostnames,
            first_seen: _.min(_.map(d, b => b.first_seen)),
            last_updated: _.max(_.map(d, b => b.last_updated)),
          };
        }
      );

      // Sort by last_updated
      const sortObjectByUpdated = _.flow([
        _.toPairs,
        pairs => _.orderBy(pairs, pair => pair[1].last_updated, ['desc']),
        _.fromPairs,
      ]);
      devices = sortObjectByUpdated(devices);

      // find self-device and put first
      const serverStore = useServerStore();
      const hostname = serverStore.info && serverStore.info.hostname;
      const currentDevice = Object.prototype.hasOwnProperty.call(devices, hostname)
        ? devices[hostname]
        : null;
      if (currentDevice) {
        // remove self from list
        delete devices[hostname];
        // add self-device back to the top;
        devices = { [hostname]: currentDevice, ...devices };
      }
      return devices;
    },
  },

  actions: {
    async ensureLoaded(): Promise<void> {
      if (this.buckets.length === 0) {
        await this.loadBuckets();
      }
    },

    async loadBuckets(): Promise<void> {
      const buckets = await getClient().getBuckets();
      this.update_buckets(buckets);
    },

    async getBucketWithEvents({
      id,
      start,
      end,
      limit,
    }: {
      id: string;
      start?: Date;
      end?: Date;
      limit?: number;
    }) {
      await this.ensureLoaded();
      const bucket = _.cloneDeep(this.getBucket(id));
      bucket.events = await getClient().getEvents(bucket.id, {
        start,
        end,
        limit: limit || -1,
      });
      return bucket;
    },

    async getBucketsWithEvents({ start, end }: { start?: Date; end?: Date }) {
      await this.ensureLoaded();
      const buckets = await Promise.all(
        _.map(
          this.buckets,
          async bucket => await this.getBucketWithEvents({ id: bucket.id, start, end })
        )
      );
      return _.orderBy(buckets, [b => b.id], ['asc']);
    },

    async deleteBucket({ bucketId }: { bucketId: string }) {
      console.log(`Deleting bucket ${bucketId}`);
      await getClient().deleteBucket(bucketId);
      await this.loadBuckets();
    },

    async deleteBucketsByHost({
      bucketIds,
      onDeleted,
    }: {
      bucketIds: string[];
      onDeleted?: (bucketId: string) => void;
    }): Promise<string[]> {
      console.log(`Deleting ${bucketIds.length} buckets`);
      try {
        for (const bucketId of bucketIds) {
          await getClient().deleteBucket(bucketId);
          // Report acknowledgements before the next deletion or catalogue refresh can fail.
          onDeleted?.(bucketId);
        }
      } finally {
        await this.loadBuckets().catch(err => {
          console.warn('Failed to reload buckets after deletion:', err);
        });
      }
      return bucketIds;
    },

    // mutations
    update_buckets(this: State, buckets: IBucket[]): void {
      const harmonized = _.orderBy(buckets, [b => b.id], ['asc']).map(b => {
        // Some harmonization as aw-server-rust and aw-server-python APIs diverge slightly
        if (!b.last_updated && b.metadata && b.metadata.end) {
          b.last_updated = b.metadata.end;
        }
        if (!b.first_seen && b.metadata && b.metadata.start) {
          b.first_seen = b.metadata.start;
        }
        if (!b.first_seen && b.created) {
          b.first_seen = b.created;
        }

        return b;
      });
      this.buckets = separateSameNameDevices(harmonized);
    },
  },
});
