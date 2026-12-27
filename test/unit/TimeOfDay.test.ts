import Vue from 'vue';
import moment from 'moment';
import VueRouter from 'vue-router';
import { createLocalVue, mount } from '@vue/test-utils';
import { createTestingPinia } from '@pinia/testing';
import TimeOfDayComponent from '~/views/TimeOfDay.vue';
import { useBucketsStore } from '~/stores/buckets';
import { useSettingsStore } from '~/stores/settings';
import { getClient as getClientImpl } from '~/util/awclient';

jest.mock('~/util/awclient', () => ({ getClient: jest.fn() }));

const TimeOfDay: any = TimeOfDayComponent;
const getClient = getClientImpl as jest.Mock;
const localVue = createLocalVue();
localVue.use(VueRouter);

const flush = async () => {
  for (let i = 0; i < 100; i++) await Promise.resolve();
  await Vue.nextTick();
};

const bucket = (host: string, type: string) => ({
  id: `aw-watcher-${type}_${host}`,
  type: type === 'window' ? 'currentwindow' : 'afkstatus',
  hostname: host,
  device_id: host,
  last_updated: new Date('2026-12-14T10:00:00Z'),
  data: {},
});

const today = moment().hour() < 4 ? moment().subtract(1, 'day') : moment();
const day = today.format('YYYY-MM-DD');

// Unmounted after each test: a mounted view listens to the window.
let mounted: any = null;

async function mountView(
  hosts: string[],
  query: jest.Mock,
  path = '/time-of-day',
  more: any[] = []
) {
  getClient.mockReturnValue({ query });
  const router = new VueRouter({ routes: [{ path: '/time-of-day' }, { path: '*' }] });
  await router.push(path).catch(() => undefined);
  const pinia = createTestingPinia();
  useBucketsStore(pinia).buckets = [
    ...hosts.flatMap(h => [bucket(h, 'window'), bucket(h, 'afk')]),
    ...more,
  ];
  useSettingsStore(pinia).startOfDay = '04:00';
  const wrapper: any = (mounted = mount(TimeOfDay, {
    localVue,
    router,
    pinia,
    mocks: { $t: (key: string) => key },
    stubs: {
      'b-button-group': { template: '<div><slot /></div>' },
      'b-button': { template: '<button @click="$emit(\'click\')"><slot /></button>' },
      'b-form-select': true,
      'b-spinner': true,
      'b-alert': { template: '<div class="alert"><slot /></div>' },
      icon: true,
    },
  }));
  await flush();
  return { wrapper, router, pinia };
}

const answer = (period: string, events: unknown[]) =>
  Promise.resolve([period.startsWith(day) ? events : []]);

const editor = {
  timestamp: moment(`${day}T10:00`).toISOString(),
  duration: 600,
  data: { app: 'Editor' },
};

describe('Time of day view', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
  afterEach(() => {
    mounted.destroy();
    jest.restoreAllMocks();
  });

  test('shows one row a day, with the apps of a slot and a link to the day', async () => {
    const query = jest.fn(([period]) => answer(period, [editor]));
    const { wrapper } = await mountView(['laptop'], query);

    expect(wrapper.findAll('section')).toHaveLength(1);
    expect(wrapper.findAll('tbody tr')).toHaveLength(7);
    const titles = wrapper.findAll('.slot[title]');
    expect(titles).toHaveLength(1);
    expect(titles.at(0).attributes('title')).toMatch(/10:00–10:15: 10.*\nEditor: 10/);
    const last = wrapper.findAll('tbody tr').at(6);
    expect(last.find('a').attributes('href')).toBe(`#/activity/laptop/day/${day}/view/`);
  });

  test('puts a grid for all devices first and does not count shared time twice', async () => {
    const query = jest.fn(([period]) => answer(period, [editor]));
    const { wrapper } = await mountView(['laptop', 'desktop'], query);

    const totals = wrapper.findAll('tfoot .total').wrappers.map(w => w.text());
    expect(wrapper.find('h5').text()).toBe('activity.allDevices');
    expect(totals).toHaveLength(3);
    expect(new Set(totals).size).toBe(1);
  });

  test('the period in the URL decides which days are loaded', async () => {
    const query = jest.fn(([period]) => answer(period, []));
    const { wrapper, router } = await mountView(
      ['laptop'],
      query,
      '/time-of-day?days=7&end=2026-03-10'
    );
    expect(query.mock.calls.map(([[period]]) => period.slice(0, 10))).toEqual([
      '2026-03-10',
      '2026-03-09',
      '2026-03-08',
      '2026-03-07',
      '2026-03-06',
      '2026-03-05',
      '2026-03-04',
    ]);

    wrapper.vm.move(-1);
    await flush();
    expect(router.currentRoute.query).toEqual({ days: '7', end: '2026-03-03' });
    expect(query).toHaveBeenCalledTimes(14);
  });

  test('a new start of the day reloads the days, since it decides what belongs to one', async () => {
    const query = jest.fn(([period]) => answer(period, []));
    const { pinia } = await mountView(['laptop'], query, '/time-of-day?days=7&end=2026-03-10');
    expect(query.mock.calls[0][0][0]).toContain('2026-03-10T04:00');

    query.mockClear();
    useSettingsStore(pinia).startOfDay = '06:00';
    await flush();

    expect(query).toHaveBeenCalledTimes(7);
    expect(query.mock.calls[0][0][0]).toContain('2026-03-10T06:00');
  });

  test('a tab left open overnight moves on to the new day, and loads it once', async () => {
    const query = jest.fn(([period]) => answer(period, []));
    const { wrapper } = await mountView(['laptop'], query);
    const lastRow = () => wrapper.findAll('tbody tr').at(6).find('a').attributes('href');
    expect(lastRow()).toContain(`/day/${day}/`);

    // The same day: nothing to load.
    query.mockClear();
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(query).not.toHaveBeenCalled();

    const tomorrow = moment(day).add(1, 'day');
    jest.spyOn(Date, 'now').mockReturnValue(tomorrow.clone().hour(9).valueOf());
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(lastRow()).toContain(`/day/${tomorrow.format('YYYY-MM-DD')}/`);
    expect(query).toHaveBeenCalledTimes(7);
  });

  test('hour labels keep their minutes when the day starts off the hour', async () => {
    const query = jest.fn(([period]) => answer(period, []));
    const { wrapper, pinia } = await mountView(
      ['laptop'],
      query,
      '/time-of-day?days=7&end=2026-03-10'
    );
    useSettingsStore(pinia).startOfDay = '04:30:00';
    await flush();

    expect(wrapper.vm.hours[0]).toBe('04:30');
    expect(wrapper.vm.hours[1]).toBe('05:30');
  });

  test('a slow answer for the old period does not overwrite the new one', async () => {
    let finishOld;
    const old = { ...editor, timestamp: moment('2026-03-10T10:00').toISOString() };
    const query = jest.fn(([period]) =>
      period.startsWith('2026-03-10')
        ? new Promise(resolve => (finishOld = () => resolve([[old]])))
        : Promise.resolve([[]])
    );
    const { wrapper } = await mountView(['laptop'], query, '/time-of-day?days=7&end=2026-03-10');
    wrapper.vm.move(-1);
    await flush();
    finishOld();
    await flush();
    expect(Object.keys(wrapper.vm.activity)).toHaveLength(7);
    expect(Object.keys(wrapper.vm.activity)).not.toContain('2026-03-10');
    expect(wrapper.vm.loading).toBe(false);
  });

  test('the details of a slot open with the keyboard and with a tap', async () => {
    const later = { ...editor, timestamp: moment(`${day}T12:00`).toISOString() };
    const query = jest.fn(([period]) => answer(period, [editor, later]));
    const { wrapper } = await mountView(['laptop'], query);
    // Only the day with activity is a tab stop.
    expect(wrapper.findAll('.slots[tabindex]')).toHaveLength(1);
    const row = wrapper.find('.slots[tabindex]');
    const details = () => wrapper.find('.details').text();
    expect(details()).toBe('');

    // trigger('focus') calls focus(), which does nothing outside a document.
    row.element.dispatchEvent(new FocusEvent('focus'));
    await Vue.nextTick();
    expect(details()).toMatch(/10:00–10:15: 10.* · Editor: 10/);
    await row.trigger('keydown.right');
    expect(details()).toContain('12:00–12:15');
    expect(row.attributes('aria-valuetext')).toContain('12:00–12:15');
    await row.trigger('keydown.right'); // nothing later
    expect(details()).toContain('12:00–12:15');
    await row.trigger('keydown.left');
    expect(details()).toContain('10:00–10:15');

    await wrapper.findAll('.slot[title]').at(1).trigger('click');
    expect(details()).toContain('12:00–12:15');
    expect(wrapper.findAll('.slot.selected')).toHaveLength(1);
  });

  test('prefers a ScreenTime import over the Android watcher, like the Activity view', async () => {
    const query = jest.fn((_period: string[], _query: string[]) => Promise.resolve([[]]));
    await mountView([], query, '/time-of-day', [
      { ...bucket('phone', 'window'), id: 'aw-watcher-android-test_phone' },
      { ...bucket('phone', 'window'), id: 'aw-import-screentime_phone', type: 'app' },
    ]);
    expect(query.mock.calls[0][1].join()).toContain('aw-import-screentime_phone');
    expect(query.mock.calls[0][1].join()).not.toContain('aw-watcher-android');
  });

  test('says how to install a watcher when there are no window buckets', async () => {
    const query = jest.fn(([period]) => answer(period, []));
    const { wrapper } = await mountView([], query);
    expect(query).not.toHaveBeenCalled();
    expect(wrapper.find('.alert').text()).toContain('ui.trends.noHost');
    expect(wrapper.find('table.heatmap').exists()).toBe(false);
  });

  test('offers a retry when a query fails, and keeps the days it has', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([[editor]])
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue([[]]);
    const { wrapper } = await mountView(['laptop'], query);
    expect(wrapper.find('.alert').text()).toContain('timeline.loadError');
    expect(wrapper.findAll('.slot[title]')).toHaveLength(1);

    await wrapper.find('.alert button').trigger('click');
    await flush();
    expect(wrapper.find('.alert').exists()).toBe(false);
  });
});
