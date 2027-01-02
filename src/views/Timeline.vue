<template lang="pug">
div
  h3
    | {{ $t('timeline.title') }}
    button#timeline-help.btn.btn-link.p-0.ml-2.text-muted(type="button" :aria-label="$t('common.moreInformation')")
      icon(name="question-circle")
  b-popover(target="timeline-help" triggers="hover focus click blur" placement="bottom")
    | {{ $t('timeline.intro') }}
    p.mb-0.mt-2
      a(href="https://docs.activitywatch.net/en/latest/watchers.html" target="_blank" rel="noopener") {{ $t('home.documentation') }}

  input-timeinterval(
    v-model="daterange",
    :defaultDuration="timeintervalDefaultDuration",
    :maxDuration="maxDuration",
    :allowTime="true",
    :initialStart="urlRange.start",
    :initialEnd="urlRange.end"
  ).mb-3

  // Toolbar: filters (primary), display kebab (swimlanes etc.), event count,
  // and keyboard hint. Flex-wrap so it doesn't overlap at narrow widths.
  div.timeline-toolbar.d-flex.flex-wrap.align-items-center
    details.timeline-filters.mr-2(ref="filtersDetails")
      summary.timeline-chip.timeline-chip--clickable
        icon.mr-1(name="filter")
        b {{ $t('ui.timeline.filters') }}: {{ filter_summary }}
      div.timeline-filters-panel.shadow-sm
        table
          tr
            th.pt-2.pr-3
              label(for="timeline-filter-host") {{ $t('ui.timeline.host') }}
            td
              select#timeline-filter-host.form-control.form-control-sm(v-model="filter_hostname")
                option(:value='null') {{ $t('ui.timeline.all') }}
                option(v-for="host in hosts", :value="host") {{ host }}
          tr
            th.pt-2.pr-3
              label(for="timeline-filter-client") {{ $t('ui.timeline.client') }}
            td
              select#timeline-filter-client.form-control.form-control-sm(v-model="filter_client")
                option(:value='null') {{ $t('ui.timeline.all') }}
                option(v-for="client in clients", :value="client") {{ client }}
          tr
            th.pt-2.pr-3
              label(for="timeline-filter-duration") {{ $t('ui.timeline.duration') }}
            td
              select#timeline-filter-duration.form-control.form-control-sm(v-model="filter_duration")
                option(:value='null') {{ $t('ui.timeline.all') }}
                option(:value='2') {{ $t('ui.timeline.seconds', { count: 2 }) }}
                option(:value='5') {{ $t('ui.timeline.seconds', { count: 5 }) }}
                option(:value='10') {{ $t('ui.timeline.seconds', { count: 10 }) }}
                option(:value='30') {{ $t('ui.timeline.seconds', { count: 30 }) }}
                option(:value='1 * 60') {{ $t('ui.timeline.minutes', { count: 1 }) }}
                option(:value='2 * 60') {{ $t('ui.timeline.minutes', { count: 2 }) }}
                option(:value='3 * 60') {{ $t('ui.timeline.minutes', { count: 3 }) }}
                option(:value='10 * 60') {{ $t('ui.timeline.minutes', { count: 10 }) }}
                option(:value='30 * 60') {{ $t('ui.timeline.minutes', { count: 30 }) }}
                option(:value='1 * 60 * 60') {{ $t('ui.timeline.hours', { count: 1 }) }}
                option(:value='2 * 60 * 60') {{ $t('ui.timeline.hours', { count: 2 }) }}
          tr
            th.pt-2.pr-3
              label {{ $t('activity.excludeAfk') }}:
            td
              b-form-checkbox(v-model="filter_afk" size="sm" switch)
                | {{ $t('timeline.filterAfk') }}
          tr
            th.pt-2.pr-3
              label {{ $t('ui.timeline.merge') }}
            td
              b-form-checkbox(v-model="filter_merge_similar" size="sm" switch)
                | {{ $t('timeline.mergeByApp') }}
          tr
            th.pt-2.pr-3
              label(for="timeline-filter-categories") {{ $t('ui.timeline.categories') }}
            td
              select#timeline-filter-categories.form-control.form-control-sm(@change="onCategorySelect($event)", :value="''")
                option(value="" disabled) {{ filter_categories.length > 0 ? $t('ui.workReport.addCategory') : $t('ui.timeline.all') }}
                option(v-for="cat in category_options", :key="cat.text", :value="cat.text") {{ cat.text }}
              div.mt-1(v-if="filter_categories.length > 0")
                span.badge.badge-info.mr-1(v-for="(cat, idx) in filter_categories", :key="idx")
                  | {{ categoryPathLabel(cat) }}
                  button.ml-1.close.small(@click="removeCategory(idx)", type="button", :aria-label="$t('ui.workReport.removeCategory')", style="font-size: 0.85rem; line-height: 1") &times;

    b-button-group.mr-2(size="sm")
      b-button(
        variant="outline-secondary"
        :pressed="view_mode === 'timeline'"
        @click="view_mode = 'timeline'"
      ) {{ $t('timeline.title') }}
      b-button(
        variant="outline-secondary"
        :pressed="view_mode === 'list'"
        @click="view_mode = 'list'"
      ) {{ $t('ui.timeline.list') }}

    // Display options (swimlanes, future visual toggles) tucked behind a
    // ghost kebab so they don't compete visually with Filters.
    b-dropdown.kebab-dropdown.mr-2(
      v-if="view_mode === 'timeline'"
      size="sm"
      variant="outline-secondary"
      toggle-class="border-0"
      no-caret
      right
      :title="$t('ui.timeline.displayOptions')"
      :aria-label="$t('ui.timeline.displayOptions')"
    )
      template(v-slot:button-content="")
        icon(name="ellipsis-v")
      b-dropdown-header {{ $t('ui.timeline.swimlanes') }}
      b-dropdown-item-button(
        v-for="opt in swimlaneOptions"
        :key="String(opt.value)"
        :active="swimlane === opt.value"
        @click="swimlane = opt.value"
      ) {{ opt.text }}
      b-dropdown-divider
      // Off skips the categorization query, which dominates load time with
      // many regex rules (ActivityWatch/aw-webui#1451).
      b-dropdown-item-button(
        :active="showCategorized"
        @click="toggleCategorized"
      ) {{ $t('ui.timeline.showCategorizedRow') }}

    div.timeline-chip.mr-2.text-muted
      | {{ num_events }} {{ $t('timeline.eventsShown') }}

    small.text-muted.ml-auto(v-if="view_mode === 'timeline'")
      | {{ touchScreen ? $t('timeline.touchHint') : $t('timeline.scrollHint') }}

  b-alert.mb-2(v-if="loadError", variant="danger", show, role="alert")
    | {{ $t('timeline.loadError') }}
    b-button.ml-2(size="sm", variant="outline-danger", @click="getBuckets()") {{ $t('timeline.retry') }}

  b-alert.mb-2(v-if="buckets !== null && num_events === 0", variant="warning", show)
    | {{ $t('timeline.noEvents') }}

  b-alert.mb-2(v-if="categoryError", variant="warning", show)
    | Categorized timeline unavailable. Raw bucket events are still shown.

  div(v-if="buckets !== null && view_mode === 'list'")
    // Same filtered buckets as the timeline, one chronological row per event.
    aw-timeline-event-list(:buckets="buckets", :range="daterange")
  div(v-else-if="buckets !== null")
    vis-timeline(:buckets="buckets", :categorizedEvents="categorizedEvents", :showRowLabels='true', :queriedInterval="daterange", :swimlane="swimlane", :groupGranularity="timelineGroupGranularity", :updateTimelineWindow='updateTimelineWindow', @event-saved="onEventSaved")

    aw-devonly(:reason="$t('ui.devOnly.timelineExperiment')")
      aw-calendar(:buckets="buckets", :categorizedEvents="categorizedEvents")
  // No range yet means a link asked for one that can't be shown: the control above says why.
  div(v-else-if="!loadError && daterange !== null")
    h1.aw-loading {{ $t('common.loading') }}
</template>

<script lang="ts">
import 'vue-awesome/icons/question-circle';
import 'vue-awesome/icons/filter';
import 'vue-awesome/icons/ellipsis-v';
import _ from 'lodash';
import { mapState } from 'pinia';
import { useSettingsStore } from '~/stores/settings';
import { useBucketsStore } from '~/stores/buckets';
import { getClient } from '~/util/awclient';
import { toBucketIds } from '~/util/bucketIds';
import { canonicalEvents, floodedExactBuckets, querystr_to_array } from '~/queries';
import { useCategoryStore } from '~/stores/categories';
import { matchString } from '~/util/classes';
import { getCategorizationStringFromEvent } from '~/util/color';
import { seconds_to_duration } from '~/util/time';
import { categoryPathLabel } from '~/util/categoryLabels';
import { categoryTimelineQuery, mergeCategoryIntervals } from '~/util/timelineCategories';
import { initialTimelineSeconds, isTouchScreen } from '~/util/timelinePhone';
import TimelineEventList from '~/visualizations/TimelineEventList.vue';

export default {
  name: 'Timeline',
  components: { 'aw-timeline-event-list': TimelineEventList },
  data() {
    return {
      all_buckets: null,
      hosts: null,
      buckets: null,
      categorizedEvents: [],
      categoryError: false,
      loadError: false,
      clients: null,
      fetchSeq: 0,
      daterange: null,
      maxDuration: 31 * 24 * 60 * 60,
      touchScreen: isTouchScreen(),
      filter_hostname: null,
      filter_client: null,
      filter_duration: null,
      filter_afk: false,
      filter_merge_similar: false,
      filter_categories: [],
      swimlane: null,
      view_mode: 'timeline',
      updateTimelineWindow: true,
    };
  },
  computed: {
    ...mapState(useSettingsStore, ['always_active_pattern']),
    // Range to open on, from the `start` and `end` URL query parameters.
    urlRange() {
      const query = this.$route ? this.$route.query : {};
      const param = value => (typeof value === 'string' ? value : null);
      return { start: param(query.start), end: param(query.end) };
    },
    swimlaneOptions() {
      return [
        { value: null, text: this.$t('ui.timeline.none') },
        { value: 'category', text: this.$t('ui.timeline.groupByCategory') },
        { value: 'bucketType', text: this.$t('ui.timeline.groupByBucketType') },
      ];
    },
    timelineGroupGranularity() {
      return Number(useSettingsStore().timelineGroupGranularity);
    },
    showCategorized() {
      return useSettingsStore().timelineShowCategorized !== false;
    },
    timeintervalDefaultDuration() {
      const settingsStore = useSettingsStore();
      return initialTimelineSeconds(Number(settingsStore.durationDefault));
    },
    // This does not match the chartData which is rendered in the timeline, as chartData excludes short events.
    num_events() {
      return _.sumBy(this.buckets, 'events.length');
    },
    category_options() {
      const categoryStore = useCategoryStore();
      return categoryStore.allCategoriesSelect;
    },
    filter_summary() {
      const desc = [];
      if (this.filter_hostname) {
        desc.push(this.filter_hostname);
      }
      if (this.filter_client) {
        desc.push(this.filter_client);
      }
      if (this.filter_duration > 0) {
        desc.push(seconds_to_duration(this.filter_duration));
      }
      if (this.filter_afk) {
        desc.push(this.$t('ui.timeline.afkFiltered'));
      }
      if (this.filter_merge_similar) {
        desc.push(this.$t('ui.timeline.mergedByApp'));
      }
      if (this.filter_categories.length > 0) {
        desc.push(this.$t('ui.timeline.categoriesCount', { count: this.filter_categories.length }));
      }

      if (desc.length > 0) {
        return desc.join(', ');
      }
      return this.$t('ui.timeline.none');
    },
  },
  watch: {
    daterange() {
      this.updateTimelineWindow = true;
      this.getBuckets();
    },
    filter_hostname() {
      this.updateTimelineWindow = false;
      this.getBuckets();
    },
    filter_client() {
      this.updateTimelineWindow = false;
      this.getBuckets();
    },
    filter_duration() {
      this.updateTimelineWindow = false;
      this.getBuckets();
    },
    filter_afk() {
      this.updateTimelineWindow = false;
      this.getBuckets();
    },
    filter_merge_similar() {
      this.updateTimelineWindow = false;
      this.getBuckets();
    },
    filter_categories() {
      this.updateTimelineWindow = false;
      this.getBuckets();
    },
    swimlane() {
      this.updateTimelineWindow = false;
      this.getBuckets();
    },
    showCategorized() {
      this.updateTimelineWindow = false;
      this.getBuckets();
    },
  },
  created() {
    useCategoryStore().load();
  },
  methods: {
    categoryPathLabel,
    toggleCategorized() {
      useSettingsStore()
        .update({ timelineShowCategorized: !this.showCategorized })
        .catch(e => console.error('Failed to save the Categorized row setting', e));
    },
    onCategorySelect(event) {
      const text = event.target.value;
      if (!text) return;
      const cat = this.category_options.find(c => c.text === text);
      if (cat && !this.filter_categories.some(fc => _.isEqual(fc, cat.value))) {
        this.filter_categories = [...this.filter_categories, cat.value];
      }
      event.target.value = '';
    },
    removeCategory(idx) {
      this.filter_categories = this.filter_categories.filter((_cat, i) => i !== idx);
    },
    // A saved edit changed the server's events, so the cached range is stale.
    onEventSaved: function () {
      this.fetchedRange = null;
      this.getBuckets();
    },
    getBuckets: async function () {
      if (this.daterange == null) return;

      const seq = ++this.fetchSeq;
      // Only refetch when the range changes; filters work on copies below.
      const range = this.daterange;
      if (this.fetchedRange !== range) {
        this.fetchedRange = range;
        const refreshBuckets = this.loadError;
        this.loadError = false;
        const store = useBucketsStore();
        const fetchEvents = () =>
          store.getBucketsWithEvents({
            start: range[0].format(),
            end: range[1].format(),
          });
        // A bucket may have been deleted in another tab. Retrying events against
        // the cached catalogue would fail again even though the server recovered.
        if (refreshBuckets && !this.bucketsRefreshRequest) {
          this.bucketsRefreshRequest = store.loadBuckets().finally(() => {
            this.bucketsRefreshRequest = null;
          });
        }
        // Range changes during Retry must also wait for the fresh catalogue.
        this.bucketsRequest = this.bucketsRefreshRequest
          ? this.bucketsRefreshRequest.then(() =>
              // An empty refreshed catalogue is valid; ensureLoaded would fetch it again.
              store.buckets.length === 0 ? [] : fetchEvents()
            )
          : fetchEvents();
        // Let the next call retry a failed fetch
        this.bucketsRequest.catch(() => {
          if (this.fetchedRange === range) this.fetchedRange = null;
        });
      }
      let fetched;
      try {
        fetched = await this.bucketsRequest;
      } catch (error) {
        if (seq !== this.fetchSeq) return;
        console.error('Could not load timeline events', error);
        // Don't keep showing the previous range's events under the new range.
        this.all_buckets = null;
        this.hosts = null;
        this.clients = null;
        this.buckets = null;
        this.categorizedEvents = [];
        this.categoryError = false;
        this.loadError = true;
        return;
      }
      // A newer call (range or filter change) took over while this one was loading
      if (seq !== this.fetchSeq) return;
      this.loadError = false;
      this.all_buckets = Object.freeze(fetched);

      this.hosts = this.all_buckets
        .map(a => a.hostname)
        .filter((value, index, array) => array.indexOf(value) === index);
      this.clients = this.all_buckets
        .map(a => a.client)
        .filter((value, index, array) => array.indexOf(value) === index);

      let buckets = this.all_buckets.map(bucket => ({ ...bucket }));
      if (this.filter_hostname) {
        buckets = _.filter(buckets, b => b.hostname == this.filter_hostname);
      }
      if (this.filter_client) {
        buckets = _.filter(buckets, b => b.client == this.filter_client);
      }

      // Start the category query now so it runs concurrently with the raw-row
      // filtering below, and publish raw rows without waiting for it.
      let categoryPromise: Promise<{
        events: ReturnType<typeof mergeCategoryIntervals>;
        error: boolean;
      }>;
      // `!== false`: a caller without the computed (tests) keeps the row on.
      const categoryQuery =
        this.showCategorized !== false
          ? categoryTimelineQuery(buckets, this.all_buckets, {
              categories: useCategoryStore().classes_for_query,
              filter_categories: this.filter_categories,
              always_active_pattern: this.always_active_pattern || undefined,
            })
          : null;
      if (categoryQuery) {
        categoryPromise = getClient()
          .query([`${this.daterange[0].format()}/${this.daterange[1].format()}`], categoryQuery)
          .then(data => {
            let events = mergeCategoryIntervals(data[0] || []);
            if (this.filter_duration > 0) {
              events = events.filter(e => e.duration >= this.filter_duration);
            }
            return { events, error: false };
          })
          .catch(error => {
            console.warn('Categorized timeline query failed:', error);
            return { events: [], error: true };
          });
      } else {
        categoryPromise = Promise.resolve({ events: [], error: false });
      }

      // AFK filtering: use query engine to filter window events by AFK status.
      // It replaces window events with a fresh query result, so it must run
      // before the duration/category filters or it would undo them.
      if (this.filter_afk) {
        buckets = await this._applyAfkFilter(buckets);
      }

      if (this.filter_categories.length > 0) {
        const categoryStore = useCategoryStore();
        const allCats = categoryStore.classes;
        for (const bucket of buckets) {
          // Skip AFK buckets — they don't have meaningful categorization
          if (bucket.type === 'afkstatus') continue;
          bucket.events = _.filter(bucket.events, e => {
            const str = getCategorizationStringFromEvent(bucket, e);
            if (str === null) return true; // Keep events from unknown bucket types
            const matched = matchString(str, allCats, e);
            const eventCat = matched ? matched.name : ['Uncategorized'];
            // Check if the event's category matches any selected filter category
            // (including parent matches: selecting "Work" also shows "Work > Programming")
            return this.filter_categories.some(filterCat =>
              _.isEqual(eventCat.slice(0, filterCat.length), filterCat)
            );
          });
        }
      }

      // Merge adjacent events by app name for window buckets.
      // Runs after the AFK and category filters so merges operate on
      // already-filtered events.
      // Reduces visual clutter from apps that produce many small events (e.g.
      // Adobe Illustrator's TAB key toggling UI panels). See: activitywatch#1165
      if (this.filter_merge_similar) {
        buckets = this._applyMergeSimilar(buckets);
      }

      // Duration filter last, on the events actually drawn, as the categorized
      // row does (merge, then filter). Filtering before Merge similar dropped
      // short events that merge into a long block (#1343 item 3).
      if (this.filter_duration > 0) {
        for (const bucket of buckets) {
          bucket.events = _.filter(bucket.events, e => e.duration >= this.filter_duration);
        }
      }

      if (seq !== this.fetchSeq) return;
      // Raw rows are ready; publish them before awaiting the category query.
      // Clear the old category row so it can never be paired with a new range.
      this.categorizedEvents = [];
      this.categoryError = false;
      // Frozen to keep the event graph out of Vue's deep observation.
      this.buckets = Object.freeze(buckets);

      const categoryResult = await categoryPromise;
      if (seq !== this.fetchSeq) return;
      this.categorizedEvents = categoryResult.events;
      this.categoryError = categoryResult.error;
    },

    // Merges adjacent events with the same app name within window buckets.
    // This collapses rapid title changes (e.g. toggling UI panels) into single
    // blocks per app, fixing timeline flooding for apps like Adobe Illustrator.
    _applyMergeSimilar: function (buckets) {
      return buckets.map(bucket => {
        if (bucket.type !== 'currentwindow' || !bucket.events || bucket.events.length <= 1) {
          return bucket;
        }

        const sorted = [...bucket.events].sort(
          (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
        );

        const merged = [];
        let current = { ...sorted[0] };

        for (let i = 1; i < sorted.length; i++) {
          const next = sorted[i];
          const currentEnd = new Date(current.timestamp).getTime() + current.duration * 1000;
          const nextStart = new Date(next.timestamp).getTime();
          const gap = nextStart - currentEnd;

          // Merge if same app and gap is small (< 30 seconds)
          if (current.data?.app && current.data.app === next.data?.app && gap < 30000) {
            const nextEnd = nextStart + next.duration * 1000;
            current.duration =
              (Math.max(currentEnd, nextEnd) - new Date(current.timestamp).getTime()) / 1000;
            // A merged bar spans several stored events, so it must not carry
            // the first one's id: clicking it would open the editor for that
            // event alone. Without an id the timeline skips the editor.
            delete current.id;
          } else {
            merged.push(current);
            current = { ...next };
          }
        }
        merged.push(current);

        return { ...bucket, events: merged };
      });
    },

    // Replaces raw window bucket events with AFK-filtered events via aw query engine.
    // Also hides AFK status buckets since they're used for filtering, not display.
    _applyAfkFilter: async function (buckets) {
      const bucketsStore = useBucketsStore();
      const result = [];
      // A host's window buckets carry the always-active rule into not_afk,
      // so every row on that host is cut by the same active periods. Look them
      // up before display filters: a browser-only view hides the window row.
      const windowByHost = {};
      for (const bucket of this.all_buckets) {
        if (bucket.type === 'currentwindow' && bucket.hostname) {
          (windowByHost[bucket.hostname] ||= []).push(bucket.id);
        }
      }

      for (const bucket of buckets) {
        // Hide AFK status buckets when AFK filtering is active
        if (bucket.type === 'afkstatus') {
          continue;
        }

        // Window rows and every other watcher row on a host with an AFK bucket
        // (browser, editor, ...) are cut to not-afk time. Stopwatch rows are
        // deliberate user entries, so they stay as recorded.
        if (bucket.hostname && bucket.type !== 'general.stopwatch') {
          const afkBucketIds = toBucketIds(bucketsStore.bucketsAFK(bucket.hostname));
          if (afkBucketIds) {
            try {
              const filteredEvents =
                bucket.type === 'currentwindow'
                  ? await this._queryAfkFilteredEvents(bucket.id, afkBucketIds)
                  : await this._queryAfkFilteredBucket(
                      bucket.id,
                      afkBucketIds,
                      toBucketIds(windowByHost[bucket.hostname] || [])
                    );
              // Intersected bars may be clipped or split copies of stored events.
              // Strip ids so the editor cannot save a fragment over the original.
              // Copy events to avoid mutating frozen query results/all_buckets.
              const displayEvents = filteredEvents.map(event => {
                const copy = { ...event };
                delete copy.id;
                return copy;
              });
              result.push({ ...bucket, events: displayEvents });
              continue;
            } catch (e) {
              console.warn('AFK filter query failed, falling back to raw events:', e);
            }
          }
        }

        // Keep other buckets unchanged
        result.push(bucket);
      }

      return result;
    },

    // Events of a non-window bucket, cut to the host's not-afk periods. With a
    // window bucket the periods come from canonicalEvents, so always_active
    // apps count as active here too; without one, from the AFK bucket alone.
    _queryAfkFilteredBucket: async function (bucketId, afkBucketId, windowBucketId) {
      const notAfk = windowBucketId
        ? canonicalEvents({
            bid_window: windowBucketId,
            bid_afk: afkBucketId,
            filter_afk: true,
            always_active_pattern: this.always_active_pattern || undefined,
            categories: [],
            filter_categories: null,
          })
        : `not_afk = filter_keyvals(${floodedExactBuckets(afkBucketId)}, "status", ["not-afk"]);`;
      const queryCode =
        notAfk +
        `\nRETURN = filter_period_intersect(query_bucket(${JSON.stringify(bucketId)}), not_afk);`;

      const start = this.daterange[0].format();
      const end = this.daterange[1].format();
      const data = await getClient().query([`${start}/${end}`], querystr_to_array(queryCode));
      return data[0] || [];
    },

    // Runs a canonicalEvents query to get window events filtered by AFK status,
    // respecting the user's always_active_pattern setting.
    _queryAfkFilteredEvents: async function (windowBucketId, afkBucketId) {
      const queryCode =
        canonicalEvents({
          bid_window: windowBucketId,
          bid_afk: afkBucketId,
          filter_afk: true,
          always_active_pattern: this.always_active_pattern || undefined,
          categories: [],
          filter_categories: null,
        }) + '\nRETURN = events;';

      const queryArray = querystr_to_array(queryCode);

      const start = this.daterange[0].format();
      const end = this.daterange[1].format();
      const timeperiods = [`${start}/${end}`];

      const data = await getClient().query(timeperiods, queryArray);
      return data[0] || [];
    },
  },
};
</script>

<style scoped>
.timeline-toolbar {
  row-gap: 0.5rem;
  margin-bottom: 0.5rem;
}

.timeline-chip {
  display: inline-flex;
  align-items: center;
  border: 1px solid #dee2e6;
  border-radius: 0.25rem;
  background: #fff;
  padding: 0.375rem 0.625rem;
  font-size: 0.875rem;
  line-height: 1.25;
}

.timeline-chip--clickable {
  cursor: pointer;
  user-select: none;
}

.timeline-chip--clickable:hover {
  background: #f8f9fa;
}

.timeline-filters {
  position: relative;
}

.timeline-filters > summary {
  list-style: none;
}

.timeline-filters > summary::-webkit-details-marker {
  display: none;
}

.timeline-filters-panel {
  display: none;
  position: absolute;
  left: 0;
  top: calc(100% + 4px);
  background: #fff;
  border: 1px solid #dee2e6;
  border-radius: 0.375rem;
  padding: 0.75rem 1rem;
  z-index: 100;
  min-width: 320px;
}

.timeline-filters[open] .timeline-filters-panel {
  display: block;
}
</style>
