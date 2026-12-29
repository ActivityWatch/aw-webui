<template lang="pug">
div
  //- Rendered inside the notice host's modal, so it never shifts the page layout.
  //- No dismiss button here: the host has Close, and the settings link turns it off.
  b-alert(v-if="isVisible", variant="info", :model-value="true", data-testid="uncategorized-notice")
    p
      | #[b {{ $t('uncategorized.title') }}]
      br
      | {{ uncategorizedBody }}
      | {{ $t('uncategorized.hint') }}
      | #[router-link(:to="{ path: '/settings/categorization', query: { builder: 'open' } }" class="alert-link") {{ $t('uncategorized.categoryBuilder') }}].
    router-link.small.alert-link(:to="{ path: '/settings/general' }")
      | {{ $t('uncategorized.settingsCogTitle') }}
</template>

<script lang="ts">
import { mapState } from 'pinia';
import { useActivityStore } from '~/stores/activity';
import { useSettingsStore } from '~/stores/settings';
import { useNoticesStore } from '~/stores/notices';
import { seconds_to_duration } from '~/util/time';
import moment from 'moment';
import { readCategoryFilter } from '~/util/categoryFilter';
import { timeperiodContains, timeperiodEnd } from '~/util/timeperiod';

const NOTICE_ID = 'uncategorized';

// setTimeout overflows past 2^31-1 ms (~24.8 days) and fires at once.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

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
    return {
      clockNow: Date.now(),
      clockTimer: null as ReturnType<typeof setTimeout> | null,
      lastDuration: null as [number, number] | null,
    };
  },
  computed: {
    ...mapState(useActivityStore, ['uncategorizedDuration']),
    ...mapState(useSettingsStore, ['uncategorizedNotificationData']),
    // A refresh empties the store until the new numbers are in. Keep the last ones
    // until then, or the notice (and the dot on the bell) disappears for a moment.
    duration(): [number, number] | null {
      return this.uncategorizedDuration || this.lastDuration;
    },
    // What the numbers belong to: they are never kept for another period or device.
    selection() {
      return JSON.stringify([this.$route.params?.host, this.periodLength, this.timeperiod]);
    },
    ratio() {
      return this.duration ? this.duration[0] / this.duration[1] : 0;
    },
    total() {
      return this.duration ? this.duration[1] : 0;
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
    uncategorizedBody() {
      if (!this.duration) {
        return '';
      }
      const duration = seconds_to_duration(this.duration[0]);
      const percent = Math.round((100 * this.duration[0]) / this.duration[1]);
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
      const hasCategoryFilter = readCategoryFilter(this.$route.query);
      return overTotal && overRatio && !hasCategoryFilter;
    },
  },
  watch: {
    uncategorizedDuration: {
      handler(value: [number, number] | null) {
        if (value) this.lastDuration = value;
      },
      immediate: true,
    },
    selection() {
      this.lastDuration = null;
    },
    isVisible: {
      handler(visible: boolean) {
        const notices = useNoticesStore();
        if (visible) notices.publish(NOTICE_ID);
        else notices.withdraw(NOTICE_ID);
      },
      immediate: true,
    },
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
  beforeUnmount() {
    if (this.clockTimer) clearTimeout(this.clockTimer);
    document.removeEventListener('visibilitychange', this.resyncClock);
    window.removeEventListener('focus', this.resyncClock);
    useNoticesStore().withdraw(NOTICE_ID);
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
      const delay = (now < start ? start : end) - now;
      this.clockTimer = setTimeout(() => {
        this.clockNow = Date.now();
        this.scheduleClock();
      }, Math.min(Math.max(delay, 0), MAX_TIMEOUT_MS));
    },
  },
};
</script>
