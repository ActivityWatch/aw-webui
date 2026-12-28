import { shallowMount } from '@vue/test-utils';
import moment from 'moment';
import TimelineView from '~/views/Timeline.vue';

const mockGetBucketsWithEvents = jest.fn();
const mockQuery = jest.fn();

jest.mock('~/util/awclient', () => ({
  getClient: () => ({ query: mockQuery }),
}));

jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => ({
    getBucketsWithEvents: mockGetBucketsWithEvents,
    bucketsAFK: () => [],
  }),
}));

jest.mock('~/stores/categories', () => ({
  useCategoryStore: () => ({
    classes: [],
    classes_for_query: [],
    allCategoriesSelect: [],
    load: jest.fn(),
  }),
}));

jest.mock('~/stores/settings', () => ({
  useSettingsStore: () => ({
    durationDefault: 3600,
    timelineGroupGranularity: 0,
    always_active_pattern: '',
    timelineShowCategorized: true,
  }),
}));

const event = (offset: number, duration: number, app = 'App') => ({
  timestamp: moment.utc('2026-10-18T09:00:00Z').add(offset, 'seconds').toISOString(),
  duration,
  data: { app, title: app },
});

const day = (date: string) => [moment.utc(date), moment.utc(date).add(1, 'day')];

async function flush() {
  for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 0));
}

function mountTimeline() {
  return shallowMount(TimelineView, {
    stubs: {
      'aw-timeline-event-list': true,
      'vis-timeline': true,
      'aw-devonly': true,
      'aw-calendar': true,
      'b-alert': true,
      'b-button': true,
      'b-button-group': true,
      'b-dropdown': true,
      'b-dropdown-divider': true,
      'b-dropdown-header': true,
      'b-dropdown-item-button': true,
      'b-form-checkbox': true,
      'b-popover': true,
      'input-timeinterval': true,
      icon: true,
    },
  });
}

describe('Timeline multi-select and duration range filters', () => {
  beforeEach(() => {
    mockGetBucketsWithEvents.mockReset();
    mockQuery.mockReset().mockResolvedValue([[]]);
  });

  test('multi-select hosts and clients apply immediately without resetting the timeline window', async () => {
    mockGetBucketsWithEvents.mockResolvedValue([
      { id: 'w-a', type: 'currentwindow', hostname: 'host-a', client: 'client-1', events: [] },
      { id: 'w-b', type: 'currentwindow', hostname: 'host-b', client: 'client-2', events: [] },
      { id: 'w-c', type: 'currentwindow', hostname: 'host-c', client: 'client-3', events: [] },
    ]);

    const wrapper = mountTimeline();
    const vm: any = wrapper.vm;
    wrapper.setData({ daterange: day('2026-10-18') });
    await flush();

    expect(vm.updateTimelineWindow).toBe(true);
    expect(vm.buckets.map(b => b.id)).toEqual(['w-a', 'w-b', 'w-c']);
    expect(vm.all_hosts_selected).toBe(true);
    expect(vm.all_clients_selected).toBe(true);

    // Uncheck host-c -> host-a and host-b stay selected immediately.
    const hostCheckboxes = wrapper.findAll('#timeline-filter-host input[type="checkbox"]');
    await hostCheckboxes.at(3).trigger('change');
    await flush();

    expect(vm.updateTimelineWindow).toBe(false);
    expect(vm.filter_hostnames).toEqual(['host-a', 'host-b']);
    expect(vm.buckets.map(b => b.id)).toEqual(['w-a', 'w-b']);
    expect(vm.filter_summary).toBe('2 hosts');

    // Uncheck client-1 -> only w-b matches both host-a|host-b and client-2|client-3.
    const clientCheckboxes = wrapper.findAll('#timeline-filter-client input[type="checkbox"]');
    await clientCheckboxes.at(1).trigger('change');
    await flush();

    expect(vm.filter_clients).toEqual(['client-2', 'client-3']);
    expect(vm.buckets.map(b => b.id)).toEqual(['w-b']);
    expect(vm.filter_summary).toBe('2 hosts, 2 clients');

    // Re-checking the remaining host restores All mode (null).
    await hostCheckboxes.at(3).trigger('change');
    await flush();
    expect(vm.filter_hostnames).toBeNull();
    expect(vm.all_hosts_selected).toBe(true);

    wrapper.destroy();
  });

  test('All checkbox toggles between all and empty selection, with clear empty-selection state', async () => {
    mockGetBucketsWithEvents.mockResolvedValue([
      {
        id: 'w-a',
        type: 'currentwindow',
        hostname: 'host-a',
        client: 'client-1',
        events: [event(0, 10)],
      },
      {
        id: 'w-b',
        type: 'currentwindow',
        hostname: 'host-b',
        client: 'client-2',
        events: [event(20, 10)],
      },
    ]);

    const wrapper = mountTimeline();
    const vm: any = wrapper.vm;
    wrapper.setData({ daterange: day('2026-10-18') });
    await flush();
    mockQuery.mockClear();

    const hostAll = wrapper.find('#timeline-filter-host input[type="checkbox"]');
    await hostAll.trigger('change');
    await flush();

    expect(vm.filter_hostnames).toEqual([]);
    expect(vm.buckets).toEqual([]);
    expect(vm.categorizedEvents).toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(vm.filter_summary).toBe('0 hosts');

    await hostAll.trigger('change');
    await flush();

    expect(vm.filter_hostnames).toBeNull();
    expect(vm.buckets).toHaveLength(2);
    expect(vm.filter_summary).toBe('none');

    wrapper.destroy();
  });

  test('preserves custom host and client selections across interval changes', async () => {
    mockGetBucketsWithEvents
      .mockResolvedValueOnce([
        { id: 'w-a', type: 'currentwindow', hostname: 'host-a', client: 'client-1', events: [] },
        { id: 'w-b', type: 'currentwindow', hostname: 'host-b', client: 'client-2', events: [] },
      ])
      .mockResolvedValueOnce([
        { id: 'w-b', type: 'currentwindow', hostname: 'host-b', client: 'client-2', events: [] },
      ])
      .mockResolvedValueOnce([
        { id: 'w-a', type: 'currentwindow', hostname: 'host-a', client: 'client-1', events: [] },
      ]);

    const wrapper = mountTimeline();
    const vm: any = wrapper.vm;
    wrapper.setData({ daterange: day('2026-10-18') });
    await flush();

    // Select only host-a and client-1.
    vm.toggleHost('host-b');
    vm.toggleClient('client-2');
    await flush();
    expect(vm.filter_hostnames).toEqual(['host-a']);
    expect(vm.filter_clients).toEqual(['client-1']);
    expect(vm.buckets.map(b => b.id)).toEqual(['w-a']);

    // Navigate to an interval where host-a / client-1 are absent.
    wrapper.setData({ daterange: day('2026-10-19') });
    await flush();
    expect(vm.filter_hostnames).toEqual(['host-a']);
    expect(vm.filter_clients).toEqual(['client-1']);
    expect(vm.buckets).toEqual([]);
    // The absent selection stays visible and checked so the user can see and uncheck it.
    expect(vm.displayed_hosts).toEqual(['host-b', 'host-a']);
    expect(vm.displayed_clients).toEqual(['client-2', 'client-1']);
    expect(vm.isHostSelected('host-a')).toBe(true);

    // Return to an interval containing host-a / client-1 -> selection restores automatically.
    wrapper.setData({ daterange: day('2026-10-20') });
    await flush();
    expect(vm.filter_hostnames).toEqual(['host-a']);
    expect(vm.filter_clients).toEqual(['client-1']);
    expect(vm.buckets.map(b => b.id)).toEqual(['w-a']);

    wrapper.destroy();
  });

  test('All mode includes new hosts after an empty interval while explicit empty stays empty', async () => {
    mockGetBucketsWithEvents
      .mockResolvedValueOnce([
        { id: 'w-a', type: 'currentwindow', hostname: 'host-a', client: 'client-1', events: [] },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'w-b', type: 'currentwindow', hostname: 'host-b', client: 'client-2', events: [] },
      ]);

    const wrapper = mountTimeline();
    const vm: any = wrapper.vm;
    wrapper.setData({ daterange: day('2026-10-18') });
    await flush();
    expect(vm.buckets.map(b => b.id)).toEqual(['w-a']);

    wrapper.setData({ daterange: day('2026-10-19') });
    await flush();
    expect(vm.buckets).toEqual([]);

    wrapper.setData({ daterange: day('2026-10-20') });
    await flush();
    expect(vm.filter_hostnames).toBeNull();
    expect(vm.buckets.map(b => b.id)).toEqual(['w-b']);

    // Now explicitly clear hosts -> navigating again keeps it empty.
    mockGetBucketsWithEvents.mockResolvedValueOnce([
      { id: 'w-c', type: 'currentwindow', hostname: 'host-c', client: 'client-3', events: [] },
    ]);
    vm.toggleAllHosts();
    await flush();
    expect(vm.filter_hostnames).toEqual([]);

    wrapper.setData({ daterange: day('2026-10-21') });
    await flush();
    expect(vm.filter_hostnames).toEqual([]);
    expect(vm.buckets).toEqual([]);

    wrapper.destroy();
  });

  test('filters raw and categorized events by minimum, maximum, and bounded duration ranges with units', async () => {
    const rawEvents = [event(0, 0), event(10, 5), event(30, 60), event(200, 180), event(500, 3600)];
    mockGetBucketsWithEvents.mockResolvedValue([
      {
        id: 'w-a',
        type: 'currentwindow',
        hostname: 'host-a',
        client: 'client-1',
        events: rawEvents,
      },
    ]);
    mockQuery.mockResolvedValue([
      [
        { ...event(0, 5), data: { $category: ['Work'] } },
        { ...event(100, 120), data: { $category: ['Work'] } },
        { ...event(400, 3600), data: { $category: ['Work'] } },
      ],
    ]);

    const wrapper = mountTimeline();
    const vm: any = wrapper.vm;
    wrapper.setData({ daterange: day('2026-10-18') });
    await flush();

    const minInput = wrapper.find('#timeline-filter-duration-min');
    const maxInput = wrapper.find('#timeline-filter-duration-max');
    const unitSelects = wrapper.findAll('.timeline-duration-field select');

    // Maximum only: 3 minutes = 180s
    await maxInput.setValue('3');
    await unitSelects.at(1).setValue('minutes');
    await flush();

    expect(vm.filter_duration_min).toBeNull();
    expect(vm.filter_duration_max).toBe(180);
    expect(vm.buckets[0].events.map(e => e.duration)).toEqual([0, 5, 60, 180]);
    expect(vm.categorizedEvents.map(e => e.duration)).toEqual([5, 120]);
    expect(vm.filter_summary).toBe('At most 3m 0s');

    // Add minimum: 1 minute = 60s -> range [60, 180]
    await minInput.setValue('1');
    await unitSelects.at(0).setValue('minutes');
    await flush();

    expect(vm.filter_duration_min).toBe(60);
    expect(vm.filter_duration_max).toBe(180);
    expect(vm.buckets[0].events.map(e => e.duration)).toEqual([60, 180]);
    expect(vm.categorizedEvents.map(e => e.duration)).toEqual([120]);
    expect(vm.filter_summary).toBe('1m 0s – 3m 0s');

    // Clear maximum -> minimum only (1m)
    await maxInput.setValue('');
    await flush();

    expect(vm.filter_duration_min).toBe(60);
    expect(vm.filter_duration_max).toBeNull();
    expect(vm.buckets[0].events.map(e => e.duration)).toEqual([60, 180, 3600]);
    expect(vm.filter_summary).toBe('At least 1m 0s');

    // Zero maximum keeps only zero-duration events
    await minInput.setValue('');
    await maxInput.setValue('0');
    await unitSelects.at(1).setValue('seconds');
    await flush();

    expect(vm.filter_duration_max).toBe(0);
    expect(vm.buckets[0].events.map(e => e.duration)).toEqual([0]);
    expect(vm.filter_summary).toBe('At most 0s');

    wrapper.destroy();
  });

  test('includes events exactly at equivalent fractional-hour and second bounds', async () => {
    mockGetBucketsWithEvents.mockResolvedValue([
      {
        id: 'w-a',
        type: 'currentwindow',
        hostname: 'host-a',
        client: 'client-1',
        events: [event(0, 3959.9), event(4000, 3960), event(8000, 3960.1)],
      },
    ]);
    const wrapper = mountTimeline();
    const vm: any = wrapper.vm;
    wrapper.setData({ daterange: day('2026-10-18') });
    await flush();

    await wrapper.find('#timeline-filter-duration-max').setValue('3960');
    await wrapper.find('.timeline-duration-field select').setValue('hours');
    await wrapper.find('#timeline-filter-duration-min').setValue('1.1');
    await flush();

    expect(vm.duration_error_key).toBeNull();
    expect(vm.buckets[0].events.map(e => e.duration)).toEqual([3960]);
    wrapper.destroy();
  });

  test('shows fractional seconds in single and paired duration bounds', async () => {
    const wrapper = mountTimeline();
    const vm: any = wrapper.vm;
    const max = wrapper.find('#timeline-filter-duration-max');
    await max.setValue('0.5');
    expect(vm.filter_summary).toBe('At most 0.5s');
    await wrapper.find('#timeline-filter-duration-min').setValue('0.25');
    expect(vm.filter_summary).toBe('0.25s – 0.5s');
    await max.setValue('');
    expect(vm.filter_summary).toBe('At least 0.25s');
    wrapper.destroy();
  });

  test('rejects negative and inverted duration ranges immediately without dropping previous valid bounds', async () => {
    mockGetBucketsWithEvents.mockResolvedValue([
      {
        id: 'w-a',
        type: 'currentwindow',
        hostname: 'host-a',
        client: 'client-1',
        events: [event(0, 5), event(20, 60), event(200, 300)],
      },
    ]);

    const wrapper = mountTimeline();
    const vm: any = wrapper.vm;
    wrapper.setData({ daterange: day('2026-10-18') });
    await flush();

    const minInput = wrapper.find('#timeline-filter-duration-min');
    const maxInput = wrapper.find('#timeline-filter-duration-max');
    const unitSelects = wrapper.findAll('.timeline-duration-field select');

    // Establish a valid upper bound of 100s first.
    await maxInput.setValue('100');
    await flush();
    expect(vm.filter_duration_max).toBe(100);
    expect(vm.buckets[0].events.map(e => e.duration)).toEqual([5, 60]);

    // Entering a negative maximum shows an error and preserves the previous 100s upper bound.
    await maxInput.setValue('-1');
    await flush();
    expect(vm.duration_error_key).toBe('ui.timeline.durationNonNegativeError');
    expect(wrapper.find('.timeline-duration-error').text()).toBe(
      'Duration values cannot be negative.'
    );
    expect(vm.filter_duration_max).toBe(100);
    expect(vm.buckets[0].events.map(e => e.duration)).toEqual([5, 60]);

    // Restoring valid max (30s) and entering 45s (> 30s) keeps min null.
    await maxInput.setValue('30');
    await flush();
    expect(vm.duration_error_key).toBeNull();
    expect(vm.filter_duration_max).toBe(30);

    await minInput.setValue('45');
    await flush();
    expect(vm.duration_error_key).toBe('ui.timeline.durationRangeError');
    expect(wrapper.find('.timeline-duration-error').text()).toBe(
      'Minimum duration cannot exceed maximum duration.'
    );
    expect(vm.filter_duration_min).toBeNull();
    expect(vm.filter_duration_max).toBe(30);

    // Setting min to 2s (valid), then switching min unit to minutes (120s > 30s) preserves 2s.
    await minInput.setValue('2');
    await flush();
    expect(vm.duration_error_key).toBeNull();
    expect(vm.filter_duration_min).toBe(2);

    await unitSelects.at(0).setValue('minutes');
    await flush();
    expect(vm.duration_error_key).toBe('ui.timeline.durationRangeError');
    expect(vm.filter_duration_min).toBe(2);
    expect(vm.filter_duration_max).toBe(30);

    // Changing max unit to minutes (30 minutes >= 2 minutes) clears the error and applies both bounds.
    await unitSelects.at(1).setValue('minutes');
    await flush();
    expect(vm.duration_error_key).toBeNull();
    expect(wrapper.find('.timeline-duration-error').exists()).toBe(false);
    expect(vm.filter_duration_min).toBe(120);
    expect(vm.filter_duration_max).toBe(1800);
    expect(vm.buckets[0].events.map(e => e.duration)).toEqual([300]);

    wrapper.destroy();
  });
});
