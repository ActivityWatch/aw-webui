<template lang="pug">
b-alert.my-2(
  v-if="collisions.length > 0 && !dismissed"
  variant="warning"
  show
  dismissible
  data-testid="same-name-devices-banner"
  :dismiss-label="$t('ui.notices.close')"
  @dismissed="dismissedFor = collisionKey"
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
    // The collisions the user closed the warning for: it comes back when they
    // change, whether through another selection or a bucket reload.
    return { dismissedFor: null as string | null };
  },
  computed: {
    ...mapStores(useBucketsStore),
    collisions(): string[] {
      return hostsWithSameNameDevices(this.hosts, host => this.bucketsStore.bucketsWindow(host));
    },
    collisionKey(): string {
      return this.collisions.join('\n');
    },
    dismissed(): boolean {
      return this.dismissedFor === this.collisionKey;
    },
  },
});
</script>
