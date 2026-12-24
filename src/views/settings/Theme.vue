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
          icon.mr-1(:name="opt.icon")
          | {{ $t(`settings.theme.${opt.value}`) }}
      span(v-else)
        .aw-loading {{ $t('common.loading') }}
  small.text-muted
    | {{ $t('settings.theme.help') }}
  p.small.text-danger.mt-1.mb-0(v-if="saveError" role="alert") {{ $t('settings.notifications.saveFailed', { error: saveError }) }}
</template>

<script lang="ts">
import 'vue-awesome/icons/desktop';
import 'vue-awesome/icons/sun';
import 'vue-awesome/icons/moon';
import { mapState } from 'pinia';
import { useSettingsStore } from '~/stores/settings';
import { DARK_THEME_HREF, detectPreferredTheme } from '~/util/theme';

export default {
  name: 'Theme',
  data() {
    return {
      themeOptions: [
        { value: 'auto', icon: 'desktop' },
        { value: 'light', icon: 'sun' },
        { value: 'dark', icon: 'moon' },
      ],
      saveError: '',
      saveSeq: 0,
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
        const settingsStore = useSettingsStore();
        this.reportSave(
          settingsStore.update({
            theme: value,
          })
        );

        // Determine the actual theme to apply
        const detectedTheme = value === 'auto' ? detectPreferredTheme() : value;

        // Apply newly set theme
        // Create Dark Theme Element
        const themeLink = document.createElement('link');
        themeLink.href = DARK_THEME_HREF;
        themeLink.rel = 'stylesheet';

        // Remove existing theme link if present
        document.querySelector(`link[href="${new URL(themeLink.href).pathname}"]`)?.remove();

        // Append Dark Theme Element if dark theme should be applied
        if (detectedTheme === 'dark') {
          document.querySelector('head').appendChild(themeLink);
        }
      },
    },
  },
  methods: {
    reportSave(saving: Promise<unknown>) {
      this.saveError = '';
      // Saves can overlap (two quick clicks); only the latest one may report, so
      // a slow failure of an older save cannot override a newer success.
      const seq = ++this.saveSeq;
      Promise.resolve(saving).catch(error => {
        if (seq !== this.saveSeq) return;
        // update() keeps a rejected value so a later save can retry it; say it
        // was not saved instead of letting the control look saved (#1415).
        this.saveError = error instanceof Error ? error.message : String(error);
      });
    },
  },
};
</script>
