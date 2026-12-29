import { createLocalVue, shallowMount } from '@vue/test-utils';
import BootstrapVue from 'bootstrap-vue';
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
  const localVue = createLocalVue();
  localVue.use(BootstrapVue);
  localVue.filter('friendlyduration', value => value);
  localVue.filter('friendlyperiod', value => value.start);
  // The real watchers stay on; only the network-touching methods are stubbed.
  wrapper = shallowMount(
    {
      ...Activity,
      mounted: [],
      methods: { ...Activity.methods, refresh: jest.fn(), loadEarliestDate: jest.fn() },
    },
    {
      localVue,
      propsData: { host, periodLength: 'day', date: '2026-12-03' },
      stubs: ['router-view', 'aw-devonly', 'aw-periodusage', 'icon'],
      mocks: {
        $route: { params: {}, query: {}, meta: { subview: 'view' } },
        $router: { push: jest.fn() },
      },
      computed: {
        isMultidevice: () => false,
        views: () => [],
        buckets: () => [],
        hosts: () => [],
        periodusage: () => [],
        timeperiod: () => TIMEPERIOD,
      },
    }
  );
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
  if (wrapper) wrapper.destroy();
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

test('says how much of the active time has window activity', async () => {
  const vm = mountActivity('busy');
  finishLoad(vm, 'busy', 42 * 60);
  vm.activityStore.window.not_afk_duration = 8 * 3600 + 43 * 60;
  vm.activityStore.window.not_afk_window_duration = 42 * 60;
  await vm.$nextTick();
  expect(vm.activityDiagnosticMessage).toContain('active for 8h 43m 0s');
  expect(vm.activityDiagnosticMessage).toContain('only 42m 0s of that time');
});

test('tells the notice host which period is shown, only while the view is open', async () => {
  mountActivity('busy');
  const notices = useNoticesStore();
  expect(notices.activityPeriod).toEqual({ periodLength: 'day', timeperiod: TIMEPERIOD });
  await wrapper.setProps({ periodLength: 'week' });
  expect(notices.activityPeriod.periodLength).toBe('week');

  wrapper.destroy();
  wrapper = undefined;
  expect(notices.activityPeriod).toBeNull();
});
