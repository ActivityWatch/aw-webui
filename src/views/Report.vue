<template lang="pug">
div
  h3 {{ $t('report.title') }}

  | {{ $t('report.description') }}

  b-alert.mt-2(variant="warning" show)
    | {{ $t('report.earlyDev') }}

  b-alert(v-if="error" show variant="danger")
    | {{error}}

  aw-select-categories-or-pattern(v-model="filterCategories" @update:mode="filterMode = $event")
    template(v-slot:input-group-append="")
      b-button(type="button", @click="generate()" variant="success" :disabled="!has_pattern")
        icon(name="search")
        | {{ $t('report.generate') }}

  div.d-flex.mt-1
    span.mr-auto.small.text-muted {{ $t('ui.search.hostname') }}: {{queryOptions.hostname}}
    b-button.border-0(size="sm", variant="outline-dark" @click="show_options = !show_options")
      span(v-if="!show_options")
        | #[icon(name="angle-double-down")] {{ $t('ui.search.showOptions') }}
      span(v-else)
        | #[icon(name="angle-double-up")] {{ $t('ui.search.hideOptions') }}

  div(v-show="show_options")
    h4 {{ $t('report.options') }}
    aw-query-options(v-model="queryOptions")

  div(v-if="status == 'searching'")
    div #[icon(name="spinner" pulse)] {{ $t('ui.search.searching') }}


  div(v-if="events != null")
    hr

    div.d-flex
      div.flex-fill
        | {{ $t('report.foundEvents', { count: events.length, seconds: (queryTime / 1000).toFixed(2) }) }}
      div
        b-input-group(size="sm")
          b-input-group-prepend
            b-input-group-text
              icon(name="save")
              .mx-1 {{ $t('ui.report.exportAs') }}
          b-input-group-append
            b-button(type="button", @click="export_csv()" variant="outline-dark")
              | {{ $t('report.csv') }}
            b-button(type="button", @click="export_json()" variant="outline-dark")
              | {{ $t('ui.report.json') }}

    hr

    vis-timeline(:events="events.slice(0, 500)" :queriedInterval="result.interval" filterShortEvents=true)
    div.small.text-muted(v-if="events.length > 500")
      | {{ $t('ui.report.recentEvents', { shown: 500, total: events.length }) }}

    hr

    aw-timeline-barchart(v-if="datasets.length" :datasets="datasets" :timeperiod_start="result.period.start" :timeperiod_length="result.period.length" :height="100")

    hr

    aw-selectable-eventview(
      :events="events",
      deletable,
      :deleting="deletingEvents",
      :delete-remaining="deleteRemaining",
      @delete="deleteEvent",
      @delete-selected="deleteSelectedEvents"
    )

    hr

    div
      | {{ $t('search.notFound') }}
      br
      | {{ $t('search.addWeek') }} #[b-button(size="sm" variant="outline-dark" @click="extendByWeek()") {{ $t('search.addWeekBtn') }}]

</template>

<style scoped lang="scss"></style>

<script lang="ts">
import _ from 'lodash';
import moment from 'moment';

import 'vue-awesome/icons/search';
import 'vue-awesome/icons/save';
import 'vue-awesome/icons/spinner';
import 'vue-awesome/icons/angle-double-down';
import 'vue-awesome/icons/angle-double-up';

import { canonicalEvents, querystr_to_array } from '~/queries';
import { reportChartDatasets } from '~/util/reportChart';
import { TimePeriod } from '~/util/timeperiod';

import { useCategoryStore } from '~/stores/categories';
import { useBucketsStore } from '~/stores/buckets';

import { deleteEvent as deleteEventRequest, getClient } from '~/util/awclient';
import { downloadFile, reportEventsCsv } from '~/util/export';

export default {
  name: 'Report',
  data() {
    return {
      categoryStore: useCategoryStore(),
      bucketsStore: useBucketsStore(),

      result: null,
      generation: 0,

      status: null,
      queryTime: null,
      error: '',
      deletingEvents: false,
      deleteRemaining: 0,

      // Options
      show_options: false,
      queryOptions: {},
      filterCategories: [],
      filterMode: 'categories',
    };
  },
  computed: {
    has_pattern: function () {
      return this.filterCategories.length > 0;
    },
    events: function () {
      return this.result ? this.result.events : null;
    },
    datasets: function () {
      return this.result ? this.result.datasets : [];
    },
  },
  mounted: async function () {
    await this.bucketsStore.ensureLoaded();
  },
  methods: {
    generate: async function () {
      const generation = ++this.generation;
      this.status = 'searching';
      const time = moment();
      try {
        // Controls remain editable; all result data belongs to this resolved request.
        const options = _.cloneDeep(this.queryOptions);
        const selected = _.cloneDeep(this.filterCategories);
        // The server assigns the deepest matching rule, so unselected rules must
        // compete too. Otherwise their events are counted as a selected category.
        const categories =
          this.filterMode === 'custom'
            ? selected
            : _.cloneDeep(this.categoryStore.classes_for_query);
        const classes = _.cloneDeep(this.categoryStore.classes);
        const start = moment(options.start);
        const end = moment(options.stop);
        if (!start.isValid() || !end.isValid() || !end.isAfter(start)) {
          throw new Error('Report end must be after its start.');
        }
        const period: TimePeriod = {
          start: start.format(),
          length: [end.diff(start), 'milliseconds'],
        };
        const desktopBuckets = this.bucketsStore.desktopBucketIds(options.hostname);
        const loadedBucketIds = this.bucketsStore.bucketsWindow?.(options.hostname) ?? [];
        const bucketIds = loadedBucketIds.length
          ? loadedBucketIds
          : Array.isArray(desktopBuckets.bid_window)
          ? desktopBuckets.bid_window
          : [desktopBuckets.bid_window];
        const timeperiods = [start.format() + '/' + end.format()];
        const bucketResults = await Promise.all(
          bucketIds.map(bucketId => {
            const query =
              canonicalEvents({
                ...desktopBuckets,
                bid_window: bucketId,
                filter_afk: options.filter_afk,
                categories,
                filter_categories: selected.map(c => c[0]),
              }) + '; RETURN = events;';
            return getClient().query(timeperiods, querystr_to_array(query));
          })
        );
        if (generation !== this.generation) return;
        const events = _.orderBy(
          bucketResults.flatMap((result, index) =>
            (result[0] ?? []).map(event => ({ ...event, _bucket_id: bucketIds[index] }))
          ),
          ['timestamp'],
          ['desc']
        );
        const datasets = reportChartDatasets(events, period, classes);
        this.result = { events, datasets, period, interval: [start, end] };
        this.error = '';
        this.queryTime = moment().diff(time);
      } catch (e) {
        if (generation !== this.generation) return;
        console.error(e);
        this.error = e?.response?.data?.message || e?.message || this.$t('common.requestFailed');
      } finally {
        if (generation === this.generation) this.status = null;
      }
    },

    async export_json() {
      const data = JSON.stringify(this.events, null, 2);
      await downloadFile('events.json', data, 'application/json');
    },

    async export_csv() {
      await downloadFile('events.csv', reportEventsCsv(this.events), 'text/csv');
    },

    extendByWeek() {
      this.queryOptions.start = moment(this.queryOptions.start)
        .subtract(1, 'week')
        .format('YYYY-MM-DD');
      this.generate();
    },
    deleteEvent: async function (event) {
      if (!window.confirm(this.$t('ui.eventView.confirmDelete'))) return;
      try {
        await deleteEventRequest(getClient(), event._bucket_id, event.id);
        this.updateResultEvents(this.result.events.filter(e => e !== event));
      } catch (e) {
        this.error = e?.response?.data?.message || e?.message || String(e);
      }
    },
    updateResultEvents: function (events) {
      this.result = {
        ...this.result,
        events,
        datasets: reportChartDatasets(events, this.result.period, this.categoryStore.classes),
      };
    },
    deleteSelectedEvents: async function (events) {
      const message = this.$t('ui.eventView.confirmDeleteSelected', { count: events.length });
      if (!window.confirm(message)) return;
      this.deletingEvents = true;
      this.deleteRemaining = events.length;
      let deletionError = '';
      try {
        for (let i = 0; i < events.length; i += 10) {
          const batch = events.slice(i, i + 10);
          const results = await Promise.allSettled(
            batch.map(event => deleteEventRequest(getClient(), event._bucket_id, event.id))
          );
          const deleted = batch.filter((event, index) => results[index].status === 'fulfilled');
          const keys = new Set(deleted.map(event => `${event._bucket_id}:${event.id}`));
          this.updateResultEvents(
            this.result.events.filter(event => !keys.has(`${event._bucket_id}:${event.id}`))
          );
          this.deleteRemaining -= deleted.length;
          const failure = results.find(result => result.status === 'rejected');
          if (failure && failure.status === 'rejected' && !deletionError) {
            deletionError =
              failure.reason?.response?.data?.message ||
              failure.reason?.message ||
              String(failure.reason);
          }
        }
      } catch (e) {
        deletionError = e?.response?.data?.message || e?.message || String(e);
      }
      try {
        await this.generate();
        if (deletionError) {
          this.error = this.error ? `${deletionError}; ${this.error}` : deletionError;
        }
      } finally {
        this.deletingEvents = false;
        this.deleteRemaining = 0;
      }
    },
  },
};
</script>
