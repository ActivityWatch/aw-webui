import TimelineComponent from '~/views/Timeline.vue';
import moment from 'moment';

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
    classes: [
      { id: 0, name: ['Work'], rule: { type: 'regex', regex: 'Code' } },
      { id: 1, name: ['Play'], rule: { type: 'regex', regex: 'Game' } },
    ],
    classes_for_query: [],
  }),
}));

const event = (offset, duration, app) => ({
  timestamp: moment.utc('2026-10-18T09:00:00Z').add(offset, 'seconds').toISOString(),
  duration,
  data: { app, title: app },
});
// The raw bucket has one extra event that the AFK filter drops: the user was
// away while it ran. It matches the Work category and is over the minimum
// duration, so a page that silently used the raw events would show it.
const windowEvents = () => [
  event(0, 5, 'Code'),
  event(100, 60, 'Code'),
  event(200, 60, 'Game'),
  { ...event(300, 60, 'Code'), data: { app: 'Code', title: 'Code (away)' } },
];
const afkFilteredEvents = () => windowEvents().filter(e => e.data.title !== 'Code (away)');

const context = () => ({
  ...Timeline.data(),
  ...Timeline.methods,
  daterange: [moment.utc('2026-10-18'), moment.utc('2026-10-19')],
  always_active_pattern: '',
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetBucketsWithEvents.mockResolvedValue([
    {
      id: 'window_laptop',
      type: 'currentwindow',
      hostname: 'laptop',
      client: 'window',
      events: windowEvents(),
    },
    { id: 'afk_laptop', type: 'afkstatus', hostname: 'laptop', client: 'afk', events: [] },
  ]);
});

const windowRow = vm => vm.buckets.find(b => b.id === 'window_laptop');

test('Exclude AFK keeps the minimum-duration filter', async () => {
  const vm = context();
  vm._queryAfkFilteredEvents = jest.fn(async () => afkFilteredEvents());
  vm.filter_duration_min = 30;
  vm.filter_afk = true;
  await vm.getBuckets();

  expect(vm._queryAfkFilteredEvents).toHaveBeenCalled();
  expect(windowRow(vm).events.map(e => e.duration)).toEqual([60, 60]);
  // The AFK-only event is gone, not merely filtered from the raw list's copy.
  expect(windowRow(vm).events.map(e => e.data.title)).not.toContain('Code (away)');
});

test('Exclude AFK keeps the category filter', async () => {
  const vm = context();
  vm._queryAfkFilteredEvents = jest.fn(async () => afkFilteredEvents());
  vm.filter_categories = [['Work']];
  vm.filter_afk = true;
  await vm.getBuckets();

  expect(windowRow(vm).events.map(e => e.data.app)).toEqual(['Code', 'Code']);
  expect(windowRow(vm).events.map(e => e.data.title)).not.toContain('Code (away)');
});

// Forum t/790: with Exclude AFK on, browser and other rows kept their AFK-time
// events because only the window row was re-queried.
test('Exclude AFK cuts browser rows to not-afk time, keeps stopwatch and AFK-less hosts', async () => {
  const browserEvents = [event(100, 60, 'site'), event(300, 60, 'site (away)')];
  mockGetBucketsWithEvents.mockResolvedValue([
    { id: 'window_laptop', type: 'currentwindow', hostname: 'laptop', events: windowEvents() },
    { id: 'afk_laptop', type: 'afkstatus', hostname: 'laptop', events: [] },
    { id: 'web_laptop', type: 'web.tab.current', hostname: 'laptop', events: browserEvents },
    { id: 'stopwatch', type: 'general.stopwatch', hostname: 'laptop', events: [event(0, 9, 'x')] },
    { id: 'web_phone', type: 'web.tab.current', hostname: 'phone', events: [event(0, 9, 'p')] },
  ]);
  const vm = context();
  vm._queryAfkFilteredEvents = jest.fn(async () => afkFilteredEvents());
  vm._queryAfkFilteredBucket = jest.fn(async () => browserEvents.slice(0, 1));
  vm.filter_afk = true;
  await vm.getBuckets();

  expect(vm._queryAfkFilteredBucket).toHaveBeenCalledTimes(1);
  expect(vm._queryAfkFilteredBucket).toHaveBeenCalledWith(
    'web_laptop',
    'afk_laptop',
    'window_laptop'
  );
  const row = id => vm.buckets.find(b => b.id === id);
  expect(row('web_laptop').events.map(e => e.data.app)).toEqual(['site']);
  expect(row('stopwatch').events).toHaveLength(1);
  expect(row('web_phone').events).toHaveLength(1);
  expect(row('afk_laptop')).toBeUndefined();
});

test('a browser client filter still uses the hidden window bucket for always-active time', async () => {
  const browserEvent = event(100, 60, 'site');
  mockGetBucketsWithEvents.mockResolvedValue([
    {
      id: 'window_laptop',
      type: 'currentwindow',
      hostname: 'laptop',
      client: 'window',
      events: windowEvents(),
    },
    { id: 'afk_laptop', type: 'afkstatus', hostname: 'laptop', client: 'afk', events: [] },
    {
      id: 'web_laptop',
      type: 'web.tab.current',
      hostname: 'laptop',
      client: 'browser',
      events: [browserEvent],
    },
  ]);
  const vm = context();
  vm.filter_clients = ['browser'];
  vm.filter_afk = true;
  vm.always_active_pattern = 'Meeting';
  await vm.getBuckets();

  expect(vm.buckets.map(b => b.id)).toEqual(['web_laptop']);
  // Inspect the actual query, rather than mocking the AFK-query method: the
  // hidden window bucket must supply always-active periods to the browser row.
  const query = mockQuery.mock.calls
    .map(call => call[1].join('\n'))
    .find(q =>
      q.includes('RETURN = filter_period_intersect(query_bucket("web_laptop"), not_afk);')
    );
  expect(query).toContain('query_bucket("window_laptop")');
  expect(query).toContain('filter_keyvals_regex(events, "app", "Meeting")');
  expect(query).toContain('not_afk = period_union(not_afk, not_treat_as_afk);');
});

test('the per-bucket AFK query intersects that bucket with not_afk', async () => {
  const vm = context();
  mockQuery.mockResolvedValueOnce([[event(0, 5, 'site')]]);
  const events = await vm._queryAfkFilteredBucket('web_laptop', 'afk_laptop', 'window_laptop');

  expect(events).toHaveLength(1);
  const query = mockQuery.mock.calls[0][1].join('\n');
  expect(query).toContain('not_afk = filter_keyvals(not_afk, "status", ["not-afk"]);');
  expect(query).toContain('RETURN = filter_period_intersect(query_bucket("web_laptop"), not_afk);');
});

test('AFK-only hosts flood heartbeat gaps before selecting active periods', async () => {
  const vm = context();
  await vm._queryAfkFilteredBucket('web_laptop', 'afk_laptop', undefined);

  const query = mockQuery.mock.calls[0][1].join('\n');
  expect(query).toContain(
    'not_afk = filter_keyvals(flood(query_bucket("afk_laptop")), "status", ["not-afk"]);'
  );
  expect(query).toContain('RETURN = filter_period_intersect(query_bucket("web_laptop"), not_afk);');
});

test('AFK-clipped bars cannot edit stored events and do not mutate query results', async () => {
  const vm = context();
  const clipped = [
    Object.freeze({ ...event(0, 10, 'site'), id: 42 }),
    Object.freeze({ ...event(30, 10, 'site'), id: 42 }),
  ];
  const stored = { ...event(0, 60, 'manual'), id: 99 };
  vm.all_buckets = [];
  vm._queryAfkFilteredBucket = jest.fn().mockResolvedValue(clipped);
  vm._queryAfkFilteredEvents = jest.fn().mockResolvedValue(clipped);
  const rows = await vm._applyAfkFilter([
    { id: 'web_laptop', type: 'web.tab.current', hostname: 'laptop', events: [] },
    { id: 'window_laptop', type: 'currentwindow', hostname: 'laptop', events: [] },
    { id: 'stopwatch', type: 'general.stopwatch', hostname: 'laptop', events: [stored] },
    { id: 'web_phone', type: 'web.tab.current', hostname: 'phone', events: [stored] },
  ]);

  for (const row of rows.slice(0, 2)) {
    expect(row.events).toEqual(clipped.map(({ id: _id, ...bar }) => bar));
    expect(row.events.every(bar => !Object.prototype.hasOwnProperty.call(bar, 'id'))).toBe(true);
  }
  expect(clipped.map(bar => bar.id)).toEqual([42, 42]);
  expect(rows[2].events[0]).toBe(stored);
  expect(rows[3].events[0]).toBe(stored);
});
