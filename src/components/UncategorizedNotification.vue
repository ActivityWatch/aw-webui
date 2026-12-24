<template lang="pug">
div
  b-alert.my-2(v-if="isVisible", variant="info", show dismissible @dismissed="onDismiss")
    p.mb-0
      | #[b {{ $t('uncategorized.title') }}]
      router-link.ml-1.uncategorized-hint__cog(
        :to="{ path: '/settings/general' }"
        :title="$t('uncategorized.settingsCogTitle')"
        :aria-label="$t('uncategorized.settingsCogTitle')"
      )
        icon(name="cog" scale="0.85")
      br
      | {{ uncategorizedBody }}
      | {{ $t('uncategorized.hint') }}
      | #[router-link(:to="{ path: '/settings/categorization', query: builderQuery }") {{ $t('uncategorized.categoryBuilder') }}].
</template>

<script lang="ts">
import 'vue-awesome/icons/cog';
import { mapState } from 'pinia';
import { useActivityStore } from '~/stores/activity';
import { useSettingsStore } from '~/stores/settings';
import { seconds_to_duration } from '~/util/time';
import moment from 'moment';
import { timeperiodContains, timeperiodEnd } from '~/util/timeperiod';

export default {
  name: 'aw-uncategorized-notification',
  props: {
    periodLength: {
      type: String,
      default: 'day',
    },
    timeperiod: {
      type: Object,
      default: null,
    },
  },
  data() {
    // Reactive clock, bumped when the current period ends, so the notice stops
    // saying "today" after midnight without waiting for a refresh.
    return { clockNow: Date.now(), clockTimer: null as ReturnType<typeof setTimeout> | null };
  },
  computed: {
    ...mapState(useActivityStore, ['uncategorizedDuration']),
    ...mapState(useSettingsStore, ['uncategorizedNotificationData']),
    ratio() {
      return this.uncategorizedDuration
        ? this.uncategorizedDuration[0] / this.uncategorizedDuration[1]
        : 0;
    },
    total() {
      return this.uncategorizedDuration ? this.uncategorizedDuration[1] : 0;
    },
    periodText() {
      const periodMap: Record<string, string> = {
        day: 'uncategorized.periodToday',
        week: 'uncategorized.periodThisWeek',
        month: 'uncategorized.periodThisMonth',
        year: 'uncategorized.periodThisYear',
        last7d: 'uncategorized.periodLast7d',
        last30d: 'uncategorized.periodLast30d',
        range: 'uncategorized.periodCustomRange',
        interval: 'uncategorized.periodExactInterval',
        all: 'uncategorized.periodAllTime',
      };
      // A past (or future) day/week/month/year is not "today"/"this week" (activitywatch#1585)
      const selectedMap: Record<string, string> = {
        day: 'uncategorized.periodSelectedDay',
        week: 'uncategorized.periodSelectedWeek',
        month: 'uncategorized.periodSelectedMonth',
        year: 'uncategorized.periodSelectedYear',
      };
      const isPast =
        this.periodLength in selectedMap &&
        this.timeperiod &&
        !timeperiodContains(this.timeperiod, this.clockNow);
      const key = isPast
        ? selectedMap[this.periodLength]
        : periodMap[this.periodLength] || 'uncategorized.periodToday';
      return this.$t(key);
    },
    // Open the builder on the device and days this notice is about.
    builderQuery(): Record<string, string> {
      const query: Record<string, string> = { builder: 'open' };
      const host = this.$route.params?.host;
      if (host) query.host = host;
      if (this.timeperiod) {
        // Up to a month, ending no later than today: more is slow to load and
        // doesn't bring up other words. `stop` is exclusive.
        const tomorrow = moment(this.clockNow).startOf('day').add(1, 'day');
        const end = moment(timeperiodEnd(this.timeperiod));
        // An exact interval can end in the middle of a day: include that day.
        if (this.periodLength === 'interval' && end.isAfter(end.clone().startOf('day'))) {
          end.startOf('day').add(1, 'day');
        }
        const stop = moment.min(end, tomorrow);
        const start = moment.max(moment(this.timeperiod.start), stop.clone().subtract(31, 'days'));
        if (start.isBefore(stop, 'day')) {
          query.start = start.format('YYYY-MM-DD');
          query.stop = stop.format('YYYY-MM-DD');
        }
      }
      return query;
    },
    uncategorizedBody() {
      if (!this.uncategorizedDuration) {
        return '';
      }
      const duration = seconds_to_duration(this.uncategorizedDuration[0]);
      const percent = Math.round(
        (100 * this.uncategorizedDuration[0]) / this.uncategorizedDuration[1]
      );
      return this.$t('uncategorized.body', {
        duration,
        percent,
        period: this.periodText,
      });
    },
    isVisible() {
      const cfg = this.uncategorizedNotificationData || {};
      if (cfg.isEnabled === false) return false;
      const minTotalSeconds =
        typeof cfg.minTotalSeconds === 'number' ? cfg.minTotalSeconds : 60 * 60;
      const minRatio = typeof cfg.minRatio === 'number' ? cfg.minRatio : 0.3;
      const overTotal = this.total > minTotalSeconds;
      const overRatio = this.ratio > minRatio;
      const hasCategoryFilter = this.$route.query.category;
      return overTotal && overRatio && !hasCategoryFilter;
    },
  },
  watch: {
    timeperiod: {
      handler() {
        this.clockNow = Date.now();
        this.scheduleClock();
      },
      immediate: true,
    },
  },
  mounted() {
    // A browser timer counts down on a monotonic clock that pauses while the
    // machine is suspended, so a sleeping laptop can wake with the boundary
    // timer still hours away. Re-sync the wall clock whenever the tab becomes
    // visible again or the window regains focus.
    document.addEventListener('visibilitychange', this.resyncClock);
    window.addEventListener('focus', this.resyncClock);
  },
  beforeDestroy() {
    if (this.clockTimer) clearTimeout(this.clockTimer);
    document.removeEventListener('visibilitychange', this.resyncClock);
    window.removeEventListener('focus', this.resyncClock);
  },
  methods: {
    resyncClock() {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now === this.clockNow) return;
      this.clockNow = now;
      this.scheduleClock();
    },
    scheduleClock() {
      if (this.clockTimer) clearTimeout(this.clockTimer);
      this.clockTimer = null;
      if (!this.timeperiod) return;
      const now = this.clockNow;
      const end = timeperiodEnd(this.timeperiod).valueOf();
      // A period that has already ended stays in the past, so no further label
      // change can happen while it is selected.
      if (now >= end) return;
      // A future period becomes "current" at its start. Wake on whichever
      // boundary comes next, so the future→current transition is handled too,
      // not just the current→past one.
      const start = moment(this.timeperiod.start).valueOf();
      // Also wake at midnight, since the builder link ends with the current day.
      const midnight = moment(now).startOf('day').add(1, 'day').valueOf();
      const delay = Math.min(now < start ? start : end, midnight) - now;
      this.clockTimer = setTimeout(() => {
        this.clockNow = Date.now();
        this.scheduleClock();
      }, Math.max(delay, 0));
    },
    onDismiss() {
      const settingsStore = useSettingsStore();
      settingsStore.update({
        uncategorizedNotificationData: {
          ...this.uncategorizedNotificationData,
          isEnabled: false,
        },
      });
    },
  },
};
</script>

<style scoped>
.uncategorized-hint__cog {
  color: inherit;
  opacity: 0.45;
}
.uncategorized-hint__cog:hover,
.uncategorized-hint__cog:focus {
  opacity: 0.85;
}
</style>
