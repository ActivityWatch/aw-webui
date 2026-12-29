<template lang="pug">
div
  div.d-sm-flex.justify-content-between.align-items-center
    div
      h5.mt-1.mb-2.mb-sm-0 {{ $t('settings.theme.title') }}
    div
      b-button-group(v-if="_loaded" size="sm")
        b-button(
          v-for="opt in themeOptions"
          :key="opt.value"
          :pressed="theme === opt.value"
          @click="theme = opt.value"
          variant="outline-dark"
        )
          icon.me-1(:name="opt.icon")
          | {{ $t(`settings.theme.${opt.value}`) }}
      span(v-else)
        .aw-loading {{ $t('common.loading') }}
  small.text-muted
    | {{ $t('settings.theme.help') }}
  p.small.text-danger.mt-1.mb-0(v-if="saveError" role="alert") {{ $t('settings.notifications.saveFailed', { error: saveError }) }}
</template>

<script lang="ts">
import { mapState } from 'pinia';
import settingsSave from '~/mixins/settingsSave';
import { useSettingsStore } from '~/stores/settings';
import { applyTheme } from '~/util/theme';

export default {
  name: 'Theme',
  mixins: [settingsSave],
  data() {
    return {
      themeOptions: [
        { value: 'auto', icon: 'desktop' },
        { value: 'light', icon: 'sun' },
        { value: 'dark', icon: 'moon' },
      ],
    };
  },
  computed: {
    ...mapState(useSettingsStore, ['_loaded']),
    theme: {
      get() {
        const settingsStore = useSettingsStore();
        return settingsStore.theme;
      },
      set(value) {
        console.log('Set theme to ' + value);
        this.saveSetting('theme', value);

        applyTheme(value);
      },
    },
  },
};
</script>
