<template lang="pug">
div
  div.d-flex.flex-wrap.align-items-end.mb-2
    h3.mb-1.mr-3 {{ $t('nav.timeOfDay') }}

    b-button-group.mr-2.mb-1(size="sm")
      b-button.px-3(
        v-for="n in periodOptions"
        :key="n"
        :pressed="dayCount === n"
        variant="outline-dark"
        @click="show(n, lastDay)"
      ) {{ periodLabel(n) }}

    b-button-group.mr-2.mb-1(size="sm")
      b-button(
        variant="outline-dark"
        :aria-label="$t('activity.previousPeriod', { period: periodLabel(dayCount) })"
        @click="move(-1)"
      )
        icon(name="arrow-left")
      b-button(
        variant="outline-dark"
        :aria-label="$t('activity.nextPeriod', { period: periodLabel(dayCount) })"
        :disabled="lastDay >= today"
        @click="move(1)"
      )
        icon(name="arrow-right")

    div.d-flex.align-items-center.mr-2.mb-1
      label.mb-0.mr-2(for="time-of-day-category") {{ $t('activity.showCategory') }}
      b-form-select#time-of-day-category(
        v-model="selectedCategory"
        :options="categoryStore.category_select(true, $t.bind(this))"
        size="sm"
        style="width: auto"
      )

    b-spinner.mb-2(v-if="loading" small :label="$t('timeline.loading')")

  b-alert(v-if="ready && hosts.length === 0" show variant="info")
    | {{ $t('ui.trends.noHost') }}
    | #[a(href="https://docs.activitywatch.net/en/latest/watchers.html") aw-watcher-window and aw-watcher-afk]
    | {{ $t('extraViews.trends.toUse') }}

  b-alert(v-if="failed" show variant="danger")
    | {{ $t('timeline.loadError') }}
    b-button.ml-2(size="sm" variant="outline-danger" @click="load") {{ $t('common.retry') }}

  template(v-if="hosts.length > 0")
    p.small.text-muted {{ $t('ui.timeOfDay.help') }}
    section.mb-4(v-for="grid in grids" :key="grid.key")
      h5 {{ grid.title }}
      div.heatmap-scroll
        table.heatmap
          thead
            tr
              th
              th.hour(v-for="hour in hours" :key="hour" scope="col") {{ hour }}
              th.total(scope="col") {{ $t('ui.workReport.total') }}
          tbody
            tr(v-for="row in grid.rows" :key="row.day")
              th.day(scope="row")
                router-link(:to="row.link") {{ row.label }}
              td.cells(colspan="24")
                div.slots(v-if="row.slots")
                  span.slot(
                    v-for="(slot, i) in row.slots"
                    :key="i"
                    :class="{ 'hour-start': i % 4 === 0 }"
                    :style="slotStyle(slot)"
                    :title="slotTitle(row, slot, i)"
                  )
              td.total
                template(v-if="row.slots") {{ duration(row.seconds) }}
          tfoot
            tr
              th.day(scope="row") {{ $t('ui.workReport.total') }}
              td(colspan="24")
              td.total {{ duration(grid.seconds) }}
</template>

<style scoped lang="scss">
.heatmap-scroll {
  overflow-x: auto;
}

.heatmap {
  width: 100%;
  min-width: 720px;
  table-layout: fixed;
  font-size: 0.8rem;
}

.heatmap th {
  font-weight: normal;
}

.heatmap thead th:first-child,
.heatmap .day {
  width: 7.5rem;
  white-space: nowrap;
}

.heatmap .total {
  width: 5rem;
  text-align: right;
  white-space: nowrap;
}

.heatmap .hour {
  padding-left: 2px;
  opacity: 0.7;
}

.slots {
  display: flex;
  height: 1.4rem;
}

.slot {
  flex: 1 1 0;
  margin: 1px 0 0 1px;
  background-color: rgba(128, 128, 128, 0.12);
}

.hour-start {
  margin-left: 2px;
}

.heatmap tfoot {
  font-weight: 600;
}
</style>

<script lang="ts">
import 'vue-awesome/icons/arrow-left';
import 'vue-awesome/icons/arrow-right';
import moment from 'moment';
import { canonicalEvents, querystr_to_array } from '~/queries';
import { useBucketsStore } from '~/stores/buckets';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { getClient } from '~/util/awclient';
import { ALL_DEVICES, formatHostParam } from '~/util/multidevice';
import { format_date_with_weekday, get_day_period, get_today_with_offset } from '~/util/time';
import {
  dayActivity,
  DayActivity,
  daySlots,
  mergeIntervals,
  Slot,
  SLOT_MINUTES,
  totalSeconds,
} from '~/util/timeOfDay';

interface Row {
  day: string;
  label: string;
  link: string;
  // Missing until the day has been loaded
  slots: Slot[] | null;
  seconds: number;
}

const PERIODS = [7, 30];

export default {
  name: 'TimeOfDay',
  data() {
    return {
      bucketsStore: useBucketsStore(),
      categoryStore: useCategoryStore(),
      settingsStore: useSettingsStore(),
      periodOptions: PERIODS,
      selectedCategory: null as string[] | null,
      ready: false,
      loading: false,
      failed: false,
      // Only the latest load may write its results.
      generation: 0,
      // By day, then by host
      activity: {} as Record<string, Record<string, DayActivity>>,
    };
  },
  computed: {
    // The period is in the URL, so Back from a day returns to the same weeks.
    dayCount(): number {
      const days = Number(this.$route.query.days);
      return PERIODS.includes(days) ? days : PERIODS[0];
    },
    today(): string {
      return get_today_with_offset(this.settingsStore.startOfDay);
    },
    lastDay(): string {
      const end = moment(String(this.$route.query.end), 'YYYY-MM-DD', true);
      const day = end.isValid() ? end.format('YYYY-MM-DD') : this.today;
      return day < this.today ? day : this.today;
    },
    days(): string[] {
      return Array.from({ length: this.dayCount }, (_, i) =>
        moment(this.lastDay)
          .subtract(this.dayCount - 1 - i, 'days')
          .format('YYYY-MM-DD')
      );
    },
    hosts(): string[] {
      return this.bucketsStore.knownHosts.filter(
        (host: string) => this.bucketsStore.available(host).category
      );
    },
    hours(): string[] {
      const start = moment(this.settingsStore.startOfDay, 'HH:mm');
      const format = start.minutes() === 0 ? 'HH' : 'HH:mm';
      return Array.from({ length: 24 }, (_, i) => start.clone().add(i, 'hours').format(format));
    },
    filterCategories(): string[][] | null {
      const selected = this.selectedCategory;
      if (!selected) return null;
      return [
        selected,
        ...this.categoryStore.all_categories.filter(
          (path: string[]) =>
            path.length > selected.length &&
            selected.every((part: string, i: number) => path[i] === part)
        ),
      ];
    },
    grids(): { key: string; title: string; rows: Row[]; seconds: number }[] {
      const grids = this.hosts.map((host: string) =>
        this.grid(formatHostParam([host]), host, [host])
      );
      if (this.hosts.length > 1) {
        grids.unshift(this.grid(ALL_DEVICES, this.$t('activity.allDevices'), this.hosts));
      }
      return grids;
    },
  },
  watch: {
    days(now: string[], before: string[]) {
      if (now.join() !== before.join()) this.load();
    },
    selectedCategory() {
      this.load();
    },
  },
  async mounted() {
    await this.bucketsStore.ensureLoaded();
    await this.categoryStore.load();
    this.ready = true;
    await this.load();
  },
  beforeDestroy() {
    this.generation++;
  },
  methods: {
    // Hours and minutes: seconds would only add noise to 96 cells a day.
    duration(seconds: number): string {
      const hourUnit = this.$t('common.durationHours');
      const minuteUnit = this.$t('common.durationMinutes');
      const minutes = Math.round(seconds / 60);
      if (minutes === 0) return seconds > 0 ? `<1${minuteUnit}` : `0${minuteUnit}`;
      const hours = Math.floor(minutes / 60);
      return hours > 0
        ? `${hours}${hourUnit} ${minutes % 60}${minuteUnit}`
        : `${minutes}${minuteUnit}`;
    },
    periodLabel(days: number): string {
      return days === 7 ? this.$t('ui.trends.period7d') : this.$t('ui.trends.period30d');
    },
    show(days: number, end: string) {
      const query: Record<string, string> = { days: String(days) };
      if (end < this.today) query.end = end;
      // A repeated click asks for the page that is already open.
      this.$router.replace({ path: '/time-of-day', query }).catch(() => undefined);
    },
    move(direction: number) {
      const end = moment(this.lastDay).add(direction * this.dayCount, 'days');
      this.show(this.dayCount, end.format('YYYY-MM-DD'));
    },
    // `key` is the device part of the Activity URL.
    grid(key: string, title: string, hosts: string[]) {
      const { startOfDay } = this.settingsStore;
      const rows: Row[] = this.days.map((day: string) => {
        const loaded = this.activity[day];
        const devices = loaded ? hosts.map(host => loaded[host]).filter(Boolean) : [];
        return {
          day,
          label: format_date_with_weekday(moment(day).toDate()),
          link: `/activity/${key}/day/${day}/view/`,
          slots: loaded ? daySlots(devices, day, startOfDay) : null,
          seconds: totalSeconds(mergeIntervals(devices.flatMap(d => d.intervals))),
        };
      });
      return { key, title, rows, seconds: rows.reduce((sum, row) => sum + row.seconds, 0) };
    },
    slotStyle(slot: Slot) {
      if (slot.seconds < 1) return undefined;
      // Even a minute has to stand out from an empty slot.
      const share = Math.min(1, slot.seconds / (SLOT_MINUTES * 60));
      return { backgroundColor: `rgba(40, 167, 69, ${(0.2 + 0.8 * share).toFixed(2)})` };
    },
    slotTitle(row: Row, slot: Slot, index: number): string | undefined {
      if (slot.seconds < 1) return undefined;
      const start = moment(this.settingsStore.startOfDay, 'HH:mm').add(
        index * SLOT_MINUTES,
        'minutes'
      );
      const end = start.clone().add(SLOT_MINUTES, 'minutes');
      return [
        `${row.label}, ${start.format('HH:mm')}–${end.format('HH:mm')}: ${this.duration(
          slot.seconds
        )}`,
        ...slot.apps.slice(0, 3).map(app => `${app.name}: ${this.duration(app.seconds)}`),
      ].join('\n');
    },
    query(host: string): string[] {
      const common = {
        bid_browsers: this.bucketsStore.bucketsBrowser(host),
        categories: this.categoryStore.classes_for_query,
        filter_categories: this.filterCategories,
      };
      const desktop = this.bucketsStore.available(host).window;
      const mobile = this.bucketsStore.bucketsAndroid(host)[0];
      // The same rules as the Activity view, so a row matches the day it links to.
      const events = canonicalEvents(
        desktop
          ? {
              ...common,
              ...this.bucketsStore.desktopBucketIds(host),
              filter_afk: true,
              include_audible: true,
              always_active_pattern: this.settingsStore.always_active_pattern || undefined,
            }
          : {
              ...common,
              bid_android: mobile,
              isIos: mobile.startsWith('aw-import-screentime'),
              keep_event_timestamps: true,
            }
      );
      return querystr_to_array(`${events}\nRETURN = events;`);
    },
    async load() {
      const generation = ++this.generation;
      const { days, hosts } = this;
      const { startOfDay } = this.settingsStore;
      this.activity = {};
      this.failed = false;
      if (hosts.length === 0) return;
      this.loading = true;
      try {
        const queries = hosts.map((host: string) => this.query(host));
        // Newest first: that is what people look at, and each day shows once it is there.
        for (const day of [...days].reverse()) {
          const period = [get_day_period(day, startOfDay)];
          const results = await Promise.all(
            queries.map((query: string[]) =>
              getClient().query(period, query, { name: 'timeOfDay', verbose: true })
            )
          );
          if (generation !== this.generation) return;
          const byHost: Record<string, DayActivity> = {};
          hosts.forEach((host: string, i: number) => {
            byHost[host] = dayActivity(results[i][0], day, startOfDay);
          });
          this.activity = { ...this.activity, [day]: Object.freeze(byHost) };
        }
      } catch (e) {
        if (generation !== this.generation) return;
        console.error('Failed to load the time of day view', e);
        this.failed = true;
      } finally {
        if (generation === this.generation) this.loading = false;
      }
    },
  },
};
</script>
