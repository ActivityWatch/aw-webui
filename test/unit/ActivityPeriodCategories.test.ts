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

test.each(['range', 'interval', 'all'])(
  'hidden chart mode %s never queries neighbouring categories',
  async periodLength => {
    const vm = context({ periodLength });
    await load.call(vm);
    expect(vm.activityStore.ensure_period_category_history).not.toHaveBeenCalled();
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

test('a disposed Activity view never restarts category queries', async () => {
  const vm = context({ priorityDisposed: true });
  await load.call(vm);
  expect(vm.activityStore.ensure_period_category_history).not.toHaveBeenCalled();
});
