<template lang="pug">
div
  h3.mb-3 {{ $t('settings.title') }}

  div.settings-layout
    nav.settings-nav
      b-nav(pills vertical)
        b-nav-item(
          v-for="group in groups"
          :key="group.id"
          :active="activeGroup === group.id"
          :to="`/settings/${group.id}`"
          link-classes="settings-nav__link"
          replace
        ) {{ group.label }}

    div.settings-content
      template(v-for="group in groups" :key="group.id")
        section.settings-section(v-show="activeGroup === group.id")
          h4.settings-section__title {{ group.label }}
          p.text-muted.small.mb-3(v-if="group.help") {{ group.help }}
          component(v-for="comp in group.components" :key="comp.name" :is="comp.name")
</template>

<script lang="ts">
import { useModalController } from 'bootstrap-vue-next';
import { msgBoxConfirm } from '~/util/confirm';
import { useSettingsStore } from '~/stores/settings';
import { useCategoryStore } from '~/stores/categories';

import LanguageSettings from '~/views/settings/LanguageSettings.vue';
import DaystartSettings from '~/views/settings/DaystartSettings.vue';
import TimelineDurationSettings from '~/views/settings/TimelineDurationSettings.vue';
import ReleaseNotificationSettings from '~/views/settings/ReleaseNotificationSettings.vue';
import UncategorizedHintSettings from '~/views/settings/UncategorizedHintSettings.vue';
import CategorizationSettings from '~/views/settings/CategorizationSettings.vue';
import LandingPageSettings from '~/views/settings/LandingPageSettings.vue';
import DeveloperSettings from '~/views/settings/DeveloperSettings.vue';
import Theme from '~/views/settings/Theme.vue';
import LayoutSettings from '~/views/settings/LayoutSettings.vue';
import ColorSettings from '~/views/settings/ColorSettings.vue';
import ActivePatternSettings from '~/views/settings/ActivePatternSettings.vue';
import PrivacyFilterSettings from '~/views/settings/PrivacyFilterSettings.vue';
import AwNotifySettings from '~/views/settings/AwNotifySettings.vue';
import SupporterSettings from '~/views/settings/SupporterSettings.vue';

interface Group {
  id: string;
  label: string;
  help?: string;
  components: { name: string }[];
}

export default {
  name: 'Settings',
  components: {
    LanguageSettings,
    DaystartSettings,
    TimelineDurationSettings,
    ReleaseNotificationSettings,
    UncategorizedHintSettings,
    CategorizationSettings,
    LandingPageSettings,
    Theme,
    LayoutSettings,
    ColorSettings,
    DeveloperSettings,
    ActivePatternSettings,
    PrivacyFilterSettings,
    AwNotifySettings,
    SupporterSettings,
  },
  async beforeRouteLeave(to, from, next) {
    const categoryStore = useCategoryStore();
    if (categoryStore.classes_unsaved_changes) {
      const confirmed = await msgBoxConfirm(
        this.modalController,
        this.$t('settings.unsavedCategoriesLeave'),
        {
          title: this.$t('settings.unsavedCategoriesLeaveTitle'),
          okTitle: this.$t('settings.unsavedCategoriesLeaveOk'),
          cancelTitle: this.$t('settings.unsavedCategoriesLeaveCancel'),
          centered: true,
        }
      );
      if (confirmed) {
        next();
      } else {
        next(false);
      }
    } else {
      next();
    }
  },
  props: {
    group: { type: String, default: '' },
  },
  computed: {
    activeGroup(): string {
      const requested = this.group || 'general';
      return this.groups.some(g => g.id === requested) ? requested : 'general';
    },
    groups(): Group[] {
      const general: Group = {
        id: 'general',
        label: this.$t('settings.groups.general'),
        help: this.$t('settings.groups.generalHelp'),
        components: [
          { name: 'LanguageSettings' },
          { name: 'DaystartSettings' },
          { name: 'TimelineDurationSettings' },
          { name: 'LandingPageSettings' },
          { name: 'UncategorizedHintSettings' },
          { name: 'SupporterSettings' },
          ...(this.$isAndroid ? [] : [{ name: 'ReleaseNotificationSettings' }]),
        ],
      };
      const appearance: Group = {
        id: 'appearance',
        label: this.$t('settings.groups.appearance'),
        help: this.$t('settings.groups.appearanceHelp'),
        components: [{ name: 'Theme' }, { name: 'LayoutSettings' }, { name: 'ColorSettings' }],
      };
      const categorization: Group = {
        id: 'categorization',
        label: this.$t('settings.groups.categorization'),
        help: this.$t('settings.groups.categorizationHelp'),
        components: [{ name: 'CategorizationSettings' }, { name: 'ActivePatternSettings' }],
      };
      const privacy: Group = {
        id: 'privacy',
        label: this.$t('settings.groups.privacy'),
        help: this.$t('settings.groups.privacyHelp'),
        components: [{ name: 'PrivacyFilterSettings' }],
      };
      const developer: Group = {
        id: 'developer',
        label: this.$t('settings.groups.developer'),
        components: [{ name: 'DeveloperSettings' }],
      };

      const notifications: Group = {
        id: 'notifications',
        label: this.$t('settings.notifications.title'),
        help: this.$t('settings.notifications.help'),
        components: [{ name: 'AwNotifySettings' }],
      };

      return [general, appearance, categorization, notifications, privacy, developer];
    },
  },
  async created() {
    // A plain instance property: setup() bindings would change what tests see as wrapper.vm.
    this.modalController = useModalController();
    await this.init();
  },
  methods: {
    async init() {
      const settingsStore = useSettingsStore();
      return settingsStore.load();
    },
  },
};
</script>

<style scoped lang="scss">
.settings-layout {
  display: grid;
  grid-template-columns: minmax(180px, 220px) 1fr;
  gap: 2rem;
  margin-top: 0.5rem;
}

.settings-nav {
  position: sticky;
  // Clear the fixed navbar, which overlaps the top of the viewport
  top: calc(var(--aw-navbar-height) + 1rem);
  align-self: start;
}

:deep(.settings-nav .nav-link) {
  color: #495057;
  border-radius: 0.25rem;
  padding: 0.5rem 0.75rem;
  margin-bottom: 0.125rem;
}

:deep(.settings-nav .nav-link:hover) {
  background-color: #f0f1f3;
}

:deep(.settings-nav .nav-link.active),
:deep(.settings-nav .nav-link.active:hover) {
  background-color: #495057 !important;
  color: #fff !important;
}

.settings-content {
  min-width: 0;
}

.settings-section {
  padding-bottom: 1rem;
}

.settings-section__title {
  margin-bottom: 0.25rem;
}

.settings-section :deep(> * + *) {
  margin-top: 1.25rem;
}

.settings-section :deep(.form-group),
.settings-section :deep(.b-form-group) {
  margin-bottom: 0;
}

.settings-section :deep(hr) {
  margin: 1.5rem 0;
}

@media (max-width: 767.98px) {
  .settings-layout {
    grid-template-columns: 1fr;
    gap: 1rem;
  }

  .settings-nav {
    position: static;
    min-width: 0;
    max-width: 100%;
  }

  :deep(.settings-nav .nav) {
    flex-direction: row !important;
    flex-wrap: wrap;
    gap: 0.25rem;
  }

  :deep(.settings-nav .nav-link) {
    white-space: nowrap;
    padding: 0.375rem 0.625rem;
  }
}
</style>
