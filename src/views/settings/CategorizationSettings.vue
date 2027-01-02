<template lang="pug">
div
  p.mb-2
    | {{ $t('settings.categorization.rulesHelp') }}
  p
    | {{ $t('settings.categorization.forumIntro') }}
    |  #[a(href="https://forum.activitywatch.net/c/projects/category-rules") {{ $t('settings.categorization.forum') }}].
    | {{ $t('settings.categorization.docsIntro') }}
    |  #[a(href="https://docs.activitywatch.net/en/latest/features/categorization.html") {{ $t('settings.categorization.documentation') }}].

  div.my-3.p-3.bg-light.rounded
    div.d-flex.align-items-center.flex-wrap(style="gap: 0.5rem;")
      span.font-weight-bold(style="white-space: nowrap") {{ $t('settings.categorization.categorySet') }}
      b-select(
        v-model="activeSetId"
        @change="onSetChange"
        style="max-width: 220px"
        size="sm"
      )
        b-select-option(
          v-for="set in categoryStore.category_sets"
          :key="set.id"
          :value="set.id"
        ) {{ set.id }}
      b-btn(
        @click="createSet"
        variant="outline-primary"
        size="sm"
      ) {{ $t('settings.categorization.newSet') }}
      b-btn(
        v-if="categoryStore.category_sets.length > 1"
        @click="deleteActiveSet"
        variant="outline-danger"
        size="sm"
      ) {{ $t('settings.categorization.deleteSet') }}
    div.mt-1.small.text-muted(v-if="categoryStore.category_sets.length > 1")
      | {{ $t('settings.categorization.setsAvailable', { count: categoryStore.category_sets.length }) }}
    div.mt-2.d-flex.align-items-center.flex-wrap(v-if="otherSets.length > 0" style="gap: 0.75rem;")
      span.small.font-weight-bold(style="white-space: nowrap") {{ $t('settings.categorization.alsoApply') }}
      b-form-checkbox(
        v-for="set in otherSets"
        :key="set.id"
        :checked="extraSetIds.includes(set.id)"
        @change="toggleExtraSet(set.id, $event)"
        size="sm"
      ) {{ set.id }}
    div.mt-1.small.text-muted(v-if="extraSetIds.length > 0")
      | {{ $t('settings.categorization.alsoApplyHelp', { primary: activeSetId }) }}

  div.d-flex.align-items-center.flex-wrap.mt-4
    h5.mb-0 {{ $t('settings.categorization.categories') }}
    div.ml-auto
      b-btn.ml-1(@click="restoreDefaultClasses", variant="outline-warning" size="sm")
        icon(name="undo")
        | {{ $t('settings.categorization.restoreDefaults') }}
      label.btn.btn-sm.ml-1.btn-outline-primary(style="margin: 0")
        | {{ $t('common.import') }}
        input(type="file" accept=".json,application/json" @change="importCategories" hidden)
      b-btn.ml-1(@click="exportClasses", variant="outline-primary" size="sm")
        | {{ $t('common.export') }}

  div.my-3
    b-alert(variant="warning" :show="classes_unsaved_changes")
      | {{ $t('settings.categorization.unsavedChanges') }}
      div.float-right(style="margin-top: -0.15em; margin-right: -0.6em")
        b-btn.ml-2(@click="saveClasses", variant="success" size="sm")
          | {{ $t('common.save') }}
        b-btn.ml-2(@click="resetClasses", variant="warning" size="sm")
          | {{ $t('settings.categorization.discard') }}
    div(v-for="_class in classes_hierarchy")
      CategoryEditTree(:_class="_class")
    div(v-if="editingId !== null")
      CategoryEditModal(:categoryId='editingId', @ok="draft = null", @hidden="hideEditModal()")

  div.row
    div.col-sm-12
      b-btn(@click="addClass")
        icon.mr-2(name="plus")
        | {{ $t('settings.categorization.addCategory') }}
      b-btn.float-right(@click="saveClasses", variant="success" :disabled="!classes_unsaved_changes")
        | {{ $t('common.save') }}

  div.mt-4(ref="builderSection")
    div.d-flex.align-items-center.flex-wrap
      h5.mb-0 {{ $t('settings.categorization.builderTitle') }}
      small.text-muted.ml-2 {{ $t('settings.categorization.builderSubtitle') }}
      b-btn.ml-auto.mr-1(
        variant="outline-secondary"
        size="sm"
        to="/category-builder"
        tag="router-link"
      ) {{ $t('settings.categorization.openBuilderFullPage') }}
      b-btn(
        variant="outline-primary"
        size="sm"
        @click="builderOpen = !builderOpen"
        :aria-expanded="builderOpen ? 'true' : 'false'"
        aria-controls="category-builder-collapse"
      )
        icon.mr-1(:name="builderOpen ? 'angle-double-up' : 'angle-double-down'")
        | {{ builderOpen ? $t('settings.categorization.hideBuilder') : $t('settings.categorization.openBuilder') }}
    b-collapse#category-builder-collapse(v-model="builderOpen")
      div.mt-3(v-if="builderMounted")
        //- The builder stays mounted while collapsed, so it needs to know it is
        //- hidden and must not query activity for the suggestions list.
        CategoryBuilder(embedded :visible="builderOpen")

  b-modal(
    v-model="showCreateSetModal"
    :title="$t('settings.categorization.newSetModalTitle')"
    :ok-title="$t('settings.categorization.createSet')"
    @ok="onCreateSetConfirm"
    @shown="$refs.newSetNameInput && $refs.newSetNameInput.focus()"
  )
    b-form-group(:label="$t('settings.categorization.newSetNameLabel')")
      b-form-input(
        ref="newSetNameInput"
        v-model="newSetName"
        :placeholder="$t('settings.categorization.newSetNamePlaceholder')"
      )

  b-modal(
    v-model="showImportModal"
    :title="$t('settings.categorization.importSetTitle')"
    hide-footer
  )
    p {{ $t('settings.categorization.importSetPrompt', { id: pendingImportSetId }) }}
    div.d-flex.flex-wrap(style="gap: 0.5rem;")
      b-btn(variant="outline-primary" @click="onImportReplace") {{ $t('settings.categorization.importReplace') }}
      b-btn(variant="primary" @click="onImportAddOnTop") {{ $t('settings.categorization.importAddOnTop') }}
</template>
<script lang="ts">
import { mapState, mapGetters } from 'pinia';
import CategoryEditTree from '~/components/CategoryEditTree.vue';
import CategoryEditModal from '~/components/CategoryEditModal.vue';
import 'vue-awesome/icons/undo';
import 'vue-awesome/icons/angle-double-down';
import 'vue-awesome/icons/angle-double-up';

import { useCategoryStore } from '~/stores/categories';

import { downloadFile } from '~/util/export';
import { parseCategoryImport, shouldAttemptJsonImport } from '~/util/importFile';

export default {
  name: 'CategorizationSettings',
  components: {
    CategoryEditTree,
    CategoryEditModal,
    CategoryBuilder: () => import('~/views/settings/CategoryBuilder.vue'),
  },
  data: () => ({
    categoryStore: useCategoryStore(),
    editingId: null,
    // The category "Add category" just created, until its editor is accepted
    draft: null,
    activeSetId: 'default',
    builderOpen: false,
    builderMounted: false,
    showCreateSetModal: false,
    newSetName: '',
    showImportModal: false,
    pendingImportSetId: '',
    pendingImportCategories: null as any[] | null,
  }),
  computed: {
    ...mapState(useCategoryStore, ['classes_unsaved_changes']),
    ...mapGetters(useCategoryStore, ['classes_hierarchy']),
    otherSets: function () {
      return this.categoryStore.category_sets.filter(s => s.id !== this.activeSetId);
    },
    extraSetIds: function (): string[] {
      return this.categoryStore.active_set_ids.slice(1);
    },
  },
  watch: {
    builderOpen(v: boolean) {
      if (v) this.builderMounted = true;
    },
    'categoryStore.active_set_ids': {
      handler(newIds: string[]) {
        if (newIds && newIds.length > 0) {
          this.activeSetId = newIds[0];
        }
      },
      immediate: true,
    },
  },
  mounted() {
    this.categoryStore.load();
    window.addEventListener('beforeunload', this.beforeUnload);

    if (this.$route.query.builder === 'open') {
      this.builderOpen = true;
      this.$nextTick(() => {
        const el = this.$refs.builderSection as HTMLElement | undefined;
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }
  },
  beforeDestroy() {
    window.removeEventListener('beforeunload', this.beforeUnload);
  },
  methods: {
    addClass: function () {
      this.editingId = this.categoryStore.addClass({
        name: ['New class'],
        rule: { type: 'regex', regex: 'FILL ME' },
      });
      this.draft = this.categoryStore.classes.find(c => c.id === this.editingId);
    },
    saveClasses: async function () {
      try {
        await this.categoryStore.save();
      } catch (e) {
        console.error('Failed to save categories', e);
        const httpStatus = e && e.response && e.response.status;
        const serverMessage = e?.response?.data?.message;
        const detail =
          typeof serverMessage === 'string' && serverMessage.trim()
            ? serverMessage
            : (e && e.message) || String(e);
        const prefix = httpStatus
          ? `Failed to save categories (HTTP ${httpStatus})`
          : 'Failed to save categories';
        alert(`${prefix}: ${detail}`);
      }
    },
    resetClasses: async function () {
      await this.categoryStore.load();
    },
    restoreDefaultClasses: async function () {
      await this.categoryStore.restoreDefaultClasses();
    },
    hideEditModal: function () {
      if (this.draft) this.categoryStore.discardDraft(this.draft);
      this.draft = null;
      this.editingId = null;
    },
    exportClasses: async function () {
      const activeSetId = this.categoryStore.active_set_ids[0] || 'default';
      const export_data = { id: activeSetId, categories: this.categoryStore.classes_clean };
      const text = JSON.stringify(export_data, null, 2);
      await downloadFile(`aw-category-export-${export_data.id}.json`, text, 'application/json');
    },
    importCategories: async function (elem) {
      const file = elem.target.files[0];
      if (!file) return;
      // Reset so picking the same file again retriggers change.
      elem.target.value = '';

      if (!shouldAttemptJsonImport(file)) {
        alert('Please select a JSON category export, not an image or other file type.');
        return;
      }

      let import_obj;
      try {
        import_obj = parseCategoryImport(await file.text());
      } catch (e) {
        console.error('Failed to parse category import', e);
        alert('Could not import categories: file is not a valid JSON category export.');
        return;
      }

      if (import_obj.categories && !import_obj.id) {
        this.categoryStore.import(import_obj.categories);
      } else if (import_obj.id && import_obj.categories) {
        // For a named set, ask whether to replace the primary or layer on top.
        this.pendingImportSetId = import_obj.id;
        this.pendingImportCategories = import_obj.categories;
        this.showImportModal = true;
      }
    },
    onImportReplace: function () {
      this.showImportModal = false;
      if (!this.pendingImportSetId || !this.pendingImportCategories) return;
      let setId = this.pendingImportSetId;
      const cats = this.pendingImportCategories;
      while (
        this.categoryStore.category_sets.find(
          s => s.id === setId && s.id !== (this.categoryStore.active_set_ids[0] || '')
        )
      ) {
        setId = setId + '-imported';
      }
      const existing = this.categoryStore.category_sets.find(s => s.id === setId);
      if (existing) {
        existing.categories = cats;
        const isActiveSet = setId === (this.categoryStore.active_set_ids[0] || '');
        if (isActiveSet) {
          this.categoryStore.discardChanges();
        } else {
          this.categoryStore.switchToSet(setId);
        }
      } else {
        this.categoryStore.category_sets.push({ id: setId, categories: cats });
        this.categoryStore.switchToSet(setId);
      }
      this.categoryStore.classes_unsaved_changes = true;
      this.pendingImportSetId = '';
      this.pendingImportCategories = null;
    },
    onImportAddOnTop: function () {
      this.showImportModal = false;
      if (!this.pendingImportSetId || !this.pendingImportCategories) return;
      this.categoryStore.importSetOnTop(this.pendingImportSetId, this.pendingImportCategories);
      this.pendingImportSetId = '';
      this.pendingImportCategories = null;
    },
    createSet: function () {
      this.newSetName = '';
      this.showCreateSetModal = true;
    },
    onCreateSetConfirm: function (event) {
      const name = this.newSetName.trim();
      if (!name) {
        event.preventDefault();
        return;
      }
      if (this.categoryStore.category_sets.find(s => s.id === name)) {
        event.preventDefault();
        alert(`A set named "${name}" already exists.`);
        return;
      }
      this.categoryStore.createSet(name);
      this.categoryStore.switchToSet(name);
    },
    deleteActiveSet: async function () {
      const id = this.categoryStore.active_set_ids[0];
      if (!id) return;
      const confirmed = await this.$bvModal.msgBoxConfirm(
        `Delete category set "${id}"? This cannot be undone.`,
        {
          title: 'Delete Category Set',
          okTitle: 'Delete',
          okVariant: 'danger',
          cancelTitle: 'Cancel',
          centered: true,
        }
      );
      if (!confirmed) return;
      this.categoryStore.deleteSet(id);
      this.categoryStore.save();
    },
    onSetChange: async function (setId: string) {
      if (this.classes_unsaved_changes) {
        const confirmed = await this.$bvModal.msgBoxConfirm(
          'You have unsaved changes. Switch sets anyway? (Changes will be discarded)',
          { title: 'Unsaved Changes', okTitle: 'Switch', cancelTitle: 'Cancel', centered: true }
        );
        if (!confirmed) {
          this.activeSetId = this.categoryStore.active_set_ids[0] || 'default';
          return;
        }
        // Layering and failed saves may already have copied edits into the working sets,
        // so reload the persisted sets, as the Discard button does. Confirming discards every
        // unsaved change, including sets created or imported but never saved. Only the set
        // the user picked survives, or the switch would silently land somewhere else.
        const picked = this.categoryStore.category_sets.find(s => s.id === setId);
        const unsavedTarget = picked ? JSON.parse(JSON.stringify(picked)) : undefined;
        await this.resetClasses();
        if (unsavedTarget && !this.categoryStore.category_sets.some(s => s.id === setId)) {
          this.categoryStore.category_sets.push(unsavedTarget);
        }
      }
      this.categoryStore.switchToSet(setId);
    },
    toggleExtraSet: function (setId: string, enabled: boolean) {
      const extras = new Set(this.extraSetIds);
      if (enabled) extras.add(setId);
      else extras.delete(setId);
      // Keep extras in category-set order: earlier sets win on name clashes.
      const ordered = this.otherSets.map(s => s.id).filter(id => extras.has(id));
      this.categoryStore.setActiveSets([this.activeSetId, ...ordered]);
    },
    beforeUnload: function (e) {
      if (this.classes_unsaved_changes) {
        const msg = this.$t('settings.unsavedCategoriesLeave');
        e = e || window.event;
        e.preventDefault();
        e.returnValue = msg;
        return msg;
      }
    },
  },
};
</script>
