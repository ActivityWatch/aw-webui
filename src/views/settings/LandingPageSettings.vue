<template lang="pug">
div
  div.d-sm-flex.justify-content-between
    div
      h5.mt-1.mb-2.mb-sm-0 {{ $t('settings.landingPage.title') }}
    div
      b-select.landingpage(v-if="loaded" size="sm" :value="landingpage", @change="landingpage = $event")
        option(value="/home") {{ $t('settings.landingPage.home') }}
        option(:value="'/activity/' + hostParam(hostname) + '/view/'" v-for="hostname in hostnames") {{ $t('settings.landingPage.activity', { hostname }) }}
        option(v-if="hostnames.length > 1" value="/activity/@all/view/") {{ $t('activity.allDevices') }}
        option(value="/timeline") {{ $t('settings.landingPage.timeline') }}
      span(v-else)
        .aw-loading {{ $t('common.loading') }}
  small.text-muted
    | {{ $t('settings.landingPage.help') }}
  p.small.text-danger.mt-1.mb-0(v-if="saveError" role="alert") {{ $t('settings.notifications.saveFailed', { error: saveError }) }}
</template>

<script lang="ts">
import settingsSave from '~/mixins/settingsSave';
import { useSettingsStore } from '~/stores/settings';
import { useBucketsStore } from '~/stores/buckets';
import { formatHostParam } from '~/util/multidevice';

export default {
  name: 'LandingPageSettings',
  mixins: [settingsSave],
  data: () => {
    return {
      bucketsStore: useBucketsStore(),

      loaded: false,
    };
  },
  computed: {
    landingpage: {
      get: function () {
        const settingsStore = useSettingsStore();
        return settingsStore.landingpage || '/home';
      },
      set: function (val) {
        this.saveSetting('landingpage', val);
      },
    },
    hostnames() {
      return this.bucketsStore.knownHosts;
    },
  },
  async mounted() {
    await this.bucketsStore.ensureLoaded();
    this.loaded = true;
  },
  methods: {
    // Same encoding as the Activity view's own links (see util/multidevice.ts)
    hostParam(hostname: string): string {
      return formatHostParam([hostname]);
    },
  },
};
</script>
