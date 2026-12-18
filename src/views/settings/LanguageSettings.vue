<template lang="pug">
div
  div.d-sm-flex.justify-content-between
    div
      h5.mt-1.mb-2.mb-sm-0 {{ $t('settings.language.title') }}
    div
      b-select.landingpage(v-if="_loaded" size="sm" :value="locale", @change="locale = $event")
        option(v-for="code in locales" :key="code" :value="code") {{ languageNames[code] }}
      span(v-else)
        .aw-loading {{ $t('common.loading') }}
  small
    | {{ $t('settings.language.help') }}
  p.small.mt-2.mb-0(v-if="locale !== 'en'" data-testid="translation-quality-note")
    | {{ $t('settings.language.machineTranslatedNote') }}
    = ' '
    a(href="https://github.com/ActivityWatch/aw-webui/issues" target="_blank" rel="noopener noreferrer") {{ $t('settings.language.contributeTranslation') }}
  p.small.text-danger.mt-1.mb-0(v-if="saveError" role="alert") {{ $t('settings.notifications.saveFailed', { error: saveError }) }}
</template>

<script lang="ts">
import { mapState } from 'pinia';
import { useSettingsStore } from '~/stores/settings';
import { LANGUAGE_NAMES, SUPPORTED, isAppLocale, setAppLocale } from '~/i18n';

export default {
  name: 'LanguageSettings',
  data() {
    return { locales: SUPPORTED, languageNames: LANGUAGE_NAMES, saveError: '', saveSeq: 0 };
  },
  computed: {
    ...mapState(useSettingsStore, ['_loaded']),
    locale: {
      get() {
        const { locale } = useSettingsStore();
        return isAppLocale(locale) ? locale : 'en';
      },
      set(value: string) {
        if (!isAppLocale(value)) {
          return;
        }
        const store = useSettingsStore();
        this.reportSave(store.update({ locale: value }));
        setAppLocale(value).then(applied => {
          // A failed download keeps the previous language, so don't let the selector
          // claim a language the UI is not showing. The preference is already stored
          // and is retried on the next load.
          if (applied !== value) store.$patch({ locale: applied });
        });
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
