<template lang="pug">
div.day-summary-panel(data-testid="day-summary-panel")
  day-summary-strip(
    v-if="events.length"
    :events="events"
    :colors="categoryColors"
    data-testid="day-summary-strip"
  )
  div.day-summary-panel-status.text-muted.small(v-else-if="loading") Loading day summary…
  div.day-summary-panel-status.text-muted.small(v-else-if="error") Could not load day summary.
  div.day-summary-panel-status.text-muted.small(v-else-if="interrupted") Day summary interrupted. Refresh to retry.
</template>

<script lang="ts">
import DaySummaryStrip from '~/components/DaySummaryStrip.vue';
import { getClient } from '~/util/awclient';
import { daySummaryQuery } from '~/queries';
import { DaySummaryEvent, daySummaryEventsFromQuery, RawDaySummaryEvent } from '~/util/daySummary';
import { timeperiodToStr, TimePeriod } from '~/util/timeperiod';
import { useActivityStore } from '~/stores/activity';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';

/**
 * Loads the day's chronological events and renders the day-summary strip.
 *
 * Kept out of Activity.vue so the query lifecycle lives next to the one
 * component that needs it. The parent decides *whether* the strip shows
 * (devmode + a single-host day view); this component only fetches and renders.
 */
export default {
  name: 'DaySummaryPanel',
  components: {
    'day-summary-strip': DaySummaryStrip,
  },
  props: {
    timeperiod: {
      type: Object as () => TimePeriod | null,
      required: true,
    },
    host: {
      type: String,
      default: '',
    },
    refreshKey: {
      type: Number,
      default: 0,
    },
    includeStopwatch: {
      type: Boolean,
      default: false,
    },
    filterAfk: {
      type: Boolean,
      default: true,
    },
    includeAudible: {
      type: Boolean,
      default: true,
    },
    // A list of category paths, matching canonicalEvents' filter_categories.
    filterCategories: {
      type: Array as () => string[][] | null,
      default: null,
    },
  },
  data() {
    return {
      activityStore: useActivityStore(),
      categoryStore: useCategoryStore(),
      settingsStore: useSettingsStore(),
      rawEvents: [] as RawDaySummaryEvent[],
      loading: false,
      error: false,
      interrupted: false,
      // Drop results from a superseded request when the day or host changes.
      generation: 0,
    };
  },
  computed: {
    events(): DaySummaryEvent[] {
      const start = this.timeperiod ? new Date(this.timeperiod.start) : undefined;
      return daySummaryEventsFromQuery(this.rawEvents, start);
    },
    // The bucket ids the query would use. The store publishes query_hosts and
    // these ids together after resolving the selected host's bucket catalogue.
    bucketKey(): string {
      const b = this.activityStore.buckets;
      return JSON.stringify([b.window[0], b.afk[0], b.android, b.browser, b.stopwatch]);
    },
    // One watcher coalesces props changed by the same parent refresh. Separate
    // watchers would each send a query before generation can discard its result.
    queryKey(): string {
      return JSON.stringify([
        this.timeperiod,
        this.host,
        this.activityStore.query_hosts,
        this.bucketKey,
        this.refreshKey,
        this.filterAfk,
        this.includeAudible,
        this.includeStopwatch,
        this.filterCategories,
        this.categoryStore.classes_for_query,
        this.settingsStore.always_active_pattern,
      ]);
    },
    categoryColors(): Record<string, string> {
      const colors: Record<string, string> = {};
      for (const e of this.events) {
        if (!(e.category in colors)) {
          colors[e.category] = this.categoryStore.get_category_color([e.category]);
        }
      }
      return colors;
    },
  },
  watch: {
    queryKey: 'load',
  },
  mounted() {
    this.load();
  },
  beforeDestroy() {
    // Do not retry or apply an in-flight result after leaving the day view.
    ++this.generation;
  },
  methods: {
    async load() {
      const generation = ++this.generation;
      this.interrupted = false;
      // Never attribute the previous query's day/device/filter results to the
      // new selection, including while its replacement is pending or canceled.
      this.rawEvents = [];
      const buckets = this.activityStore.buckets;

      // ScreenTime (iOS) buckets carry titles; aw-watcher-android buckets do
      // not. Prefer ScreenTime, as the activity store's category query does.
      const iosBucket = buckets.android.find(id => id.startsWith('aw-import-screentime'));
      const androidBucket = iosBucket || buckets.android[0];
      const hasDesktopSource = Boolean(buckets.window[0] && buckets.afk[0]);

      // A route change can precede Activity.refresh() (e.g. while saving a
      // view). Invalidate immediately, but do not query the old host's buckets.
      const hosts = this.activityStore.query_hosts;
      if (
        !this.timeperiod ||
        hosts.length !== 1 ||
        hosts[0] !== this.host ||
        (!androidBucket && !hasDesktopSource)
      ) {
        // A superseded request no longer clears these itself.
        this.rawEvents = [];
        this.loading = false;
        this.error = false;
        return;
      }

      const shared = {
        categories: this.categoryStore.classes_for_query,
        filter_categories: this.filterCategories,
        filter_afk: this.filterAfk,
        include_audible: this.includeAudible,
        always_active_pattern: this.settingsStore.always_active_pattern || undefined,
      };
      const params = androidBucket
        ? {
            bid_android: androidBucket,
            isIos: Boolean(iosBucket),
            ...shared,
          }
        : {
            bid_window: buckets.window[0],
            bid_afk: buckets.afk[0],
            bid_browsers: buckets.browser,
            // Match the activity view: manually logged stopwatch time counts
            // when the user has a stopwatch bucket.
            bid_stopwatch:
              this.includeStopwatch && buckets.stopwatch.length > 0
                ? buckets.stopwatch[0]
                : undefined,
            ...shared,
          };

      this.loading = true;
      this.error = false;
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const data = await getClient().query(
              [timeperiodToStr(this.timeperiod)],
              daySummaryQuery(params),
              {
                name: 'daySummaryQuery',
              }
            );
            if (generation !== this.generation) return;
            this.rawEvents = data?.[0]?.events ?? [];
            return;
          } catch (e) {
            if (generation !== this.generation) return;
            if (e.message !== 'canceled') throw e;
            // Activity refresh can abort this request after it starts. abort()
            // installs a fresh controller, so retry once without hiding the
            // loading status. Repeated cancellation must not spin indefinitely.
            if (attempt === 1) this.interrupted = true;
          }
        }
      } catch (e) {
        if (generation !== this.generation) return;
        console.warn('Day summary query failed:', e);
        this.error = true;
        this.rawEvents = [];
      } finally {
        if (generation === this.generation) this.loading = false;
      }
    },
  },
};
</script>

<style scoped>
.day-summary-panel {
  margin: 1rem 0;
}
</style>
