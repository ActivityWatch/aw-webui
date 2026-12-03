import { shallowMount as mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import DaySummaryPanel from '~/components/DaySummaryPanel.vue';
import { useActivityStore } from '~/stores/activity';
import { useCategoryStore } from '~/stores/categories';

const mockQuery = jest.fn();
jest.mock('~/util/awclient', () => ({ getClient: () => ({ query: mockQuery }) }));

// Every panel starts on the host whose buckets the activity store resolved.
function shallowMount(component: any, options: any) {
  return mount(component, { ...options, propsData: { host: 'a', ...options.propsData } });
}

const desktopBuckets = {
  window: ['aw-watcher-window_a'],
  afk: ['aw-watcher-afk_a'],
  android: [],
  browser: [],
  stopwatch: [],
};

describe('DaySummaryPanel', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    setActivePinia(createPinia());
    const store: any = useActivityStore();
    store.query_hosts = ['a'];
    store.buckets = { ...store.buckets, ...desktopBuckets };
  });

  test.each([
    { timeperiod: { start: '2024-01-02T04:00:00Z', length: [1, 'day'] } },
    { filterAfk: false },
    { includeAudible: false },
    { filterCategories: [['Work']] },
  ])('coalesces changed query inputs and refreshKey into one request: %j', async changed => {
    mockQuery.mockResolvedValue([{ events: [] }]);
    const wrapper = shallowMount(DaySummaryPanel as any, {
      propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] } },
    });
    await wrapper.setProps({ ...changed, refreshKey: 1 });
    expect(mockQuery).toHaveBeenCalledTimes(2);
    wrapper.destroy();
  });

  test('requeries when category rules or the always-active pattern change', async () => {
    mockQuery.mockResolvedValue([{ events: [] }]);
    const wrapper = shallowMount(DaySummaryPanel as any, {
      propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] } },
    });
    useCategoryStore().load([{ name: ['Work'], rule: { type: 'regex', regex: 'Firefox' } }]);
    await wrapper.vm.$nextTick();
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(mockQuery.mock.calls[1][1].join('\n')).toContain('Firefox');
    (wrapper.vm as any).settingsStore.always_active_pattern = 'Music';
    await wrapper.vm.$nextTick();
    expect(mockQuery).toHaveBeenCalledTimes(3);
    wrapper.destroy();
  });

  test.each(['constructor', 'toString', '__proto__'])(
    'passes the configured color for %s',
    async category => {
      useCategoryStore().load([
        { name: [category], rule: { type: 'none' }, data: { color: '#ff0000' } },
      ]);
      mockQuery.mockResolvedValue([
        {
          events: [
            {
              timestamp: '2024-01-01T10:00:00Z',
              duration: 60,
              data: { app: 'code', $category: [category] },
            },
          ],
        },
      ]);
      const wrapper = shallowMount(DaySummaryPanel as any, {
        propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] } },
        stubs: { 'day-summary-strip': { props: ['events', 'colors'], render: h => h('div') } },
      });
      await new Promise(r => setTimeout(r));
      expect((wrapper.vm as any).categoryColors[category]).toBe('#ff0000');
      wrapper.destroy();
    }
  );

  test('a manual refresh still queries when no input changed', async () => {
    mockQuery.mockResolvedValue([{ events: [] }]);
    const wrapper = shallowMount(DaySummaryPanel as any, {
      propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] } },
    });
    await wrapper.setProps({ refreshKey: 1 });
    expect(mockQuery).toHaveBeenCalledTimes(2);
    wrapper.destroy();
  });

  test.each(['day', 'buckets'])('hides old results while the next %s loads', async change => {
    const oldEvents = [
      { timestamp: '2024-01-01T10:00:00Z', duration: 3600, data: { app: 'code' } },
    ];
    mockQuery.mockResolvedValueOnce([{ events: oldEvents }]);
    let resolve: (v: unknown) => void = () => undefined;
    mockQuery.mockReturnValueOnce(new Promise(r => (resolve = r)));
    const wrapper = shallowMount(DaySummaryPanel as any, {
      propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] } },
    });
    await new Promise(r => setTimeout(r));
    expect(wrapper.find('[data-testid="day-summary-strip"]').exists()).toBe(true);
    if (change === 'day') {
      await wrapper.setProps({ timeperiod: { start: '2024-01-02T04:00:00Z', length: [1, 'day'] } });
    } else {
      const store: any = useActivityStore();
      store.buckets = {
        ...store.buckets,
        window: ['aw-watcher-window_b'],
        afk: ['aw-watcher-afk_b'],
      };
      await wrapper.vm.$nextTick();
    }
    expect(wrapper.find('[data-testid="day-summary-strip"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Loading day summary');
    resolve([{ events: [] }]);
    await new Promise(r => setTimeout(r));
    wrapper.destroy();
  });

  test.each(['resolved', 'pending', 'canceled'])(
    'host changes invalidate %s results before the activity store refreshes',
    async state => {
      const events = [{ timestamp: '2024-01-01T10:00:00Z', duration: 3600, data: { app: 'code' } }];
      let finish: (v: any) => void = () => undefined;
      if (state === 'resolved') mockQuery.mockResolvedValueOnce([{ events }]);
      else {
        mockQuery.mockReturnValueOnce(
          new Promise((resolve, reject) => (finish = state === 'canceled' ? reject : resolve))
        );
      }
      mockQuery.mockResolvedValue([{ events: [] }]);
      const wrapper = shallowMount(DaySummaryPanel as any, {
        propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] }, host: 'a' },
      });
      await new Promise(r => setTimeout(r));
      if (state === 'resolved') {
        expect(wrapper.find('[data-testid="day-summary-strip"]').exists()).toBe(true);
      }

      // A pending view save can defer Activity.refresh(): neither the buckets
      // nor refreshKey changes when the route has already selected host B.
      await wrapper.setProps({ host: 'b' });
      expect(wrapper.find('[data-testid="day-summary-strip"]').exists()).toBe(false);
      expect(mockQuery).toHaveBeenCalledTimes(1);
      finish(state === 'canceled' ? new Error('canceled') : [{ events }]);
      await new Promise(r => setTimeout(r));
      expect(wrapper.find('[data-testid="day-summary-strip"]').exists()).toBe(false);
      expect(mockQuery).toHaveBeenCalledTimes(1);
      wrapper.destroy();
    }
  );

  test.each(['changed', 'shared'])(
    'waits for the selected host, then queries its %s bucket ids once',
    async ids => {
      mockQuery.mockResolvedValue([{ events: [] }]);
      const wrapper = shallowMount(DaySummaryPanel as any, {
        propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] }, host: 'b' },
      });
      await wrapper.vm.$nextTick();
      expect(mockQuery).not.toHaveBeenCalled();
      // A filter/refresh change while waiting must not query A's buckets either.
      await wrapper.setProps({ refreshKey: 1, filterAfk: false });
      expect(mockQuery).not.toHaveBeenCalled();
      const store: any = useActivityStore();
      store.query_hosts = ['b'];
      if (ids === 'changed') {
        store.buckets = {
          ...store.buckets,
          window: ['aw-watcher-window_b'],
          afk: ['aw-watcher-afk_b'],
        };
      }
      await wrapper.vm.$nextTick();
      expect(mockQuery).toHaveBeenCalledTimes(1);
      expect(mockQuery.mock.calls[0][1].join('\n')).toContain(
        ids === 'changed' ? 'aw-watcher-window_b' : 'aw-watcher-window_a'
      );
      if (ids === 'changed') {
        expect(mockQuery.mock.calls[0][1].join('\n')).not.toContain('aw-watcher-window_a');
      }
      wrapper.destroy();
    }
  );

  test('retries a canceled query and renders its result without a refresh', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const events = [{ timestamp: '2024-01-01T10:00:00Z', duration: 3600, data: { app: 'code' } }];
    mockQuery.mockRejectedValueOnce(new Error('canceled')).mockResolvedValueOnce([{ events }]);
    const wrapper = shallowMount(DaySummaryPanel as any, {
      propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] } },
    });
    await new Promise(r => setTimeout(r));
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="day-summary-strip"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Loading day summary');
    expect(warn).not.toHaveBeenCalled();
    wrapper.destroy();
    warn.mockRestore();
  });

  test('repeated cancellation stops retrying and offers manual refresh', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockQuery.mockRejectedValue(new Error('canceled'));
    const wrapper = shallowMount(DaySummaryPanel as any, {
      propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] } },
    });
    await new Promise(r => setTimeout(r));
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('Day summary interrupted. Refresh to retry.');
    expect(warn).not.toHaveBeenCalled();
    mockQuery.mockResolvedValue([{ events: [] }]);
    await wrapper.setProps({ refreshKey: 1 });
    await new Promise(r => setTimeout(r));
    expect(mockQuery).toHaveBeenCalledTimes(3);
    expect(wrapper.text()).not.toContain('interrupted');
    wrapper.destroy();
    warn.mockRestore();
  });

  test.each(['superseded', 'destroyed'])('does not retry a %s request', async change => {
    let reject: (e: Error) => void = () => undefined;
    mockQuery.mockReturnValueOnce(new Promise((_, r) => (reject = r)));
    mockQuery.mockResolvedValue([{ events: [] }]);
    const wrapper = shallowMount(DaySummaryPanel as any, {
      propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] } },
    });
    if (change === 'superseded') await wrapper.setProps({ refreshKey: 1 });
    else wrapper.destroy();
    reject(new Error('canceled'));
    await new Promise(r => setTimeout(r));
    expect(mockQuery).toHaveBeenCalledTimes(change === 'superseded' ? 2 : 1);
    if (change === 'superseded') wrapper.destroy();
  });

  test.each(['canceled', 'server failed'])('handles query rejection: %s', async message => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockQuery.mockRejectedValue(new Error(message));
    const wrapper = shallowMount(DaySummaryPanel as any, {
      propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] } },
    });
    await new Promise(r => setTimeout(r));
    expect(wrapper.text().includes('Could not load day summary')).toBe(message !== 'canceled');
    expect(wrapper.text()).not.toContain('Loading day summary');
    expect(warn.mock.calls.length).toBe(message === 'canceled' ? 0 : 1);
    wrapper.destroy();
    warn.mockRestore();
  });

  test('losing its buckets mid-request does not leave it loading', async () => {
    setActivePinia(createPinia());
    const store: any = useActivityStore();
    store.buckets = { ...store.buckets, ...desktopBuckets };
    store.query_hosts = ['a'];
    let resolve: (v: unknown) => void = () => undefined;
    mockQuery.mockReturnValue(new Promise(r => (resolve = r)));

    const wrapper = shallowMount(DaySummaryPanel as any, {
      propsData: { timeperiod: { start: '2024-01-01T04:00:00Z', length: [1, 'day'] }, host: 'a' },
    });
    expect(mockQuery).toHaveBeenCalledTimes(1);
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('Loading day summary');

    // Device switch to a host whose buckets have not resolved.
    store.buckets = { ...store.buckets, window: [], afk: [] };
    await wrapper.vm.$nextTick();
    resolve([{ events: [] }]);
    await new Promise(r => setTimeout(r));

    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).not.toContain('Loading day summary');
    wrapper.destroy();
  });
});
