import { shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import moment from 'moment';
import TimelineView from '~/views/Timeline.vue';
import { useBucketsStore } from '~/stores/buckets';

const mockGetBuckets = jest.fn();
const mockGetEvents = jest.fn();
jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    getBuckets: mockGetBuckets,
    getEvents: mockGetEvents,
    query: jest.fn().mockResolvedValue([[]]),
  }),
}));
jest.mock('~/stores/categories', () => ({
  useCategoryStore: () => ({
    classes: [],
    classes_for_query: [],
    allCategoriesSelect: [],
    load: jest.fn(),
  }),
}));
jest.mock('~/stores/settings', () => ({
  useSettingsStore: () => ({
    durationDefault: 3600,
    timelineGroupGranularity: 0,
    always_active_pattern: '',
  }),
}));

const bucket = (id: string) => ({
  id,
  type: 'currentwindow',
  hostname: 'laptop',
  client: 'window',
  data: {},
});
const day = (date: string) => [moment.utc(date), moment.utc(date).add(1, 'day')];
const events = [{ timestamp: '2026-10-19T09:00:00Z', duration: 600, data: { app: 'Firefox' } }];
async function flush() {
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
}

// Exercise the real bucket store: ensureLoaded intentionally keeps a nonempty catalogue cached.
describe('Timeline Retry refreshes the bucket catalogue', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockGetBuckets.mockReset();
    mockGetEvents.mockReset();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  test.each([false, true])(
    'date changes wait for the pending Retry refresh (refresh fails: %s)',
    async failRefresh => {
      mockGetBuckets.mockResolvedValue([bucket('surviving'), bucket('deleted')]);
      mockGetEvents.mockResolvedValue(events);
      const wrapper = shallowMount(TimelineView, {
        global: { stubs: { 'vis-timeline': true, 'aw-devonly': true, 'aw-calendar': true } },
      });
      wrapper.setData({ daterange: day('2026-10-18') });
      await flush();
      mockGetEvents.mockImplementation(id =>
        id === 'deleted' ? Promise.reject(new Error('bucket not found')) : Promise.resolve(events)
      );
      wrapper.setData({ daterange: day('2026-10-19') });
      await flush();
      expect(wrapper.find('[role="alert"]').exists()).toBe(true);

      let resolveRefresh;
      let rejectRefresh;
      mockGetBuckets.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            resolveRefresh = resolve;
            rejectRefresh = reject;
          })
      );
      mockGetBuckets.mockClear();
      mockGetEvents.mockClear();
      await wrapper.find('[role="alert"] b-button').trigger('click');
      wrapper.setData({ daterange: day('2026-10-20') });
      await flush();
      expect(mockGetBuckets).toHaveBeenCalledTimes(1);
      expect(mockGetEvents).not.toHaveBeenCalled();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);

      if (failRefresh) {
        rejectRefresh(new Error('server unavailable'));
        await flush();
        expect(wrapper.find('[role="alert"]').exists()).toBe(true);
        expect((wrapper.vm as any).buckets).toBeNull();
        mockGetBuckets.mockResolvedValue([bucket('surviving')]);
        await wrapper.find('[role="alert"] b-button').trigger('click');
      } else {
        resolveRefresh([bucket('surviving')]);
      }
      await flush();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect((wrapper.vm as any).buckets.map(b => b.id)).toEqual(['surviving']);
      expect(mockGetEvents).toHaveBeenCalledWith('surviving', {
        start: moment.utc('2026-10-20').format(),
        end: moment.utc('2026-10-21').format(),
        limit: -1,
      });
      expect(mockGetEvents.mock.calls.every(([id]) => id === 'surviving')).toBe(true);
      wrapper.unmount();
    }
  );

  test('Retry accepts a freshly loaded empty catalogue without fetching it again', async () => {
    mockGetBuckets.mockResolvedValue([bucket('deleted')]);
    mockGetEvents.mockResolvedValue(events);
    const wrapper = shallowMount(TimelineView, {
      global: { stubs: { 'vis-timeline': true, 'aw-devonly': true, 'aw-calendar': true } },
    });
    wrapper.setData({ daterange: day('2026-10-18') });
    await flush();
    mockGetEvents.mockRejectedValue(new Error('bucket not found'));
    wrapper.setData({ daterange: day('2026-10-19') });
    await flush();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);

    mockGetBuckets.mockClear();
    mockGetEvents.mockClear();
    mockGetBuckets
      .mockResolvedValueOnce([])
      .mockRejectedValue(new Error('catalogue must not be fetched twice'));
    await wrapper.find('[role="alert"] b-button').trigger('click');
    await flush();
    expect(mockGetBuckets).toHaveBeenCalledTimes(1);
    expect(mockGetEvents).not.toHaveBeenCalled();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('.aw-loading').exists()).toBe(false);
    expect((wrapper.vm as any).buckets).toEqual([]);
    wrapper.unmount();
  });

  test.each([false, true])(
    'recovers after deletion (catalogue refresh fails first: %s)',
    async failRefresh => {
      mockGetBuckets.mockResolvedValue([bucket('surviving'), bucket('deleted')]);
      mockGetEvents.mockResolvedValue(events);
      const wrapper = shallowMount(TimelineView, {
        global: { stubs: { 'vis-timeline': true, 'aw-devonly': true, 'aw-calendar': true } },
      });
      wrapper.setData({ daterange: day('2026-10-18') });
      await flush();
      expect((wrapper.vm as any).buckets).toHaveLength(2);

      // Another tab deletes a bucket, leaving this tab's nonempty catalogue stale.
      mockGetBuckets.mockResolvedValue([bucket('surviving')]);
      mockGetEvents.mockImplementation(id =>
        id === 'deleted'
          ? Promise.reject(
              Object.assign(new Error('bucket not found'), { response: { status: 404 } })
            )
          : Promise.resolve(events)
      );
      wrapper.setData({ daterange: day('2026-10-19') });
      await flush();
      expect(wrapper.find('[role="alert"]').exists()).toBe(true);
      expect((wrapper.vm as any).buckets).toBeNull();

      if (failRefresh) {
        mockGetBuckets.mockRejectedValueOnce(new Error('server unavailable'));
        await wrapper.find('[role="alert"] b-button').trigger('click');
        await flush();
        expect(wrapper.find('[role="alert"]').exists()).toBe(true);
        expect(wrapper.find('.aw-loading').exists()).toBe(false);
        expect((wrapper.vm as any).buckets).toBeNull();
      }

      mockGetEvents.mockClear();
      await wrapper.find('[role="alert"] b-button').trigger('click');
      await flush();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(useBucketsStore().buckets.map(b => b.id)).toEqual(['surviving']);
      expect(mockGetEvents).toHaveBeenCalledTimes(1);
      expect(mockGetEvents).toHaveBeenCalledWith('surviving', expect.any(Object));
      expect((wrapper.vm as any).buckets.map(b => b.id)).toEqual(['surviving']);
      expect((wrapper.vm as any).buckets[0].events).toEqual(events);
      wrapper.unmount();
    }
  );
});
