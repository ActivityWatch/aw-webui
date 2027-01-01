import { setActivePinia, createPinia } from 'pinia';

import { useBucketsStore } from '~/stores/buckets';
import { useServerStore } from '~/stores/server';
import { IBucket } from '~/util/interfaces';
import { setSupportsMergeSubwatcherFields } from '~/util/serverCapabilities';

function bucket(partial: Partial<IBucket> & { id: string }): IBucket {
  return {
    hostname: 'erb-m2',
    type: 'currentwindow',
    data: {},
    last_updated: new Date('2026-09-16T00:00:00Z'),
    first_seen: new Date('2026-09-16T00:00:00Z'),
    ...partial,
  } as IBucket;
}

describe('bucketsByDevice', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useServerStore().$patch({
      info: {
        hostname: 'erb-m2',
        device_id: 'local-uuid',
        version: '0.14.0',
        testing: true,
      },
    });
  });

  test('falls back to hostname when data.device_id is missing', () => {
    const store = useBucketsStore();
    store.update_buckets([bucket({ id: 'aw-watcher-window_erb-m2' })]);

    const device = Object.values(store.bucketsByDevice)[0];
    expect(device.hostname).toBe('erb-m2');
    expect(device.device_id).toBe('erb-m2');
    expect(device.device_ids).toEqual(['erb-m2']);
    expect((device as { id?: string }).id).toBeUndefined();
  });

  test('exposes data.device_id when it differs from hostname', () => {
    const store = useBucketsStore();
    store.update_buckets([
      bucket({
        id: 'aw-watcher-window_erb-m2',
        data: { device_id: 'dev-uuid-1' },
      }),
    ]);

    const device = Object.values(store.bucketsByDevice)[0];
    expect(device.hostname).toBe('erb-m2');
    expect(device.device_id).toBe('dev-uuid-1');
    expect(device.hostname !== device.device_id).toBe(true);
    expect((device as { id?: string }).id).toBeUndefined();
  });

  test('prefers real UUID over hostname fallback in mixed group', () => {
    // A group where one bucket has no data.device_id (falls back to hostname)
    // and another has a real UUID. The group device_id must be the UUID so
    // the Buckets view label is visible (hostname !== device_id guard).
    const store = useBucketsStore();
    store.update_buckets([
      // Older bucket without device_id — would produce hostname fallback
      bucket({ id: 'aw-watcher-afk_erb-m2', type: 'afkstatus' }),
      // Newer bucket with a real UUID
      bucket({
        id: 'aw-watcher-window_erb-m2',
        data: { device_id: 'real-uuid-xyz' },
      }),
    ]);

    const device = Object.values(store.bucketsByDevice)[0];
    expect(device.hostname).toBe('erb-m2');
    expect(device.device_id).toBe('real-uuid-xyz');
    expect(device.hostname !== device.device_id).toBe(true);
  });

  test('hostname fallback loses to real UUID even when data.hostname differs in case', () => {
    // Regression guard: the UUID-vs-hostname comparison must be
    // case-insensitive against every hostname in the group.
    const store = useBucketsStore();
    store.update_buckets([
      bucket({
        id: 'aw-watcher-afk_erb-m2',
        type: 'afkstatus',
        data: { hostname: 'ERB-M2' }, // case-mismatched data.hostname
      }),
      bucket({
        id: 'aw-watcher-window_erb-m2',
        data: { device_id: 'real-uuid-xyz' },
      }),
    ]);

    const device = Object.values(store.bucketsByDevice)[0];
    expect(device.device_id).toBe('real-uuid-xyz');
    expect(device.hostname !== device.device_id).toBe(true);
  });

  test('UUID-shaped device_id wins even over a non-group hostname-like id', () => {
    const store = useBucketsStore();
    store.update_buckets([
      bucket({
        id: 'aw-watcher-afk_erb-m2',
        type: 'afkstatus',
        data: { device_id: 'other-host' }, // hostname-like, but not this group's hostname
      }),
      bucket({
        id: 'aw-watcher-window_erb-m2',
        data: { device_id: 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6' },
      }),
    ]);

    const device = Object.values(store.bucketsByDevice)[0];
    expect(device.device_id).toBe('f81d4fae-7dec-11d0-a765-00a0c91e6bf6');
  });

  test('collects several device_ids on the same host', () => {
    const store = useBucketsStore();
    store.update_buckets([
      bucket({
        id: 'aw-watcher-window_erb-m2',
        data: { device_id: 'uuid-a' },
      }),
      bucket({
        id: 'aw-watcher-afk_erb-m2',
        type: 'afkstatus',
        data: { device_id: 'uuid-b' },
      }),
    ]);

    const device = Object.values(store.bucketsByDevice)[0];
    expect(device.device_ids).toEqual(expect.arrayContaining(['uuid-a', 'uuid-b']));
    expect(device.device_ids).toHaveLength(2);
  });
});

describe('desktopBucketIds', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  test('returns the real ids of buckets synced from another device', () => {
    const store = useBucketsStore();
    store.update_buckets([
      bucket({ id: 'aw-watcher-window_erb-m2' }),
      bucket({ id: 'aw-watcher-afk_erb-m2', type: 'afkstatus' }),
      bucket({
        id: 'aw-watcher-window_home-desktop-synced-from-home-desktop',
        hostname: 'home-desktop',
      }),
      bucket({
        id: 'aw-watcher-afk_home-desktop-synced-from-home-desktop',
        hostname: 'home-desktop',
        type: 'afkstatus',
      }),
    ]);

    expect(store.desktopBucketIds('home-desktop')).toEqual({
      bid_window: 'aw-watcher-window_home-desktop-synced-from-home-desktop',
      bid_afk: 'aw-watcher-afk_home-desktop-synced-from-home-desktop',
    });
    expect(store.desktopBucketIds('erb-m2')).toEqual({
      bid_window: 'aw-watcher-window_erb-m2',
      bid_afk: 'aw-watcher-afk_erb-m2',
    });
  });

  test('falls back to the conventional ids when no bucket is loaded', () => {
    const store = useBucketsStore();
    expect(store.desktopBucketIds('laptop')).toEqual({
      bid_window: 'aw-watcher-window_laptop',
      bid_afk: 'aw-watcher-afk_laptop',
    });
  });
});

afterEach(() => setSupportsMergeSubwatcherFields(false));

test('desktopCategoryBucketIds adds the browser buckets of the host', () => {
  setActivePinia(createPinia());
  const store = useBucketsStore();
  store.update_buckets([
    bucket({ id: 'aw-watcher-window_laptop', hostname: 'laptop' }),
    bucket({ id: 'aw-watcher-afk_laptop', hostname: 'laptop', type: 'afkstatus' }),
    bucket({ id: 'aw-watcher-web-firefox_laptop', hostname: 'laptop', type: 'web.tab.current' }),
    bucket({ id: 'aw-watcher-web-chrome', hostname: 'unknown', type: 'web.tab.current' }),
  ]);
  // A server that can't use the addresses shouldn't have to fetch them
  expect(store.desktopCategoryBucketIds('laptop').bid_browsers).toEqual([]);
  setSupportsMergeSubwatcherFields(true);
  expect(store.desktopCategoryBucketIds('laptop')).toEqual({
    bid_window: 'aw-watcher-window_laptop',
    bid_afk: 'aw-watcher-afk_laptop',
    bid_browsers: ['aw-watcher-web-firefox_laptop'],
  });
});

test('desktopCategoryBucketIds uses a browser bucket without a hostname only for a single desktop', () => {
  setActivePinia(createPinia());
  setSupportsMergeSubwatcherFields(true);
  const store = useBucketsStore();
  const single = [
    bucket({ id: 'aw-watcher-window_laptop', hostname: 'laptop' }),
    bucket({ id: 'aw-watcher-android-synced-from-phone', hostname: 'phone' }),
    bucket({ id: 'aw-watcher-web-chrome', hostname: 'unknown', type: 'web.tab.current' }),
  ];
  store.update_buckets(single);
  expect(store.desktopCategoryBucketIds('laptop').bid_browsers).toEqual(['aw-watcher-web-chrome']);

  // With a second desktop, nobody knows whose pages they are
  store.update_buckets([
    ...single,
    bucket({ id: 'aw-watcher-window_desktop', hostname: 'desktop' }),
  ]);
  expect(store.desktopCategoryBucketIds('laptop').bid_browsers).toEqual([]);
  expect(store.desktopCategoryBucketIds('desktop').bid_browsers).toEqual([]);
});

test('desktopCategoryBucketIds escapes a quote in the name of a browser profile', () => {
  setActivePinia(createPinia());
  setSupportsMergeSubwatcherFields(true);
  const store = useBucketsStore();
  store.update_buckets([
    bucket({
      id: 'aw-watcher-web-chrome_laptop_My "work"',
      hostname: 'laptop',
      type: 'web.tab.current',
    }),
  ]);
  expect(store.desktopCategoryBucketIds('laptop').bid_browsers).toEqual([
    'aw-watcher-web-chrome_laptop_My \\"work\\"',
  ]);
});
