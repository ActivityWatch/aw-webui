import { defineComponent } from 'vue';

// Date bounds must advance even when a view stays mounted overnight.
export default defineComponent({
  data() {
    return {
      dateClock: Date.now(),
      dateClockTimer: null as ReturnType<typeof setInterval> | null,
    };
  },
  mounted() {
    this.dateClockTimer = setInterval(this.refreshDateClock, 60000);
    // Timers can pause on a suspended laptop or a background tab.
    document.addEventListener('visibilitychange', this.refreshDateClock);
    window.addEventListener('focus', this.refreshDateClock);
    document.addEventListener('focusin', this.refreshDateClock);
  },
  beforeUnmount() {
    if (this.dateClockTimer !== null) clearInterval(this.dateClockTimer);
    document.removeEventListener('visibilitychange', this.refreshDateClock);
    window.removeEventListener('focus', this.refreshDateClock);
    document.removeEventListener('focusin', this.refreshDateClock);
  },
  methods: {
    refreshDateClock() {
      this.dateClock = Date.now();
    },
  },
});
