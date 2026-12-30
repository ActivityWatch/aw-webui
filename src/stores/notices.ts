import { defineStore } from 'pinia';
import type { TimePeriod } from '~/util/timeperiod';

// In-memory only. Each notice keeps its own persisted state (backoff, enabled flag)
// in the settings store; this store only records which notices are currently
// eligible, so the host and the bell agree on what there is to show.

// The period the open Activity view shows, for notices that are about that view.
interface ActivityPeriod {
  periodLength: string;
  timeperiod: TimePeriod | null;
}

interface State {
  ids: string[];
  unseen: string[];
  // Seen since the page loaded: browsing between days can withdraw and publish the
  // same notice again and again, and that must not light the dot each time.
  seen: string[];
  activityPeriod: ActivityPeriod | null;
  isOpen: boolean;
}

export const useNoticesStore = defineStore('notices', {
  state: (): State => ({
    ids: [],
    unseen: [],
    seen: [],
    activityPeriod: null,
    isOpen: false,
  }),

  getters: {
    count: state => state.ids.length,
    hasUnseen: state => state.unseen.length > 0,
  },

  actions: {
    publish(id: string) {
      if (this.ids.includes(id)) return;
      this.ids.push(id);
      if (this.isOpen) this.markAllSeen();
      else if (!this.seen.includes(id)) this.unseen.push(id);
    },
    withdraw(id: string) {
      this.ids = this.ids.filter(i => i !== id);
      this.unseen = this.unseen.filter(i => i !== id);
    },
    open() {
      this.isOpen = true;
    },
    close() {
      this.isOpen = false;
    },
    markAllSeen() {
      this.seen = [...new Set([...this.seen, ...this.ids])];
      this.unseen = [];
    },
  },
});
