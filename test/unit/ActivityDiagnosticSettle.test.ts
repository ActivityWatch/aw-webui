import { shallowMount } from '@vue/test-utils';
import { createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from '~/plugins/bootstrap';
import { createPinia, setActivePinia } from 'pinia';
import ActivityComponent from '~/views/activity/Activity.vue';
import { useBucketsStore } from '~/stores/buckets';
import { useNoticesStore } from '~/stores/notices';

const Activity: any = ActivityComponent;
let wrapper;

const TIMEPERIOD = { start: '2026-12-03T00:00:00+00:00', length: [1, 'day'] };

function bucketsFor(host: string) {
  return [
    { id: `aw-watcher-window_${host}`, type: 'currentwindow', hostname: host },
    { id: `aw-watcher-afk_${host}`, type: 'afkstatus', hostname: host },
  ];
}

function mountActivity(host: string) {
  // The real watchers stay on; only the network-touching methods are stubbed.
  wrapper = shallowMount(
    {
      ...Activity,
      mounted: [],
      methods: { ...Activity.methods, refresh: jest.fn(), loadEarliestDate: jest.fn() },
      computed: {
        ...Activity.computed,
        isMultidevice: () => false,
        views: () => [],
        buckets: () => [],
        hosts: () => [],
        periodusage: () => [],
        timeperiod: () => TIMEPERIOD,
      },
    },
    {
      props: { host, periodLength: 'day', date: '2026-12-03' },
      global: {
        plugins: [createBootstrap(), bootstrapComponents],
        mocks: {
          $route: { params: {}, query: {}, meta: { subview: 'view' } },
          $router: { push: jest.fn() },
          friendlyduration: value => value,
          friendlyperiod: value => value.start,
        },
        stubs: { 'router-view': true, 'aw-devonly': true, 'aw-periodusage': true, icon: true },
      },
    }
  );
  // Unmounting resets the store, which would abort the API client's requests.
  jest.spyOn(wrapper.vm.activityStore, 'reset').mockResolvedValue(undefined);
  return wrapper.vm;
}

// The store as the Activity page's refresh() leaves it.
function finishLoad(vm, host: string, rawDuration: number) {
  const store = vm.activityStore;
  vm.refreshing = false;
  store.query_options = { host, timeperiod: TIMEPERIOD };
  store.loaded = true;
  store.window.top_apps = [];
  store.window.raw_duration = rawDuration;
}

function startLoad(vm, host: string) {
  const store = vm.activityStore;
  vm.refreshing = true;
  store.query_options = { host, timeperiod: TIMEPERIOD };
  store.window.top_apps = null;
}

beforeEach(() => {
  setActivePinia(createPinia());
  useBucketsStore().buckets = [...bucketsFor('empty'), ...bucketsFor('busy')] as any;
});

afterEach(() => {
  if (wrapper) wrapper.unmount();
  wrapper = undefined;
});

test('keeps the notice on screen while the same device refreshes', async () => {
  const vm = mountActivity('empty');
  finishLoad(vm, 'empty', 0);
  await vm.$nextTick();
  expect(vm.activityDiagnostic).toEqual({ kind: 'no-window-events', host: 'empty' });

  startLoad(vm, 'empty');
  await vm.$nextTick();
  expect(vm.activityDiagnostic).toEqual({ kind: 'no-window-events', host: 'empty' });
});

test('drops the notice when the refresh fails', async () => {
  const vm = mountActivity('empty');
  finishLoad(vm, 'empty', 0);
  await vm.$nextTick();
  startLoad(vm, 'empty');
  await vm.$nextTick();

  // refresh() ends without a result: top_apps stays null.
  vm.refreshing = false;
  await vm.$nextTick();
  expect(vm.activityDiagnostic).toBeNull();
});

test("does not carry the previous device's notice to the device just selected", async () => {
  const vm = mountActivity('empty');
  finishLoad(vm, 'empty', 0);
  await vm.$nextTick();
  expect(vm.activityDiagnostic).toEqual({ kind: 'no-window-events', host: 'empty' });

  // The host watchers run before refresh() starts the new load, so the store
  // still holds the empty device's result for one flush.
  await wrapper.setProps({ host: 'busy' });
  startLoad(vm, 'busy');
  await vm.$nextTick();
  expect(vm.activityDiagnostic).toBeNull();

  finishLoad(vm, 'busy', 3600);
  await vm.$nextTick();
  expect(vm.activityDiagnostic).toBeNull();
});

test('tells the notice host which period is shown, only while the view is open', async () => {
  mountActivity('busy');
  const notices = useNoticesStore();
  expect(notices.activityPeriod).toEqual({ periodLength: 'day', timeperiod: TIMEPERIOD });
  await wrapper.setProps({ periodLength: 'week' });
  expect(notices.activityPeriod.periodLength).toBe('week');

  wrapper.unmount();
  wrapper = undefined;
  expect(notices.activityPeriod).toBeNull();
});
