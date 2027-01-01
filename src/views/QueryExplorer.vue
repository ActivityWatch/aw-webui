<template lang="pug">

div
  h3 {{ $t('query.title') }}

  | {{ $t('query.docsHelpPrefix') }}#[a(href="https://docs.activitywatch.net/en/latest/examples/querying-data.html") {{ $t('query.docsHelpLink') }}]{{ $t('query.docsHelpSuffix') }}

  hr

  div.alert.alert-danger(v-if="error")
    | {{error}}

  div.alert.alert-danger(v-if="saved_query_error")
    | {{saved_query_error}}

  form
    div.form-row.align-items-end
      div.form-group.col-lg-6
        label.mb-1(for="saved-query-select") {{ $t('ui.query.savedQueries') }}
        select#saved-query-select.form-control(v-model="selected_saved_query_id", @change="loadSelectedQuery()")
          option(value="") {{ $t('ui.query.selectSaved') }}
          option(v-for="savedQuery in savedQueries", :key="savedQuery.id", :value="savedQuery.id")
            | {{savedQuery.name}}
      div.form-group.col-lg-6
        div.saved-query-actions
          button.btn.btn-success.mr-2(type="button", @click="saveCurrentQuery()", :disabled="saved_query_pending") {{ $t('ui.query.saveCurrent') }}
          button.btn.btn-secondary.mr-2(type="button", @click="renameSelectedQuery()", :disabled="!selected_saved_query_id || saved_query_pending") {{ $t('ui.query.rename') }}
          button.btn.btn-danger(type="button", @click="deleteSelectedQuery()", :disabled="!selected_saved_query_id || saved_query_pending")
            icon(name="trash")
            |  {{ $t('common.delete') }}

    div.form-row
      div.form-group.col-md-6
        | {{ $t('query.start') }}
        input.form-control(type="date", :max="today", v-model="startdate")
      div.form-group.col-md-6
        | {{ $t('query.end') }}
        input.form-control(type="date", :max="tomorrow", v-model="enddate")

    div.form-group
      textarea.form-control(v-model="query_code", @keypress.ctrl.enter="query()" style="font-family: monospace", rows=10)
    div.form-inline
      div.form-group
        button.btn.btn-success(type="button", @click="query()", :disabled="query_loading")
          b-spinner.mr-2(v-if="query_loading", small)
          | {{ query_loading ? $t('common.loading') : $t('ui.query.run') }}
      span(v-if="!error", style="padding-left: 1em;") {{eventcount_str}}

  hr

  aw-selectable-eventview(
    v-show="!error || keepEventsVisible",
    :events="events",
    :event_type="event_type",
    deletable,
    :deleting="deletingEvents",
    :delete-remaining="deleteRemaining",
    @delete="deleteEvent",
    @delete-selected="deleteSelectedEvents"
  )

  b-modal(
    v-model="showSaveQueryModal"
    :title="$t('ui.query.saveTitle')"
    :busy="saved_query_pending"
    :no-close-on-backdrop="saved_query_pending"
    :no-close-on-esc="saved_query_pending"
    :hide-header-close="saved_query_pending"
    :ok-title="$t('common.save')"
    @ok="onSaveQueryConfirm"
    @shown="$refs.saveQueryNameInput && $refs.saveQueryNameInput.focus()"
  )
    div.alert.alert-danger(v-if="saved_query_error" role="alert") {{ saved_query_error }}
    b-form-group(:label="$t('ui.query.savedNameLabel')")
      b-form-input(
        ref="saveQueryNameInput"
        v-model="saveQueryName"
        :placeholder="$t('ui.query.namePlaceholder')"
      )

  b-modal(
    v-model="showRenameQueryModal"
    :title="$t('ui.query.renameTitle')"
    :busy="saved_query_pending"
    :no-close-on-backdrop="saved_query_pending"
    :no-close-on-esc="saved_query_pending"
    :hide-header-close="saved_query_pending"
    :ok-title="$t('ui.query.rename')"
    @ok="onRenameQueryConfirm"
    @shown="$refs.renameQueryNameInput && $refs.renameQueryNameInput.focus()"
  )
    div.alert.alert-danger(v-if="saved_query_error" role="alert") {{ saved_query_error }}
    b-form-group(:label="$t('ui.query.newNameLabel')")
      b-form-input(
        ref="renameQueryNameInput"
        v-model="renameQueryName"
        :placeholder="$t('ui.query.namePlaceholder')"
      )
</template>

<style scoped lang="scss">
.saved-query-actions {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
}
</style>

<script lang="ts">
import 'vue-awesome/icons/trash';
import moment from 'moment';
import _ from 'lodash';
import { querystr_to_array, replaceOutsideStrings, serializeCategories } from '~/queries';
import { useCategoryStore } from '~/stores/categories';
import { useServerStore } from '~/stores/server';
import { useSettingsStore } from '~/stores/settings';
import { deleteEvent as deleteEventRequest, getClient } from '~/util/awclient';
import { isEventArray } from '~/util/queryResult';
import { withTabLock } from '~/util/tabLock';
import dateClock from '~/mixins/dateClock';
import {
  buildSavedQuery,
  buildSavedQueryId,
  getDefaultSavedQueryName,
  resolveSavedQueryDates,
  SavedQuery,
  sortSavedQueries,
} from '~/util/savedQueries';

// Shared across remounted explorers: hold the save lock through any recovery
// read-back. Reject overlap instead of queueing drafts built from optimistic state.
const pendingSavedQueryStores = new WeakSet<object>();

export default {
  name: 'QueryExplorer',
  mixins: [dateClock],
  data() {
    const settingsStore = useSettingsStore();
    // Initial selections belong to this mount; the caps below keep advancing.
    const today = moment().startOf('day');
    // Calendar day, not 24 hours: a DST fall-back day is 25 hours long.
    const tomorrow = moment(today).add(1, 'day');

    // allow queries to be saved in a URL parameter
    let queryCode = this.$route.query.q;

    if (_.isEmpty(this.$route.query.q)) {
      queryCode = `
afk_events = query_bucket(find_bucket("aw-watcher-afk_"));
window_events = query_bucket(find_bucket("aw-watcher-window_"));
window_events = filter_period_intersect(window_events, filter_keyvals(afk_events, "status", ["not-afk"]));
merged_events = merge_events_by_keys(window_events, ["app", "title"]);
merged_events = categorize(merged_events, __CATEGORIES__);
RETURN = sort_by_duration(merged_events);
`.trim();
    }

    return {
      settingsStore,
      query_code: queryCode,
      event_type: 'currentwindow',
      events: [],
      error: '',
      keepEventsVisible: false,
      query_request: null,
      query_loading: false,
      deletingEvents: false,
      deleteRemaining: 0,
      saved_query_error: '',
      selected_saved_query_id: '',
      startdate: today.format('YYYY-MM-DD'),
      enddate: tomorrow.format('YYYY-MM-DD'),
      showSaveQueryModal: false,
      saveQueryName: '',
      saveQueryDraft: null as SavedQuery | null,
      showRenameQueryModal: false,
      renameQueryName: '',
      renameQueryTarget: null as SavedQuery | null,
      saved_query_pending: false,
    };
  },
  computed: {
    // Native date inputs ignore a max that is not YYYY-MM-DD.
    today: function () {
      return moment(this.dateClock).format('YYYY-MM-DD');
    },
    tomorrow: function () {
      return moment(this.dateClock).add(1, 'day').format('YYYY-MM-DD');
    },
    savedQueries: function (): SavedQuery[] {
      return sortSavedQueries(this.settingsStore.saved_queries || []);
    },
    selectedSavedQuery: function (): SavedQuery | null {
      return this.savedQueries.find(query => query.id === this.selected_saved_query_id) || null;
    },
    eventcount_str: function () {
      if (isEventArray(this.events)) return 'Number of events: ' + this.events.length;
      else return '';
    },
  },
  mounted: async function () {
    await this.settingsStore.ensureLoaded();
    useCategoryStore().load();
  },
  methods: {
    // Applies `edit` to the list on the server at this moment, not to the one this
    // page loaded: another tab may have saved or deleted queries since.
    persistSavedQueries: async function (edit: (current: SavedQuery[]) => SavedQuery[]) {
      if (pendingSavedQueryStores.has(this.settingsStore)) {
        this.saved_query_error =
          'Another query preset save is in progress. Please retry after it finishes.';
        return false;
      }
      pendingSavedQueryStores.add(this.settingsStore);
      let previous: SavedQuery[] = [];
      let attempted: SavedQuery[] | null = null;
      try {
        this.saved_query_error = '';
        await withTabLock('saved_queries', async () => {
          await this.settingsStore.load();
          // No earlier preset write can still own this optimistic settings state.
          previous = _.cloneDeep(this.settingsStore.saved_queries || []);
          attempted = sortSavedQueries(edit(previous));
          await this.settingsStore.update({ saved_queries: attempted });
        });
        return true;
      } catch (e) {
        console.error('Failed to save query presets', e);
        if (!attempted) {
          // The current list could not be read, so nothing was changed or sent.
          this.saved_query_error = 'Failed to save query presets.';
          return false;
        }
        // The write may have landed before the follow-up reload failed, so ask
        // the server what it holds; the old list is only the offline fallback.
        let confirmed: SavedQuery[] | undefined;
        try {
          const server = (await getClient().get_settings()) as {
            saved_queries?: SavedQuery[];
          };
          if (Array.isArray(server?.saved_queries)) {
            confirmed = server.saved_queries;
          }
        } catch (err) {
          console.error('Failed to read back query presets', err);
        }
        confirmed = confirmed ?? previous;
        // Leave unrelated settings refreshes alone if they replaced the list.
        // Otherwise a failed save leaves a phantom preset (and a retry saves a
        // duplicate), and a failed delete hides a preset that still exists.
        if (_.isEqual(this.settingsStore.saved_queries, attempted)) {
          this.settingsStore.$patch({ saved_queries: confirmed });
        }
        // Compare the request's JSON form: a cleared date's NaN offset is
        // sent, and read back, as null.
        if (_.isEqual(confirmed, JSON.parse(JSON.stringify(attempted)))) return true;
        this.saved_query_error = 'Failed to save query presets.';
        return false;
      } finally {
        pendingSavedQueryStores.delete(this.settingsStore);
      }
    },
    loadSelectedQuery: function () {
      if (!this.selectedSavedQuery) {
        return;
      }

      const { startdate, enddate } = resolveSavedQueryDates(this.selectedSavedQuery);
      this.query_code = this.selectedSavedQuery.query_code;
      this.event_type = this.selectedSavedQuery.event_type || 'currentwindow';
      this.startdate = startdate;
      this.enddate = enddate;
      this.saved_query_error = '';
      // The previous run's result, error and any pending run belong to the old query.
      this.query_request = null;
      this.query_loading = false;
      this.events = [];
      this.error = '';
    },
    saveCurrentQuery: async function () {
      if (this.saved_query_pending) return;
      const current = this.selectedSavedQuery;
      // Bind the target and matching draft before confirmation can yield control.
      const draft = buildSavedQuery({
        id: current?.id || '',
        name: current?.name || '',
        query_code: this.query_code,
        startdate: this.startdate,
        enddate: this.enddate,
        event_type: this.event_type,
      });

      if (current) {
        this.saved_query_pending = true;
        try {
          const confirmed = await this.$bvModal.msgBoxConfirm(
            `Update saved query "${draft.name}"?`,
            { title: 'Update Query', okTitle: 'Update', cancelTitle: 'Cancel', centered: true }
          );
          if (!confirmed) return;
          // Saved again if another tab deleted it in the meantime.
          await this.persistSavedQueries(stored => [
            ...stored.filter(savedQuery => savedQuery.id !== draft.id),
            draft,
          ]);
        } finally {
          this.saved_query_pending = false;
        }
        return;
      }

      // No existing query — open modal to name this snapshot, not a later editor draft.
      this.saved_query_error = '';
      this.saveQueryDraft = draft;
      this.saveQueryName = getDefaultSavedQueryName(draft.query_code);
      this.showSaveQueryModal = true;
    },
    onSaveQueryConfirm: async function (event) {
      event.preventDefault();

      if (this.saved_query_pending) return;
      const draft = this.saveQueryDraft;
      const trimmedName = this.saveQueryName.trim();
      if (_.isEmpty(trimmedName)) {
        this.saved_query_error = 'Saved query name cannot be empty.';
        return;
      }

      if (!draft) return;
      let newId = '';
      this.saved_query_pending = true;
      try {
        const didPersist = await this.persistSavedQueries(current => {
          newId = buildSavedQueryId(
            trimmedName,
            current.map(savedQuery => savedQuery.id)
          );
          return [...current, { ...draft, id: newId, name: trimmedName }];
        });
        if (didPersist && this.saveQueryDraft === draft) {
          if (!this.selected_saved_query_id) this.selected_saved_query_id = newId;
          this.showSaveQueryModal = false;
        }
      } finally {
        this.saved_query_pending = false;
      }
    },
    renameSelectedQuery: async function () {
      if (this.saved_query_pending || !this.selectedSavedQuery) {
        return;
      }

      this.saved_query_error = '';
      this.renameQueryTarget = { ...this.selectedSavedQuery };
      this.renameQueryName = this.renameQueryTarget.name;
      this.showRenameQueryModal = true;
    },
    onRenameQueryConfirm: async function (event) {
      event.preventDefault();

      if (this.saved_query_pending) return;
      const target = this.renameQueryTarget;
      const trimmedName = this.renameQueryName.trim();
      if (_.isEmpty(trimmedName)) {
        this.saved_query_error = 'Saved query name cannot be empty.';
        return;
      }

      if (!target) return;
      this.saved_query_pending = true;
      try {
        const didPersist = await this.persistSavedQueries(current => [
          ...current.filter(savedQuery => savedQuery.id !== target.id),
          {
            ...(current.find(savedQuery => savedQuery.id === target.id) || target),
            name: trimmedName,
          },
        ]);
        if (didPersist && this.renameQueryTarget === target) {
          this.showRenameQueryModal = false;
        }
      } finally {
        this.saved_query_pending = false;
      }
    },
    deleteSelectedQuery: async function () {
      if (this.saved_query_pending || !this.selectedSavedQuery) return;
      const targetId = this.selectedSavedQuery.id;
      const targetName = this.selectedSavedQuery.name;
      this.saved_query_pending = true;
      try {
        const confirmed = await this.$bvModal.msgBoxConfirm(
          `Delete saved query "${targetName}"? This cannot be undone.`,
          {
            title: 'Delete Query',
            okTitle: 'Delete',
            okVariant: 'danger',
            cancelTitle: 'Cancel',
            centered: true,
          }
        );
        if (!confirmed) return;
        const didPersist = await this.persistSavedQueries(current =>
          current.filter(savedQuery => savedQuery.id !== targetId)
        );
        if (didPersist && this.selected_saved_query_id === targetId) {
          this.selected_saved_query_id = '';
        }
      } finally {
        this.saved_query_pending = false;
      }
    },
    query: async function () {
      // Even a submission that fails local validation supersedes pending requests.
      const request = {};
      this.query_request = request;
      this.query_loading = true;
      this.keepEventsVisible = false;
      let query = this.query_code;

      try {
        // Replace the magic string `__CATEGORIES__` in query text with the latest
        // category rule. Only occurrences outside quoted literals are placeholders:
        // a query may legitimately search for the marker's own text.
        const withCategories = replaceOutsideStrings(
          query,
          '__CATEGORIES__',
          serializeCategories(useCategoryStore().classes_for_query)
        );
        if (withCategories !== query) {
          if (useCategoryStore().classes_for_query.length === 0) {
            this.error =
              '__CATEGORIES__ was used in query but no categories have been defined yet.';
            return;
          }
          query = withCategories;
        }

        // the aw-client expects an array of commands with whitespace cleaned up
        const queryArray = querystr_to_array(query as string);
        const timeperiods = [moment(this.startdate).format() + '/' + moment(this.enddate).format()];

        const data = await this.$aw.query(timeperiods, queryArray);
        if (this.query_request !== request) return;
        this.events = data[0];
        this.error = '';
      } catch (e) {
        if (this.query_request !== request) return;
        this.error =
          e?.response?.data?.message ||
          e?.message ||
          (typeof e === 'string' ? e : '') ||
          this.$t('ui.query.requestError');
      } finally {
        if (this.query_request === request) this.query_loading = false;
      }
    },
    deleteEvent: async function (event) {
      if (!window.confirm(this.$t('ui.eventView.confirmDelete'))) return;
      try {
        const bucketIds = this.getDeletionBucketIds(await this.$aw.getBuckets());
        const bucketId = await this.resolveEventBucket(event, bucketIds);
        if (!bucketId) {
          this.showDeleteError(this.$t('ui.eventView.eventSourceMissing'));
          return;
        }
        await deleteEventRequest(this.$aw, bucketId, event.id);
        this.events = this.events.filter(e => e !== event);
      } catch (e) {
        this.showDeleteError(e?.response?.data?.message || e?.message || String(e));
      }
    },
    showDeleteError: function (message) {
      this.error = message;
      this.keepEventsVisible = true;
    },
    getDeletionBucketIds: function (buckets) {
      const bucketIds = Object.keys(buckets);
      const hostname = useServerStore().info?.hostname;
      if (!hostname) return bucketIds;
      const defaultBucketId = `aw-watcher-window_${hostname}`;
      const currentBucketIds = bucketIds.filter(
        bucketId =>
          buckets[bucketId].type === 'currentwindow' &&
          (buckets[bucketId].hostname || buckets[bucketId].data?.hostname) === hostname
      );
      return [...new Set([defaultBucketId, ...currentBucketIds, ...bucketIds])].filter(bucketId =>
        bucketIds.includes(bucketId)
      );
    },
    resolveEventBucket: async function (event, bucketIds) {
      if (event.id == null) return null;
      for (const bucketId of bucketIds) {
        try {
          const storedEvent = await this.$aw.getEvent(bucketId, event.id);
          if (
            storedEvent.id === event.id &&
            new Date(storedEvent.timestamp).getTime() === new Date(event.timestamp).getTime() &&
            storedEvent.duration === event.duration &&
            _.isEqual(storedEvent.data, event.data)
          ) {
            return bucketId;
          }
        } catch (e) {
          if (e?.response?.status !== 404 && e?.status !== 404) throw e;
        }
      }
      return null;
    },
    deleteSelectedEvents: async function (events) {
      const message = this.$t('ui.eventView.confirmDeleteSelected', { count: events.length });
      if (!window.confirm(message)) return;
      this.deletingEvents = true;
      this.deleteRemaining = events.length;
      let deletionError = '';
      try {
        const bucketIds = this.getDeletionBucketIds(await this.$aw.getBuckets());
        for (let i = 0; i < events.length; i += 10) {
          const results = await Promise.all(
            events.slice(i, i + 10).map(async event => {
              try {
                const bucketId = await this.resolveEventBucket(event, bucketIds);
                if (!bucketId) {
                  return {
                    event,
                    deleted: false,
                    missing: true,
                    error: this.$t('ui.eventView.eventSourceMissing'),
                  };
                }
                await deleteEventRequest(this.$aw, bucketId, event.id);
                return { event, deleted: true, error: '' };
              } catch (e) {
                return {
                  event,
                  deleted: false,
                  error: e?.response?.data?.message || e?.message || String(e),
                };
              }
            })
          );
          const deleted = results.filter(result => result.deleted).map(result => result.event);
          this.events = this.events.filter(event => !deleted.includes(event));
          this.deleteRemaining -= deleted.length;
          const failure =
            results.find(result => result.error && !result.missing) ||
            results.find(result => result.error);
          if (!deletionError && failure) deletionError = failure.error;
        }
      } catch (e) {
        deletionError = e?.response?.data?.message || e?.message || String(e);
      }
      try {
        if (deletionError) this.showDeleteError(deletionError);
        else await this.query();
      } finally {
        this.deletingEvents = false;
        this.deleteRemaining = 0;
      }
    },
  },
};
</script>
