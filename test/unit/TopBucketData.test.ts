import Component from '~/visualizations/TopBucketData.vue';
import { earliestEventInBucket } from '~/util/earliestEvent';

const TopBucketData: any = Component;
const mockGetEvents = jest.fn();
jest.mock('~/util/awclient', () => ({ getClient: () => ({ getEvents: mockGetEvents }) }));
jest.mock('~/stores/activity', () => ({ useActivityStore: () => ({ query_options: {} }) }));
jest.mock('~/stores/buckets', () => ({ useBucketsStore: () => ({}) }));
jest.mock('~/util/earliestEvent', () => ({
  ...jest.requireActual('~/util/earliestEvent'),
  earliestEventInBucket: jest.fn(),
}));

function deferred<T = any>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const events = (label: string) => [{ duration: 10, data: { label } }];
const tick = () => Promise.resolve();
function instance() {
  const vm: any = {
    ...TopBucketData.data.call({}),
    selectedBucketId: 'bucket-a',
    selectedField: 'label',
    selectedFieldValue: 'label',
    timeRange: { start: '2026-10-20', end: '2026-10-21' },
    activityStore: { query_options: { all_time: false } },
    bucketsStore: { getBucket: jest.fn(id => ({ id })) },
    $t: (key: string) => key,
  };
  for (const [key, method] of Object.entries(TopBucketData.methods)) {
    vm[key] = (method as (...args: any[]) => any).bind(vm);
  }
  return vm;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

test.each(['date change', 'refresh', 'bucket round trip'])(
  '%s ignores obsolete success',
  async mode => {
    const old = deferred();
    const current = deferred();
    const middle = deferred();
    mockGetEvents.mockReturnValueOnce(old.promise);
    if (mode === 'bucket round trip') mockGetEvents.mockReturnValueOnce(middle.promise);
    mockGetEvents.mockReturnValueOnce(current.promise);
    const vm = instance();
    const first = vm.loadEvents();
    await tick();
    if (mode === 'date change') vm.timeRange = { start: '2026-10-21', end: '2026-10-22' };
    if (mode === 'bucket round trip') {
      vm.selectedBucketId = 'bucket-b';
      const middleLoad = vm.loadEvents();
      await tick();
      middle.resolve(events('BUCKET B'));
      await middleLoad;
      vm.selectedBucketId = 'bucket-a';
    }
    const second = vm.loadEvents();
    await tick();
    current.resolve(events('NEW'));
    await second;
    old.resolve(events('OLD'));
    await first;
    expect(vm.events).toEqual(events('NEW'));
    expect(vm.aggregated[0].data.display).toBe('NEW');
    expect(vm.error).toBe('');
    expect(vm.loading).toBe(false);
  }
);

test('obsolete failure does not clear current results or publish an error', async () => {
  const old = deferred();
  mockGetEvents.mockReturnValueOnce(old.promise).mockResolvedValueOnce(events('NEW'));
  const vm = instance();
  const first = vm.loadEvents();
  await tick();
  await vm.loadEvents();
  old.reject(new Error('OLD FAILURE'));
  await first;
  expect(vm.events).toEqual(events('NEW'));
  expect(vm.fieldOptions).toEqual(['label']);
  expect(vm.error).toBe('');
});

test.each(['success', 'failure'])('obsolete %s cannot stop the pending spinner', async outcome => {
  const old = deferred();
  const current = deferred();
  mockGetEvents.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const vm = instance();
  const first = vm.loadEvents();
  await tick();
  const second = vm.loadEvents();
  await tick();
  if (outcome === 'success') old.resolve(events('OLD'));
  else old.reject(new Error('OLD FAILURE'));
  await first;
  expect(vm.loading).toBe(true);
  expect(vm.events).toEqual([]);
  current.resolve(events('NEW'));
  await second;
  expect(vm.loading).toBe(false);
});

test.each(['empty bucket', 'missing range'])('%s invalidates an in-flight request', async mode => {
  const old = deferred();
  mockGetEvents.mockReturnValueOnce(old.promise);
  const vm = instance();
  const first = vm.loadEvents();
  await tick();
  if (mode === 'empty bucket') vm.selectedBucketId = '';
  else vm.timeRange = null;
  await vm.loadEvents();
  old.resolve(events('OLD'));
  await first;
  expect(vm.events).toEqual([]);
  expect(vm.aggregated).toEqual([]);
  expect(vm.loading).toBe(false);
});

test('obsolete earliest lookup cannot overwrite cache or start an events query', async () => {
  const old = deferred<Date>();
  const current = deferred<Date>();
  (earliestEventInBucket as jest.Mock)
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(current.promise);
  mockGetEvents.mockResolvedValue(events('NEW'));
  const vm = instance();
  vm.activityStore.query_options = { all_time: true, force: true };
  const first = vm.loadEvents();
  const second = vm.loadEvents();
  current.resolve(new Date('2026-10-01'));
  await second;
  old.resolve(new Date('2026-09-01'));
  await first;
  expect(vm.earliestByBucket['bucket-a']).toEqual(new Date('2026-10-01'));
  expect(mockGetEvents).toHaveBeenCalledTimes(1);
  expect(mockGetEvents).toHaveBeenCalledWith('bucket-a', {
    start: '2026-10-01T00:00:00.000Z',
    end: '2026-10-21',
    limit: -1,
  });
});

test('current failure is reported and clears old results', async () => {
  mockGetEvents.mockRejectedValue(new Error('CURRENT FAILURE'));
  const vm = instance();
  vm.events = events('PREVIOUS');
  await vm.loadEvents();
  expect(vm.events).toEqual([]);
  expect(vm.fieldOptions).toEqual([]);
  expect(vm.error).toBe('CURRENT FAILURE');
  expect(vm.loading).toBe(false);
});

test('ordered loads retain their captured ranges and discover fields normally', async () => {
  mockGetEvents.mockResolvedValueOnce(events('FIRST')).mockResolvedValueOnce(events('SECOND'));
  const vm = instance();
  vm.selectedField = '';
  await vm.loadEvents();
  expect(vm.selectedField).toBe('label');
  vm.timeRange = { start: '2026-10-21', end: '2026-10-22' };
  await vm.loadEvents();
  expect(mockGetEvents.mock.calls.map(call => call[1])).toEqual([
    { start: '2026-10-20', end: '2026-10-21', limit: -1 },
    { start: '2026-10-21', end: '2026-10-22', limit: -1 },
  ]);
  expect(vm.events).toEqual(events('SECOND'));
});

test('obsolete earliest lookup failure cannot publish an error or stop a newer load', async () => {
  const old = deferred<Date>();
  const current = deferred<Date>();
  (earliestEventInBucket as jest.Mock)
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(current.promise);
  const vm = instance();
  vm.activityStore.query_options = { all_time: true, force: true };
  const first = vm.loadEvents();
  const second = vm.loadEvents();
  old.reject(new Error('OLD EARLIEST FAILURE'));
  await first;
  expect(vm.error).toBe('');
  expect(vm.loading).toBe(true);
  mockGetEvents.mockResolvedValue(events('NEW'));
  current.resolve(new Date('2026-10-01'));
  await second;
  expect(vm.events).toEqual(events('NEW'));
  expect(vm.loading).toBe(false);
});

describe('selecting a bucket prefix', () => {
  const buckets = [
    { id: 'aw-watcher-media-player_new', hostname: 'new', type: 'media' },
    { id: 'aw-watcher-media-player_old', hostname: 'old', type: 'media' },
    { id: 'aw-watcher-window_new', hostname: 'new', type: 'currentwindow' },
  ];
  function prefixInstance() {
    const vm = instance();
    vm.selectedBucketId = 'aw-watcher-media-player_';
    vm.bucketsStore = { buckets, getBucket: jest.fn(id => buckets.find(b => b.id === id)) };
    return vm;
  }

  test('loads every matching bucket and aggregates them together', async () => {
    mockGetEvents.mockImplementation(async (bucketId: string) =>
      bucketId.endsWith('_new')
        ? [{ duration: 10, data: { label: 'song' } }]
        : [
            { duration: 5, data: { label: 'song' } },
            { duration: 1, data: { label: 'podcast' } },
          ]
    );
    const vm = prefixInstance();
    await vm.loadEvents();
    expect(mockGetEvents.mock.calls.map(call => call[0]).sort()).toEqual([
      'aw-watcher-media-player_new',
      'aw-watcher-media-player_old',
    ]);
    expect(vm.aggregated.map(e => [e.data.display, e.duration])).toEqual([
      ['song', 15],
      ['podcast', 1],
    ]);
    expect(vm.loading).toBe(false);
  });

  test('widens All time for each bucket to its own earliest event', async () => {
    (earliestEventInBucket as jest.Mock).mockImplementation(async bucket =>
      bucket.id.endsWith('_old') ? new Date('2026-09-01') : new Date('2026-10-01')
    );
    mockGetEvents.mockResolvedValue(events('x'));
    const vm = prefixInstance();
    vm.activityStore.query_options = { all_time: true, force: true };
    await vm.loadEvents();
    const starts = Object.fromEntries(mockGetEvents.mock.calls.map(c => [c[0], c[1].start]));
    expect(starts).toEqual({
      'aw-watcher-media-player_new': '2026-10-01T00:00:00.000Z',
      'aw-watcher-media-player_old': '2026-09-01T00:00:00.000Z',
    });
  });

  test('a failure in any matching bucket is reported', async () => {
    mockGetEvents.mockImplementation(async (bucketId: string) => {
      if (bucketId.endsWith('_old')) throw new Error('OLD BUCKET FAILURE');
      return events('x');
    });
    const vm = prefixInstance();
    await vm.loadEvents();
    expect(vm.error).toBe('OLD BUCKET FAILURE');
    expect(vm.events).toEqual([]);
  });

  test('a prefix that matches no bucket loads nothing', async () => {
    const vm = prefixInstance();
    vm.selectedBucketId = 'aw-watcher-gone_';
    await vm.loadEvents();
    expect(mockGetEvents).not.toHaveBeenCalled();
    expect(vm.events).toEqual([]);
    expect(vm.loading).toBe(false);
  });

  test('offers shared prefixes under All devices, before the single buckets', () => {
    const options = TopBucketData.computed.bucketOptions.call({
      bucketsStore: { buckets },
      selectedBucketId: 'aw-watcher-window_new',
      $t: (key: string) => key,
    });
    expect(options[0]).toEqual({
      label: 'activity.allDevices',
      options: [{ value: 'aw-watcher-media-player_', text: 'aw-watcher-media-player_* (2)' }],
    });
    expect(options.slice(1).map(o => o.value)).toEqual(buckets.map(b => b.id));
  });

  test('without a shared prefix the options are the buckets alone', () => {
    const options = TopBucketData.computed.bucketOptions.call({
      bucketsStore: { buckets: [buckets[2]] },
      selectedBucketId: '',
      $t: (key: string) => key,
    });
    expect(options).toEqual([
      { value: 'aw-watcher-window_new', text: 'aw-watcher-window_new (currentwindow)' },
    ]);
  });

  test('the prefix is what gets saved in the view', () => {
    const vm = prefixInstance();
    vm.$emit = jest.fn();
    vm.emitSelection();
    expect(vm.$emit).toHaveBeenCalledWith('update-props', {
      bucketId: 'aw-watcher-media-player_',
      field: 'label',
      customField: '',
    });
  });
});

describe('field after a bucket change', () => {
  const editor = [
    { duration: 30, data: { file: 'main.py', language: 'python' } },
    { duration: 10, data: { file: 'notes.md', language: 'markdown' } },
  ];
  function withLiveField(vm: any) {
    Object.defineProperty(vm, 'selectedFieldValue', {
      get: () => TopBucketData.computed.selectedFieldValue.call(vm),
    });
    return vm;
  }
  const fieldMissing = (vm: any) => TopBucketData.computed.fieldMissing.call(vm);

  test('a field the new bucket lacks is replaced by one it has', async () => {
    mockGetEvents.mockResolvedValueOnce(editor);
    const vm = withLiveField(instance());
    vm.selectedField = 'title';
    vm.refitField = true; // what the selectedBucketId watcher sets
    await vm.loadEvents();
    expect(vm.selectedField).toBe('file');
    expect(vm.aggregated.map(e => e.data.display)).toEqual(['main.py', 'notes.md']);
    expect(fieldMissing(vm)).toBe(false);
  });

  test('a field the new bucket has is kept', async () => {
    mockGetEvents.mockResolvedValueOnce(editor);
    const vm = withLiveField(instance());
    vm.selectedField = 'language';
    vm.refitField = true;
    await vm.loadEvents();
    expect(vm.selectedField).toBe('language');
    expect(vm.aggregated[0].data.display).toBe('python');
  });

  test('a custom field the new bucket lacks is replaced too', async () => {
    mockGetEvents.mockResolvedValueOnce(editor);
    const vm = withLiveField(instance());
    vm.selectedField = '__custom';
    vm.customField = 'data.title';
    vm.refitField = true;
    await vm.loadEvents();
    expect(vm.selectedField).toBe('file');
    expect(fieldMissing(vm)).toBe(false);
  });

  test('a custom field the new bucket has is kept', async () => {
    mockGetEvents.mockResolvedValueOnce(editor);
    const vm = withLiveField(instance());
    vm.selectedField = '__custom';
    vm.customField = 'data.language';
    vm.refitField = true;
    await vm.loadEvents();
    expect(vm.selectedField).toBe('__custom');
    expect(vm.customField).toBe('data.language');
  });

  test('an empty custom field, set because the old bucket had no events, is replaced', async () => {
    mockGetEvents.mockResolvedValueOnce([]).mockResolvedValueOnce(editor);
    const vm = withLiveField(instance());
    vm.selectedField = '';
    await vm.loadEvents();
    expect(vm.selectedField).toBe('__custom');
    vm.refitField = true;
    await vm.loadEvents();
    expect(vm.selectedField).toBe('file');
  });

  test('a saved view keeps its field and reports it missing instead of "Unknown"', async () => {
    mockGetEvents.mockResolvedValueOnce(editor);
    const vm = withLiveField(instance());
    vm.selectedField = 'title';
    await vm.loadEvents();
    expect(vm.selectedField).toBe('title');
    expect(fieldMissing(vm)).toBe(true);
  });

  test('a bucket with no events in the range keeps the field for the next load', async () => {
    mockGetEvents.mockResolvedValueOnce([]).mockResolvedValueOnce(editor);
    const vm = withLiveField(instance());
    vm.selectedField = 'title';
    vm.refitField = true;
    await vm.loadEvents();
    expect(vm.selectedField).toBe('title');
    expect(fieldMissing(vm)).toBe(false);
    await vm.loadEvents(); // e.g. another day with events
    expect(vm.selectedField).toBe('file');
  });

  test('a field chosen while the new bucket had no events is kept', async () => {
    mockGetEvents.mockResolvedValueOnce([]).mockResolvedValueOnce(editor);
    const vm = withLiveField(instance());
    vm.emitSelection = jest.fn();
    vm.refitField = true;
    await vm.loadEvents();
    vm.selectedField = '__custom';
    TopBucketData.watch.selectedField.call(vm);
    vm.customField = 'data.foo';
    TopBucketData.watch.customField.call(vm);
    await vm.loadEvents();
    expect(vm.selectedField).toBe('__custom');
    expect(fieldMissing(vm)).toBe(true);
  });

  test('a key with a dot, as the box lists it, counts as present and is grouped', async () => {
    const dotted = [
      { duration: 30, data: { 'a.b': 'x', file: 'main.py' } },
      { duration: 10, data: { 'a.b': 'y', file: 'notes.md' } },
    ];
    mockGetEvents.mockResolvedValueOnce(dotted);
    const vm = withLiveField(instance());
    vm.selectedField = 'a.b';
    vm.refitField = true;
    await vm.loadEvents();
    expect(vm.fieldOptions).toContain('a.b');
    expect(vm.selectedField).toBe('a.b');
    expect(fieldMissing(vm)).toBe(false);
    expect(vm.aggregated.map(e => e.data.display)).toEqual(['x', 'y']);
  });

  test('a custom "data.title" still addresses the title property, not a flat "data.title" key', async () => {
    mockGetEvents.mockResolvedValueOnce([
      { duration: 10, data: { 'data.title': 'flat', title: 'nested' } },
    ]);
    const vm = withLiveField(instance());
    vm.selectedField = '__custom';
    vm.customField = 'data.title';
    await vm.loadEvents();
    expect(vm.aggregated.map(e => e.data.display)).toEqual(['nested']);
  });
});

test('a saved field the bucket lacks stays selectable in the field box', () => {
  const vm = { fieldOptions: ['file', 'language'], selectedField: 'title', $t: (k: string) => k };
  const values = TopBucketData.computed.fieldSelectOptions.call(vm).map(o => o.value);
  expect(values).toEqual(['title', 'file', 'language', '__custom']);
});
