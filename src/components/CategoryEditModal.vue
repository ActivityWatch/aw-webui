<template lang="pug">
// The category edit modal
b-modal(id="edit" ref="edit" :title="$t('ui.categoryEditor.editTitle')" @show="resetModal" @hidden="hidden" @ok="handleOk" @keydown.native.enter="handleEnter" :ok-disabled="!canSubmit")
  div.my-1
    b-input-group.my-1(:prepend="$t('ui.categoryEditor.name')")
      b-form-input(v-model="editing.name")
    b-input-group(:prepend="$t('ui.categoryEditor.parent')")
      b-select(v-model="editing.parent", :options="allCategories")
    small.text-danger(v-if="nameCollision && nameCollision.descendant")
      | {{ $t('ui.categoryEditor.descendantTaken', { path: nameCollision.path.join(' > ') }) }}
    small.text-danger(v-else-if="nameTaken")
      | {{ $t('ui.categoryEditor.nameTaken') }}
    //| ID: {{editing.id}}

  hr
  div.my-1
    b {{ $t('ui.categoryEditor.rule') }}
    b-input-group.my-1(:prepend="$t('ui.categoryEditor.type')")
      b-select(v-model="editing.rule.type", :options="allRuleTypes")
    div(v-if="editing.rule.type === 'regex'")
      b-form-checkbox.my-2(v-model="editing.by_field" switch)
        | {{ $t('ui.categoryEditor.byField') }}
      template(v-if="editing.by_field")
        b-input-group.my-1(v-for="key in patternFields" :key="'field-' + key" :prepend="key")
          b-form-input(v-model="editing.field_patterns[key]" :aria-label="$t('ui.categoryEditor.pattern') + ' ' + key")
        small.text-muted {{ $t('ui.categoryEditor.byFieldHelp') }}
      div.my-1(v-else v-for="(pattern, index) in editing.rulePatterns" :key="index")
        b-input-group
          b-input-group-prepend
            span.input-group-text {{ $t('ui.categoryEditor.pattern') }} {{ index + 1 }}
          b-form-input(v-model="editing.rulePatterns[index]" :aria-label="$t('ui.categoryEditor.pattern') + ' ' + (index + 1)")
          b-input-group-append
            b-btn(variant="outline-danger" @click="removePattern(index)" :disabled="editing.rulePatterns.length <= 1" :aria-label="$t('ui.categoryEditor.removePattern', { number: index + 1 })")
              icon(name="trash")
      b-btn.mt-1(v-if="!editing.by_field" size="sm" variant="outline-primary" @click="addPattern()" :aria-label="$t('ui.categoryEditor.addPattern')")
        icon(name="plus")
      div.d-flex.mt-2
        div.flex-grow-1
          b-form-checkbox(v-model="editing.rule.ignore_case" switch)
            | {{ $t('ui.categoryEditor.caseInsensitive') }}
        div.flex-grow-1
          small.text-right
            div.text-warning(v-if="blankAlternative") {{ $t('ui.categoryEditor.blankAlternative') }}
            div.text-danger(v-else-if="!validPattern") {{ $t('settings.activePattern.invalid') }}
            div.text-warning(v-else-if="broad_pattern") {{ $t('settings.activePattern.tooBroad') }}
      div.mt-2(v-if="!editing.by_field")
        small.text-muted {{ $t('ui.categoryEditor.matchFields') }}
        div.d-flex.flex-wrap
          b-form-checkbox.mr-3(
            v-for="key in fieldOptions"
            :key="key"
            v-model="editing.match_fields"
            :value="key"
          ) {{ key }}
        small.text-muted {{ $t('ui.categoryEditor.matchFieldsHelp') }}
      b-input-group.my-1(:prepend="$t('settings.categorization.priority')")
        b-form-input(
          v-model="editing.priority"
          type="number"
          min="0"
          step="1"
          :placeholder="priorityPlaceholder"
          :state="priorityState"
        )
      small.text-danger(v-if="!validPriority")
        | {{ $t('settings.categorization.priorityInteger') }}

  hr
  div.my-1
    b {{ $t('ui.categoryEditor.color') }}

    b-form-checkbox(v-model="editing.inherit_color" switch)
      | {{ $t('ui.categoryEditor.inheritColor') }}
    div.mt-1(v-show="!editing.inherit_color")
      color-picker(v-model="editing.color")

  hr
  div.my-1
    b {{ $t('ui.categoryEditor.productivityScore') }}
    b-form-checkbox(v-model="editing.inherit_score" switch)
      | {{ $t('ui.categoryEditor.inheritScore') }}
    b-input-group.my-1(:prepend="$t('ui.categoryEditor.score')" v-if="!editing.inherit_score")
      b-form-input(
        v-model="editing.score"
        :state="validScore ? null : false"
        :aria-describedby="scoreDescribedBy"
      )
    small.text-danger(
      v-if="!validScore"
      :id="'category-score-error-' + categoryId"
    )
      | {{ $t('ui.categoryEditor.invalidScore') }}
    //- Scores only show up in the Score visualization, which is not in the
    //- default views, so say where to find it (#1364).
    small.form-text.text-muted(:id="'category-score-hint-' + categoryId")
      | {{ scoreHint }}

  hr
  div.my-1
    b-btn(variant="danger", @click="removeAndClose")
      icon(name="trash")
      | {{ $t('ui.categoryEditor.remove') }}
</template>

<script lang="ts">
import _ from 'lodash';
import ColorPicker from '~/components/ColorPicker.vue';
import { parseCategoryScore } from '~/util/categoryScore';
import { splitRegexPipe, joinRegexPipe } from '~/util/validate';
import { useCategoryStore } from '~/stores/categories';
import { validateRegex, isRegexBroad } from '~/util/validate';
import {
  CANONICAL_SELECT_KEYS,
  blankAlternatives,
  defaultCategoryRank,
  normalizeRuleFields,
  normalizeSelectKeys,
  isEmptyCategoryParent,
} from '~/util/classes';

import 'vue-awesome/icons/trash';
import 'vue-awesome/icons/plus';

function samePatterns(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((p, i) => p === b[i]);
}

// The first destination path of an edit that collides with a category
// outside the moved subtree (the edited root first), or null when none does.
function findNameCollision(
  classes: any[],
  editing: any
): { path: string[]; descendant: boolean } | null {
  // Check the whole moved subtree: updateClass also renames descendants,
  // whose destination paths must not collide with categories outside it.
  const isValid = s => s !== null && s !== undefined && s !== '';
  if (!isValid(editing.name)) {
    return null;
  }
  const parent = Array.isArray(editing.parent) ? editing.parent.filter(isValid) : [];
  const path = parent.concat(editing.name);
  const own = classes.find(c => c.id === editing.id)?.name;
  const isMoving = c =>
    c.id === editing.id ||
    (own && c.name.length > own.length && _.isEqual(c.name.slice(0, own.length), own));
  const destinations = [path];
  if (own) {
    destinations.push(
      ...classes
        .filter(c => c.id !== editing.id && isMoving(c))
        .map(c => path.concat(c.name.slice(own.length)))
    );
  }
  // Empty generated parents may be replaced, but a rule-less parent with
  // user metadata is a real collision, just like an explicit category.
  const blocking = classes.filter(c => !isEmptyCategoryParent(c) && !isMoving(c));
  const index = destinations.findIndex(p => blocking.some(c => _.isEqual(c.name, p)));
  return index === -1 ? null : { path: destinations[index], descendant: index > 0 };
}

export default {
  name: 'CategoryEditModal',
  components: {
    'color-picker': ColorPicker,
  },
  props: {
    categoryId: { type: Number, required: true },
    // An entry that was never accepted: Remove drops it and nothing else, even
    // if real categories live under its name.
    isDraft: { type: Boolean, default: false },
  },
  data: function () {
    return {
      categoryStore: useCategoryStore(),

      editing: {
        id: 0, // Placeholder; replaced with the stored category id by resetModal()
        name: null,
        rule: {},
        rulePatterns: [] as string[],
        savedEmptyRows: [] as boolean[],
        originalRegex: '',
        parent: [],
        inherit_color: true,
        color: null,
        inherit_score: true,
        score: null,
        match_fields: [],
        by_field: false,
        field_patterns: {} as Record<string, string>,
        priority: null,
      },
    };
  },
  computed: {
    allCategories() {
      // A category cannot be its own parent or sit under one of its
      // descendants: updateClass renames children by path prefix, so that would
      // nest the category inside its own path and orphan the original tree.
      const own = this.categoryStore.classes.find(c => c.id === this.categoryId)?.name;
      const isOwnOrDescendant = (path: string[]) =>
        !!own && own.length <= path.length && own.every((segment, i) => path[i] === segment);
      return [
        { value: [], text: this.$t('ui.categoryEditor.none') },
        ...this.categoryStore.allCategoriesSelect.filter(c => !isOwnOrDescendant(c.value)),
      ];
    },
    allRuleTypes: function () {
      return [
        { value: 'none', text: this.$t('ui.categoryEditor.none') },
        { value: 'regex', text: this.$t('ui.categoryEditor.regularExpression') },
        //{ value: 'glob', text: 'Glob pattern' },
      ];
    },
    valid: function () {
      return this.canSubmit;
    },
    canSubmit: function () {
      // An implicit hierarchy node has no stored category to update.
      if (this.editing.id === undefined) {
        return false;
      }
      if (this.nameTaken || !this.validScore) {
        return false;
      }
      if (this.editing.rule.type === 'regex') {
        return this.validPattern && this.validPriority;
      }
      return true;
    },
    validPattern: function () {
      if (this.editing.rule.type !== 'regex') return false;
      if (this.editing.by_field) {
        const patterns = Object.values(this.storedFields() ?? {});
        return patterns.length > 0 && patterns.every(validateRegex);
      }
      return validateRegex(this.storedRegex());
    },
    broad_pattern: function () {
      if (this.editing.rule.type !== 'regex') return false;
      if (this.editing.by_field) {
        // One narrow field is enough, because all of them have to match.
        return Object.values(this.storedFields() ?? {}).every(isRegexBroad);
      }
      return isRegexBroad(this.storedRegex());
    },
    blankAlternative: function () {
      const { rule, by_field, field_patterns, rulePatterns, savedEmptyRows } = this.editing;
      if (by_field) {
        // The rule still holds the pattern from before the switch, which is not shown here.
        return blankAlternatives({ type: rule.type, fields: field_patterns }).length > 0;
      }
      // Rows added here and left empty are not stored, so they don't count.
      const rows = rulePatterns.filter((pattern, i) => pattern !== '' || savedEmptyRows[i]);
      return blankAlternatives({ type: rule.type, regex: joinRegexPipe(rows) }).length > 0;
    },
    nameTaken: function () {
      return this.nameCollision !== null;
    },
    nameCollision: function () {
      return findNameCollision(this.categoryStore.classes || [], this.editing);
    },
    scoreDescribedBy: function () {
      const hint = 'category-score-hint-' + this.categoryId;
      return this.validScore ? hint : `category-score-error-${this.categoryId} ${hint}`;
    },
    scoreHint: function () {
      return this.$t('ui.categoryEditor.scoreHint', {
        score: this.$t('visualizations.score'),
        activity: this.$t('nav.activity'),
        editView: this.$t('activityView.editView'),
        addVisualization: this.$t('activityView.addVisualization'),
        save: this.$t('activityView.save'),
      });
    },
    validScore: function () {
      return this.editing.inherit_score || parseCategoryScore(this.editing.score) !== undefined;
    },
    validPriority: function () {
      if (this.editing.rule.type !== 'regex') {
        return true;
      }
      return this.priorityFromInput(this.editing.priority) !== undefined;
    },
    // Show the rank a blank priority falls back to, which depends on the depth
    // the category is saved at. The field itself stays blank, so the saved rule
    // still follows the depth if the category is moved later.
    priorityPlaceholder: function () {
      const isValid = s => s !== null && s !== undefined && s !== '';
      const parent = Array.isArray(this.editing.parent) ? this.editing.parent.filter(isValid) : [];
      const rank = defaultCategoryRank(parent.length + 1);
      return `${this.$t('settings.categorization.priorityDefault')} (${rank})`;
    },
    priorityState: function () {
      if (
        this.editing.priority === null ||
        this.editing.priority === undefined ||
        this.editing.priority === ''
      ) {
        return null;
      }
      return this.validPriority;
    },
    fieldOptions: function () {
      const extra = (this.editing.match_fields || []).filter(
        k => !(CANONICAL_SELECT_KEYS as readonly string[]).includes(k)
      );
      return [...CANONICAL_SELECT_KEYS, ...extra];
    },
    // The offered fields, and any other the stored rule already names.
    patternFields: function (): string[] {
      return _.union(CANONICAL_SELECT_KEYS, Object.keys(this.editing.field_patterns));
    },
  },
  watch: {
    categoryId: function (new_value) {
      if (new_value !== null && new_value !== undefined) {
        this.showModal();
      }
    },
  },
  mounted: function () {
    if (this.categoryId !== null && this.categoryId !== undefined) {
      this.showModal();
    }
  },
  methods: {
    storedFields(): Record<string, string> | undefined {
      return normalizeRuleFields(this.editing.field_patterns);
    },
    storedRegex() {
      const patterns = this.editing.rulePatterns;
      if (Array.isArray(patterns) && patterns.length) {
        const original = this.editing.originalRegex || this.editing.rule.regex || '';
        // Only a row that was already an empty alternative in the saved rule
        // may stay empty. Cleared non-empty rows and new placeholders are omitted.
        const storedPatterns = patterns.filter(
          (pattern, index) => pattern !== '' || this.editing.savedEmptyRows?.[index]
        );
        if (samePatterns(storedPatterns, splitRegexPipe(original))) {
          return original;
        }
        // `Chrome|` in one row has an empty alternative, which matches every event.
        // Saved empty alternatives have rows of their own, so this one is new.
        if (storedPatterns.some(p => p !== '' && splitRegexPipe(p).includes(''))) {
          return '';
        }
        const joined = joinRegexPipe(storedPatterns);
        // An incomplete row can escape the separator or swallow it into a group
        // or class. Reject that edit, but keep the untouched-original path above.
        // A row may itself contain pasted top-level alternatives. Expand those
        // for comparison; only separators inserted *between* rows must survive.
        const alternatives = storedPatterns.flatMap(pattern =>
          pattern === '' ? [''] : splitRegexPipe(pattern)
        );
        return samePatterns(splitRegexPipe(joined), alternatives) ? joined : '';
      }
      return this.editing.rule.regex || '';
    },
    showModal() {
      if (
        this.categoryId === null ||
        this.categoryId === undefined ||
        !this.categoryStore.classes.some(c => c.id === this.categoryId)
      ) {
        return;
      }
      this.$refs.edit?.show();
    },
    hidden() {
      this.$emit('hidden');
    },
    async removeClass() {
      const removed = this.categoryStore.classes.find(c => c.id === this.categoryId);
      if (!removed) {
        return false;
      }
      const childCount = this.isDraft
        ? 0
        : this.categoryStore.removal_descendants(this.categoryId).length;
      if (childCount > 0) {
        const name = removed.name.join(' > ');
        const confirmed = await this.$bvModal.msgBoxConfirm(
          this.$tc('ui.categoryEditor.removeWithSubcategories', childCount, { name }),
          {
            title: this.$t('ui.categoryEditor.remove'),
            okTitle: this.$t('ui.categoryEditor.remove'),
            okVariant: 'danger',
            cancelTitle: this.$t('common.cancel'),
            centered: true,
          }
        );
        if (!confirmed) {
          return false;
        }
      }
      this.categoryStore.removeClass(this.categoryId, !this.isDraft);
      return true;
    },
    async removeAndClose() {
      // Close the editor only once the category is gone: a cancelled
      // question leaves it open.
      // Removing it can destroy this modal before we get here.
      if (await this.removeClass()) {
        this.$refs.edit?.hide();
      }
    },
    checkFormValidity() {
      if (this.nameTaken || !this.validScore) {
        return false;
      }
      if (this.editing.rule.type === 'regex' && !this.validPriority) {
        return false;
      }
      if (this.editing.rule.type === 'regex') {
        return this.validPattern;
      }
      return true;
    },
    handleEnter(event) {
      // Enter submits the modal, same as pressing OK (#232).
      // Skipped for elements where Enter already has a meaning of its own,
      // so we don't swallow their default behavior.
      const tag = event.target && event.target.tagName;
      if (tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A' || tag === 'SELECT') {
        return;
      }
      // Mirrors the :ok-disabled condition on the modal
      if (!this.canSubmit) {
        return;
      }
      event.preventDefault();
      // `ok` means "the category was updated": a rejected submit keeps the
      // modal open and must not let the caller treat the draft as accepted.
      if (this.handleSubmit()) {
        this.$emit('ok');
      }
    },
    handleOk(event) {
      // Prevent modal from closing
      event.preventDefault();
      // Trigger submit handler
      if (this.handleSubmit()) {
        this.$emit('ok');
      }
    },
    handleSubmit(): boolean {
      // Exit when the form isn't valid
      if (!this.checkFormValidity()) {
        return false;
      }

      // Save the category
      // Guard against null/undefined/empty segments (e.g. when parent is "None"
      // and subname was never touched, or when a corrupted class was loaded).
      // Without this, [].concat(null) or [null].concat(x) writes `null` into
      // classes[].name, which the query engine then tries to resolve as the
      // variable `null` and throws QueryInterpretException, breaking all
      // charts that call categorize(). See #1355.
      const isValid = s => s !== null && s !== undefined && s !== '';
      const parent = Array.isArray(this.editing.parent) ? this.editing.parent.filter(isValid) : [];
      // The leaf name must be valid on its own — do NOT let a blank name
      // silently collapse a child into its parent's path.
      if (!isValid(this.editing.name)) {
        return false;
      }
      const nameSegments = parent.concat(this.editing.name);
      const rule =
        this.editing.rule.type !== 'none' ? _.cloneDeep(this.editing.rule) : { type: 'none' };
      if (rule.type === 'regex') {
        if (this.editing.by_field) {
          rule.fields = this.storedFields();
          // An older aw-server-rust fails the whole query for a rule without `regex`,
          // but matches nothing for an empty one.
          rule.regex = '';
          delete rule.select_keys;
        } else {
          delete rule.fields;
          rule.regex = this.storedRegex();
          const selected = normalizeSelectKeys(this.editing.match_fields);
          if (!selected) {
            delete rule.select_keys;
          } else {
            rule.select_keys = selected;
          }
        }
        const priority = this.priorityFromInput(this.editing.priority);
        delete rule.weight;
        if (priority === null) {
          delete rule.priority;
        } else {
          rule.priority = priority;
        }
      } else {
        delete rule.select_keys;
        delete rule.fields;
        delete rule.priority;
        delete rule.weight;
      }
      const new_class = {
        id: this.editing.id,
        name: nameSegments,
        rule,
        data: {
          color: this.editing.inherit_color === true ? undefined : this.editing.color,
          score:
            this.editing.inherit_score === true
              ? undefined
              : parseCategoryScore(this.editing.score),
        },
      };
      this.categoryStore.updateClass(new_class);

      // Hide the modal manually. Saving a rename or reparent re-renders the category
      // tree, which may destroy this component before the tick (activitywatch#1144).
      this.$nextTick(() => {
        this.$refs.edit?.hide();
      });
      return true;
    },
    addPattern() {
      this.editing.rulePatterns.push('');
      this.editing.savedEmptyRows.push(false);
    },
    removePattern(index: number) {
      if (this.editing.rulePatterns.length <= 1) return;
      this.editing.rulePatterns.splice(index, 1);
      this.editing.savedEmptyRows.splice(index, 1);
    },
    resetModal() {
      const cat = this.categoryStore.get_category_by_id(this.categoryId);
      const color = cat.data ? cat.data.color : undefined;
      const inherit_color = !color;
      const storedScore = cat.data?.score;
      // Show malformed legacy values for correction instead of silently inheriting.
      const score = parseCategoryScore(storedScore) ?? storedScore;
      const inherit_score = storedScore === null || storedScore === undefined;
      const rule = _.cloneDeep(cat.rule) || {};
      const storedKeys = normalizeSelectKeys(rule.select_keys);
      // Imported/legacy rules may contain non-text values. Open an invalid blank
      // row for correction instead of passing them to the string splitter.
      if (rule.type === 'regex' && typeof rule.regex !== 'string') {
        rule.regex = '';
      }
      const originalRegex = rule.type === 'regex' ? rule.regex : '';
      this.editing = {
        id: cat.id,
        name: cat.subname,
        rule,
        rulePatterns: originalRegex ? splitRegexPipe(originalRegex) : [''],
        savedEmptyRows: (originalRegex ? splitRegexPipe(originalRegex) : ['']).map(
          pattern => originalRegex !== '' && pattern === ''
        ),
        originalRegex,
        parent: cat.parent ? cat.parent : [],
        color,
        inherit_color,
        score,
        inherit_score,
        match_fields: storedKeys ? [...storedKeys] : [],
        by_field: rule.type === 'regex' && !!rule.fields,
        // Every offered field needs its key from the start: Vue 2 doesn't see new ones.
        field_patterns: {
          ...Object.fromEntries(CANONICAL_SELECT_KEYS.map(key => [key, ''])),
          ...normalizeRuleFields(rule.fields),
        },
        priority: this.priorityFromRule(rule),
      };
    },
    priorityFromInput(value) {
      if (value === null || value === undefined || value === '') {
        return null;
      }
      if (typeof value === 'string' && value.trim() === '') {
        return null;
      }
      const priority = Number(value);
      return Number.isInteger(priority) && priority >= 0 ? priority : undefined;
    },
    priorityFromRule(rule) {
      const value = rule.priority !== undefined ? rule.priority : rule.weight;
      return typeof value === 'number' && Number.isInteger(value) ? value : null;
    },
  },
};
</script>
