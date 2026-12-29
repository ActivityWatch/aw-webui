<template lang="pug">
// Based on https://bootstrap-vue.org/docs/components/form-tags#using-custom-form-components
b-form-tags#tags-component-select(
  v-model="selectedTags"
  add-on-change
  no-outer-focus
)
  template(v-slot="{ tags, inputAttrs, inputHandlers, disabled, removeTag }")
    b-form-select(
      v-bind="inputAttrs"
      :model-value="inputAttrs.value"
      v-on="inputHandlers"
      :disabled="disabled || options.length === 0"
      :options="options"
    )
      template(v-slot:first="")
        // This is required to prevent bugs with Safari
        option(disabled value="") {{ $t('ui.selectCategories.chooseTag') }}
    ul.list-inline.d-inline-block.my-2(v-if="tags.length > 0")
      li.list-inline-item(v-for="tag in tags" :key="tag")
        b-form-tag(
          @remove="removeTag(tag)"
          :title="tagLabel(tag)"
          :disabled="disabled"
          variant="info"
        )
          | {{ tagLabel(tag) }}
</template>

<script lang="ts">
import _ from 'lodash';
import { defineComponent, type PropType } from 'vue';
import { useCategoryStore } from '~/stores/categories';
import { categoryPathLabel } from '~/util/categoryLabels';

const SEP = ' > ';
const UNCATEGORIZED = ['Uncategorized'];

export default defineComponent({
  props: {
    modelValue: {
      type: Array as PropType<string[][]>,
      default: () => [],
    },
    // Offer Uncategorized even when it is not a configured category: events
    // that match no rule are categorized as ['Uncategorized'].
    includeUncategorized: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue'],
  computed: {
    // Bootstrap tags require strings; serialize paths, never their display labels.
    selectedTags: {
      get(): string[] {
        return this.modelValue.map(path => JSON.stringify(path));
      },
      set(tags: string[]) {
        this.$emit(
          'update:modelValue',
          tags.map(tag => JSON.parse(tag))
        );
      },
    },
    options() {
      const names = useCategoryStore().classes.map(category => category.name);
      if (this.includeUncategorized && !names.some(name => _.isEqual(name, UNCATEGORIZED))) {
        names.push(UNCATEGORIZED);
      }
      return names.map(name => ({
        value: JSON.stringify(name),
        text: categoryPathLabel(name, SEP),
      }));
    },
  },
  methods: {
    tagLabel(tag: string): string {
      return categoryPathLabel(JSON.parse(tag), SEP);
    },
  },
});
</script>
