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
        :deleting="!!deletingEventsFor",
        :delete-remaining="deletingEventsFor === 'window' ? deleteRemaining : 0",
        @delete="deleteEvent($event, 'window')",
        @delete-selected="deleteSelectedEvents($event, 'window')"
      )

    div(v-if="browserEvents && browserEvents.length > 0")
      h5 {{ $t('extraViews.search.browserEvents') }} ({{ browserEvents.length }})
      aw-selectable-eventview(
        :events="browserEvents",
        deletable,
        :deleting="!!deletingEventsFor",
        :delete-remaining="deletingEventsFor === 'browser' ? deleteRemaining : 0",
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
import { deleteEvent as deleteEventRequest } from '~/util/awclient';

import 'vue-awesome/icons/search';
import 'vue-awesome/icons/spinner';
import 'vue-awesome/icons/angle-double-down';
import 'vue-awesome/icons/angle-double-up';

function invalidateQueryCache(client: object, timeperiods: string[], queries: string[][]) {
  // aw-client does not expose a cache invalidation method.
  const cache = Reflect.get(client, 'queryCache');
  if (!cache) return;
  for (const timeperiod of timeperiods) {
    for (const query of queries) {
      Reflect.deleteProperty(cache, JSON.stringify({ timeperiod, query }));
    }
  }
}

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
      browserBucketIds: [],
      deletingEventsFor: null as 'window' | 'browser' | null,
      deleteRemaining: 0,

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
    search: async function (forceRefresh = false) {
      const sequence = ++this.searchSequence;
      // A submission owns its inputs even if the form changes during bucket loading.
      const pattern = this.pattern;
      const { hostname, start, stop, filter_afk } = this.queryOptions;
      this.status = 'searching';
      this.error = '';

      try {
        const timeperiods = [moment(start).format() + '/' + moment(stop).format()];

        const bucketsStore = useBucketsStore();
        const desktopBuckets = bucketsStore.desktopBucketIds(hostname);
        let windowBucketIds = bucketsStore.bucketsWindow(hostname);

        // Look up browser buckets for this host. A failure here (e.g. the bucket
        // list cannot be loaded) must not block the window-only search.
        let browserQueryArray: string[] = [];
        try {
          await bucketsStore.ensureLoaded();
          windowBucketIds = bucketsStore.bucketsWindow(hostname);
          const browserBuckets = bucketsStore.bucketsBrowser(hostname);
          this.browserBucketIds = browserBuckets;
          browserQueryArray = browserSearchQuery(browserBuckets, pattern);
        } catch (e) {
          console.error('Failed to load browser buckets for search', e);
        }

        if (sequence !== this.searchSequence) return;
        if (windowBucketIds.length === 0) {
          windowBucketIds = Array.isArray(desktopBuckets.bid_window)
            ? desktopBuckets.bid_window
            : [desktopBuckets.bid_window];
        }
        const windowQueryArrays = windowBucketIds.map(bucketId =>
          querystr_to_array(
            canonicalEvents({
              ...desktopBuckets,
              bid_window: bucketId,
              filter_afk,
              categories: [[['searched'], { type: 'regex', regex: pattern, ignore_case: true }]],
              filter_categories: [['searched']],
            }) + '; RETURN = events;'
          )
        );
        if (forceRefresh) {
          invalidateQueryCache(this.$aw, timeperiods, [
            ...windowQueryArrays,
            ...(browserQueryArray.length ? [browserQueryArray] : []),
          ]);
        }
        const queryOptions = forceRefresh ? { cache: false } : undefined;

        // Each source can fail independently (e.g. a browser-only host has no
        // window/AFK buckets). Keep successful matches and report partial failures.
        const errors: string[] = [];
        const results = await Promise.all([
          Promise.all(
            windowQueryArrays.map(query =>
              this.$aw.query(timeperiods, query, queryOptions).catch(e => {
                console.error('Window search failed', e);
                errors.push(`Window search: ${e.response?.data?.message ?? String(e)}`);
                return null;
              })
            )
          ),
          browserQueryArray.length > 0
            ? this.$aw.query(timeperiods, browserQueryArray, queryOptions).catch(e => {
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
        const windowResults = results[0].flatMap(
          (result, index) =>
            result?.[0]?.map(event => ({ ...event, _bucket_id: windowBucketIds[index] })) ?? []
        );
        const windowEvents = windowResults.map(e => ({
          ...e,
          data: _.omit(e.data, '$category'),
        }));
        this.events = _.orderBy(windowEvents, ['timestamp'], ['desc']);
        const browserResults = results[1]?.[0] ?? [];
        const browserEventBuckets = browserResults.length
          ? await Promise.all(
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
            )
          : [];
        if (sequence !== this.searchSequence) return;
        const browserEventsWithBuckets = browserResults.map(e => {
          let bucketEvents: any[] = [];
          let bucketId: string | null = null;
          for (const [candidateBucketId, candidateEvents] of browserEventBuckets as [
            string,
            any[]
          ][]) {
            const match = candidateEvents.find(
              candidate =>
                (e.id == null || candidate.id === e.id) &&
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
          if (!bucketId) return e;
          return {
            ...e,
            ...(sourceEvent?.id == null ? {} : { id: sourceEvent.id }),
            _bucket_id: bucketId,
          };
        });
        // Keep unmatched results separate; matched IDs are only unique within a bucket.
        const mappedEvents = browserEventsWithBuckets.filter(e => e._bucket_id && e.id != null);
        const unmatchedEvents = browserEventsWithBuckets.filter(e => !e._bucket_id || e.id == null);
        this.browserEvents = _.orderBy(
          [..._.uniqBy(mappedEvents, (e: any) => `${e._bucket_id}:${e.id}`), ...unmatchedEvents],
          ['timestamp'],
          ['desc']
        );
      } catch (e) {
        console.error(e);
        if (sequence === this.searchSequence) {
          this.error = e?.response?.data?.message ?? String(e);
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
        this.error = this.$t('ui.eventView.eventSourceMissing');
        return;
      }
      if (!window.confirm(this.$t('ui.eventView.confirmDelete'))) return;
      try {
        await deleteEventRequest(this.$aw, bucketId, event.id);
        if (type === 'window') {
          this.events = this.events.filter(e => e !== event);
        } else {
          this.browserEvents = this.browserEvents.filter(e => e !== event);
        }
      } catch (e) {
        this.error = e?.response?.data?.message ?? String(e);
      }
    },
    async deleteSelectedEvents(events, type) {
      if (this.deletingEventsFor) return;
      const message = this.$t('ui.eventView.confirmDeleteSelected', { count: events.length });
      if (!window.confirm(message)) return;
      this.deletingEventsFor = type;
      this.deleteRemaining = events.length;
      let deletionError = '';
      try {
        for (let i = 0; i < events.length; i += 10) {
          const batch = events.slice(i, i + 10);
          const results = await Promise.allSettled(
            batch.map(event => {
              if (!event._bucket_id || event.id == null) {
                return Promise.reject(new Error(this.$t('ui.eventView.eventSourceMissing')));
              }
              return deleteEventRequest(this.$aw, event._bucket_id, event.id);
            })
          );
          const deleted = batch.filter((event, index) => results[index].status === 'fulfilled');
          const current = type === 'window' ? this.events : this.browserEvents;
          const remaining = current.filter(event => !deleted.includes(event));
          if (type === 'window') this.events = remaining;
          else this.browserEvents = remaining;
          this.deleteRemaining -= deleted.length;
          const failure = results.find(result => result.status === 'rejected');
          if (failure && failure.status === 'rejected' && !deletionError) {
            deletionError =
              failure.reason?.response?.data?.message ??
              failure.reason?.message ??
              String(failure.reason);
          }
        }
        if (!deletionError) await this.search(true);
      } catch (e) {
        deletionError = e?.response?.data?.message ?? e?.message ?? String(e);
      } finally {
        if (deletionError) this.error = deletionError;
        this.deletingEventsFor = null;
        this.deleteRemaining = 0;
      }
    },
  },
};
</script>
