import { createPinia, setActivePinia } from 'pinia';
import { useActivityStore } from '~/stores/activity';
import { createClient } from '~/util/awclient';
import ActivityComponent from '~/views/activity/Activity.vue';
const Activity: any = ActivityComponent;
const load = Activity.methods.loadPeriodCategories;

function context(extra = {}) {
  return {
    showPeriodCategories: true,
    periodLength: 'day',
    timeperiod: { start: '2020-01-01', length: [1, 'day'] },
    refreshing: false,
    periodCategoryError: false,
    activityStore: {
      periodCategoryGeneration: 0,
      ensure_period_category_history: jest.fn().mockResolvedValue(undefined),
    },
    ...extra,
  };
}

test('turning colours off invalidates an in-flight load', async () => {
  const vm = context({ showPeriodCategories: false });
  await load.call(vm);
  expect(vm.activityStore.periodCategoryGeneration).toBe(1);
  expect(vm.activityStore.ensure_period_category_history).not.toHaveBeenCalled();
});

test.each(['range', 'interval', 'all', 'month', 'year', 'last30d'])(
  'unbounded or hidden mode %s never queries neighbouring categories',
  async periodLength => {
    const vm = context({ periodLength });
    await load.call(vm);
    expect(vm.activityStore.ensure_period_category_history).not.toHaveBeenCalled();
  }
);

test.each(['day', 'week', 'last7d'])(
  'bounded mode %s queries neighbouring categories',
  async periodLength => {
    const vm = context({ periodLength });
    await load.call(vm);
    expect(vm.activityStore.ensure_period_category_history).toHaveBeenCalledTimes(1);
  }
);

test.each([
  ['day', true],
  ['week', true],
  ['last7d', true],
  ['month', false],
  ['year', false],
  ['last30d', false],
])('the colour toggle is offered on %s: %s', (periodLength, offered) => {
  expect(
    Activity.computed.periodCategoriesAvailable.call({
      periodLength,
      activityStore: { category: { available: true } },
    })
  ).toBe(offered);
});

test.each([
  ['AFK only', [], ['afk_host'], [], false],
  ['window only', ['window_host'], [], [], false],
  ['browser only', [], [], [], false],
  ['desktop', ['window_host'], ['afk_host'], [], true],
  ['Android fallback', ['window_host'], [], ['aw-watcher-android_host'], true],
  ['iOS', [], [], ['aw-import-screentime_host'], true],
])(
  'the colour toggle reflects category-source availability for %s',
  (_name, windowBuckets, afk, android, offered) => {
    setActivePinia(createPinia());
    const store = useActivityStore();
    store.buckets.window = windowBuckets as string[];
    store.buckets.afk = afk as string[];
    store.buckets.android = android as string[];
    store.set_available();
    expect(
      Activity.computed.periodCategoriesAvailable.call({
        periodLength: 'day',
        activityStore: store,
      })
    ).toBe(offered);
  }
);

test('a stale request error cannot paint an error after colours were disabled', async () => {
  let reject;
  const vm = context();
  vm.activityStore.ensure_period_category_history = jest.fn(
    () =>
      new Promise((_resolve, r) => {
        reject = r;
      })
  );
  const loading = load.call(vm);
  vm.showPeriodCategories = false;
  await load.call(vm);
  reject(new Error('old failure'));
  await loading;
  expect(vm.periodCategoryError).toBe(false);
});

test.each(['range', 'interval', 'all'])(
  'switching to %s stops an in-flight neighbour loop before the next request',
  async periodLength => {
    setActivePinia(createPinia());
    const client = createClient(true);
    const store = useActivityStore();
    store.buckets.window = ['window_host'];
    store.buckets.afk = ['afk_host'];
    store.query_hosts = ['host'];
    const vm: any = context({ activityStore: store, loadEarliestDate: jest.fn() });
    store.query_options = { host: 'host', timeperiod: vm.timeperiod } as any;
    let finish;
    const query = jest
      .spyOn(client, 'query')
      .mockImplementationOnce(() => new Promise(resolve => (finish = resolve)))
      .mockResolvedValue([{ cat_events: [] }]);
    const signal = client.controller.signal;
    const loading = load.call(vm);
    expect(query).toHaveBeenCalledTimes(1);

    vm.periodLength = periodLength;
    // All time has no range while its earliest-date lookup is pending.
    if (periodLength === 'all') vm.timeperiod = null;
    Activity.watch.periodLength.call(vm);
    finish([{ cat_events: [] }]);
    await loading;

    expect(query).toHaveBeenCalledTimes(1);
    expect(store.periodCategoryHistory).toEqual({});
    // Invalidate only the category loop, not a settings save or date lookup.
    expect(signal.aborted).toBe(false);
    expect(vm.loadEarliestDate).toHaveBeenCalledTimes(1);
  }
);

test('partial category failure preserves healthy neighbours and shows an error', async () => {
  setActivePinia(createPinia());
  const client = createClient(true);
  const store = useActivityStore();
  store.buckets.window = ['window_host'];
  store.buckets.afk = ['afk_host'];
  store.query_hosts = ['host'];
  const vm = context({ activityStore: store });
  store.query_options = { host: 'host', timeperiod: vm.timeperiod } as any;
  const query = jest
    .spyOn(client, 'query')
    .mockRejectedValueOnce(new Error('one day timed out'))
    .mockResolvedValue([{ cat_events: [] }]);

  await load.call(vm);

  expect(query).toHaveBeenCalledTimes(31);
  expect(Object.keys(store.periodCategoryHistory)).toHaveLength(30);
  expect(vm.periodCategoryError).toBe(true);
});

test('a disposed Activity view never restarts category queries', async () => {
  const vm = context({ priorityDisposed: true });
  await load.call(vm);
  expect(vm.activityStore.ensure_period_category_history).not.toHaveBeenCalled();
});

test('the choice is read from and saved to the settings', async () => {
  const update = jest.fn().mockResolvedValue(undefined);
  const vm = { settingsStore: { activityPeriodCategories: true, update } };
  const choice = Activity.computed.showPeriodCategories;
  expect(choice.get.call(vm)).toBe(true);
  expect(choice.get.call({ settingsStore: { activityPeriodCategories: undefined } })).toBe(false);
  choice.set.call(vm, false);
  expect(update).toHaveBeenCalledWith({ activityPeriodCategories: false });
});

test('a failed save of the choice is logged, not thrown', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const update = jest.fn().mockRejectedValue(new Error('offline'));
  Activity.computed.showPeriodCategories.set.call({ settingsStore: { update } }, true);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(error).toHaveBeenCalled();
  error.mockRestore();
});
