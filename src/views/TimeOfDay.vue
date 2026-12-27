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
      h5.mb-0 {{ grid.title }}
      div.details.small.text-truncate {{ detailsOf(grid) }}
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
                //- One tab stop a day: the arrow keys go from one used quarter hour to the next.
                div.slots(
                  v-if="row.slots"
                  :tabindex="row.seconds > 0 ? 0 : undefined"
                  role="slider"
                  :aria-label="row.label"
                  aria-valuemin="0"
                  :aria-valuemax="row.slots.length - 1"
                  :aria-valuenow="Math.max(0, selectedIn(grid, row))"
                  :aria-valuetext="valueText(grid, row)"
                  @focus="step(grid, row, 0)"
                  @keydown.left.prevent="step(grid, row, -1)"
                  @keydown.right.prevent="step(grid, row, 1)"
                )
                  span.slot(
                    v-for="(slot, i) in row.slots"
                    :key="i"
                    :class="{ 'hour-start': i % 4 === 0, selected: selectedIn(grid, row) === i }"
                    :style="slotStyle(slot)"
                    :title="slotTitle(row, i)"
                    @click="selected = { grid: grid.key, day: row.day, slot: i }"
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

/* Keeps its height when empty, so the grid does not jump. */
.details {
  min-height: 1.5em;
}

.selected {
  outline: 2px solid currentColor;
  z-index: 1;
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
import dateClock from '~/mixins/dateClock';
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
  slotTime,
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

interface Grid {
  key: string;
  title: string;
  rows: Row[];
  seconds: number;
}

const PERIODS = [7, 30];

export default {
  name: 'TimeOfDay',
  mixins: [dateClock],
  data() {
    return {
      bucketsStore: useBucketsStore(),
      categoryStore: useCategoryStore(),
      settingsStore: useSettingsStore(),
      periodOptions: PERIODS,
      // Not computed from the clock: that would rebuild every grid at each tick.
      today: get_today_with_offset(useSettingsStore().startOfDay),
      selectedCategory: null as string[] | null,
      ready: false,
      loading: false,
      failed: false,
      // The quarter hour whose details are shown
      selected: null as { grid: string; day: string; slot: number } | null,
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
    // Moves on in a tab that stays open overnight.
    clockDay(): string {
      void this.dateClock;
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
    // Which events belong to which day depends on both the days shown and the
    // start of the day, so a change to either reloads.
    periodKey(): string {
      return `${this.days.join()}|${this.settingsStore.startOfDay}`;
    },
    hosts(): string[] {
      return this.bucketsStore.knownHosts.filter(
        (host: string) => this.bucketsStore.available(host).category
      );
    },
    hours(): string[] {
      const { startOfDay } = this.settingsStore;
      // Only drop the ":00" when the day really starts on the hour: a start such
      // as 04:30 (or 04:30:00) keeps its minutes, or every header would name the
      // wrong hour.
      const onTheHour = startOfDay.slice(3, 5) === '00';
      const times = Array.from({ length: 24 }, (_, i) =>
        slotTime((i * 60) / SLOT_MINUTES, startOfDay)
      );
      return times.map(time => (onTheHour ? time.slice(0, 2) : time));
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
    grids(): Grid[] {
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
    // Before periodKey, so that a change of both loads once.
    clockDay(day: string) {
      this.today = day;
    },
    periodKey() {
      this.load();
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
    slotLines(row: Row, index: number): string[] {
      const { startOfDay } = this.settingsStore;
      const slot = row.slots[index];
      const time = `${slotTime(index, startOfDay)}–${slotTime(index + 1, startOfDay)}`;
      return [
        `${row.label}, ${time}: ${this.duration(slot.seconds)}`,
        ...slot.apps.slice(0, 3).map(app => `${app.name}: ${this.duration(app.seconds)}`),
      ];
    },
    slotTitle(row: Row, index: number): string | undefined {
      return row.slots[index].seconds < 1 ? undefined : this.slotLines(row, index).join('\n');
    },
    // The selected slot of a row, or -1
    selectedIn(grid: Grid, row: Row): number {
      const { selected } = this;
      return selected?.grid === grid.key && selected.day === row.day ? selected.slot : -1;
    },
    detailsOf(grid: Grid): string {
      const row = grid.rows.find(r => r.slots && this.selectedIn(grid, r) >= 0);
      return row ? this.slotLines(row, this.selectedIn(grid, row)).join(' · ') : '';
    },
    valueText(grid: Grid, row: Row): string {
      const slot = this.selectedIn(grid, row);
      return slot < 0 ? this.duration(row.seconds) : this.slotLines(row, slot).join(', ');
    },
    // Selects the next used slot in a direction; 0 keeps the row's selection or starts one.
    step(grid: Grid, row: Row, direction: number) {
      const current = this.selectedIn(grid, row);
      if (direction === 0 && current >= 0) return;
      const used = row.slots.map((slot, i) => (slot.seconds < 1 ? -1 : i)).filter(i => i >= 0);
      const slot =
        direction < 0 ? used.reverse().find(i => i < current) : used.find(i => i > current);
      if (slot !== undefined) this.selected = { grid: grid.key, day: row.day, slot };
    },
    query(host: string): string[] {
      const common = {
        bid_browsers: this.bucketsStore.bucketsBrowser(host),
        categories: this.categoryStore.classes_for_query,
        filter_categories: this.filterCategories,
      };
      const desktop = this.bucketsStore.available(host).window;
      const mobileBuckets = this.bucketsStore.bucketsAndroid(host);
      const mobile =
        mobileBuckets.find((id: string) => id.startsWith('aw-import-screentime')) ||
        mobileBuckets[0];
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
      this.selected = null;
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
