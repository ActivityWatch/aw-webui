<template>
  <div class="day-summary-strip">
    <svg
      class="day-summary-strip-bar"
      :viewBox="`0 0 ${VIEW_W} ${BAR_H}`"
      preserveAspectRatio="none"
      role="img"
      :aria-label="ariaLabel"
    >
      <rect
        v-for="(segment, i) in segments"
        :key="i"
        :x="segmentX(segment)"
        y="0"
        :width="segmentWidth(segment)"
        :height="BAR_H"
        :fill="colorFor(segment.category)"
      />
    </svg>
    <div class="day-summary-strip-numbers">
      <span>{{ summary.total_s | duration }} active</span>
      <span>{{ transitions }} switches</span>
      <span> {{ transitionsPerActiveHour.toFixed(1) }} switches / elapsed hour </span>
    </div>
    <ul class="day-summary-strip-legend">
      <li v-for="category in summary.by_category" :key="'category:' + category.category">
        <span
          class="day-summary-strip-swatch"
          :style="{ backgroundColor: colorFor(category.category) }"
          aria-hidden="true"
        />
        <span class="day-summary-strip-legend-name">{{ category.category }}</span>
        <span class="day-summary-strip-legend-duration">{{ category.seconds | duration }}</span>
      </li>
    </ul>
  </div>
</template>

<script lang="ts">
import { CategorySegment, DaySummaryEvent, formatDuration, summarizeDay } from '~/util/daySummary';

// Same palette the measured prototype used: legible on white, distinct in
// greyscale. Callers can override per category with the `colors` prop (the
// categories store is the eventual source).
const DEFAULT_COLORS: Record<string, string> = {
  Work: '#2b6cb0',
  Meetings: '#c05621',
  Comms: '#805ad5',
  Media: '#38a169',
  Other: '#a0aec0',
};
const FALLBACK_COLOR = '#a0aec0';

const VIEW_W = 100;
const BAR_H = 24;

export default {
  name: 'DaySummaryStrip',
  filters: {
    duration: formatDuration,
  },
  props: {
    events: {
      type: Array as () => DaySummaryEvent[],
      required: true,
    },
    colors: {
      type: Object as () => Record<string, string>,
      default: () => ({}),
    },
  },
  data() {
    return { VIEW_W, BAR_H };
  },
  computed: {
    summary() {
      return summarizeDay(this.events);
    },
    segments(): CategorySegment[] {
      return this.summary.segments;
    },
    span() {
      return Math.max(1, this.summary.window.end_s - this.summary.window.start_s);
    },
    // `summarizeDay().switches` follows the measured prototype's convention and
    // counts app runs, so the day's first run counts even though nothing was
    // switched away from. A switch is a transition between apps; the strip and
    // its rate show that reading over the same observed span.
    transitions(): number {
      return Math.max(0, this.summary.switches - 1);
    },
    transitionsPerActiveHour(): number {
      return this.transitions / (this.span / 3600);
    },
    ariaLabel() {
      const topCategory = this.summary.by_category[0];
      const topText = topCategory
        ? `Most time in ${topCategory.category} at ${topCategory.pct}%. `
        : '';
      return (
        `Day summary: ${formatDuration(this.summary.total_s)} active, ` +
        `${this.transitions} switches. ` +
        topText
      );
    },
  },
  methods: {
    colorFor(category: string): string {
      const ownColor = (colors: Record<string, string>) =>
        Object.prototype.hasOwnProperty.call(colors, category) ? colors[category] : undefined;
      return ownColor(this.colors) || ownColor(DEFAULT_COLORS) || FALLBACK_COLOR;
    },
    segmentX(segment: CategorySegment): number {
      return ((segment.start_s - this.summary.window.start_s) / this.span) * VIEW_W;
    },
    segmentWidth(segment: CategorySegment): number {
      return Math.max(
        (segment.duration_s / this.span) * VIEW_W,
        // Keep a sliver visible for very short blocks.
        0.2
      );
    },
  },
};
</script>

<style scoped>
.day-summary-strip-bar {
  display: block;
  width: 100%;
  height: 24px;
  border-radius: 4px;
  overflow: hidden;
}

.day-summary-strip-numbers {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  margin-top: 0.4rem;
  font-size: 0.85rem;
  color: inherit;
}

.day-summary-strip-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  margin: 0.35rem 0 0;
  padding: 0;
  list-style: none;
  font-size: 0.85rem;
}

.day-summary-strip-legend li {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.day-summary-strip-swatch {
  display: inline-block;
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 2px;
}

.day-summary-strip-legend-duration {
  opacity: 0.75;
}
</style>
