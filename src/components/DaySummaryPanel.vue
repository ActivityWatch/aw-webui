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
    filterAfk: {
      type: Boolean,
      default: true,
    },
    includeAudible: {
      type: Boolean,
      default: true,
    },
    filterCategories: {
      type: Array as () => string[] | null,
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
      // Drop results from a superseded request when the day or host changes.
      generation: 0,
    };
  },
  computed: {
    events(): DaySummaryEvent[] {
      return daySummaryEventsFromQuery(this.rawEvents);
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
    timeperiod: 'load',
    host: 'load',
    filterAfk: 'load',
    includeAudible: 'load',
    filterCategories: 'load',
    'activityStore.buckets.loaded': 'load',
  },
  mounted() {
    this.load();
  },
  methods: {
    async load() {
      const generation = ++this.generation;
      const buckets = this.activityStore.buckets;

      // ScreenTime (iOS) buckets carry titles; aw-watcher-android buckets do
      // not. Prefer ScreenTime, as the activity store's category query does.
      const iosBucket = buckets.android.find(id => id.startsWith('aw-import-screentime'));
      const androidBucket = iosBucket || buckets.android[0];
      const hasDesktopSource = Boolean(buckets.window[0] && buckets.afk[0]);

      if (!this.timeperiod || (!androidBucket && !hasDesktopSource)) {
        this.rawEvents = [];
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
            ...shared,
          };

      this.loading = true;
      this.error = false;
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
