<template lang="pug">
div
  b-alert(:model-value="true" variant="warning") #[b {{ $t('settings.developer.note') }}] {{ $t('settings.developer.noteBody') }}

  div.d-flex.justify-content-between.align-items-center
    div
      h5.mb-0#devmode-label {{ $t('settings.developer.forceDevmode') }}
    div
      b-form-checkbox(v-model="devmode" switch aria-labelledby="devmode-label")
  small.text-muted
    | {{ $t('settings.developer.forceDevmodeHelp') }}

  div.mt-3.d-sm-flex.justify-content-between
    div
      h5.mt-1.mb-2.mb-sm-0#request-timeout-label {{ $t('settings.developer.requestTimeout') }}
    div
      b-form-input(v-model="requestTimeout" type="number" size="sm" aria-labelledby="request-timeout-label")
  small.text-muted
    | {{ $t('settings.developer.requestTimeoutHelp') }}

  div.mt-3.d-flex.justify-content-between.align-items-center
    div.me-2
      h5.mb-0#hide-unsupported-label {{ $t('settings.developer.hideUnsupported') }}
    div
      b-form-checkbox(v-model="hideUnsupportedVisualizations" switch aria-labelledby="hide-unsupported-label")
  small.text-muted
    | {{ $t('settings.developer.hideUnsupportedHelp') }}

  div.mt-3
    | {{ $t('settings.developer.commitHash') }} {{ COMMIT_HASH }}
  p.small.text-danger.mt-1.mb-0(v-if="saveError" role="alert") {{ $t('settings.notifications.saveFailed', { error: saveError }) }}
</template>

<script lang="ts">
import settingsSave from '~/mixins/settingsSave';
import { useSettingsStore } from '~/stores/settings';

export default {
  mixins: [settingsSave],
  data() {
    return {
      showSettings: false,
    };
  },
  computed: {
    devmode: {
      get() {
        return useSettingsStore().devmode;
      },
      set(devmode) {
        this.saveSetting('devmode', devmode);
      },
    },
    requestTimeout: {
      get() {
        return useSettingsStore().requestTimeout;
      },
      set(requestTimeout) {
        this.saveSetting('requestTimeout', requestTimeout);
      },
    },
    hideUnsupportedVisualizations: {
      get() {
        return useSettingsStore().hideUnsupportedVisualizations;
      },
      set(hideUnsupportedVisualizations) {
        this.saveSetting('hideUnsupportedVisualizations', hideUnsupportedVisualizations);
      },
    },
  },
};
</script>
