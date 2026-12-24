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
