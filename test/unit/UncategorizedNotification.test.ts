import { createLocalVue, shallowMount } from '@vue/test-utils';
import { createPinia, PiniaVuePlugin, setActivePinia } from 'pinia';
import moment from 'moment';
import UncategorizedNotification from '~/components/UncategorizedNotification.vue';
import { useActivityStore } from '~/stores/activity';
import { useNoticesStore } from '~/stores/notices';
import { useSettingsStore } from '~/stores/settings';

const localVue = createLocalVue();
localVue.use(PiniaVuePlugin);

function mount(propsData) {
  const pinia = createPinia();
  setActivePinia(pinia);
  return shallowMount(UncategorizedNotification, {
    localVue,
    pinia,
    propsData,
    mocks: { $t: (key: string) => key, $route: { query: {}, params: { host: 'laptop' } } },
    stubs: { 'router-link': true },
  } as any);
}

describe('UncategorizedNotification period wording', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test('flips from today to the selected day when the day ends while open', () => {
    jest.useFakeTimers();
    const start = moment('2026-12-01T00:00:00');
    jest.setSystemTime(start.clone().add(23, 'hours').add(59, 'minutes').toDate());
    const wrapper = mount({
      periodLength: 'day',
      timeperiod: { start: start.format(), length: [1, 'day'] },
    });
    const vm: any = wrapper.vm;
    expect(vm.periodText).toBe('uncategorized.periodToday');

    jest.advanceTimersByTime(2 * 60 * 1000);
    expect(vm.periodText).toBe('uncategorized.periodSelectedDay');
    wrapper.destroy();
  });

  test('links to the builder with the device and days it is about', () => {
    jest.useFakeTimers();
    jest.setSystemTime(moment('2026-12-24T12:00:00').toDate());
    const link = (start, periodLength) => {
      const wrapper = mount({
        periodLength: 'week',
        timeperiod: { start: moment(start).format(), length: periodLength },
      });
      const query = (wrapper.vm as any).builderQuery;
      wrapper.destroy();
      return query;
    };
    const base = { builder: 'open', host: 'laptop' };
    // A past week (with 04:00 startOfDay, touching Dec 14 morning), a past week
    // ending at midnight, a week that isn't over, and a year (cut to its last month)
    expect(link('2026-12-07T04:00:00', [1, 'week'])).toEqual({
      ...base,
      start: '2026-12-07',
      stop: '2026-12-15',
    });
    expect(link('2026-12-07T00:00:00', [1, 'week'])).toEqual({
      ...base,
      start: '2026-12-07',
      stop: '2026-12-14',
    });
    expect(link('2026-12-21T04:00:00', [1, 'week'])).toEqual({
      ...base,
      start: '2026-12-21',
      stop: '2026-12-25',
    });
    expect(link('2026-01-01T04:00:00', [1, 'year'])).toEqual({
      ...base,
      start: '2026-11-24',
      stop: '2026-12-25',
    });
  });

  test.each([
    ['10:00', '2026-12-07T12:00:00', '2026-12-08'],
    ['10:00', '2026-12-09T12:00:00', '2026-12-10'],
    ['10:00', '2026-12-08T00:00:00', '2026-12-08'],
  ])('includes the last day of an exact interval (%s to %s)', (from, to, stop) => {
    jest.useFakeTimers();
    jest.setSystemTime(moment('2026-12-24T12:00:00').toDate());
    const start = moment(`2026-12-07T${from}:00`);
    const wrapper = mount({
      periodLength: 'interval',
      timeperiod: { start: start.format(), length: [moment(to).diff(start), 'milliseconds'] },
    });
    expect((wrapper.vm as any).builderQuery).toMatchObject({ start: '2026-12-07', stop });
    wrapper.destroy();
  });

  test('moves the builder link on at midnight while the week is still open', () => {
    jest.useFakeTimers();
    jest.setSystemTime(moment('2026-12-22T23:59:00').toDate());
    const wrapper = mount({
      periodLength: 'week',
      timeperiod: { start: moment('2026-12-21T00:00:00').format(), length: [1, 'week'] },
    });
    const vm: any = wrapper.vm;
    expect(vm.builderQuery.stop).toBe('2026-12-23');

    jest.advanceTimersByTime(2 * 60 * 1000);
    expect(vm.builderQuery.stop).toBe('2026-12-24');
    wrapper.destroy();
  });

  test('flips from the selected day to today when a future day arrives while open', () => {
    jest.useFakeTimers();
    const start = moment('2026-12-01T00:00:00');
    jest.setSystemTime(start.clone().subtract(1, 'minute').toDate());
    const wrapper = mount({
      periodLength: 'day',
      timeperiod: { start: start.format(), length: [1, 'day'] },
    });
    const vm: any = wrapper.vm;
    expect(vm.periodText).toBe('uncategorized.periodSelectedDay');

    jest.advanceTimersByTime(2 * 60 * 1000);
    expect(vm.periodText).toBe('uncategorized.periodToday');
    wrapper.destroy();
  });

  test('re-syncs the clock on focus after the machine slept through the boundary', () => {
    jest.useFakeTimers();
    const start = moment('2026-12-01T00:00:00');
    jest.setSystemTime(start.clone().add(22, 'hours').toDate());
    const wrapper = mount({
      periodLength: 'day',
      timeperiod: { start: start.format(), length: [1, 'day'] },
    });
    const vm: any = wrapper.vm;
    expect(vm.periodText).toBe('uncategorized.periodToday');

    // Suspend: the wall clock moves past midnight but the monotonic timer that
    // was armed for the boundary never fires.
    jest.setSystemTime(start.clone().add(1, 'day').add(9, 'hours').toDate());
    expect(vm.periodText).toBe('uncategorized.periodToday');

    window.dispatchEvent(new Event('focus'));
    expect(vm.periodText).toBe('uncategorized.periodSelectedDay');
    wrapper.destroy();
  });

  test('a year-long current period does not fire its clock immediately', () => {
    jest.useFakeTimers();
    jest.setSystemTime(moment('2026-02-01T12:00:00').toDate());
    const wrapper = mount({
      periodLength: 'year',
      timeperiod: { start: moment('2026-01-01T00:00:00').format(), length: [1, 'year'] },
    });
    const vm: any = wrapper.vm;
    jest.advanceTimersByTime(1000);
    expect(vm.periodText).toBe('uncategorized.periodThisYear');
    wrapper.destroy();
  });
});

describe('UncategorizedNotification during a refresh', () => {
  const day = (date: string) => ({ start: `${date}T04:00:00+01:00`, length: [1, 'day'] });
  const categories = (uncategorized: number, work: number) =>
    [
      { duration: uncategorized, data: { $category: ['Uncategorized'] } },
      { duration: work, data: { $category: ['Work'] } },
    ] as any;

  test('stays while the same day loads again, then shows the new numbers', async () => {
    const wrapper = mount({ periodLength: 'day', timeperiod: day('2026-12-01') });
    const vm: any = wrapper.vm;
    const store = useActivityStore();
    expect(vm.isVisible).toBe(false);

    store.category.top = categories(6000, 4000);
    await vm.$nextTick();
    expect(vm.isVisible).toBe(true);

    store.category.top = null; // what a refresh does first
    await vm.$nextTick();
    expect(vm.isVisible).toBe(true);
    expect(vm.ratio).toBeCloseTo(0.6);

    store.category.top = categories(1000, 9000);
    await vm.$nextTick();
    expect(vm.isVisible).toBe(false);
    wrapper.destroy();
  });

  test('does not carry the numbers over to another day', async () => {
    const wrapper = mount({ periodLength: 'day', timeperiod: day('2026-12-01') });
    const vm: any = wrapper.vm;
    const store = useActivityStore();
    store.category.top = categories(6000, 4000);
    await vm.$nextTick();

    await wrapper.setProps({ timeperiod: day('2026-12-02') });
    store.category.top = null;
    await vm.$nextTick();
    expect(vm.isVisible).toBe(false);
    wrapper.destroy();
  });
});

describe('UncategorizedNotification in the notice host', () => {
  const timeperiod = { start: '2026-12-01T04:00:00+01:00', length: [1, 'day'] };
  const categories = (uncategorized: number) =>
    [
      { duration: uncategorized, data: { $category: ['Uncategorized'] } },
      { duration: 4000, data: { $category: ['Work'] } },
    ] as any;

  test('waits behind the bell, and leaves with the Activity view', async () => {
    const wrapper = mount({ periodLength: 'day', timeperiod });
    const notices = useNoticesStore();
    expect(notices.ids).toEqual([]);

    useActivityStore().category.top = categories(6000);
    await wrapper.vm.$nextTick();
    expect(notices.ids).toEqual(['uncategorized']);
    expect(notices.hasUnseen).toBe(true);
    expect(notices.isOpen).toBe(false);

    wrapper.destroy();
    expect(notices.ids).toEqual([]);
    expect(notices.hasUnseen).toBe(false);
  });

  test('is withdrawn when the hint is turned off in the settings', async () => {
    const wrapper = mount({ periodLength: 'day', timeperiod });
    const notices = useNoticesStore();
    useActivityStore().category.top = categories(6000);
    await wrapper.vm.$nextTick();
    expect(notices.ids).toEqual(['uncategorized']);

    useSettingsStore().$patch({ uncategorizedNotificationData: { isEnabled: false } });
    await wrapper.vm.$nextTick();
    expect(notices.ids).toEqual([]);
    wrapper.destroy();
  });
});
