<template lang="pug">
svg
</template>

<style scoped lang="scss">
@import '../style/globals';

svg {
  width: 100%;
  height: 40pt;
  border: 1px solid $lightBorderColor;
  border-radius: 0.5em;
}
</style>

<script lang="ts">
// NOTE: This is just a Vue.js component wrapper for periodusage.ts
//       Code should generally go in the framework-independent file.

import periodusage from './periodusage';

export default {
  name: 'aw-periodusage',
  props: {
    periodusage_arr: {
      type: Array,
      default: () => [],
    },
    category_history: { type: Object, default: () => ({}) },
    show_categories: { type: Boolean, default: false },
  },
  emits: ['update'],
  watch: {
    periodusage_arr: 'redraw',
    category_history: 'redraw',
    show_categories: 'redraw',
  },
  mounted: function () {
    periodusage.create(this.$el);
    this.redraw();
  },
  methods: {
    redraw() {
      periodusage.update(
        this.$el,
        this.periodusage_arr,
        this.onPeriodClicked,
        this.chartLabels(),
        this.show_categories ? this.category_history : {}
      );
    },
    chartLabels() {
      return {
        noData: this.$t('visualizations.noData'),
        today: this.$t('common.today'),
        normalized: this.$t('activity.periodCategoryNormalized'),
      };
    },
    onPeriodClicked: function (period) {
      this.$emit('update', period);
    },
  },
};
</script>
