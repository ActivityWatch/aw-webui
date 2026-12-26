<template lang="pug">
div
  div.d-flex.justify-content-between
    div
      h5.mb-0 {{ $t('settings.color.title') }}
      small.text-muted
        | {{ $t('settings.color.help') }}
    div
      b-form-checkbox(v-model="useColorFallback", switch)
  p.small.text-danger.mt-1.mb-0(v-if="saveError" role="alert") {{ $t('settings.notifications.saveFailed', { error: saveError }) }}
</template>

<script lang="ts">
import settingsSave from '~/mixins/settingsSave';
import { useSettingsStore } from '~/stores/settings';

export default {
  name: 'ColorSettings',
  mixins: [settingsSave],
  computed: {
    useColorFallback: {
      get: function () {
        const settingsStore = useSettingsStore();
        return settingsStore.useColorFallback;
      },
      set: function (val) {
        this.saveSetting('useColorFallback', val);
      },
    },
  },
};
</script>
