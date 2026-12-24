<template lang="pug">
b-alert.my-2(
  v-if="collisions.length > 0 && !dismissed"
  variant="warning"
  show
  dismissible
  data-testid="same-name-devices-banner"
  :dismiss-label="$t('ui.notices.close')"
  @dismissed="dismissed = true"
)
  b {{ $t('activity.sameNameDevices.title') }} {{ collisions.join(', ') }}.
  |  {{ $t('activity.sameNameDevices.body') }}{{ ' ' }}
  a(href="https://docs.activitywatch.net/en/latest/syncing.html" target="_blank" rel="noopener") {{ $t('activity.sameNameDevices.link') }}
</template>

<script lang="ts">
import Vue from 'vue';
import { mapStores } from 'pinia';
import { useBucketsStore } from '~/stores/buckets';
import { hostsWithSameNameDevices } from '~/util/sameNameDevices';

export default Vue.extend({
  name: 'aw-same-name-devices-banner',
  props: {
    hosts: {
      type: Array as () => string[],
      required: true,
    },
  },
  data() {
    return { dismissed: false };
  },
  computed: {
    ...mapStores(useBucketsStore),
    collisions(): string[] {
      return hostsWithSameNameDevices(this.hosts, host => this.bucketsStore.bucketsWindow(host));
    },
  },
  watch: {
    // A different selection can have a different problem: show it again.
    // The parent recomputes the array when buckets reload, so compare contents.
    hosts(newHosts: string[], oldHosts: string[]) {
      if (newHosts.join('\n') !== oldHosts.join('\n')) this.dismissed = false;
    },
  },
});
</script>
