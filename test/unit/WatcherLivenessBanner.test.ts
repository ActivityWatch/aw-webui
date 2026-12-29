import { nextTick } from 'vue';
import { mount as fullMount, shallowMount } from '@vue/test-utils';
import { createTestingPinia } from '@pinia/testing';
import WatcherLivenessBanner from '~/components/WatcherLivenessBanner.vue';
import { useBucketsStore } from '~/stores/buckets';
import { i18n, setAppLocale } from '~/i18n';

const NOW = Date.parse('2026-10-08T12:00:00Z');
const bucket = (id, type, age, hostname = 'desktop') => ({
  id,
  type,
  hostname,
  last_updated: new Date(Date.now() - age * 60000).toISOString(),
});
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await nextTick();
};

describe('watcher liveness banner', () => {
  let store;
  let wrapper;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    sessionStorage.clear();
    createTestingPinia();
    store = useBucketsStore();
    store.buckets = [bucket('window-synced', 'currentwindow', 0), bucket('afk', 'afkstatus', 0)];
  });
  afterEach(() => {
    if (wrapper) wrapper.unmount();
    jest.useRealTimers();
  });
  const mount = (host = 'desktop') =>
    shallowMount(WatcherLivenessBanner, { props: { host }, global: { stubs: ['b-alert'] } });

  test('does not overlap slow requests and hides warnings after a failed refresh', async () => {
    let resolve;
    store.loadBuckets.mockImplementationOnce(
      () =>
        new Promise(done => {
          resolve = done;
        })
    );
    store.buckets = [bucket('window-synced', 'currentwindow', 0), bucket('afk', 'afkstatus', 10)];
    wrapper = mount();
    jest.advanceTimersByTime(60000);
    expect(store.loadBuckets).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.staleWatchers).toEqual([]);
    resolve();
    await flush();
    expect(wrapper.vm.staleWatchers).toHaveLength(1);
    store.loadBuckets.mockRejectedValueOnce(new Error('offline'));
    jest.advanceTimersByTime(60000);
    await flush();
    expect(wrapper.vm.staleWatchers).toEqual([]);
  });

  test('polls fresh metadata, detects a stopped watcher, and clears on recovery', async () => {
    store.loadBuckets.mockImplementation(async () => {
      store.buckets = [
        bucket('window-synced', 'currentwindow', 0),
        { ...bucket('afk', 'afkstatus', 0), last_updated: new Date(NOW).toISOString() },
      ];
    });
    wrapper = mount();
    await flush();
    expect(wrapper.vm.staleWatchers).toEqual([]);
    for (let minute = 0; minute < 6; minute++) {
      jest.advanceTimersByTime(60000);
      await flush();
    }
    expect(store.loadBuckets).toHaveBeenCalledTimes(7);
    expect(wrapper.vm.staleWatchers).toEqual([
      { type: 'afk', name: 'aw-watcher-afk', minutesAgo: 6 },
    ]);
    store.loadBuckets.mockImplementation(async () => {
      store.buckets = [bucket('window-synced', 'currentwindow', 0), bucket('afk', 'afkstatus', 0)];
    });
    jest.advanceTimersByTime(60000);
    await flush();
    expect(wrapper.vm.staleWatchers).toEqual([]);
    wrapper.unmount();
    const calls = store.loadBuckets.mock.calls.length;
    jest.advanceTimersByTime(60000);
    await flush();
    expect(store.loadBuckets).toHaveBeenCalledTimes(calls);
  });

  test('suppresses warnings when both watchers are stale or the host has no buckets', async () => {
    store.buckets = [bucket('window-synced', 'currentwindow', 10), bucket('afk', 'afkstatus', 10)];
    wrapper = mount();
    await flush();
    expect(wrapper.vm.staleWatchers).toEqual([]);
    await wrapper.setProps({ host: 'other' });
    expect(wrapper.vm.staleWatchers).toEqual([]);
  });

  test('dismissal survives navigation but is scoped to the selected host', async () => {
    store.buckets = [bucket('window-synced', 'currentwindow', 0), bucket('afk', 'afkstatus', 10)];
    wrapper = mount();
    await flush();
    expect(wrapper.vm.staleWatchers).toHaveLength(1);
    wrapper.vm.dismiss('afk');
    await nextTick();
    expect(wrapper.vm.staleWatchers).toEqual([]);
    wrapper.unmount();
    wrapper = mount();
    await flush();
    expect(wrapper.vm.staleWatchers).toEqual([]);
    store.buckets = [
      bucket('other-window', 'currentwindow', 0, 'other'),
      bucket('other-afk', 'afkstatus', 10, 'other'),
    ];
    await wrapper.setProps({ host: 'other' });
    await flush();
    expect(wrapper.vm.staleWatchers).toHaveLength(1);
  });

  test('waits for fresh metadata after a host change before judging buckets', async () => {
    store.buckets = [bucket('window-synced', 'currentwindow', 0), bucket('afk', 'afkstatus', 10)];
    wrapper = mount();
    await flush();
    expect(wrapper.vm.staleWatchers).toHaveLength(1);

    // A host switch must not reuse the previous host's clock: hold the refresh
    // pending and confirm the banner is suppressed until fresh metadata lands.
    let resolve;
    store.loadBuckets.mockClear();
    store.loadBuckets.mockImplementationOnce(
      () =>
        new Promise(done => {
          resolve = done;
        })
    );
    store.buckets = [
      bucket('other-window', 'currentwindow', 0, 'other'),
      bucket('other-afk', 'afkstatus', 10, 'other'),
    ];
    wrapper.setProps({ host: 'other' });
    await nextTick();
    expect(store.loadBuckets).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.metadataFresh).toBe(false);
    expect(wrapper.vm.staleWatchers).toEqual([]);
    resolve();
    await flush();
    expect(wrapper.vm.staleWatchers).toHaveLength(1);
  });

  test.each([45, 46, 90, 1500])('keeps the minute unit for a %i-minute outage', async minutes => {
    store.buckets = [
      bucket('window-synced', 'currentwindow', 0),
      bucket('afk', 'afkstatus', minutes),
    ];
    wrapper = mount();
    await flush();
    expect(wrapper.vm.staleWatchers).toEqual([
      { type: 'afk', name: 'aw-watcher-afk', minutesAgo: minutes },
    ]);
    // moment's default thresholds would say "an hour ago" from 45 minutes on.
    expect(wrapper.vm.reportedAgo(wrapper.vm.staleWatchers[0])).toBe(`${minutes} minutes ago`);
  });

  test('renders the banner in the app locale, with its plural rules (#1324)', async () => {
    // The global $t stub is English-only; render through the real vue-i18n
    // instance, then restore the stub so later tests stay hermetic.
    const originalT = Vue.prototype.$t;
    Vue.prototype.$t = function (key, values) {
      return this.$i18n.global.t(key, values);
    };
    store.buckets = [bucket('window-synced', 'currentwindow', 0), bucket('afk', 'afkstatus', 6)];
    const render = async () => {
      wrapper = fullMount(WatcherLivenessBanner, {
        props: { host: 'desktop' },
        global: { plugins: [i18n], stubs: { 'b-alert': { template: '<div><slot /></div>' } } },
      });
      await flush();
      const text = wrapper.text().replace(/\s+/g, ' ');
      wrapper.unmount();
      wrapper = undefined;
      return text;
    };
    try {
      await setAppLocale('de');
      const de = await render();
      expect(de).toContain('Watcher gestoppt:');
      expect(de).toContain('aw-watcher-afk hat sich zuletzt vor 6 Minuten gemeldet.');
      expect(de).toContain('Prüfen Sie das Tray-Symbol oder starten Sie den Watcher neu.');
      await setAppLocale('ru');
      expect(await render()).toContain('6 минут назад');
      await setAppLocale('zh-TW');
      const zhTW = await render();
      expect(zhTW).toContain('監測器已停止回報：');
      expect(zhTW).toContain('aw-watcher-afk 最後一次回報於6 分鐘前。');
      expect(zhTW).toContain('請檢查系統匣圖示或重新啟動監測器。');
      await setAppLocale('en');
      const en = await render();
      expect(en).toBe(
        'Watcher stopped: aw-watcher-afk last reported 6 minutes ago. ' +
          'Check the tray icon or restart the watcher.'
      );
    } finally {
      await setAppLocale('en');
      Vue.prototype.$t = originalT;
    }
  });

  test('translates the banner dismiss button label (#1324)', async () => {
    const originalT = Vue.prototype.$t;
    Vue.prototype.$t = function (key, values) {
      return this.$i18n.global.t(key, values);
    };
    store.buckets = [bucket('window-synced', 'currentwindow', 0), bucket('afk', 'afkstatus', 6)];
    const dismissLabel = async () => {
      const w = fullMount(WatcherLivenessBanner, {
        props: { host: 'desktop' },
        global: {
          plugins: [i18n],
          stubs: {
            'b-alert': {
              props: ['dismissLabel'],
              template: '<div :data-dismiss-label="dismissLabel"><slot /></div>',
            },
          },
        },
      });
      await flush();
      const label = w.find('[data-dismiss-label]').attributes('data-dismiss-label');
      w.unmount();
      return label;
    };
    try {
      await setAppLocale('de');
      expect(await dismissLabel()).toBe('Schließen');
      await setAppLocale('sv');
      expect(await dismissLabel()).toBe('Stäng');
      await setAppLocale('en');
      expect(await dismissLabel()).toBe('Close');
    } finally {
      await setAppLocale('en');
      Vue.prototype.$t = originalT;
    }
  });
});
