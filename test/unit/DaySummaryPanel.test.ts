import { shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import DaySummaryPanel from '~/components/DaySummaryPanel.vue';
import { useActivityStore } from '~/stores/activity';
import { useCategoryStore } from '~/stores/categories';

const mockQuery = jest.fn();
jest.mock('~/util/awclient', () => ({ getClient: () => ({ query: mockQuery }) }));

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
