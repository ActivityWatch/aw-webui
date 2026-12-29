<template lang="pug">
  div
    //- Rendered inside the notice host's modal, so it never shifts the page layout.
    //- A routing prompt, not a survey: no score is collected, the choice only picks what we show next.
    div(v-if="isPollVisible", data-testid="poll-ask")
      p {{ $t('ui.userPoll.askQuestion') }}
      div.d-flex.flex-column.flex-sm-row
        b-button.mb-2.me-sm-2(variant="success", data-testid="poll-positive", :disabled="isSaving", @click="choose(true)")
          | {{ $t('ui.userPoll.workingWell') }}
        b-button.mb-2(variant="outline-secondary", data-testid="poll-negative", :disabled="isSaving", @click="choose(false)")
          | {{ $t('ui.userPoll.couldBeBetter') }}
      b-button.p-0.text-muted(variant="link", size="sm", data-testid="poll-dont-ask", :disabled="isSaving", @click="dontShowAgain")
        | {{ $t('ui.userPoll.dontShowAgain') }}

    div(v-if="isPosFollowUpVisible", data-testid="poll-positive-step")
      p
        | {{ $t('ui.userPoll.positiveIntro') }}
      ul.small
        li(v-if="!supporter")
          | #[a(:href="goUrl('inapp-poll')" target="_blank" data-testid="poll-support") {{ $t('ui.userPoll.supportLink') }}]
        li
          | {{ $t('ui.userPoll.tellFriends') }}
        li
          | {{ $t('ui.userPoll.social') }} #[a(href="https://twitter.com/ActivityWatchIt" target="_blank") Twitter] / #[a(href="https://www.facebook.com/ActivityWatch" target="_blank") Facebook]
        li
          | {{ $t('ui.userPoll.join') }} #[a(href="https://discord.gg/vDskV9q" target="_blank") Discord]
        li
          | {{ $t('ui.userPoll.newsletter') }} #[a(href="http://eepurl.com/cTU6QX" target="_blank") newsletter]
        li
          | {{ $t('ui.userPoll.rate') }} #[a(href="https://play.google.com/store/apps/details?id=net.activitywatch.android" target="_blank") Google Play Store] / #[a(href="https://alternativeto.net/software/activitywatch/about/" target="_blank") AlternativeTo]

    div(v-if="isNegFollowUpVisible", data-testid="poll-negative-step")
      p
        | {{ $t('ui.userPoll.negativeIntro') }}
      ul
        li
          | {{ $t('ui.userPoll.feedback') }} #[a(:href="goUrl('inapp-survey', 'survey')" target="_blank" data-testid="poll-feedback") {{ $t('ui.userPoll.feedbackForm') }}]
        li
          | {{ $t('ui.userPoll.vote') }} #[a(:href="goUrl('inapp-forum', 'forum')" target="_blank") {{ $t('ui.userPoll.forum') }}]
</template>

<script lang="ts">
import moment from 'moment';
import { mapState } from 'pinia';

import { useSettingsStore } from '~/stores/settings';
import { useNoticesStore } from '~/stores/notices';

const NOTICE_ID = 'poll';
// How long the user must stay on the page before the poll may open on its own, once per page load.
const DWELL_MS = 8000;
// BACKOFF_PERIOD is how many seconds to wait to show the poll again if the user closed it
const BACKOFF_PERIOD = 7 * 24 * 60 * 60;
// The following may be used for testing
// const INITIAL_WAIT_PERIOD = 1;
// const BACKOFF_PERIOD = 1;

export default {
  name: 'user-satisfaction-poll',
  data() {
    return {
      isPollVisible: false,
      isPosFollowUpVisible: false,
      isNegFollowUpVisible: false,
      isSaving: false,
      isShownRecorded: false,
      hostWasOpened: false,
      dwellTimer: null,
    };
  },
  computed: {
    ...mapState(useSettingsStore, { data: 'userSatisfactionPollData', supporter: 'supporter' }),
    ...mapState(useNoticesStore, { hostOpen: 'isOpen' }),
    hasNotice() {
      return this.isPollVisible || this.isPosFollowUpVisible || this.isNegFollowUpVisible;
    },
  },
  watch: {
    // The bell shows a dot while the poll is waiting; it opens on its own at most once per page load.
    hasNotice(has) {
      const notices = useNoticesStore();
      if (has) notices.publish(NOTICE_ID);
      else notices.withdraw(NOTICE_ID);
    },
    isPollVisible(visible) {
      if (!visible) this.cancelDwell();
      else if (this.hostOpen) this.recordShown();
      else this.scheduleSpontaneousOpen();
    },
    // Once the user has closed the host the follow-up has been seen: stop listing it.
    hostOpen(isOpen) {
      this.cancelDwell();
      if (isOpen) {
        this.hostWasOpened = true;
        this.recordShown();
      } else {
        this.isPosFollowUpVisible = false;
        this.isNegFollowUpVisible = false;
      }
    },
  },
  beforeUnmount() {
    this.cancelDwell();
    useNoticesStore().withdraw(NOTICE_ID);
  },
  async mounted() {
    const settings = useSettingsStore();
    try {
      await settings.ensureLoaded();
    } catch (err) {
      console.error('Unable to load satisfaction poll settings:', err);
      return;
    }
    if (!settings._storedKeys.includes('userSatisfactionPollData')) {
      if (!(await this.saveData({ ...this.data }))) return;
    }
    if (!this.data.isEnabled) {
      return;
    }

    // Show the poll a maximum of 3 times.
    if (this.data.timesPollIsShown >= 3) {
      await this.saveData({ ...this.data, isEnabled: false });
      return;
    }

    // Offer the poll if enough time has passed. It only counts as shown (and starts the
    // backoff) once the host actually displays it, see recordShown().
    if (moment() >= moment(this.data.nextPollTime)) {
      this.isPollVisible = true;
    }
  },
  methods: {
    async saveData(data) {
      if (this.isSaving) return false;
      const settings = useSettingsStore();
      const previous = { ...settings.userSatisfactionPollData };
      this.isSaving = true;
      try {
        await settings.update({ userSatisfactionPollData: data });
        return true;
      } catch (err) {
        settings.$patch(state => {
          state.userSatisfactionPollData = previous;
        });
        console.error('Unable to save satisfaction poll settings:', err);
        return false;
      } finally {
        this.isSaving = false;
      }
    },
    // Count a display once per page load, when the host shows the poll. A page left
    // before the dwell time, without opening the bell, does not use up one of the 3 shows.
    async recordShown() {
      if (!this.isPollVisible || this.isShownRecorded) return;
      this.isShownRecorded = true;
      const timesPollIsShown = this.data.timesPollIsShown + 1;
      const saved = await this.saveData({
        ...this.data,
        timesPollIsShown,
        nextPollTime: moment().add(BACKOFF_PERIOD, 'seconds'),
        isEnabled: timesPollIsShown < 3,
      });
      if (!saved) {
        this.isShownRecorded = false;
        this.isPollVisible = false;
        // Let the poll withdraw before deciding whether the shared host is empty.
        await this.$nextTick();
        const notices = useNoticesStore();
        if (notices.ids.length === 0) notices.close();
      }
    },
    scheduleSpontaneousOpen() {
      this.cancelDwell();
      // Already opened (and possibly closed again) by the user: do not reopen it later.
      if (this.hostWasOpened || useNoticesStore().isOpen) return;
      this.dwellTimer = setTimeout(async () => {
        this.dwellTimer = null;
        // Save first: a display that can't be saved would open again on every page load.
        await this.recordShown();
        // A failed save, or leaving meanwhile, has withdrawn the poll.
        const notices = useNoticesStore();
        if (notices.ids.includes(NOTICE_ID) && !this.hostWasOpened) notices.open();
      }, DWELL_MS);
    },
    cancelDwell() {
      if (this.dwellTimer) clearTimeout(this.dwellTimer);
      this.dwellTimer = null;
    },
    goUrl(src, to) {
      return `https://activitywatch.net/go/?src=${src}${to ? `&to=${to}` : ''}`;
    },
    // Answering ends the poll for good (it was already counted as shown); the answer only routes.
    async choose(positive) {
      if (!(await this.saveData({ ...this.data, isEnabled: false }))) return;
      this.isPollVisible = false;
      // The host may have been closed while saving; that dismisses the follow-up too.
      if (!useNoticesStore().isOpen) return;
      if (positive) this.isPosFollowUpVisible = true;
      else this.isNegFollowUpVisible = true;
    },
    async dontShowAgain() {
      if (!(await this.saveData({ ...this.data, isEnabled: false }))) return;
      this.isPollVisible = false;
      // Let the notice watcher withdraw the poll before checking the shared host.
      await this.$nextTick();
      const notices = useNoticesStore();
      if (notices.ids.length === 0) notices.close();
    },
  },
};
</script>
