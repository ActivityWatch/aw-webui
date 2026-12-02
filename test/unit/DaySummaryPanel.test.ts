import { shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import DaySummaryPanel from '~/components/DaySummaryPanel.vue';
import { useActivityStore } from '~/stores/activity';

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
