import ActivityComponent from '~/views/activity/Activity.vue';

jest.mock('~/util/awclient', () => ({ getClient: () => ({ abort: jest.fn() }) }));

const Activity: any = ActivityComponent;

// A refresh aborts the shared client, which would cancel the hidden-categories
// save's settings request, so refresh() must wait until the save settles.
function vmFor() {
  const vm: any = {
    syncDayClock: () => false,
    settingsStore: {
      startOfDay: '00:00',
      activityHiddenCategories: [],
      update: jest.fn(),
      $patch: jest.fn(),
    },
    priorityDisposed: false,
    prioritySaving: false,
    priorityRefreshPending: false,
    priorityRefreshForce: false,
    viewSavePending: false,
    deferredHostAbort: false,
    hiddenCategorySaves: 0,
    hiddenCategoriesConfirmed: [],
    periodLength: 'day',
    timeperiod: null,
  };
  vm.settingsStore.$patch.mockImplementation(patch => Object.assign(vm.settingsStore, patch));
  vm.flushDeferredRefresh = Activity.methods.flushDeferredRefresh.bind(vm);
  vm.refresh = jest.fn(Activity.methods.refresh.bind(vm));
  return vm;
}

describe('Activity hidden categories save', () => {
  test('a refresh during the save is deferred until the save settles', async () => {
    const vm = vmFor();
    let settle!: () => void;
    vm.settingsStore.update.mockImplementation(async patch => {
      Object.assign(vm.settingsStore, patch);
      await new Promise<void>(resolve => (settle = resolve));
    });
    const saving = Activity.methods.saveHiddenCategories.call(vm, [['Uncategorized']]);
    // The exclude_categories watcher fires while the save is in flight.
    await vm.refresh();
    expect(vm.priorityRefreshPending).toBe(true);
    expect(vm.refresh).toHaveBeenCalledTimes(1);
    settle();
    await saving;
    expect(vm.hiddenCategorySaves).toBe(0);
    expect(vm.refresh).toHaveBeenCalledTimes(2);
    expect(vm.priorityRefreshPending).toBe(false);
  });

  test('a failed save restores the previous choice', async () => {
    const vm = vmFor();
    vm.settingsStore.activityHiddenCategories = [['Work']];
    vm.settingsStore.update.mockImplementation(async patch => {
      Object.assign(vm.settingsStore, patch);
      throw new Error('canceled');
    });
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await Activity.methods.saveHiddenCategories.call(vm, [['Work'], ['Uncategorized']]);
      expect(vm.settingsStore.activityHiddenCategories).toEqual([['Work']]);
      // The POST may have landed before the reload was aborted, so the next
      // load must re-read the server rather than trust the rollback.
      expect(vm.settingsStore._loaded).toBe(false);
      expect(vm.hiddenCategorySaves).toBe(0);
    } finally {
      log.mockRestore();
    }
  });

  test('two failed overlapping saves restore the last saved choice', async () => {
    const vm = vmFor();
    const rejectSave: Array<() => void> = [];
    vm.settingsStore.update.mockImplementation(async patch => {
      Object.assign(vm.settingsStore, patch);
      await new Promise<void>((_resolve, reject) => rejectSave.push(() => reject(new Error('x'))));
    });
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const first = Activity.methods.saveHiddenCategories.call(vm, [['Work']]);
      const second = Activity.methods.saveHiddenCategories.call(vm, [['Work'], ['Games']]);
      await Promise.resolve();
      rejectSave[0]();
      await first;
      rejectSave[1]();
      await second;
      expect(vm.settingsStore.activityHiddenCategories).toEqual([]);
    } finally {
      log.mockRestore();
    }
  });
});
