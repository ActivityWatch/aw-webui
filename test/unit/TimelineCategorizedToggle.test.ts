import { shallowMount } from '@vue/test-utils';
import moment from 'moment';
import TimelineView from '~/views/Timeline.vue';

// ActivityWatch/aw-webui#1451: turning the Categorized row off must skip its
// categorization query, not just hide the row.
const mockQuery = jest.fn();
const mockUpdate = jest.fn().mockResolvedValue(undefined);
const mockSettings: Record<string, any> = {};
jest.mock('~/util/awclient', () => ({
  getClient: () => ({ query: mockQuery }),
}));
jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => ({
    getBucketsWithEvents: jest.fn().mockResolvedValue([
      {
        id: 'aw-watcher-window_laptop',
        type: 'currentwindow',
        hostname: 'laptop',
        client: 'aw-watcher-window',
        events: [
          {
            timestamp: '2026-12-16T09:00:00Z',
            duration: 600,
            data: { app: 'editor', title: 'editor' },
          },
        ],
      },
    ]),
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
  useSettingsStore: () => mockSettings,
}));

async function flush() {
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
}

function mountWith(showCategorized: boolean | undefined) {
  Object.assign(mockSettings, {
    durationDefault: 3600,
    timelineGroupGranularity: 0,
    always_active_pattern: '',
    timelineShowCategorized: showCategorized,
    update: mockUpdate,
  });
  const wrapper = shallowMount(TimelineView, {
    global: { stubs: { 'vis-timeline': true, 'aw-devonly': true, 'aw-calendar': true } },
  });
  wrapper.setData({ daterange: [moment.utc('2026-12-16'), moment.utc('2026-12-17')] });
  return wrapper;
}

beforeEach(() => {
  mockQuery.mockReset().mockResolvedValue([[]]);
  mockUpdate.mockReset().mockResolvedValue(undefined);
});

test.each([true, undefined])('runs the category query when the row is shown (%s)', async value => {
  mountWith(value);
  await flush();
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('skips the category query when the row is hidden', async () => {
  const wrapper = mountWith(false);
  await flush();
  expect(mockQuery).not.toHaveBeenCalled();
  expect((wrapper.vm as any).categorizedEvents).toEqual([]);
  expect((wrapper.vm as any).buckets).toHaveLength(1);
});

test('the toggle persists the flipped setting', async () => {
  const wrapper = mountWith(true);
  await flush();
  (wrapper.vm as any).toggleCategorized();
  expect(mockUpdate).toHaveBeenCalledWith({ timelineShowCategorized: false });
});

test('a failed save is caught instead of surfacing as an unhandled rejection', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(jest.fn());
  mockUpdate.mockRejectedValue(new Error('server down'));
  const wrapper = mountWith(true);
  await flush();
  (wrapper.vm as any).toggleCategorized();
  await flush();
  expect(error).toHaveBeenCalled();
  error.mockRestore();
});
