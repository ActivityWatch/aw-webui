import { nextTick } from 'vue';

import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import ActivityComponent from '~/views/activity/Activity.vue';

jest.mock('~/util/awclient', () => ({
  getClient: () => ({ abort: jest.fn(), controller: new AbortController() }),
}));

const Activity: any = ActivityComponent;

// Keep Vue's real computed invalidation and watcher scheduling: the watcher
// runs before refresh(true) resumes from loadEarliestDate's changed result.
test.each(['2020-01-01', '2021-01-01', '2022-01-01'])(
  'All time Refresh preserves force when the earliest date becomes %s',
  async date => {
    setActivePinia(createPinia());
    const ensureLoaded = jest.fn().mockResolvedValue(undefined);
    const getDate = jest.fn().mockResolvedValue({ date, approximate: false });
    const wrapper = mount({
      data: () => ({
        periodLength: 'all',
        host: 'desktop',
        earliestDate: '2021-01-01',
        earliestDateGeneration: 0,
        refreshGeneration: 0,
        refreshing: false,
        deferredAllTimeForce: false,
        dayClock: 0,
        settingsStore: { startOfDay: '00:00' },
        activityStore: { get_earliest_date: getDate, ensure_loaded: ensureLoaded },
      }),
      computed: {
        allTimeRange: Activity.computed.allTimeRange,
        timeperiod: Activity.computed.timeperiod,
      },
      watch: { timeperiod: Activity.watch.timeperiod },
      methods: {
        refresh: Activity.methods.refresh,
        loadEarliestDate: Activity.methods.loadEarliestDate,
        syncDayClock: () => false,
      },
      render: () => null,
    });
    const vm: any = wrapper.vm;
    try {
      // Same input as the Activity toolbar's Refresh button.
      await vm.refresh(true);
      await nextTick();
      expect(getDate).toHaveBeenCalledTimes(1);
      expect(getDate).toHaveBeenCalledWith('desktop', { force: true });
      expect(ensureLoaded).toHaveBeenCalledTimes(1);
      expect(ensureLoaded).toHaveBeenLastCalledWith(
        expect.objectContaining({ force: true, all_time: true, timeperiod: vm.timeperiod })
      );
      expect(vm.timeperiod.start.slice(0, 10)).toBe(date);

      // The handoff is one-shot: ordinary loads must still reuse their cache.
      await vm.refresh();
      expect(ensureLoaded).toHaveBeenCalledTimes(2);
      expect(ensureLoaded.mock.calls[1][0].force).toBeUndefined();
      expect(getDate).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  }
);
