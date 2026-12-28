<template lang="pug">
div
  h3 {{ $t('search.title') }}

  b-alert(v-if="error" show variant="danger")
    | {{error}}

  b-input-group(size="lg")
    b-input(v-model="pattern" v-on:keyup.enter="search()" :placeholder="$t('ui.search.regexPlaceholder')")
    b-input-group-append
      b-button(type="button", @click="search()" variant="success")
        icon.mr-1(name="search")
        | {{ $t('search.searchBtn') }}

  div.d-flex.mt-1
    span.mr-auto.small.text-muted {{ $t('ui.search.hostname') }}: {{queryOptions.hostname}}
    b-button.border-0(size="sm", variant="outline-dark" @click="show_options = !show_options")
      span(v-if="!show_options")
        | #[icon(name="angle-double-down")] {{ $t('ui.search.showOptions') }}
      span(v-else)
        | #[icon(name="angle-double-up")] {{ $t('ui.search.hideOptions') }}

  div(v-show="show_options")
    h4 {{ $t('search.options') }}
    aw-query-options(v-model="queryOptions")

  div(v-if="status == 'searching'")
    div #[icon(name="spinner" pulse)] {{ $t('ui.search.searching') }}

  div(v-if="events != null || browserEvents != null")
    hr

    div(v-if="events && events.length > 0")
      h5 {{ $t('extraViews.search.windowEvents') }} ({{ events.length }})
      aw-selectable-eventview(
        :events="events",
        deletable,
        @delete="deleteEvent($event, 'window')",
        @delete-selected="deleteSelectedEvents($event, 'window')"
      )

    div(v-if="browserEvents && browserEvents.length > 0")
      h5 {{ $t('extraViews.search.browserEvents') }} ({{ browserEvents.length }})
      aw-selectable-eventview(
        :events="browserEvents",
        deletable,
        @delete="deleteEvent($event, 'browser')",
        @delete-selected="deleteSelectedEvents($event, 'browser')"
      )

    div(v-if="status !== 'searching' && events && events.length === 0 && (!browserEvents || browserEvents.length === 0)")
      p.text-muted {{ $t('extraViews.search.noResults') }}

    div
      | {{ $t('search.notFound') }}
      br
      | {{ $t('search.addWeek') }} #[b-button(size="sm" variant="outline-dark" @click="extendByWeek()") {{ $t('search.addWeekBtn') }}]
</template>

<script lang="ts">
import _ from 'lodash';
import moment from 'moment';
import { canonicalEvents, browserSearchQuery, querystr_to_array } from '~/queries';
import { useBucketsStore } from '~/stores/buckets';

import 'vue-awesome/icons/search';
import 'vue-awesome/icons/spinner';
import 'vue-awesome/icons/angle-double-down';
import 'vue-awesome/icons/angle-double-up';

export default {
  name: 'Search',
  data() {
    return {
      pattern: '',
      events: null,
      browserEvents: null,

      status: null,
      error: '',
      searchSequence: 0,
      windowBucketId: null,
      browserBucketIds: [],

      // Options
      show_options: false,
      queryOptions: {
        start: moment().subtract(1, 'day').format('YYYY-MM-DD'),
        stop: moment().add(1, 'day').format('YYYY-MM-DD'),
      },
    };
  },
  beforeDestroy() {
    this.searchSequence++;
  },
  methods: {
    search: async function () {
      const sequence = ++this.searchSequence;
      // A submission owns its inputs even if the form changes during bucket loading.
      const pattern = this.pattern;
      const { hostname, start, stop, filter_afk } = this.queryOptions;
      this.status = 'searching';
      this.error = '';

      try {
        const timeperiods = [moment(start).format() + '/' + moment(stop).format()];

        // Window search query
        let windowQuery = canonicalEvents({
          ...useBucketsStore().desktopBucketIds(hostname),
          filter_afk,
          categories: [[['searched'], { type: 'regex', regex: pattern, ignore_case: true }]],
          filter_categories: [['searched']],
        });
        windowQuery += '; RETURN = events;';
        const windowQueryArray = querystr_to_array(windowQuery);
        const bucketsStore = useBucketsStore();
        this.windowBucketId = bucketsStore.desktopBucketIds(hostname).bid_window;

        // Look up browser buckets for this host. A failure here (e.g. the bucket
        // list cannot be loaded) must not block the window-only search.
        let browserQueryArray: string[] = [];
        try {
          await bucketsStore.ensureLoaded();
          const browserBuckets = bucketsStore.bucketsBrowser(hostname);
          this.browserBucketIds = browserBuckets;
          browserQueryArray = browserSearchQuery(browserBuckets, pattern);
        } catch (e) {
          console.error('Failed to load browser buckets for search', e);
        }

        if (sequence !== this.searchSequence) return;

        // Each source can fail independently (e.g. a browser-only host has no
        // window/AFK buckets). Keep successful matches and report partial failures.
        const errors: string[] = [];
        const results = await Promise.all([
          this.$aw.query(timeperiods, windowQueryArray).catch(e => {
            console.error('Window search failed', e);
            errors.push(`Window search: ${e.response?.data?.message ?? String(e)}`);
            return null;
          }),
          browserQueryArray.length > 0
            ? this.$aw.query(timeperiods, browserQueryArray).catch(e => {
                console.error('Browser search failed', e);
                errors.push(`Browser search: ${e.response?.data?.message ?? String(e)}`);
                return null;
              })
            : Promise.resolve(null),
        ]);
        if (sequence !== this.searchSequence) return;
        this.error = errors.join('; ');

        // Every window hit carries the synthetic `searched` category the query
        // uses for filtering; it is not a real category, so drop it from results.
        const windowResults = results[0] ? results[0][0] : [];
        const windowEvents = windowResults.map(e => ({
          ...e,
          data: _.omit(e.data, '$category'),
          _bucket_id: this.windowBucketId,
        }));
        this.events = _.orderBy(windowEvents, ['timestamp'], ['desc']);
        const browserResults = results[1] ? results[1][0] : [];
        const browserEventBuckets = await Promise.all(
          this.browserBucketIds.map(async bucketId => {
            try {
              const events = await this.$aw.getEvents(bucketId, {
                start: moment(start).format(),
                end: moment(stop).format(),
                limit: -1,
              });
              return [bucketId, events];
            } catch (e) {
              console.error(`Failed to load events for ${bucketId}`, e);
              return [bucketId, []];
            }
          })
        );
        const browserEventsWithBuckets = browserResults.map(e => {
          let bucketEvents: any[] = [];
          let bucketId: string | null = null;
          for (const [candidateBucketId, candidateEvents] of browserEventBuckets as [string, any[]][]) {
            const match =
              candidateEvents.find(candidate => candidate.id === e.id) ||
              candidateEvents.find(
                candidate =>
                  moment(candidate.timestamp).valueOf() === moment(e.timestamp).valueOf() &&
                  candidate.data?.url === e.data?.url &&
                  candidate.data?.title === e.data?.title
              );
            if (match) {
              bucketId = candidateBucketId;
              bucketEvents = [match];
              break;
            }
          }
          const sourceEvent = bucketEvents[0];
          return {
            ...e,
            id: sourceEvent?.id ?? e.id,
            _bucket_id: bucketId,
          };
        });
        // An event can match the pattern in both its url and title, which the
        // query concatenates into two entries; dedup by event ID so each
        // database record appears at most once.
        this.browserEvents = _.orderBy(
          _.uniqBy(browserEventsWithBuckets, (e: any) => `${e._bucket_id}:${e.id}`),
          ['timestamp'],
          ['desc']
        );
      } catch (e) {
        console.error(e);
        if (sequence === this.searchSequence) {
          this.error = e.response?.data?.message ?? String(e);
        }
      } finally {
        if (sequence === this.searchSequence) this.status = null;
      }
    },
    extendByWeek() {
      this.queryOptions.start = moment(this.queryOptions.start)
        .subtract(1, 'week')
        .format('YYYY-MM-DD');
      this.search();
    },
    async deleteEvent(event, type) {
      const bucketId = event._bucket_id;
      if (!bucketId || event.id == null) {
        this.error = 'Could not determine the event bucket or ID.';
        return;
      }
      if (!window.confirm('Delete this event permanently?')) return;
      try {
        await this.$aw.deleteEvent(bucketId, event.id);
        if (type === 'window') {
          this.events = this.events.filter(e => e !== event);
        } else {
          this.browserEvents = this.browserEvents.filter(e => e !== event);
        }
      } catch (e) {
        this.error = e.response?.data?.message ?? String(e);
      }
    },
    async deleteSelectedEvents(events, type) {
      if (!window.confirm(`Delete ${events.length} event(s) permanently?`)) return;
      try {
        await Promise.all(
          events.map(event => {
            if (!event._bucket_id || event.id == null) {
              throw new Error('Could not determine the event bucket or ID.');
            }
            return this.$aw.deleteEvent(event._bucket_id, event.id);
          })
        );
        const deletedKeys = events.map(event => `${event._bucket_id || ''}:${event.id}`);
        if (type === 'window') {
          this.events = this.events.filter(
            event => !deletedKeys.includes(`${event._bucket_id || ''}:${event.id}`)
          );
        } else {
          this.browserEvents = this.browserEvents.filter(
            event => !deletedKeys.includes(`${event._bucket_id || ''}:${event.id}`)
          );
        }
      } catch (e) {
        this.error = e.response?.data?.message ?? String(e);
      }
    },
  },
};
</script>
