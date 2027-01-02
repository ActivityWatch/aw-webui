<template lang="pug">
  div
    //- Rendered inside the notice host's modal, so it never shifts the page layout.
    b-alert(v-if="isVisible", variant="info", show, data-testid="release-notice")
      | {{ $t('ui.release.newAvailable', { version: latestVersion }) }}
      | #[a(href="https://activitywatch.net/downloads/" target="_blank" class="alert-link") {{ $t('ui.release.download') }}],
      | {{ $t('ui.release.disablePrefix') }} #[button(type="button" class="btn btn-link p-0 align-baseline alert-link" :disabled="isSaving" @click="disableCheck" data-testid="disable-release-check") {{ $t('ui.release.disable') }}]
      | {{ $t('ui.release.disableSuffix') }}
      button(type="button", class="close", @click="isVisible=false") &times;

    b-alert(v-if="isFollowUpVisible", variant="success", show)
      | {{ $t('ui.release.disabled') }}
      | #[router-link(to="/settings" class="alert-link" @click.native="openSettings") {{ $t('ui.release.settingsPage') }}].
      button(type="button", class="close", @click="isFollowUpVisible=false") &times;
</template>

<script lang="ts">
import axios from 'axios';
import moment from 'moment';
import semver from 'semver';
import { mapState } from 'pinia';

import { useSettingsStore, LONG_BACKOFF_PERIOD, SHORT_BACKOFF_PERIOD } from '~/stores/settings';
import { useNoticesStore } from '~/stores/notices';
import { getClient } from '~/util/awclient';

// Only mention an update once it has been out for a week, so that it is well tested.
const DAYS_UNTIL_READY = 7;
// After reminding the user every SHORT_BACKOFF_PERIOD days for BACKOFF_THRESHOLD times, switch to LONG_BACKOFF_PERIOD
const BACKOFF_THRESHOLD = 5;
const NOTICE_ID = 'release';

export default {
  name: 'new-release-notification',
  data() {
    return {
      isVisible: false,
      isFollowUpVisible: false,
      isSaving: false,
      currentVersion: null,
      latestVersion: null,
      latestVersionDate: null,
      // The following constants can be used in other files, such as ReleaseNotificationSettings.vue
      SHORT_BACKOFF_PERIOD: SHORT_BACKOFF_PERIOD,
      LONG_BACKOFF_PERIOD: LONG_BACKOFF_PERIOD,
    };
  },
  computed: {
    ...mapState(useSettingsStore, { data: 'newReleaseCheckData' }),
    ...mapState(useNoticesStore, { hostOpen: 'isOpen' }),
    hasNotice() {
      return this.isVisible || this.isFollowUpVisible;
    },
    releaseIsShown() {
      return this.hostOpen && this.isVisible;
    },
  },
  watch: {
    // The bell shows a dot while an update notice is waiting; the notice itself
    // only appears when the user opens the host from the bell. The follow-up
    // confirmation counts too, so the host never says "nothing new" next to it.
    hasNotice(has) {
      const notices = useNoticesStore();
      if (has) notices.publish(NOTICE_ID);
      else notices.withdraw(NOTICE_ID);
    },
    // The backoff starts when the user has seen the notice, not when we found it:
    // until then the update stays pending across reloads instead of vanishing for days.
    releaseIsShown(isShown) {
      if (isShown && this.data?.pendingVersion) this.clearPending(true);
    },
  },
  async mounted() {
    const settings = useSettingsStore();
    try {
      await settings.ensureLoaded();
    } catch (err) {
      console.error('Unable to load release notification settings:', err);
      return;
    }
    // Persist the initial deadline once, rather than moving it on every page load.
    if (!settings._storedKeys.includes('newReleaseCheckData')) {
      if (!(await this.saveData({ ...this.data }))) return;
    }
    if (this.data && !this.data.isEnabled) return;
    if (this.data?.pendingVersion && (await this.restorePending())) return;
    if (this.data && moment() < moment(this.data.nextCheckTime)) return;

    await this.retrieveCurrentVersion();
    await this.retrieveLatestVersion();
    const isVisible = this.getHasNewRelease() && (await this.getReleaseIsReady());

    let data;
    if (isVisible && this.data) {
      const _timesChecked = Math.min(this.data.timesChecked + 1, BACKOFF_THRESHOLD);
      const _howOftenToCheck =
        _timesChecked > BACKOFF_THRESHOLD - 1 ? LONG_BACKOFF_PERIOD : SHORT_BACKOFF_PERIOD;
      data = {
        isEnabled: true,
        nextCheckTime: moment().add(_howOftenToCheck, 'seconds'),
        howOftenToCheck: _howOftenToCheck,
        timesChecked: _timesChecked,
      };
    } else {
      data = {
        isEnabled: true,
        nextCheckTime: moment().add(SHORT_BACKOFF_PERIOD, 'seconds'),
        howOftenToCheck: SHORT_BACKOFF_PERIOD,
        timesChecked: isVisible ? 1 : 0,
      };
    }
    data.pendingVersion = isVisible ? this.latestVersion : null;
    if (await this.saveData(data)) this.isVisible = isVisible;
  },
  methods: {
    // An update found earlier but never opened from the bell: show it again without
    // another GitHub request. Drop the marker if the user has upgraded since.
    async restorePending() {
      await this.retrieveCurrentVersion();
      this.latestVersion = this.cleanVersionTag(this.data.pendingVersion);
      // A failed lookup is not evidence of an upgrade. Keep the marker and retry
      // on the next mount, without replacing it through a fresh release check.
      if (!this.currentVersion) return true;
      if (this.getHasNewRelease()) {
        this.isVisible = true;
        return true;
      }
      await this.clearPending();
      return false;
    },
    async clearPending(viewed = false) {
      // null, not omission: settings.update() deep-merges, so a missing key would survive.
      const data = { ...this.data, pendingVersion: null };
      // Upgrade cleanup must not postpone the next check; viewing a notice must.
      if (viewed) data.nextCheckTime = moment().add(data.howOftenToCheck, 'seconds');
      await this.saveData(data);
    },
    async saveData(data) {
      if (this.isSaving) return false;
      const settings = useSettingsStore();
      const previous = { ...settings.newReleaseCheckData };
      this.isSaving = true;
      try {
        await settings.update({ newReleaseCheckData: data });
        return true;
      } catch (err) {
        settings.$patch(state => {
          state.newReleaseCheckData = previous;
        });
        console.error('Unable to save release notification settings:', err);
        return false;
      } finally {
        this.isSaving = false;
      }
    },
    async retrieveCurrentVersion() {
      try {
        const response = await getClient().getInfo();
        this.currentVersion = this.cleanVersionTag(response.version);
      } catch (err) {
        console.error('unable to connect to aw-server: ', err);
      }
    },
    async retrieveLatestVersion() {
      try {
        const response = await axios.get(
          'https://api.github.com/repos/ActivityWatch/activitywatch/releases/latest'
        );
        this.latestVersion = this.cleanVersionTag(response.data.tag_name);
        this.latestVersionDate = moment(response.data.published_at);
      } catch (err) {
        console.error('unable to connect to GitHub API to check for latest version: ', err);
      }
    },
    cleanVersionTag(tag) {
      tag = tag.trim();

      // Remove the build metadata if it exists, e.g. 'v0.8.dev+c6433ea'
      const plus_idx = tag.indexOf('+');
      tag = tag.substring(0, plus_idx != -1 ? plus_idx : tag.length);
      // Remove server type if it exists, e.g. 'v0.8.0 (rust)'
      const space_idx = tag.indexOf(' ');
      tag = tag.substring(0, space_idx != -1 ? space_idx : tag.length);

      return semver.valid(tag);
    },
    getHasNewRelease() {
      // Null version means format was invalid, so fail silently and not show reminder
      if (this.currentVersion && this.latestVersion)
        return semver.lt(this.currentVersion, this.latestVersion);
      return false;
    },
    isOldEnough(publishedAt) {
      return moment(publishedAt).add(DAYS_UNTIL_READY, 'days') <= moment();
    },
    // The newest release doesn't have to be a week old itself. If it did, every new release
    // would restart the wait, and frequent releases would keep everyone from being told.
    // One release that is newer than the user's and a week old is enough.
    async getReleaseIsReady() {
      if (!this.latestVersionDate) return false;
      if (this.isOldEnough(this.latestVersionDate)) return true;
      try {
        const response = await axios.get(
          'https://api.github.com/repos/ActivityWatch/activitywatch/releases?per_page=20'
        );
        return response.data.some(release => {
          if (release.draft || release.prerelease) return false;
          const version = this.cleanVersionTag(release.tag_name);
          return (
            version &&
            semver.lt(this.currentVersion, version) &&
            this.isOldEnough(release.published_at)
          );
        });
      } catch (err) {
        console.error('unable to connect to GitHub API to check for earlier versions: ', err);
        return false;
      }
    },
    openSettings() {
      this.isFollowUpVisible = false;
      useNoticesStore().close();
    },
    async disableCheck() {
      if (!(await this.saveData({ ...this.data, isEnabled: false, pendingVersion: null }))) return;
      this.isVisible = false;
      this.isFollowUpVisible = true;
    },
  },
};
</script>
