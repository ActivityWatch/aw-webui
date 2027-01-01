<template lang="pug">
div
  // Standalone mode prints the full intro; embedded mode (used inside
  // CategorizationSettings) omits the header so it doesn't double up
  // with the section title that wraps the embed.
  div(v-if="!embedded")
    h3 {{ $t('ui.categoryBuilder.title') }}
    p
      | {{ $t('ui.categoryBuilder.intro') }}

  div.d-flex
    div.flex-grow-1
      div
        b {{ $t('search.options') }}
      div
        small {{ $t('ui.search.hostname') }}: {{ queryOptions.hostname || $t('ui.categoryBuilder.notSelected') }}
      div
        small {{ $t('extraViews.categoryBuilder.range') }}: {{ queryOptions.start }} - {{ queryOptions.stop }}
    div.flex-grow-0
      b-button(variant="outline-dark" @click="show_options = !show_options" size="sm" :disabled="!bucketsReady")
        span(v-if="!show_options") {{ $t('extraViews.categoryBuilder.showOptions') }}
        span(v-else) {{ $t('extraViews.categoryBuilder.hideOptions') }}

  div(v-if="show_options")
    hr
    h4 {{ $t('search.options') }}
    aw-query-options(:query-options="queryOptions" @input="queryOptions = $event")

  hr

  h5 {{ $t('ui.categoryBuilder.commonWords', { category: category.join(' > ') }) }}
  div(v-if="loading")
    b-spinner.mr-2(small)
    span.text-muted {{ $t('common.loading') }}
  div(v-else-if="loadError" role="alert")
    p.text-danger {{ loadError }}
    b-button(size="sm" variant="outline-primary" @click="fetchWords") {{ $t('extraViews.categoryBuilder.retry') }}
  div(v-else-if="noActivityBuckets")
    p.text-muted.mb-0
      | {{ $t('extraViews.categoryBuilder.noActivityBuckets') }}
  div(v-else-if="hostnameEmptyKind === 'no-hosts'")
    p.text-muted.mb-0
      | {{ $t('extraViews.categoryBuilder.noHostPrefix') }} #[a(href="https://docs.activitywatch.net/en/latest/watchers.html") {{ $t('extraViews.categoryBuilder.watcher') }}] {{ $t('extraViews.categoryBuilder.noHostSuffix') }}
  div(v-else-if="hostnameEmptyKind === 'hostname-unselected'")
    p.text-muted.mb-0
      | {{ $t('ui.categoryBuilder.selectHost') }}
  div(v-else)
    div(v-if="words_by_duration.length == 0 && ignored_words.length == 0")
      | {{ $t('ui.categoryBuilder.noWords') }}
    div(v-else-if="words_by_duration.length > 0")
      div.row.category-builder-word(v-for="word in words_visible" :key="word.word")
        div.col.hover-highlight
          div.d-flex.flex-row.flex-wrap.py-2
            div.category-builder-word-text
              | {{ word.word }} ({{ Math.round(word.duration) }}s)
            div.category-builder-word-actions
              b-button.mr-1(size="sm" @click="createRule(word.word)" variant="success")
                | {{ $t('ui.categoryBuilder.newRule') }}
              b-button.mr-1(size="sm" @click="appendRule(word.word)" variant="warning")
                | {{ $t('ui.categoryBuilder.appendRule') }}
              b-button.mr-1(size="sm" @click="ignoreWord(word.word)")
                | {{ $t('ui.categoryBuilder.ignore') }}
              b-button(size="sm" @click="showEvents(word)" variant="outline-dark")
                span(v-if="showing_events[0] != word") {{ $t('ui.categoryBuilder.showEvents') }}
                span(v-else) {{ $t('ui.categoryBuilder.hideEvents') }}
          div(v-if="showing_events && showing_events[0] == word")
            table.table.table-sm.table-striped
              tr
                th {{ $t('ui.categoryBuilder.titleColumn') }}
                th.text-right {{ $t('ui.categoryBuilder.duration') }}
              tr(v-for="event in showing_events[1]")
                td.category-builder-text {{ event.data.title || event.data.app }}
                td.text-right {{ Math.round(event.duration) }}s
            hr
      div.d-flex.align-items-center.mt-3(v-if="hasMoreWords")
        small.text-muted
          | {{ $t('ui.categoryBuilder.showingWords', { shown: words_visible.length, total: words_by_duration.length }) }}
        b-button.ml-auto(
          size="sm"
          variant="outline-primary"
          @click="visible_count += page_size"
        ) {{ $t('extraViews.categoryBuilder.showMore') }}
    div.mt-3(v-if="ignored_words.length > 0")
      small.text-muted
        | {{ $t('extraViews.categoryBuilder.ignoredWords', { count: ignored_words.length }) }}
      b-button.ml-2(size="sm" variant="link" @click="show_ignored = !show_ignored")
        span(v-if="!show_ignored") {{ $t('extraViews.categoryBuilder.show') }}
        span(v-else) {{ $t('extraViews.categoryBuilder.hide') }}
      b-button(size="sm" variant="link" @click="resetIgnoredWords()") {{ $t('extraViews.categoryBuilder.reset') }}
      div(v-if="show_ignored")
        div.d-flex.flex-row.align-items-center.py-1(v-for="word in ignored_words" :key="word")
          span.category-builder-text.flex-grow-1 {{ word }}
          b-button(size="sm" variant="outline-dark" @click="unignoreWord(word)") {{ $t('extraViews.categoryBuilder.unignore') }}

  div(v-if="create.categoryId !== null")
    CategoryEditModal(:categoryId="create.categoryId",
                      :isDraft="true",
                      @ok="createRuleOk()"
                      @hidden="createRuleCancel()")

  b-modal(id="appendRule" :title="$t('ui.categoryBuilder.appendRule')" @ok="handleOk" :ok-disabled="!valid")
    b-form(ref="form" @submit.stop.prevent="handleSubmit")
      b-form-group(:label="$t('ui.categoryBuilder.rule')"
                   label-for="append-category"
                   :invalid-feedback="$t('ui.categoryBuilder.categoryRequired')"
                   :state="validCategory"
                   required)
        b-form-select#append-category(v-model="append.category")
          b-form-select-option(v-for="cat in appendableCategories" :value="cat.value" :key="cat.id") {{ cat.text }}
      b-form-group(:label="$t('ui.categoryBuilder.word')")
        b-form-input(v-model="append.word")
        small
          div.text-success(v-if="validPattern") {{ $t('ui.categoryBuilder.valid') }}
          div.text-danger(v-else) {{ $t('extraViews.categoryBuilder.invalid') }}
          div(v-if="validPattern && broad_pattern" style="color: orange") {{ $t('extraViews.categoryBuilder.tooBroad') }}
</template>

<style>
.hover-highlight:hover {
  background-color: #eee;
}

/* A word can be a whole web address or file name: break it instead of pushing
   the buttons (and, on phones, the menu) off the screen. The buttons move below
   the word when there is no room for both. */
.category-builder-word-text {
  flex: 1 1 12em;
  min-width: 0;
  overflow-wrap: anywhere;
}
.category-builder-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>

<script lang="ts">
import _ from 'lodash';
import moment from 'moment';
import { mapState } from 'pinia';

import { useCategoryStore } from '~/stores/categories';
import { useBucketsStore } from '~/stores/buckets';
import { useServerStore } from '~/stores/server';
import { useSettingsStore } from '~/stores/settings';

import { canonicalEvents } from '~/queries';
import { getClient } from '~/util/awclient';
import CategoryEditModal from '~/components/CategoryEditModal.vue';
import { isRegexBroad, validateRegex } from '~/util/validate';
import { findCommonPhrases } from '~/util/categorization';
import { categoryBuilderHostnameEmptyKind } from '~/util/hostnames';

/** The device and days a link asks for, such as the one in the "High uncategorized time" notice. */
function linkedQueryOptions(query: Record<string, unknown> = {}) {
  const isDate = (v: unknown) => moment(v as string, 'YYYY-MM-DD', true).isValid();
  return {
    ...(typeof query.host === 'string' ? { hostname: query.host } : {}),
    ...(isDate(query.start) && isDate(query.stop) ? { start: query.start, stop: query.stop } : {}),
  };
}

export default {
  name: 'CategoryBuilder',
  components: { CategoryEditModal },
  async beforeRouteLeave(to, from, next) {
    const categoryStore = useCategoryStore();
    if (categoryStore.classes_unsaved_changes) {
      const confirmed = await this.$bvModal.msgBoxConfirm(
        this.$t('settings.unsavedCategoriesLeave'),
        {
          title: this.$t('settings.unsavedCategoriesLeaveTitle'),
          okTitle: this.$t('settings.unsavedCategoriesLeaveOk'),
          cancelTitle: this.$t('settings.unsavedCategoriesLeaveCancel'),
          centered: true,
        }
      );
      if (confirmed) {
        next();
      } else {
        next(false);
      }
    } else {
      next();
    }
  },
  props: {
    // When embedded inside CategorizationSettings, drop the standalone
    // page chrome so the embed reads as a subsection of the parent.
    embedded: { type: Boolean, default: false },
    // Embedded mode keeps this component mounted while the parent collapses it,
    // so tell it whether anyone can see the suggestions: a hidden builder must
    // not keep querying activity for edits only the editor knows about.
    visible: { type: Boolean, default: true },
  },
  data() {
    return {
      loading: true,
      loadError: '',
      bucketsReady: false,
      noActivityBuckets: false,
      requestId: 0,

      categoryStore: useCategoryStore(),
      settingsStore: useSettingsStore(),

      // Pagination for the words list. Showing the full list directly
      // produced a 2+ screen wall of buttons on most users' data; this
      // shows page_size at a time with a "Show more" button.
      page_size: 10,
      visible_count: 10,

      // Options
      show_options: false,
      queryOptions: {
        hostname: '',
        filter_afk: true,
        start: moment().subtract(1, 'day').format('YYYY-MM-DD'),
        stop: moment().add(1, 'day').format('YYYY-MM-DD'),
        ...linkedQueryOptions(this.$route?.query),
      },

      // TODO: Support inspecting a different category than Uncategorized (e.g. to make some category more precise)
      category: ['Uncategorized'],

      words: new Map(),
      showing_events: [],

      show_ignored: false,

      append: {
        word: '',
        category: [],
      },
      create: {
        word: '',
        categoryId: null,
        // Embedded mode: whether OK kept the new rule.
        accepted: false,
        // The placeholder rule object itself. The effective list can be
        // replaced wholesale (import, set switch, discard), which renumbers
        // ids, so Cancel has to know whether *this* rule is still there
        // instead of trusting the numeric id it was opened with.
        draft: null,
      },
      // True while the New-rule modal is open. The placeholder rule is already
      // in the store (the modal edits it by id), but the suggestions list must
      // not follow it while the user is still deciding.
      suggestionsPaused: false,
      // categoryRulesKey as of the latest fetch: the list on screen is stale
      // exactly when the current rules differ from it.
      fetchedRulesKey: null,
    };
  },
  computed: {
    ...mapState(useCategoryStore, ['allCategoriesSelect', 'classes_unsaved_changes']),
    // A word can't be appended to a rule whose fields all have to match.
    appendableCategories() {
      return this.allCategoriesSelect.filter(
        cat => !this.categoryStore.get_category(cat.value)?.rule?.fields
      );
    },
    // Compare query contents, not array identity: saves may rebuild an equivalent
    // class list. Every effective rule change (including imports/set switches)
    // must invalidate suggestions, regardless of which editor action made it.
    categoryRulesKey(): string {
      return JSON.stringify(this.categoryStore.classes_for_query);
    },
    // Persisted in server settings so "Ignore" survives reloads (aw-webui#486).
    ignored_words: function (): string[] {
      return this.settingsStore.category_builder_ignored_words || [];
    },
    words_by_duration: function () {
      const words: { word: string; duration: number }[] = [...this.words.values()];
      return words
        .sort((a, b) => b.duration - a.duration)
        .filter(word => word.duration > 60)
        .filter(word => !this.ignored_words.includes(word.word));
    },
    words_visible: function () {
      return this.words_by_duration.slice(0, this.visible_count);
    },
    hasMoreWords: function () {
      return this.words_by_duration.length > this.visible_count;
    },
    valid: function () {
      return this.validPattern && this.validCategory;
    },
    validPattern: function () {
      return validateRegex(this.append.word);
    },
    validCategory: function () {
      return this.append.category.length > 0;
    },
    broad_pattern: function () {
      return isRegexBroad(this.append.word);
    },
    hostnameEmptyKind: function () {
      return categoryBuilderHostnameEmptyKind(useBucketsStore().hosts, this.queryOptions.hostname);
    },
    // True once the draft's placeholder rule is no longer in the effective
    // list: an import, set switch or discard replaced it, and the id the modal
    // holds may now name a different rule.
    draftRuleGone: function () {
      return (
        this.create.categoryId !== null &&
        this.create.draft !== null &&
        !this.categoryStore.classes.includes(this.create.draft)
      );
    },
  },
  watch: {
    categoryRulesKey() {
      this.refreshIfStale();
    },
    draftRuleGone(gone) {
      // Close the modal rather than let OK/Cancel write through a stale id.
      // The resulting `hidden` event clears the draft state.
      if (gone) this.$bvModal.hide('edit');
    },
    visible() {
      this.refreshIfStale();
    },
    queryOptions: {
      handler: function () {
        this.fetchWords();
      },
      deep: true,
    },
  },
  async mounted() {
    window.addEventListener('beforeunload', this.beforeUnload);
    await this.fetchWords();
  },
  beforeDestroy() {
    window.removeEventListener('beforeunload', this.beforeUnload);
    // Ignore results from requests that outlive this view.
    this.requestId++;
  },
  methods: {
    beforeUnload(e: BeforeUnloadEvent) {
      if (this.classes_unsaved_changes) {
        const msg = this.$t('settings.unsavedCategoriesLeave');
        e = e || window.event;
        e.preventDefault();
        e.returnValue = msg;
        return msg;
      }
    },
    // Embedded mode: follow the editor's rules, but only while someone can see
    // the list and no New-rule placeholder is being edited.
    refreshIfStale() {
      if (!this.embedded || !this.bucketsReady) return;
      if (!this.visible || this.suggestionsPaused) return;
      if (this.categoryRulesKey !== this.fetchedRulesKey) this.fetchWords();
    },
    async fetchWords() {
      const requestId = ++this.requestId;
      this.fetchedRulesKey = this.categoryRulesKey;
      const options = { ...this.queryOptions };
      this.loading = true;
      this.loadError = '';
      this.noActivityBuckets = false;
      this.visible_count = this.page_size;
      this.showing_events = [];
      try {
        const bucketsStore = useBucketsStore();
        // Ignored words must be loaded before the words are computed.
        await Promise.all([bucketsStore.ensureLoaded(), this.settingsStore.ensureLoaded()]);
        if (requestId !== this.requestId) return;
        this.bucketsReady = true;

        const hosts = bucketsStore.hosts.filter(Boolean);
        if (!hosts.includes(options.hostname)) {
          // A link can name several devices at once, or one that isn't there.
          const linked = _.intersection(options.hostname.split(','), hosts);
          const thisHost = useServerStore().info?.hostname;
          // Devices without activity of their own come last, such as one that only
          // has a browser bucket. Then this computer, then the latest activity.
          const [host] = _.orderBy(
            linked.length > 0 ? linked : hosts,
            [
              h => bucketsStore.available(h).category,
              h => h !== 'unknown',
              h => h === thisHost,
              h => _.max(_.map(bucketsStore.bucketsByHostname[h], 'last_updated')) || '',
            ],
            ['desc', 'desc', 'desc', 'desc']
          );
          // The watcher starts a new request with the selected hostname.
          this.queryOptions.hostname = host || '';
          return;
        }

        const windowBuckets = bucketsStore.bucketsWindow(options.hostname);
        const afkBuckets = bucketsStore.bucketsAFK(options.hostname);
        const windowAvail = windowBuckets.length > 0 && afkBuckets.length > 0;
        const androidBuckets = bucketsStore.bucketsAndroid(options.hostname);
        let bucketParams;
        if (windowAvail) {
          bucketParams = {
            ...bucketsStore.desktopCategoryBucketIds(options.hostname),
            filter_afk: options.filter_afk,
          };
        } else if (androidBuckets.length > 0) {
          const screentimeBucket = androidBuckets.find(id => id.startsWith('aw-import-screentime'));
          bucketParams = {
            bid_android: screentimeBucket || androidBuckets[0],
            // ScreenTime events have titles; Android events do not.
            isIos: !!screentimeBucket,
          };
        } else {
          this.noActivityBuckets = true;
          return;
        }

        // Standalone: make sure we don't query with stale unsaved category changes.
        // Embedded: the store is shared with the category editor, so reloading
        // would discard the user's unsaved edits; query with them instead.
        if (!this.embedded) {
          await this.categoryStore.load();
          if (requestId !== this.requestId) return;
        }
        // The rules may have changed while the stores were loading.
        this.fetchedRulesKey = this.categoryRulesKey;
        const query =
          canonicalEvents({
            ...bucketParams,
            categories: this.categoryStore.classes_for_query,
            filter_categories: [this.category],
          }) +
          // Web addresses split a browser window's time at every page. Merge it again
          // before the limit, or the short pieces of a much-used title are cut off.
          // Merging drops events without a title, so those come from `events`.
          (windowAvail
            ? `titled = merge_events_by_keys(events, ["app", "title"]);
               titled = limit_events(sort_by_duration(titled), 1000);
               events = limit_events(sort_by_duration(events), 1000);
               RETURN = {"titled": titled, "events": events};`
            : 'RETURN = limit_events(sort_by_duration(events), 1000);');
        const data = await getClient().query(
          // Days are the user's own, as in Report and Search: 'YYYY-MM-DD' alone reads as UTC.
          [{ start: moment(options.start).toDate(), end: moment(options.stop).toDate() }],
          query.split('\n')
        );
        if (requestId !== this.requestId) return;
        const events = windowAvail
          ? [...data[0].titled, ...data[0].events.filter(e => !('title' in e.data))]
          : data[0];
        this.words = findCommonPhrases(events, this.ignored_words);
      } catch (error) {
        if (requestId !== this.requestId) return;
        console.error('Could not load category builder words', error);
        this.loadError = 'Could not load uncategorized words. Please try again.';
      } finally {
        if (requestId === this.requestId) this.loading = false;
      }
    },
    showEvents(word) {
      // If already showing events, hide them and return
      if (this.showing_events[0] == word) {
        this.showing_events = [];
        return;
      }
      // TODO: Group events by data
      const grouped_events = {};
      for (const event of word.events) {
        const key = JSON.stringify(event.data);
        if (key in grouped_events) {
          grouped_events[key].push(event);
        } else {
          grouped_events[key] = [event];
        }
      }

      // Construct a new array of events with the grouped events
      const events = [];
      for (const key in grouped_events) {
        const events_group = grouped_events[key];
        const new_event = {
          ...events_group[0],
          duration: 0,
        };
        for (const event of events_group) {
          new_event.duration += event.duration;
        }
        events.push(new_event);
      }

      this.showing_events = [word, events];
    },
    // Persist `next` as the ignored-words list. Saves are serialized and always
    // write the latest requested list: settingsStore.save() ends with a load()
    // that patches server state back over local state, so overlapping updates
    // could otherwise revert a newer word to an older server value.
    async persistIgnoredWords(next: string[]) {
      this.settingsStore.$patch({ category_builder_ignored_words: next });
      this._pending_ignored = next;
      this._persist_queue = (this._persist_queue || Promise.resolve())
        // A failed save was already reported to its own caller; don't poison the queue.
        .catch(e => console.warn('Previous ignored-words save failed', e))
        .then(() =>
          this.settingsStore.update({ category_builder_ignored_words: this._pending_ignored })
        );
      const queued = this._persist_queue;
      try {
        await queued;
      } finally {
        // Queue drained: later reads come from the store again.
        if (this._persist_queue === queued) this._pending_ignored = null;
      }
    },
    async ignoreWord(word: string) {
      console.log('Ignoring word: ' + word);
      const current = this._pending_ignored || this.ignored_words;
      if (current.includes(word)) return;
      await this.persistIgnoredWords([...current, word]);
    },
    async unignoreWord(word: string) {
      const current = this._pending_ignored || this.ignored_words;
      await this.persistIgnoredWords(current.filter(w => w !== word));
      // findCommonPhrases skipped the word, so it needs a refetch to reappear.
      await this.fetchWords();
    },
    async resetIgnoredWords() {
      this.show_ignored = false;
      await this.persistIgnoredWords([]);
      await this.fetchWords();
    },
    createRule(word: string) {
      console.log('Opening modal for creating rule with word: ' + word);
      this.create.accepted = false;
      // The modal edits the rule by id, so the placeholder has to be in the
      // store before it opens. Pause refreshing instead: it would reset
      // visible_count and hide the row the user clicked.
      const draft = {
        name: [word],
        rule: { type: 'regex', regex: _.escapeRegExp(word) },
      };
      const lastId = this.categoryStore.addClass(draft);
      this.create.word = word;
      this.create.draft = draft;
      this.create.categoryId = lastId;
      this.suggestionsPaused = true;
    },
    async createRuleOk() {
      console.log('Creating rule with word: ' + this.create.word);
      if (this.embedded) {
        // Saving here would also commit the editor's other unsaved edits.
        // Leave the new rule unsaved; the editor's Save button persists it.
        this.create.accepted = true;
        this.suggestionsPaused = false;
        this.refreshIfStale();
      } else {
        await this.categoryStore.save();
        this.suggestionsPaused = false;
        this.fetchWords();
      }
    },
    async createRuleCancel() {
      // Also runs after OK, since the modal emits `hidden` whenever it closes.
      console.log('Cancelling create rule');
      const { accepted, draft } = this.create;
      this.create.categoryId = null;
      this.create.draft = null;
      if (!this.embedded) {
        this.categoryStore.load(); // Restore categories to last saved
      } else if (!accepted && draft !== null) {
        // Drop only the placeholder rule, keeping the editor's other edits.
        // Only while this exact rule is still in the list: an import or set
        // switch may have reused its id for an unrelated rule.
        if (draft.id !== undefined && this.categoryStore.classes.includes(draft)) {
          this.categoryStore.removeClass(draft.id, false);
        }
        // Ask the store what is still unsaved rather than restoring a flag read
        // before the placeholder: a save finishing while the draft was open
        // already recorded the editor's real state, so that read is stale. Also
        // runs when the modal's Remove button already dropped the draft.
        this.categoryStore.classes_unsaved_changes = this.categoryStore.hasUnsavedChanges;
      }
      this.suggestionsPaused = false;
      // A no-op if the rules are back to what the list was fetched with.
      this.refreshIfStale();
    },
    appendRule(word) {
      console.log('Opening modal to append rule with word: ' + word);
      this.append.word = _.escapeRegExp(word);
      this.$bvModal.show('appendRule');
    },
    async appendRuleOk() {
      console.log('Appending rule with word: ' + this.append.word);
      const cat = this.categoryStore.get_category(this.append.category);
      this.categoryStore.appendClassRule(cat.id, this.append.word);
      // Embedded: leave the change unsaved alongside the editor's other edits.
      if (!this.embedded) {
        await this.categoryStore.save();
        // Embedded mode's rule watcher owns the refresh, so the append does not
        // race a second, identical query.
        this.fetchWords();
      }
    },
    handleOk(bvModalEvent) {
      // Prevent modal from closing (to be closed later in handleSubmit, if validation passes)
      bvModalEvent.preventDefault();

      // Trigger submit handler
      this.handleSubmit(bvModalEvent);
    },
    handleSubmit(e) {
      // Exit when the form isn't valid
      if (!this.valid) {
        //console.log(e);
        e.preventDefault();
        return;
      }

      // Hide the modal manually
      this.$nextTick(() => {
        this.$bvModal.hide('appendRule');
      });

      this.appendRuleOk();
    },
  },
};
</script>
