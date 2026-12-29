import { shallowMount } from '@vue/test-utils';
import { createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from '~/plugins/bootstrap';
import { createPinia, setActivePinia } from 'pinia';
import ActivityComponent from '~/views/activity/Activity.vue';
import { useSettingsStore } from '~/stores/settings';

const Activity: any = ActivityComponent;
let wrapper;

function mountActivity(date = '2026-12-03') {
  wrapper = shallowMount(
    {
      ...Activity,
      mounted: () => undefined,
      watch: {},
      computed: {
        ...Activity.computed,
        activityDiagnostic: () => null,
        isMultidevice: () => false,
        views: () => [],
        buckets: () => [],
        hosts: () => [],
        periodusage: () => [],
      },
    },
    {
      props: { host: 'test', periodLength: 'day', date },
      global: {
        renderStubDefaultSlot: true,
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
  jest.spyOn(wrapper.vm.activityStore, 'reset').mockResolvedValue(undefined);
  return wrapper.vm;
}

// Fake timers stall setTimeout. A real macrotask runs only after every pending
// microtask (watcher queue, the awaits in refresh()), however deep the chain.
function flushPromises() {
  return new Promise(resolve => jest.requireActual('timers').setImmediate(resolve));
}

function nextButton() {
  return wrapper.findComponent('b-button-stub[title="Next day"]');
}

beforeEach(() => {
  setActivePinia(createPinia());
  useSettingsStore().startOfDay = '00:00';
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 3, 23, 59, 30));
});

afterEach(() => {
  if (wrapper) wrapper.unmount();
  wrapper = undefined;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('enables Next after midnight without a reload, keeping the selected day', async () => {
  const vm = mountActivity();
  expect(vm.todayDate).toBe('2026-12-03');
  expect(vm.nextDisabled).toBe(true);
  expect(nextButton().props('disabled')).toBe(true);

  jest.advanceTimersByTime(60000);
  await vm.$nextTick();

  expect(vm.todayDate).toBe('2026-12-04');
  expect(vm._date).toBe('2026-12-03');
  expect(vm.nextDisabled).toBe(false);
  expect(nextButton().props('disabled')).toBe(false);
  expect(wrapper.findComponent({ name: 'input-date' }).props('max')).toBe('2026-12-04');
  await wrapper.setProps({ date: '2026-12-04' });
  expect(vm.nextDisabled).toBe(true);
});

test('uses the configured start of day rather than midnight', async () => {
  useSettingsStore().startOfDay = '04:00';
  jest.setSystemTime(new Date(2026, 11, 4, 3, 59, 30));
  const vm = mountActivity();
  expect(vm.todayDate).toBe('2026-12-03');
  expect(vm.nextDisabled).toBe(true);
  jest.advanceTimersByTime(60000);
  await vm.$nextTick();
  expect(vm.todayDate).toBe('2026-12-04');
  expect(vm.nextDisabled).toBe(false);
});

test.each(['focus', 'visibilitychange', 'refresh'])(
  '%s rechecks the day after a sleeping tab without waiting for a timer',
  async action => {
    const vm = mountActivity();
    expect(vm.nextDisabled).toBe(true);
    // Jump the wall clock without delivering timer callbacks, like a suspended tab.
    jest.setSystemTime(new Date(2026, 11, 4, 8));
    if (action === 'refresh') {
      jest.spyOn(vm.activityStore, 'ensure_loaded').mockResolvedValue(undefined);
      jest.spyOn(vm.activityStore, 'ensure_category_history').mockResolvedValue(undefined);
      await vm.refresh(true);
    } else {
      const target = action === 'focus' ? window : document;
      target.dispatchEvent(new Event(action));
    }
    await vm.$nextTick();
    expect(vm.todayDate).toBe('2026-12-04');
    expect(vm.nextDisabled).toBe(false);
  }
);

test('the implicit Today selection advances with the reporting day', async () => {
  const vm = mountActivity('');
  expect(vm._date).toBe('2026-12-03');
  expect(vm.timeperiod.start).toContain('2026-12-03');
  jest.advanceTimersByTime(60000);
  await vm.$nextTick();
  expect(vm._date).toBe('2026-12-04');
  expect(vm.timeperiod.start).toContain('2026-12-04');
  expect(vm.nextDisabled).toBe(true);
});

test('All time extends to the new day', async () => {
  const vm = mountActivity();
  await wrapper.setProps({ periodLength: 'all' });
  await wrapper.setData({ earliestDate: '2026-12-01' });
  expect(vm.allTimeRange).toEqual({ start: '2026-12-01', end: '2026-12-03' });
  jest.advanceTimersByTime(60000);
  await vm.$nextTick();
  expect(vm.allTimeRange).toEqual({ start: '2026-12-01', end: '2026-12-04' });
});

test('clock ticks within one reporting day do not invalidate the query period', async () => {
  jest.setSystemTime(new Date(2026, 11, 3, 12));
  const vm = mountActivity('');
  const period = vm.timeperiod;
  const changed = jest.fn();
  vm.$watch('timeperiod', changed);
  jest.advanceTimersByTime(5 * 60000);
  await vm.$nextTick();
  expect(vm.timeperiod).toBe(period);
  expect(changed).not.toHaveBeenCalled();
});

test.each(['day', 'week', 'month', 'year', 'last7d', 'last30d'])(
  'an explicit historical %s report is not reloaded at the reporting-day boundary',
  async periodLength => {
    const vm = mountActivity('2026-11-15');
    await wrapper.setProps({ periodLength });
    const period = vm.timeperiod;
    const refresh = jest.spyOn(vm, 'refresh').mockResolvedValue(undefined);
    // Keep the production watcher: a new period object would restart the load.
    vm.$watch('timeperiod', Activity.watch.timeperiod);

    jest.advanceTimersByTime(60000);
    await vm.$nextTick();

    expect(vm.todayDate).toBe('2026-12-04');
    expect(vm.timeperiod).toBe(period);
    expect(refresh).not.toHaveBeenCalled();
  }
);

test('stops the clock and removes resume listeners when leaving Activity', () => {
  const vm = mountActivity();
  const now = vm.navigationNow;
  wrapper.unmount();
  wrapper = undefined;
  jest.advanceTimersByTime(60000);
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  expect(vm.navigationNow).toBe(now);
  expect(jest.getTimerCount()).toBe(0);
});

test('a start-of-day change is not mistaken for a day change by the next tick', async () => {
  useSettingsStore().startOfDay = '04:00';
  jest.setSystemTime(new Date(2026, 11, 4, 2, 0, 30));
  const vm = mountActivity('');
  expect(vm.todayDate).toBe('2026-12-03');
  // Settings finishing to load with another offset moves the reporting day once.
  useSettingsStore().startOfDay = '00:00';
  expect(vm.todayDate).toBe('2026-12-04');
  const period = vm.timeperiod;
  const changed = jest.fn();
  vm.$watch('timeperiod', changed);
  jest.advanceTimersByTime(60000);
  await vm.$nextTick();
  expect(vm.timeperiod).toBe(period);
  expect(changed).not.toHaveBeenCalled();
});

test('a refresh that crosses the day boundary leaves the load to the timeperiod watcher', async () => {
  const vm = mountActivity('');
  const load = jest.spyOn(vm.activityStore, 'ensure_loaded').mockResolvedValue(undefined);
  jest.spyOn(vm.activityStore, 'ensure_category_history').mockResolvedValue(undefined);
  // Sleeping tab: the wall clock moved on but no tick has run yet.
  jest.setSystemTime(new Date(2026, 11, 4, 8));
  await vm.refresh(true);
  expect(load).not.toHaveBeenCalled();
  expect(vm.timeperiod.start).toContain('2026-12-04');
  // The watcher's follow-up refresh does the single load and inherits the force flag.
  await vm.refresh();
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0][0]).toMatchObject({ force: true });
  await vm.refresh();
  expect(load.mock.calls[1][0]).toMatchObject({ force: undefined });
});

test('a refresh whose period does not depend on the day still loads across the boundary', async () => {
  const vm = mountActivity('2026-11-15');
  const load = jest.spyOn(vm.activityStore, 'ensure_loaded').mockResolvedValue(undefined);
  jest.spyOn(vm.activityStore, 'ensure_category_history').mockResolvedValue(undefined);
  jest.setSystemTime(new Date(2026, 11, 4, 8));
  await vm.refresh(true);
  expect(load).toHaveBeenCalledTimes(1);
});

describe.each([
  ['00:00', new Date(2026, 11, 3, 23, 59, 30), new Date(2026, 11, 4, 0, 0, 10)],
  ['04:00', new Date(2026, 11, 4, 3, 59, 30), new Date(2026, 11, 4, 4, 0, 10)],
])('All time across an undelivered rollover (start of day %s)', (offset, before, after) => {
  test.each(['entering All time', 'the earliest-date lookup finishing'])(
    'loads once after %s and the following tick',
    async trigger => {
      useSettingsStore().startOfDay = offset;
      jest.setSystemTime(before);
      const vm = mountActivity('');
      if (trigger === 'entering All time') await wrapper.setData({ earliestDate: '2026-12-01' });
      else await wrapper.setProps({ periodLength: 'all' });
      const load = jest.spyOn(vm.activityStore, 'ensure_loaded').mockResolvedValue(undefined);
      jest.spyOn(vm.activityStore, 'ensure_category_history').mockResolvedValue(undefined);
      // Keep the production watcher: a new period object would restart the load.
      vm.$watch('timeperiod', Activity.watch.timeperiod);
      expect(vm.todayDate).toBe('2026-12-03');

      // Sleeping tab: the wall clock passes the boundary, no tick has run yet.
      jest.setSystemTime(after);
      if (trigger === 'entering All time') await wrapper.setProps({ periodLength: 'all' });
      else await wrapper.setData({ earliestDate: '2026-12-01' });
      await flushPromises();
      jest.advanceTimersByTime(60000);
      await flushPromises();

      expect(vm.todayDate).toBe('2026-12-04');
      expect(load).toHaveBeenCalledTimes(1);
      // The one load already covers the new reporting day.
      const { timeperiod } = load.mock.calls[0][0] as any;
      expect(timeperiod.start).toContain(`2026-12-01T${offset}`);
      expect(timeperiod.length).toEqual([4, 'days']);
    }
  );
});
