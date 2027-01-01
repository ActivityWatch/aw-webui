<template lang="pug">
div(v-if="editable || !activityStore.buckets.loaded || has_prerequisites || !settingsStore.hideUnsupportedVisualizations")
  h5
    icon.handle(name="bars" v-if="editable" style="opacity: 0.6; cursor: grab;")
    | {{ is_known_type ? visualizations[type].title : type }}
  div(v-if="editable").vis-style-dropdown-btn
    b-dropdown.mr-1(size="sm" variant="outline-secondary" right)
      template(v-slot:button-content="")
        icon(name="cog")
      b-dropdown-item(v-for="t in types" :key="t" variant="outline-secondary" @click="$emit('onTypeChange', id, t)")
        | {{ visualizations[t].title }} #[span.small.text-warning(v-if="!visualizations[t].available") {{ $t('visualizations.noData') }}]
    //- The clock draws at a fixed size, so it is always full width.
    b-dropdown.mr-1(v-if="type != 'sunburst_clock'" size="sm" variant="outline-secondary" right :title="$t('visualizations.width')")
      template(v-slot:button-content="")
        icon(name="arrows-alt-h")
      b-dropdown-header {{ $t('visualizations.width') }}
      b-dropdown-item(v-for="w in widths" :key="String(w.value)" :active="w.value === activeWidth" @click="$emit('onWidthChange', id, w.value)")
        | {{ $t(w.label) }}
    b-button.p-0(size="sm", variant="outline-danger" @click="$emit('onRemove', id)")
      icon(name="times")

  div(v-if="!supports_period")
    b-alert.small.px-2.py-1(show variant="warning")
      | {{ $t('visualizations.unsupportedPeriod') }}

  div(v-if="!is_known_type")
    b-alert.small.px-2.py-1(show variant="warning")
      | {{ $t('visualizations.unknownType') }}

  //- Missing data would otherwise read as still loading, or as nothing recorded.
  div(v-else-if="load_failed")
    b-alert.small.px-2.py-1(show variant="warning" data-testid="vis-load-failed")
      | {{ $t('common.requestFailed') }}

  div(v-else-if="activityStore.buckets.loaded")
    // Check data prerequisites
    div(v-if="!has_prerequisites")
      b-alert.small.px-2.py-1(show variant="warning")
        | {{ $t('visualizations.missingWatcher') }}
        | #[a(href="https://docs.activitywatch.net/en/latest/watchers.html") {{ $t('visualizations.docLink') }}]

    div(v-if="type == 'top_apps'")
      aw-summary(:fields="activityStore.window.top_apps",
                 :namefunc="e => e.data.app",
                 :colorfunc="e => e.data['$category'] || e.data.app",
                 with_limit)
    div(v-if="type == 'top_titles' && !activityStore.android.available")
      aw-summary(:fields="activityStore.window.top_titles",
                 :namefunc="e => e.data.title",
                 :colorfunc="e => e.data['$category']",
                 with_limit)
    div(v-if="type == 'top_bundle_ids' && activityStore.ios.available")
      aw-summary(:fields="activityStore.window.top_titles",
                 :namefunc="e => e.data.classname",
                 :colorfunc="e => e.data.app",
                 with_limit)
    b-alert.small.px-2.py-1(v-if="isBrowserVis && browserAllowlistMiss" show variant="info")
      | {{ $t('activity.browserAllowlistMiss') }}
    div(v-if="type == 'top_domains'")
      aw-summary(:fields="activityStore.browser.top_domains",
                 :namefunc="e => e.data.$domain",
                 :colorfunc="e => e.data.$domain",
                 with_limit)
    div(v-if="type == 'top_urls'")
      aw-summary(:fields="activityStore.browser.top_urls",
                 :namefunc="e => e.data.url",
                 :colorfunc="e => e.data.$domain",
                 with_limit)
    div(v-if="type == 'top_browser_titles'")
      aw-summary(:fields="activityStore.browser.top_titles",
                 :namefunc="e => e.data.title",
                 :colorfunc="e => e.data.$domain",
                 with_limit)
    div(v-if="type == 'top_editor_files'")
      aw-summary(:fields="activityStore.editor.top_files",
                 :namefunc="top_editor_files_namefunc",
                 :hoverfunc="top_editor_files_hoverfunc",
                 :colorfunc="e => e.data.language",
                 with_limit)
    div(v-if="type == 'top_editor_languages'")
      aw-summary(:fields="activityStore.editor.top_languages",
                 :namefunc="e => e.data.language",
                 :colorfunc="e => e.data.language",
                 with_limit)
    div(v-if="type == 'top_editor_projects'")
      aw-summary(:fields="activityStore.editor.top_projects",
                 :namefunc="top_editor_projects_namefunc",
                 :hoverfunc="top_editor_projects_hoverfunc",
                 :colorfunc="e => e.data.language",
                 with_limit)
    div(v-if="type == 'top_categories'")
      aw-summary(:fields="activityStore.category.top",
                 :namefunc="e => categoryPathLabel(e.data['$category'])",
                 :colorfunc="e => e.data['$category']",
                 :linkfunc="e => categoryLink(e.data['$category'])",
                 with_limit)
    div(v-if="type == 'category_tree'")
      aw-categorytree(:events="activityStore.category.top")
    div(v-if="type == 'category_sunburst'")
      aw-sunburst-categories(:data="top_categories_hierarchy", :style="{ height: sunburstHeight }")
    div(v-if="type == 'timeline_barchart'")
      aw-timeline-barchart(:datasets="datasets", :timeperiod_start="activityStore.query_options.timeperiod.start", :timeperiod_length="activityStore.query_options.timeperiod.length", :timeperiod_offset="activityStore.query_options.timeperiod.offset", :clamp_hourly="true", style="height: 100")
    div(v-if="type == 'sunburst_clock' && isSingleDay")
      aw-sunburst-clock(:date="activityStore.query_options.timeperiod.start", :afkBucketId="clock_buckets.afk", :windowBucketId="clock_buckets.window")
    div(v-if="type == 'custom_vis'")
      aw-custom-vis(:visname="props.visname" :title="props.title")
    div(v-if="type == 'vis_timeline' && isSingleDay")
      vis-timeline(:buckets="timeline_buckets", :showRowLabels='true', :queriedInterval="timeline_daterange")
    div(v-if="type == 'score'")
      aw-score()
    div(v-if="type == 'top_stopwatches'")
      aw-summary(:fields="activityStore.stopwatch.top_stopwatches",
                 :namefunc="e => e.data.label",
                 :colorfunc="e => e.data.label",
                 with_limit)
    div(v-if="type == 'top_bucket_data'")
      aw-top-bucket-data(
        :initialBucketId="props ? props.bucketId : ''",
        :initialField="props ? props.field : ''",
        :initialCustomField="props ? props.customField : ''",
        :disabled="disabled",
        @update-props="onWatcherPropsChange"
      )
</template>

<style lang="scss">
.vis-style-dropdown-btn {
  position: absolute;
  top: 0.8em;
  right: 0.8em;

  .btn {
    border: 0;
  }
}
</style>

<script lang="ts">
import _ from 'lodash';
import 'vue-awesome/icons/arrows-alt-h';
import 'vue-awesome/icons/cog';
import 'vue-awesome/icons/times';
import 'vue-awesome/icons/bars';

import { buildBarchartDataset } from '~/util/datasets';

// TODO: Move this somewhere else
import { build_category_hierarchy } from '~/util/classes';

import { useActivityStore } from '~/stores/activity';
import { toBucketIds } from '~/util/bucketIds';
import { useCategoryStore } from '~/stores/categories';
import { useBucketsStore } from '~/stores/buckets';
import { useViewsStore } from '~/stores/views';
import { useSettingsStore } from '~/stores/settings';
import { isBrowserAllowlistMiss } from '~/util/browserAllowlist';
import { isExactTimeperiod, timeperiodEnd } from '~/util/timeperiod';
import { categoryPathLabel } from '~/util/categoryLabels';
import { pathBasename } from '~/util/paths';

import moment from 'moment';

function pick_subname_as_name(c) {
  c.name = c.subname;
  c.children = c.children.map(pick_subname_as_name);
  return c;
}

export default {
  name: 'aw-selectable-vis',
  props: {
    id: Number,
    type: String,
    props: Object,
    width: { type: Number, default: null },
    viewId: { type: String, default: '' },
    editable: { type: Boolean, default: true },
    disabled: { type: Boolean, default: false },
  },
  data: function () {
    return {
      activityStore: useActivityStore(),
      categoryStore: useCategoryStore(),
      settingsStore: useSettingsStore(),

      types: [
        'top_apps',
        'top_titles',
        'top_bundle_ids',
        'top_domains',
        'top_urls',
        'top_browser_titles',
        'top_categories',
        'category_tree',
        'category_sunburst',
        'top_editor_files',
        'top_editor_languages',
        'top_editor_projects',
        'timeline_barchart',
        'sunburst_clock',
        'custom_vis',
        'vis_timeline',
        'score',
        'top_stopwatches',
        'top_bucket_data',
      ],
      top_editor_files_namefunc: e => pathBasename(e.data.file || ''),
      top_editor_files_hoverfunc: e => {
        return 'file: ' + e.data.file + '\n' + 'project: ' + e.data.project;
      },
      top_editor_projects_namefunc: e => pathBasename(e.data.project || ''),
      top_editor_projects_hoverfunc: e => e.data.project,
      timeline_buckets: null,
    };
  },
  computed: {
    // With several devices selected, the clock shows the first one.
    clock_buckets: function () {
      const { query_hosts, buckets } = this.activityStore;
      const pick = ids => toBucketIds(query_hosts.length > 1 ? ids.slice(0, 1) : ids);
      return { afk: pick(buckets.afk), window: pick(buckets.window) };
    },
    // Only 1|2|3 are selectable; any other stored value renders as the type
    // default, so the menu must highlight Automatic for it too.
    activeWidth() {
      return [1, 2, 3].includes(this.width) ? this.width : null;
    },
    // The sunburst draws at the smaller of its width and height, so a wider card
    // only helps if it also gets taller. Capped by the viewport for phones,
    // where every card is full width.
    sunburstHeight() {
      return { 1: 'min(36em, 85vw)', 2: 'min(28em, 85vw)' }[this.activeWidth] || '20em';
    },
    widths() {
      return [
        { value: null, label: 'visualizations.widthAuto' },
        { value: 1, label: 'visualizations.widthFull' },
        { value: 2, label: 'visualizations.widthHalf' },
        { value: 3, label: 'visualizations.widthThird' },
      ];
    },
    visualizations: function () {
      return {
        top_apps: {
          title: this.$t('visualizations.topApps'),
          available: this.activityStore.window.available || this.activityStore.android.available,
        },
        top_titles: {
          title: this.$t('visualizations.topTitles'),
          available: this.activityStore.window.available,
        },
        top_bundle_ids: {
          title: this.$t('ui.visualizations.bundleIds'),
          available: this.activityStore.ios.available,
        },
        top_domains: {
          title: this.$t('visualizations.topDomains'),
          available: this.activityStore.browser.available,
        },
        top_urls: {
          title: this.$t('visualizations.topUrls'),
          available: this.activityStore.browser.available,
        },
        top_browser_titles: {
          title: this.$t('visualizations.topBrowserTitles'),
          available: this.activityStore.browser.available,
        },
        top_editor_files: {
          title: this.$t('visualizations.topEditorFiles'),
          available: this.activityStore.editor.available,
        },
        top_editor_languages: {
          title: this.$t('visualizations.topEditorLanguages'),
          available: this.activityStore.editor.available,
        },
        top_editor_projects: {
          title: this.$t('visualizations.topEditorProjects'),
          available: this.activityStore.editor.available,
        },
        top_categories: {
          title: this.$t('visualizations.topCategories'),
          available: this.activityStore.category.available,
        },
        category_tree: {
          title: this.$t('visualizations.categoryTree'),
          available: this.activityStore.category.available,
        },
        category_sunburst: {
          title: this.$t('visualizations.categorySunburst'),
          available: this.activityStore.category.available,
        },
        timeline_barchart: {
          title: this.$t('visualizations.timelineBarchart'),
          available: true,
        },
        sunburst_clock: {
          title: this.$t('visualizations.sunburstClock'),
          available: this.activityStore.window.available && this.activityStore.active.available,
        },
        vis_timeline: {
          title: this.$t('visualizations.dailyTimeline'),
          available: true,
        },
        custom_vis: {
          title: this.$t('visualizations.customVis'),
          available: true, // TODO: Implement
        },
        score: {
          title: this.$t('visualizations.score'),
          available: this.activityStore.category.available,
        },
        top_stopwatches: {
          title: this.$t('visualizations.topStopwatches'),
          available: this.activityStore.stopwatch.available,
        },
        top_bucket_data: {
          title: this.$t('visualizations.topBucketData'),
          available: true,
        },
      };
    },
    // A view saved by another version, or imported, can hold a type this one doesn't have.
    is_known_type() {
      return this.types.includes(this.type);
    },
    has_prerequisites() {
      return this.is_known_type && this.visualizations[this.type].available;
    },
    // Whether the query behind this card failed, leaving it without data.
    load_failed() {
      const store = this.activityStore;
      // Which watchers there are isn't known before the buckets are loaded.
      if (store.buckets.loaded && !this.has_prerequisites) return false;
      // Only the desktop query asks for stopwatches, and only if told to. Their
      // bucket counts as available on every host.
      const stopwatches_queried =
        !store.buckets.loaded || (store.window.available && store.query_options?.include_stopwatch);
      const [section, data] =
        {
          top_apps: ['main', store.window.top_apps],
          top_titles: ['main', store.window.top_titles],
          top_bundle_ids: ['main', store.window.top_titles],
          top_domains: ['main', store.browser.top_domains],
          top_urls: ['main', store.browser.top_urls],
          top_browser_titles: ['main', store.browser.top_titles],
          top_categories: ['main', store.category.top],
          category_tree: ['main', store.category.top],
          category_sunburst: ['main', store.category.top],
          score: ['main', store.category.top],
          // Empty rather than null until the query answers
          top_stopwatches: [
            'main',
            stopwatches_queried && !store.stopwatch.top_stopwatches?.length ? null : true,
          ],
          top_editor_files: ['editor', store.editor.top_files],
          top_editor_languages: ['editor', store.editor.top_languages],
          top_editor_projects: ['editor', store.editor.top_projects],
          timeline_barchart: ['category_history', store.category.by_period],
        }[this.type] || [];
      return data === null && store.failed_sections.includes(section);
    },
    isBrowserVis() {
      return ['top_domains', 'top_urls', 'top_browser_titles'].includes(this.type);
    },
    browserAllowlistMiss() {
      return isBrowserAllowlistMiss(this.activityStore.browser);
    },
    supports_period: function () {
      if (this.type == 'sunburst_clock' || this.type == 'vis_timeline') {
        return this.isSingleDay;
      }
      return true;
    },
    top_categories_hierarchy: function () {
      const top_categories = this.activityStore.category.top;
      if (top_categories) {
        const categories = top_categories.map(c => {
          return { name: c.data.$category, size: c.duration };
        });

        return {
          name: 'All',
          children: build_category_hierarchy(categories).map(c => pick_subname_as_name(c)),
        };
      } else {
        return null;
      }
    },
    datasets: function () {
      // Return empty array if not loaded
      if (!this.activityStore.category.by_period) return [];

      const datasets = buildBarchartDataset(
        this.activityStore.category.by_period,
        this.categoryStore.classes
      );

      // Return dataset if data found, else return null (indicating no data)
      if (datasets.length > 0) return datasets;
      else return null;
    },
    date: function () {
      let date = this.activityStore.query_options.date;
      if (!date) {
        date = this.activityStore.query_options.timeperiod.start;
      }
      return date;
    },
    timeline_daterange: function () {
      if (this.activityStore.query_options === null) return null;
      // The timeline only supports whole days; never fetch a full day for an exact interval
      if (isExactTimeperiod(this.activityStore.query_options.timeperiod)) return null;

      const period = this.activityStore.query_options.timeperiod;
      return [moment(period.start), timeperiodEnd({ ...period, length: [1, 'day'] })];
    },
    isSingleDay: function () {
      return _.isEqual(this.activityStore.query_options.timeperiod.length, [1, 'day']);
    },
  },
  watch: {
    timeline_daterange: async function () {
      await this.getTimelineBuckets();
    },
    type: async function (newType) {
      if (newType == 'vis_timeline') await this.getTimelineBuckets();
    },
  },
  mounted: async function () {
    if (this.type == 'vis_timeline') {
      await this.getTimelineBuckets();
    }
  },
  methods: {
    categoryPathLabel,
    categoryLink(path: string[]) {
      return this.$router.resolve({ path: this.$route.path, query: { categoryPath: path } }).href;
    },
    onWatcherPropsChange(newProps) {
      if (!this.viewId || this.disabled) return;
      const mergedProps = { ...(this.props || {}), ...newProps };
      useViewsStore().editView({
        view_id: this.viewId,
        el_id: this.id,
        type: this.type,
        props: mergedProps,
      });
    },
    getTimelineBuckets: async function () {
      if (this.type != 'vis_timeline') return;
      if (!this.timeline_daterange) return;

      await useBucketsStore().ensureLoaded();
      this.timeline_buckets = Object.freeze(
        await useBucketsStore().getBucketsWithEvents({
          start: this.timeline_daterange[0].format(),
          end: this.timeline_daterange[1].format(),
        })
      );
    },
  },
};
</script>
