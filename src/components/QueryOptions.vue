<template lang="pug">
div
  b-form-group.form-group(:label="$t('ui.queryOptions.hostname')" label-cols=2)
    b-form-select(v-model="queryOptionsData.hostname")
      option(v-for="hostname in hostnameChoices")
        | {{hostname}}
  b-form-group.form-group(:label="$t('query.start')" label-cols=2)
    input.form-control(type="date" v-model="queryOptionsData.start")
  b-form-group.form-group(:label="$t('query.end')" label-cols=2)
    input.form-control(type="date" v-model="queryOptionsData.stop")
  b-form-group.form-group(:label="$t('ui.queryOptions.toggles')" label-cols=2)
    b-form-checkbox(type="checkbox" v-model="queryOptionsData.filter_afk" :label="$t('activity.excludeAfk')" description="")
      label {{ $t('ui.queryOptions.excludeAfkHelp') }}
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import moment from 'moment';
import { useBucketsStore } from '~/stores/buckets';
import { preferKnownHostnames } from '~/util/hostnames';

export default defineComponent({
  name: 'QueryOptions',
  props: {
    queryOptions: {
      type: Object,
    },
  },
  emits: ['update:modelValue'],
  data() {
    return {
      bucketsStore: useBucketsStore(),

      queryOptionsData: {
        hostname: '',
        start: moment().subtract(1, 'day').format('YYYY-MM-DD'),
        stop: moment().add(1, 'day').format('YYYY-MM-DD'),
        filter_afk: true,
      },
    };
  },

  computed: {
    hostnameChoices() {
      return preferKnownHostnames(this.bucketsStore.hosts);
    },
  },

  watch: {
    queryOptionsData: {
      handler(value) {
        this.$emit('update:modelValue', value);
      },
      deep: true,
    },
  },

  async mounted() {
    await this.bucketsStore.ensureLoaded();
    this.queryOptionsData = {
      ...this.queryOptionsData,
      hostname: this.hostnameChoices[0],
      ...this.queryOptions,
    };
    this.$emit('update:modelValue', this.queryOptionsData);
  },
});
</script>
