import { setActivePinia, createPinia } from 'pinia';

import { useBucketsStore } from '~/stores/buckets';
import { useServerStore } from '~/stores/server';
import { IBucket } from '~/util/interfaces';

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

  test('lists this device first and the others newest first, also with all-digit hostnames', () => {
    const store = useBucketsStore();
    const on = (hostname: string, day: string) =>
      bucket({ id: `aw-watcher-window_${hostname}`, hostname, last_updated: new Date(day) });
    store.update_buckets([
      on('42', '2026-09-10'),
      on('7', '2026-09-12'),
      on('erb-m2', '2026-09-11'),
      on('laptop', '2026-09-13'),
    ]);

    expect(store.bucketsByDevice.map(d => d.hostname)).toEqual(['erb-m2', 'laptop', '7', '42']);
  });

  test('falls back to hostname when data.device_id is missing', () => {
    const store = useBucketsStore();
    store.update_buckets([bucket({ id: 'aw-watcher-window_erb-m2' })]);

    const device = store.bucketsByDevice[0];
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

    const device = store.bucketsByDevice[0];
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

    const device = store.bucketsByDevice[0];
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

    const device = store.bucketsByDevice[0];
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

    const device = store.bucketsByDevice[0];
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

    const device = store.bucketsByDevice[0];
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
