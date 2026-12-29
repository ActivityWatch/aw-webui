import { shallowMount } from '@vue/test-utils';
import InputTimeInterval from '~/components/InputTimeInterval.vue';
import TimelineView from '~/views/Timeline.vue';

const mockGetBucketsWithEvents = jest.fn();
jest.mock('~/util/awclient', () => ({
  getClient: () => ({ query: jest.fn().mockResolvedValue([[]]) }),
}));
jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => ({
    getBucketsWithEvents: mockGetBucketsWithEvents,
    buckets: [],
    bucketsAFK: () => [],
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

async function flush() {
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
}

// The real range control, since it decides whether there is a range to load.
async function openTimeline(query: Record<string, string>) {
  const wrapper = shallowMount(TimelineView, {
    global: { mocks: { $route: { query } }, stubs: { 'input-timeinterval': InputTimeInterval } },
  });
  await flush();
  return wrapper;
}

describe('Timeline opened from a link', () => {
  let wrapper: Awaited<ReturnType<typeof openTimeline>>;

  beforeEach(() => {
    // Never answers, so a range that is loaded stays at "Loading...".
    mockGetBucketsWithEvents.mockReset().mockReturnValue(new Promise(() => undefined));
  });
  afterEach(() => wrapper.unmount());

  test.each([
    ['too long', '2026-09-01T00:00:00Z', '2026-10-27T00:00:00Z', 'daterangeTooLong'],
    ['reversed', '2026-10-27T12:00:00Z', '2026-10-27T11:00:00Z', 'invalidDaterange'],
    ['empty', '2026-10-27T12:00:00Z', '2026-10-27T12:00:00Z', 'invalidDaterange'],
  ])('a range that is %s shows its warning, not Loading', async (_name, start, end, warning) => {
    wrapper = await openTimeline({ start, end });

    expect((wrapper.findComponent(InputTimeInterval).vm as any)[warning]).toBe(true);
    expect(mockGetBucketsWithEvents).not.toHaveBeenCalled();
    expect(wrapper.find('.aw-loading').exists()).toBe(false);
  });

  test('a usable range shows Loading while its events are fetched', async () => {
    wrapper = await openTimeline({ start: '2026-10-27T11:00:00Z', end: '2026-10-27T12:00:00Z' });

    expect(mockGetBucketsWithEvents).toHaveBeenCalledTimes(1);
    expect(wrapper.find('.aw-loading').exists()).toBe(true);
  });
});
