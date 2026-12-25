import { setActivePinia, createPinia } from 'pinia';

import { useBucketsStore } from '~/stores/buckets';
import { IBucket } from '~/util/interfaces';
import {
  buildMultideviceHostParams,
  eligibleMultideviceHosts,
  formatHostParam,
  parseHostParam,
} from '~/util/multidevice';

const TYPES = { window: 'currentwindow', afk: 'afkstatus', 'web-firefox': 'web.tab.current' };

function computer(hostname: string, source = ''): IBucket[] {
  return Object.entries(TYPES).map(
    ([name, type]) =>
      ({
        id: `aw-watcher-${name}_${hostname}${source && `-synced-from-${source}`}`,
        type,
        hostname,
        data: {},
      } as unknown as IBucket)
  );
}

function load(...computers: IBucket[][]) {
  const store = useBucketsStore();
  store.update_buckets(computers.flat());
  const hosts = eligibleMultideviceHosts(
    store.hosts,
    store.bucketsWindow,
    store.bucketsAFK,
    store.bucketsAndroid
  );
  return { store, hosts };
}

describe('computers with the same host name', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  test('local buckets without a window bucket are not grouped with a synced computer', () => {
    const synced = (source: string) =>
      computer('fedora', source).filter(b => b.type !== 'web.tab.current');
    const localAfk = computer('fedora').filter(b => b.type === 'afkstatus');
    const { store } = load(synced('id-a'), synced('id-b'), localAfk);
    const byId = Object.fromEntries(store.buckets.map(b => [b.id, b.hostname]));
    expect(byId['aw-watcher-afk_fedora']).toBe('fedora');
    expect(byId['aw-watcher-window_fedora-synced-from-id-a']).toBe('fedora (synced from id-a)');
    expect(byId['aw-watcher-window_fedora-synced-from-id-b']).toBe('fedora (synced from id-b)');
  });

  test('AFK data recorded here is not matched to the windows of one synced computer', () => {
    // E.g. GNOME on Wayland, where the window watcher does not run.
    const localAfk = computer('fedora').filter(b => b.type === 'afkstatus');
    const { store, hosts } = load(localAfk, computer('fedora', 'id-a'));
    const other = 'fedora (synced from id-a)';
    expect(hosts).toEqual([other]);
    expect(store.bucketsAFK('fedora')).toEqual(['aw-watcher-afk_fedora']);
    expect(store.bucketsWindow(other)).toEqual(['aw-watcher-window_fedora-synced-from-id-a']);
    expect(store.bucketsAFK(other)).toEqual(['aw-watcher-afk_fedora-synced-from-id-a']);
  });

  test('AFK data of one synced computer is not matched to the windows of another', () => {
    const afkOnly = computer('fedora', 'id-a').filter(b => b.type === 'afkstatus');
    const { store, hosts } = load(afkOnly, computer('fedora', 'id-b'));
    const other = 'fedora (synced from id-b)';
    expect([...hosts].sort()).toEqual([other]);
    expect(store.bucketsAFK('fedora')).toEqual(['aw-watcher-afk_fedora-synced-from-id-a']);
    expect(store.bucketsAFK(other)).toEqual(['aw-watcher-afk_fedora-synced-from-id-b']);
    expect(store.bucketsWindow(other)).toEqual(['aw-watcher-window_fedora-synced-from-id-b']);
  });

  test('a synced computer with only browser buckets is not split off by two others', () => {
    const browserOnly = computer('fedora', 'id-c').filter(b => b.type === 'web.tab.current');
    const { store } = load(computer('fedora'), computer('fedora', 'id-a'), browserOnly);
    expect([...store.hosts].sort()).toEqual(['fedora', 'fedora (synced from id-a)']);
    expect(store.bucketsBrowser('fedora')).toContain(
      'aw-watcher-web-firefox_fedora-synced-from-id-c'
    );
  });

  test('are two devices, each with its own buckets', () => {
    const { store, hosts } = load(computer('fedora'), computer('fedora', 'fedora'));
    const other = 'fedora (synced from fedora)';
    expect([...hosts].sort()).toEqual(['fedora', other]);

    const { host_params } = buildMultideviceHostParams(
      hosts,
      store.bucketsWindow,
      store.bucketsAFK,
      store.bucketsAndroid,
      store.bucketsBrowser
    );
    expect(host_params).toEqual({
      fedora: {
        bid_window: 'aw-watcher-window_fedora',
        bid_afk: 'aw-watcher-afk_fedora',
        bid_browsers: ['aw-watcher-web-firefox_fedora'],
      },
      [other]: {
        bid_window: 'aw-watcher-window_fedora-synced-from-fedora',
        bid_afk: 'aw-watcher-afk_fedora-synced-from-fedora',
        bid_browsers: ['aw-watcher-web-firefox_fedora-synced-from-fedora'],
      },
    });
  });

  test('can be linked to', () => {
    const { store } = load(computer('fedora'), computer('fedora', 'fedora'));
    const other = 'fedora (synced from fedora)';
    const read = (sel: string[]) =>
      parseHostParam(decodeURIComponent(formatHostParam(sel)), store.hosts).hosts;
    expect(read([other])).toEqual([other]);
    expect(read(['fedora', other])).toEqual(['fedora', other]);
  });

  test('keep the plain name for the first one when both are synced', () => {
    const { hosts } = load(computer('fedora', 'id-b'), computer('fedora', 'id-a'));
    expect([...hosts].sort()).toEqual(['fedora', 'fedora (synced from id-b)']);
  });

  test('different host names stay as they are', () => {
    const { store } = load(computer('desk'), computer('laptop', 'laptop'));
    expect([...store.hosts].sort()).toEqual(['desk', 'laptop']);
  });

  test('a shared name without a second window bucket is left alone', () => {
    const { store } = load(computer('desk'), [computer('desk', 'laptop')[2]]);
    expect(store.hosts).toEqual(['desk']);
  });
});
