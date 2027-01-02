import TimelineComponent from '~/views/Timeline.vue';
import moment from 'moment';
import { setSupportsMergeSubwatcherFields } from '~/util/serverCapabilities';
import { categoryTimelineQuery, mergeCategoryIntervals } from '~/util/timelineCategories';

// Tests call Options API members directly, which the Vue constructor type doesn't expose.
const Timeline: any = TimelineComponent;

const mockQuery = jest.fn().mockResolvedValue([[]]);
const mockGetBucketsWithEvents = jest.fn();
jest.mock('~/util/awclient', () => ({ getClient: () => ({ query: mockQuery }) }));
jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => ({
    getBucketsWithEvents: mockGetBucketsWithEvents,
    bucketsAFK: host => (host === 'laptop' ? ['afk_laptop'] : []),
  }),
}));
jest.mock('~/stores/categories', () => ({
  useCategoryStore: () => ({
    classes: [],
    classes_for_query: [[['Work'], { type: 'regex', regex: 'Code' }]],
  }),
}));

const event = (offset, duration, category = ['Work']) => ({
  timestamp: moment.utc('2026-10-18T09:00:00Z').add(offset, 'seconds').toISOString(),
  duration,
  data: { app: 'Code', title: 'changing title', $category: category },
});
const buckets = () => [
  { id: 'window_laptop', type: 'currentwindow', hostname: 'laptop', client: 'window', events: [] },
  { id: 'afk_laptop', type: 'afkstatus', hostname: 'laptop', client: 'afk', events: [] },
  {
    id: 'window_desktop',
    type: 'currentwindow',
    hostname: 'desktop',
    client: 'window',
    events: [],
  },
];
const context = () => ({
  ...Timeline.data(),
  ...Timeline.methods,
  daterange: [moment.utc('2026-10-18'), moment.utc('2026-10-19')],
  always_active_pattern: '',
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetBucketsWithEvents.mockResolvedValue(buckets());
  mockQuery.mockResolvedValue([
    [event(0, 10), event(10, 20), event(35, 5), event(40, 5, ['Play'])],
  ]);
});

test('queries all visible window buckets and merges only contiguous final categories', async () => {
  const vm = context();
  await vm.getBuckets();
  expect(mockQuery).toHaveBeenCalledTimes(1);
  const code = mockQuery.mock.calls[0][1].join('\n');
  expect(code).toContain('window_laptop');
  expect(code).toContain('window_desktop');
  expect(code).toContain('categorize(events,');
  expect(code).toContain('union_no_overlap');
  expect(vm.categorizedEvents.map(e => e.duration)).toEqual([30, 5, 5]);
  expect(vm.categorizedEvents[0].data).toEqual({ $category: ['Work'] });
  expect(vm.categorizedEvents[0].id).toBeUndefined();
});

test('categorized row is AFK-filtered by default while raw rows stay unfiltered', async () => {
  const vm = context();
  vm._applyAfkFilter = jest.fn(async rows => rows);
  expect(vm.filter_afk).toBe(false);
  await vm.getBuckets();
  const code = mockQuery.mock.calls[0][1].join('\n');
  expect(code).toContain('afk_laptop');
  expect(code).toContain('filter_period_intersect');
  expect(vm._applyAfkFilter).not.toHaveBeenCalled();
});

test('host/client filters restrict sources but AFK lookup retains the matching host bucket', async () => {
  const vm = context();
  vm.filter_hostname = 'laptop';
  vm.filter_client = 'window';
  await vm.getBuckets();
  const code = mockQuery.mock.calls[0][1].join('\n');
  expect(code).toContain('window_laptop');
  expect(code).not.toContain('window_desktop');
  expect(code).toContain('afk_laptop');
  expect(code).toContain('filter_period_intersect');
});

test('rules see web addresses, also when the browser row is hidden', async () => {
  setSupportsMergeSubwatcherFields(true);
  const web = (id, hostname) => ({
    id,
    type: 'web.tab.current',
    hostname,
    client: 'web',
    events: [],
  });
  mockGetBucketsWithEvents.mockResolvedValue([
    ...buckets(),
    web('aw-watcher-web-firefox_laptop', 'laptop'),
    web('aw-watcher-web-chrome_laptop_My "work"', 'laptop'),
    web('aw-watcher-web-chrome', 'unknown'),
  ]);
  const vm = context();
  vm.filter_client = 'window';
  await vm.getBuckets();
  setSupportsMergeSubwatcherFields(false);
  const code = mockQuery.mock.calls[0][1].join('\n');
  const [laptop, desktop] = code.split('query_bucket("window_desktop")');
  expect(laptop).toContain('query_bucket("aw-watcher-web-firefox_laptop")');
  expect(laptop).toContain('query_bucket("aw-watcher-web-chrome_laptop_My \\"work\\"")');
  expect(laptop).not.toContain('query_bucket("aw-watcher-web-chrome")');
  // Nobody knows on which of the two devices the bucket without a hostname was recorded
  expect(desktop).not.toContain('aw-watcher-web-chrome');
  expect(code.match(/merge_subwatcher_fields/g)).toHaveLength(1);

  // A server that can't use the addresses doesn't fetch them
  mockQuery.mockClear();
  await vm.getBuckets();
  expect(mockQuery.mock.calls[0][1].join('\n')).not.toContain('aw-watcher-web');
});

test('a browser bucket without a hostname belongs to the only desktop', () => {
  setSupportsMergeSubwatcherFields(true);
  const bucket = (id, type, hostname) => ({ id, type, hostname });
  const phone = bucket('aw-watcher-android-synced-from-phone', 'currentwindow', 'phone');
  const laptop = bucket('window_laptop', 'currentwindow', 'laptop');
  const desktop = bucket('window_desktop', 'currentwindow', 'desktop');
  const web = bucket('aw-watcher-web-chrome', 'web.tab.current', 'unknown');
  const query = (visible, all) =>
    categoryTimelineQuery(visible, all, {
      categories: [],
      filter_categories: [],
    } as any).join('\n');
  const single = query([laptop, phone], [phone, laptop, web]);
  const everything = [phone, laptop, desktop, web];
  const filtered = query([laptop], everything);
  const both = query([laptop, desktop], everything);
  setSupportsMergeSubwatcherFields(false);
  expect(single).toContain('query_bucket("aw-watcher-web-chrome")');
  // Showing one of two desktops doesn't tell whose pages they are
  expect(filtered).not.toContain('aw-watcher-web-chrome');
  expect(both).not.toContain('aw-watcher-web-chrome');
});

test('no supported activity sources produces an empty row without a mockQuery', async () => {
  mockGetBucketsWithEvents.mockResolvedValue([buckets()[1]]);
  const vm = context();
  await vm.getBuckets();
  expect(vm.categorizedEvents).toEqual([]);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('empty results replace the previous day rather than retaining stale categories', async () => {
  const vm = context();
  await vm.getBuckets();
  mockQuery.mockResolvedValue([[]]);
  await vm.getBuckets();
  expect(vm.categorizedEvents).toEqual([]);
});

test('duration filtering applies after merging rather than dropping short source events', async () => {
  const vm = context();
  vm.filter_duration = 25;
  await vm.getBuckets();
  expect(vm.categorizedEvents.map(e => e.duration)).toEqual([30]);
});

test('query failure clears the old row and shows an explicit warning alongside raw events', async () => {
  const vm = context();
  await vm.getBuckets();
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockQuery.mockRejectedValueOnce(new Error('offline'));
  await vm.getBuckets();
  expect(vm.categoryError).toBe(true);
  expect(vm.categorizedEvents).toEqual([]);
  expect(vm.buckets).toHaveLength(3);
  warn.mockRestore();
});

test('a slow old query cannot overwrite the newly selected day', async () => {
  const vm = context();
  let finishOld;
  mockQuery.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finishOld = resolve;
      })
  );
  const old = vm.getBuckets();
  await Promise.resolve();
  vm.daterange = [moment.utc('2026-10-19'), moment.utc('2026-10-20')];
  mockQuery.mockResolvedValueOnce([[event(0, 60, ['Play'])]]);
  await vm.getBuckets();
  finishOld([[event(0, 10)]]);
  await old;
  expect(vm.categorizedEvents[0].data.$category).toEqual(['Play']);
});

test.each(['resolve', 'reject'])(
  'publishes new raw rows and clears old categories before a slow category query can %s',
  async outcome => {
    const vm = context();
    await vm.getBuckets();
    expect(vm.categorizedEvents).not.toHaveLength(0);
    // Only a range change refetches raw buckets.
    vm.daterange = [moment.utc('2026-10-19'), moment.utc('2026-10-20')];
    const raw = buckets();
    raw[0].events = [event(60, 15)];
    mockGetBucketsWithEvents.mockResolvedValueOnce(raw);
    let finishCategory;
    mockQuery.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finishCategory = outcome === 'resolve' ? resolve : reject;
        })
    );
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const loading = vm.getBuckets();
    // The category request remains pending throughout these assertions.
    await Promise.resolve();
    await Promise.resolve();
    expect(vm.buckets).toEqual(raw);
    expect(vm.buckets[0].events).toEqual([event(60, 15)]);
    expect(vm.categorizedEvents).toEqual([]);
    expect(vm.categoryError).toBe(false);
    finishCategory(outcome === 'resolve' ? [[event(60, 15)]] : new Error('offline'));
    await loading;
    expect(vm.categorizedEvents).toHaveLength(outcome === 'resolve' ? 1 : 0);
    expect(vm.categoryError).toBe(outcome === 'reject');
    warn.mockRestore();
  }
);

test('an obsolete raw AFK response cannot replace the new range or its category row', async () => {
  const vm = context();
  vm.filter_afk = true;
  let finishOldAfk;
  let finishOldCategory;
  vm._applyAfkFilter = jest
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishOldAfk = resolve;
        })
    )
    .mockImplementation(async rows => rows);
  mockQuery.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finishOldCategory = resolve;
      })
  );
  const old = vm.getBuckets();
  await Promise.resolve();
  await Promise.resolve();
  vm.daterange = [moment.utc('2026-10-19'), moment.utc('2026-10-20')];
  const newRaw = buckets();
  newRaw[0].events = [event(60, 30, ['Play'])];
  mockGetBucketsWithEvents.mockResolvedValueOnce(newRaw);
  mockQuery.mockResolvedValueOnce([[event(60, 30, ['Play'])]]);
  await vm.getBuckets();
  finishOldCategory([[event(0, 10)]]);
  finishOldAfk(buckets());
  await old;
  expect(vm.buckets).toEqual(newRaw);
  expect(vm.categorizedEvents[0].data.$category).toEqual(['Play']);
  expect(vm.categoryError).toBe(false);
});

test('mobile canonical queries retain timestamps, use actual synced IDs, and omit AFK', () => {
  const sources = [
    { id: 'aw-watcher-android-synced-from-phone', type: 'currentwindow', hostname: 'phone' },
    { id: 'aw-import-screentime_phone', type: 'app', hostname: 'ios' },
  ];
  const code = categoryTimelineQuery(sources, sources, {
    categories: [],
    filter_categories: [],
  }).join('\n');
  expect(code).toContain('aw-watcher-android-synced-from-phone');
  expect(code).toContain('aw-import-screentime_phone');
  expect(code).not.toContain('filter_period_intersect');
  expect(code).not.toContain('merge_events_by_keys');
});

test('parent category filters include descendants after resolving source overlap', () => {
  const code = categoryTimelineQuery(buckets(), buckets(), {
    categories: [[['Work', 'Programming'], { type: 'regex', regex: 'Code' }]],
    filter_categories: [['Work']],
  }).join('\n');
  expect(code).toContain('filter_keyvals(events, "$category", [["Work"],["Work","Programming"]])');
  expect(code.indexOf('filter_keyvals(events, "$category"')).toBeGreaterThan(
    code.lastIndexOf('union_no_overlap')
  );
});

test('merging preserves real gaps, category boundaries, and immutable source data', () => {
  const events = [
    event(40, 5),
    event(0, 10),
    event(10, 5, ['Play']),
    event(15, 0),
    event(20, 10),
    event(30, 5),
  ];
  const original = JSON.parse(JSON.stringify(events));
  expect(mergeCategoryIntervals(events).map(e => [e.duration, e.data.$category])).toEqual([
    [10, ['Work']],
    [5, ['Play']],
    [15, ['Work']],
    [5, ['Work']],
  ]);
  expect(events).toEqual(original);
  const uncategorized = mergeCategoryIntervals([{ ...event(0, 1), data: {} }]);
  expect(uncategorized[0].data.$category).toEqual(['Uncategorized']);
});

test('a saved edit refetches the raw buckets for the same range', async () => {
  const vm = context();
  vm.getBuckets = Timeline.methods.getBuckets.bind(vm);
  await vm.getBuckets();
  await vm.getBuckets();
  expect(mockGetBucketsWithEvents).toHaveBeenCalledTimes(1);
  const edited = buckets();
  edited[0].events = [event(0, 99)];
  mockGetBucketsWithEvents.mockResolvedValueOnce(edited);
  Timeline.methods.onEventSaved.call(vm);
  await vm.bucketsRequest;
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mockGetBucketsWithEvents).toHaveBeenCalledTimes(2);
  expect(vm.buckets[0].events[0].duration).toBe(99);
});

test('mergeCategoryIntervals joins touching intervals whose microsecond timestamps truncate unevenly', () => {
  // True end of the first is 10:00:10.000400, the start of the second; Date drops the microseconds.
  const merged = mergeCategoryIntervals([
    { timestamp: '2026-10-18T10:00:00.000600Z', duration: 9.9998, data: { $category: ['Work'] } },
    { timestamp: '2026-10-18T10:00:10.000400Z', duration: 5, data: { $category: ['Work'] } },
  ]);
  expect(merged).toHaveLength(1);
});

test('mergeCategoryIntervals keeps a real 1 ms gap split', () => {
  const merged = mergeCategoryIntervals([
    { timestamp: '2026-10-18T10:00:00.000Z', duration: 10, data: { $category: ['Work'] } },
    { timestamp: '2026-10-18T10:00:10.001Z', duration: 5, data: { $category: ['Work'] } },
  ]);
  expect(merged).toHaveLength(2);
});

test.each([
  ['no router', undefined, { start: null, end: null }],
  ['no range', { query: {} }, { start: null, end: null }],
  ['a range', { query: { start: 'a', end: 'b' } }, { start: 'a', end: 'b' }],
  ['a repeated parameter', { query: { start: 'a', end: ['b', 'c'] } }, { start: 'a', end: null }],
])('reads the URL range with %s', (_case, $route, expected) => {
  expect(Timeline.computed.urlRange.call({ $route })).toEqual(expected);
});
