import { createPinia, setActivePinia } from 'pinia';
import { useActivityStore } from '~/stores/activity';
import { useCategoryStore } from '~/stores/categories';
import { createClient } from '~/util/awclient';
import { timeperiodToStr } from '~/util/timeperiod';

beforeEach(() => setActivePinia(createPinia()));

function setup() {
  const client = createClient(true);
  const store = useActivityStore();
  useCategoryStore().classes = [
    { name: ['Work'], rule: { type: 'none' }, data: { color: '#008800' } },
  ];
  store.buckets.window = ['window_host'];
  store.buckets.afk = ['afk_host'];
  store.query_hosts = ['host'];
  const opts: any = {
    host: 'host',
    timeperiod: { start: '2020-01-06T04:00:00', length: [1, 'day'] },
    filter_afk: true,
    filter_categories: [['Work']],
    exclude_categories: [['Media']],
  };
  store.query_options = opts;
  return { client, store, opts };
}

test('loads category history independently of active category filters and preserves active totals', async () => {
  const { client, store, opts } = setup();
  const event = { timestamp: '2020-01-06T12:00:00', duration: 60, data: { $category: ['Work'] } };
  const query = jest.spyOn(client, 'query').mockResolvedValue([{ cat_events: [event] }]);
  const active = { [timeperiodToStr(opts.timeperiod)]: [] };
  store.active.history = active;
  await store.ensure_period_category_history(opts.timeperiod);
  expect(query).toHaveBeenCalled();
  const code = (query.mock.calls[0][1] as string[]).join('\n');
  expect(code).not.toContain('filter_keyvals(events, "$category"');
  expect(store.periodCategoryHistory[timeperiodToStr(opts.timeperiod)][0].duration).toBe(60);
  expect(store.active.history).toEqual(active);
});

test('a desktop host without an AFK bucket schedules no category queries', async () => {
  const { client, store, opts } = setup();
  store.buckets.afk = [];
  const query = jest.spyOn(client, 'query').mockResolvedValue([{ cat_events: [] }]);
  await store.ensure_period_category_history(opts.timeperiod);
  expect(query).not.toHaveBeenCalled();
  expect(store.periodCategoryHistory).toEqual({});
});

test('an incomplete desktop pair falls back to available Android category data', async () => {
  const { client, store, opts } = setup();
  store.buckets.afk = [];
  store.buckets.android = ['aw-watcher-android_host'];
  const query = jest.spyOn(client, 'query').mockResolvedValue([{ cat_events: [] }]);
  await store.ensure_period_category_history(opts.timeperiod);
  expect(query).toHaveBeenCalled();
  const code = (query.mock.calls[0][1] as string[]).join('\n');
  expect(code).toContain('aw-watcher-android_host');
  expect(code).not.toContain('window_host');
});

test('leaves stopwatch time out for Android, as the total does', async () => {
  const { client, store, opts } = setup();
  store.buckets.window = [];
  store.buckets.afk = [];
  store.buckets.android = ['aw-watcher-android_host'];
  store.buckets.stopwatch = ['stopwatch_host'];
  store.active.events = [];
  opts.include_stopwatch = true;
  const query = jest.spyOn(client, 'query').mockResolvedValue([{ cat_events: [] }]);
  await store.ensure_period_category_history(opts.timeperiod);
  await store.query_category_time_by_period({ ...opts, dontQueryInactive: false });
  const codes = query.mock.calls.map(call => (call[1] as string[]).join('\n'));
  expect(codes.length).toBeGreaterThan(1);
  for (const code of codes) {
    expect(code).toContain('aw-watcher-android_host');
    expect(code).not.toContain('stopwatch_host');
  }
});

test('a host with desktop watchers and an Android bucket gets desktop bars with stopwatch time', async () => {
  const { client, store, opts } = setup();
  store.buckets.android = ['aw-watcher-android_host'];
  store.buckets.stopwatch = ['stopwatch_host'];
  store.active.events = [];
  opts.include_stopwatch = true;
  const query = jest.spyOn(client, 'query').mockResolvedValue([{ cat_events: [] }]);
  await store.query_category_time_by_period({ ...opts, dontQueryInactive: false });
  const codes = query.mock.calls.map(call => (call[1] as string[]).join('\n'));
  expect(codes.length).toBeGreaterThan(0);
  for (const code of codes) {
    expect(code).toContain('stopwatch_host');
    expect(code).toContain('window_host');
    expect(code).not.toContain('aw-watcher-android_host');
  }
});

test.each([true, false])(
  'stopwatch category queries respect include_stopwatch=%s',
  async include => {
    const { client, store, opts } = setup();
    store.buckets.stopwatch = ['stopwatch_host'];
    opts.include_stopwatch = include;
    const query = jest.spyOn(client, 'query').mockResolvedValue([{ cat_events: [] }]);
    await store.ensure_period_category_history(opts.timeperiod);
    expect(query).toHaveBeenCalled();
    const code = (query.mock.calls[0][1] as string[]).join('\n');
    expect(code.includes('query_bucket("stopwatch_host")')).toBe(include);
  }
);

test('a context switch discards an in-flight category response', async () => {
  const { client, store, opts } = setup();
  jest.spyOn(client, 'query').mockImplementation(async () => {
    store.query_options = { ...opts, host: 'another-host' };
    return [{ cat_events: [{ duration: 60, data: { $category: ['Work'] } }] }];
  });
  await store.ensure_period_category_history(opts.timeperiod);
  expect(store.periodCategoryHistory).toEqual({});
});

test('disabling colours stops scheduling further category requests', async () => {
  const { client, store, opts } = setup();
  const query = jest.spyOn(client, 'query').mockImplementation(async () => {
    store.periodCategoryGeneration++;
    return [{ cat_events: [] }];
  });
  await store.ensure_period_category_history(opts.timeperiod);
  expect(query).toHaveBeenCalledTimes(1);
  expect(store.periodCategoryHistory).toEqual({});
});

test('skip_active_history refuses hidden-chart queries defensively', async () => {
  const { client, store, opts } = setup();
  opts.skip_active_history = true;
  const query = jest.spyOn(client, 'query');
  await store.ensure_period_category_history(opts.timeperiod);
  expect(query).not.toHaveBeenCalled();
});

test('a failed chunk leaves its week grey but later weeks still load before reporting the error', async () => {
  const { client, store, opts } = setup();
  opts.timeperiod = { start: '2020-01-06T04:00:00', length: [1, 'week'] };
  const failure = new Error('one day timed out');
  const result = [{ cat_events: [{ duration: 60, data: { $category: ['Work'] } }] }];
  const query = jest
    .spyOn(client, 'query')
    .mockResolvedValueOnce(result)
    .mockRejectedValueOnce(failure)
    .mockResolvedValue(result);
  await expect(store.ensure_period_category_history(opts.timeperiod)).rejects.toBe(failure);
  const failedWeek = String(query.mock.calls[0][0][0]).split('/')[0];
  expect(Object.keys(store.periodCategoryHistory).some(key => key.startsWith(failedWeek))).toBe(
    false
  );
  expect(store.periodCategoryHistory[timeperiodToStr(opts.timeperiod)][0].duration).toBe(420);
  expect(Object.keys(store.periodCategoryHistory)).toHaveLength(30);
  expect(query).toHaveBeenCalledTimes(2 + 30 * 7);
});

test('invalidation during a failed request stops the loop without reporting a stale error', async () => {
  const { client, store, opts } = setup();
  const query = jest.spyOn(client, 'query').mockImplementation(async () => {
    store.periodCategoryGeneration++;
    throw new Error('old timeout');
  });
  await expect(store.ensure_period_category_history(opts.timeperiod)).resolves.toBeUndefined();
  expect(query).toHaveBeenCalledTimes(1);
  expect(store.periodCategoryHistory).toEqual({});
});

test('daily chunks of a neighbouring week are merged into one category total', async () => {
  const { client, store, opts } = setup();
  opts.timeperiod = { start: '2020-01-06T04:00:00', length: [1, 'week'] };
  const query = jest.spyOn(client, 'query').mockResolvedValue([
    {
      cat_events: [
        { timestamp: '2020-01-06T04:00:00', duration: 60, data: { $category: ['Work'] } },
      ],
    },
  ]);
  await store.ensure_period_category_history(opts.timeperiod);
  expect(store.periodCategoryHistory[timeperiodToStr(opts.timeperiod)][0].duration).toBe(420);
  for (const [periods] of query.mock.calls) {
    const [start, end] = String(periods[0]).split('/').map(Date.parse);
    expect(end - start).toBeLessThanOrEqual(25 * 3600 * 1000);
  }
});
