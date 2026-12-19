<template lang="pug">
div
  div.d-flex.justify-content-between.align-items-center
    div
      h5.mb-0 {{ $t('settings.releaseNotification.title') }}
    div
      b-form-checkbox(v-model="isEnabled" switch)
  small.text-muted
    | {{ $t('settings.releaseNotification.help') }}
  p.small.text-danger.mt-1.mb-0(v-if="saveError" role="alert") {{ $t('settings.notifications.saveFailed', { error: saveError }) }}
</template>

<script lang="ts">
import settingsSave from '~/mixins/settingsSave';
import { useSettingsStore } from '~/stores/settings';

export default {
  mixins: [settingsSave],
  computed: {
    isEnabled: {
      get() {
        const settingsStore = useSettingsStore();
        return settingsStore.newReleaseCheckData.isEnabled;
      },
      set(value) {
        const settingsStore = useSettingsStore();
        const data = settingsStore.newReleaseCheckData;
        this.saveSetting('newReleaseCheckData', { ...data, isEnabled: value });
      },
    },
  },
};
</script>
