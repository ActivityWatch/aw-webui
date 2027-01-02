<template lang="pug">
  div
    button.btn.btn-sm.btn-outline-secondary(v-if="expandedGroups.length" type="button" @click="collapseGroups") {{ $t('ui.timeline.collapseGroups') }}
    div#visualization

    div.small.text-muted.my-2(v-if="bucketsFromEither.length != 1")
      i {{ $t('ui.timeline.bucketsNoEvents') }}

    div(v-if="editingEvent")
      EventEditor(:event="editingEvent" :bucket_id="editingEventBucket" @saved="onEventSaved" @deleted="onEventDeleted")
</template>

<style lang="scss">
div#visualization {
  margin-top: 0.5em;
  margin-bottom: 0.5em;
  overflow: visible;

  .vis-timeline {
    overflow: visible;
  }

  .vis-item.timeline-composite {
    color: white;
    background-image: repeating-linear-gradient(
      135deg,
      transparent,
      transparent 5px,
      rgba(255, 255, 255, 0.12) 5px,
      rgba(255, 255, 255, 0.12) 10px
    );
  }

  .vis-tooltip {
    // Placed by placeTooltip(). Its size must not depend on how close to the
    // right edge vis-timeline puts it first.
    width: max-content;
    // Ensure tooltip is readable. vis-timeline sets `white-space: nowrap`, so
    // long unbroken event data (JSON, URLs) would overflow the box and widen
    // the whole page on mobile; wrap it and cap the width to the viewport.
    max-width: min(400px, calc(100vw - 20px));
    box-sizing: border-box;
    white-space: normal;
    overflow-wrap: anywhere;
    pointer-events: none;

    // Keep labels on one line; only the values should wrap, otherwise long
    // titles/URLs squeeze the label column down to a few characters.
    th {
      white-space: nowrap;
      overflow-wrap: normal;
      vertical-align: top;
      padding-right: 0.5em;
    }

    th.timeline-composite-activity {
      white-space: normal;
      overflow-wrap: anywhere;
    }

    td {
      vertical-align: top;
    }
  }

  // See util/timelineNarrowBars.ts. The bar keeps the height of a line of text
  // (line and padding), as vis-timeline derives the row height from it.
  @for $span from 10 through 25 {
    &[data-textless~='#{$span}'] .timeline-span-#{$span} {
      .vis-item-content {
        display: none;
      }

      .vis-item-overflow {
        min-height: calc(1.5em + 10px);
      }
    }
  }

  .vis-labelset .vis-label .vis-inner {
    max-width: 250px;
    overflow: visible;
    text-overflow: initial;
    white-space: normal;
    overflow-wrap: anywhere;
    line-height: 1.2;
  }

  .timeline-timeline {
    font-family: sans-serif !important;

    .timeline-panel {
      box-sizing: border-box;
    }

    .timeline-item {
      border-radius: 2px;
    }
  }
}
</style>

<script lang="ts">
import _ from 'lodash';
import { markRaw } from 'vue';
import Color from 'color';
import { buildTooltip } from '../util/tooltip';
import { tooltipOffset } from '../util/tooltipPosition';
import { barSpanClass, textlessSpans } from '../util/timelineNarrowBars';
import { timelineAxisOptions } from '../util/timelineTimeFormat';
import { seconds_to_duration } from '../util/time';
import {
  getCategoryColorFromEvent,
  getColorFromCategory,
  getReadableTextColor,
} from '../util/color';
import { getEventDisplayTitle } from '../util/eventDisplay';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { i18n, restoreMomentLocale } from '~/i18n';
import { getSwimlane } from '../util/swimlane';
import {
  indexTimelineEvents,
  visibleTimelineEvents,
  syncTimelineData,
  fitWindow,
  sharesMostEvents,
} from '../util/timelineIndex';
import { DataSet } from 'vis-data';
import { IEvent } from '../util/interfaces';
import { categoryPathLabel } from '~/util/categoryLabels';
import {
  formatTimelineBucketLabelHtml,
  formatTimelineHostLabelHtml,
  shortenBucketLabel,
} from '../util/timelineLabels';
import { HOST_GROUP_PREFIX, nestGroupsByHost } from '../util/timelineHostGroups';

import { Timeline } from 'vis-timeline/esnext';
import 'vis-timeline/styles/vis-timeline-graph2d.css';
import EventEditor from '~/components/EventEditor.vue';

// Importing vis-timeline resets moment's global locale to the browser language.
restoreMomentLocale();

const PIXELS_PER_WHEEL_LINE = 40;
// Group id of the derived category row; its events are not editable.
const CATEGORIZED_ROW = '__categorized__';
// vis-timeline's own item text color, kept wherever it is the readable choice.
const VIS_TEXT_COLOR = '#1A1A1A';
const PIXELS_PER_WHEEL_PAGE = 800;
// Above this many new items in view, add them with the window moved off them.
const MAX_ITEMS_ADDED_IN_VIEW = 100;

const DEFAULT_ZOOM_MAX = 1000 * 60 * 60 * 24 * 31 * 3; // about three months in milliseconds

export default {
  components: {
    EventEditor,
  },
  props: {
    buckets: { type: Array },
    events: { type: Array },
    categorizedEvents: { type: Array, default: () => [] },
    showRowLabels: { type: Boolean },
    queriedInterval: { type: Array },
    showQueriedInterval: { type: Boolean },
    swimlane: { type: String },
    groupGranularity: { type: Number, default: 0 },
  },
  data() {
    return {
      timeline: null,
      filterShortEvents: true,
      items: [],
      groups: [],
      hostNested: false,
      options: {
        zoomMin: 1000 * 60, // 10min in milliseconds
        zoomMax: DEFAULT_ZOOM_MAX,
        stack: false,
        tooltip: {
          followMouse: true,
          // Always from the mouse up and to the right; placeTooltip() moves it from there.
          overflowMethod: 'none',
          delay: 0,
        },
        // Keep vertical wheel input as zoom-only. Without preferZoom, vis-timeline
        // zooms around the cursor and then pans the same wheel event when
        // horizontalScroll is enabled, which makes the zoom anchor drift.
        preferZoom: true,
        // Horizontal scroll navigation (see #629). Dominant horizontal wheel
        // events are handled by onHorizontalWheel.
        horizontalScroll: true, // horizontal scroll/swipe pans the timeline
      },
      editingEvent: null,
      editingEventBucket: null,
      // Edits not in the fetched events yet; null for a deleted event.
      eventOverrides: {} as Record<string, IEvent | null>,
      expandedGroups: [] as string[],
      pendingWindowRestore: null as { start: Date; end: Date } | null,

      updateHasRun: false,
    };
  },
  computed: {
    timeFormat() {
      return useSettingsStore().timelineTimeFormat;
    },
    bucketsFromEither() {
      if (this.buckets) {
        return this.buckets;
      } else if (this.events) {
        // If buckets not passed, check if events have been passed and generate a bucket from those events
        return [
          {
            id: 'events',
            type: 'search',
            events: this.events,
          },
        ];
      } else {
        console.error('No buckets or events passed to timeline');
        return [];
      }
    },
    eventIndex() {
      const rows = [...this.bucketsFromEither];
      if (this.categorizedEvents?.length) {
        rows.unshift({ id: CATEGORIZED_ROW, type: 'categorized', events: this.categorizedEvents });
      }
      // The derived category row keeps subsecond intervals, as they are already merged.
      const seconds =
        Number.isFinite(this.groupGranularity) && this.groupGranularity > 0
          ? this.groupGranularity
          : 0;
      const granularity = bucket => (bucket.id === CATEGORIZED_ROW ? 0 : seconds);
      return indexTimelineEvents(
        rows,
        bucket => this.filterShortEvents && bucket.id !== CATEGORIZED_ROW && !granularity(bucket),
        (bucketId, event) => this.displayEvent(bucketId, event),
        granularity,
        this.expandedGroups
      );
    },
  },
  watch: {
    // Tooltips are built on hover, so only the axis needs to be told.
    timeFormat(timeFormat) {
      Object.assign(this.options, timelineAxisOptions(timeFormat));
      if (this.timeline) this.timeline.setOptions(this.options);
    },
    '$i18n.locale'() {
      // Labels are stored in vis DataSets, outside Vue's render cycle. Rebuild
      // their cached strings without changing the user's viewport.
      this.preparedItems?.clear();
      this.renderedViewport = null;
      this.update(false);
      this.timeline?.redraw();
    },
    groupGranularity() {
      this.expandedGroups = [];
      this.update(false);
    },
    categorizedEvents() {
      this.update();
    },
    buckets() {
      // For some reason, an object is passed here, after which the correct array arrives
      if (this.buckets.length === undefined) {
        //console.log("I told you so!")
        return;
      }

      this.eventOverrides = {};
      this.expandedGroups = [];
      this.update();
    },
    events() {
      if (this.events.length === undefined) {
        return;
      }

      this.eventOverrides = {};
      this.expandedGroups = [];
      this.update();
    },
  },
  created() {
    this.itemData = new DataSet();
    this.groupData = new DataSet();
    this.itemEvents = new Map();
    this.preparedItems = new Map();
    this.hasInitialRange = false;
    this.lastDataRange = null;
    this.lastEntries = [];
    this.viewportFrame = null;
    this.renderedViewport = null;
  },
  mounted() {
    this.$nextTick(() => {
      if (this._isDestroyed || this._isBeingDestroyed) return;
      const el = this.$el.querySelector('#visualization');
      el.addEventListener('wheel', this.onHorizontalWheel, {
        capture: true,
        passive: false,
      });
      // vis-timeline fills and positions the popup in its own listeners further inside.
      el.addEventListener('mouseover', this.placeTooltip);
      el.addEventListener('mousemove', this.placeTooltip);
      this.options.tooltip.template = item => item.title || this.tooltipForItem(item.id);
      Object.assign(this.options, timelineAxisOptions(this.timeFormat));
      this.timeline = markRaw(new Timeline(el, this.itemData, this.groupData, this.options));
      this.timeline.on('rangechange', this.scheduleViewportUpdate);
      // Fires after every redraw, so also when the page is resized.
      this.timeline.on('changed', () => this.hideTextOfNarrowBars(el));
      this.timeline.on('select', properties => {
        // Sends both 'press' and 'tap' events, only one should trigger
        if (properties.event.type == 'tap') {
          this.onSelect(properties);
        }
      });

      this.ensureUpdate();
    });
  },
  beforeDestroy() {
    if (this.viewportFrame != null) cancelAnimationFrame(this.viewportFrame);
    this.itemEvents?.clear();
    this.preparedItems?.clear();
    this.renderedViewport = null;
    const el = this.$el.querySelector('#visualization');
    if (el) {
      el.removeEventListener('wheel', this.onHorizontalWheel, { capture: true });
      el.removeEventListener('mouseover', this.placeTooltip);
      el.removeEventListener('mousemove', this.placeTooltip);
    }
    if (this.timeline) {
      this.timeline.destroy();
      this.timeline = null;
    }
  },
  methods: {
    formatGroupDuration(duration: number): string {
      const seconds = Number(duration.toFixed(6));
      return Number.isInteger(seconds)
        ? seconds_to_duration(seconds)
        : `${seconds}${this.$t('common.durationSeconds')}`;
    },
    scheduleViewportUpdate() {
      if (this.viewportFrame != null) return;
      this.viewportFrame = requestAnimationFrame(() => {
        this.viewportFrame = null;
        if (this.timeline) this.update(false);
      });
    },
    hideTextOfNarrowBars(el: HTMLElement) {
      if (!this.timeline) return;
      const { start, end } = this.timeline.getWindow();
      const spans = textlessSpans(end.valueOf() - start.valueOf(), el.clientWidth);
      if (el.dataset.textless !== spans) el.dataset.textless = spans;
    },
    placeTooltip(event: MouseEvent) {
      const popup = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('.vis-tooltip');
      if (!popup) return;
      // The menu, if it stays in place while scrolling, covers the popup.
      const menu = document.querySelector('.aw-navbar.fixed-top');
      const { x, y } = tooltipOffset(
        { x: event.clientX, y: event.clientY },
        { width: popup.offsetWidth, height: popup.offsetHeight },
        {
          top: menu ? menu.getBoundingClientRect().bottom : 0,
          // Without the scrollbar, which would cover the popup's last line.
          bottom: document.documentElement.clientHeight,
          width: document.documentElement.clientWidth,
        }
      );
      popup.style.transform = `translate(${x}px, ${y}px)`;
    },
    tooltipForItem(id) {
      if (id === 'queried-interval' && this.queriedInterval) {
        return buildTooltip(
          { type: 'test' },
          {
            timestamp: this.queriedInterval[0],
            duration: this.queriedInterval[1].diff(this.queriedInterval[0], 'seconds'),
            data: { title: 'query' },
          },
          this.timeFormat
        );
      }
      const item = this.itemEvents.get(id);
      if (item?.members) {
        const totals = new Map<string, number>();
        for (const member of item.members) {
          const label = String(
            getEventDisplayTitle(item.bucket, member.event) || JSON.stringify(member.event.data)
          );
          totals.set(label, (totals.get(label) || 0) + member.event.duration);
        }
        const rows = [...totals]
          .sort((a, b) => b[1] - a[1])
          .map(
            ([label, duration]) =>
              `<tr><th class="timeline-composite-activity" scope="row">${_.escape(
                label
              )}</th><td>${_.escape(this.formatGroupDuration(duration))}</td></tr>`
          )
          .join('');
        return `<table><caption>${_.escape(
          this.$t('ui.timeline.groupBreakdown')
        )}</caption>${rows}</table>`;
      }
      return item
        ? buildTooltip(
            { ...item.bucket, type: item.bucket.type || '' },
            item.event,
            this.timeFormat
          )
        : '';
    },
    onHorizontalWheel: function (event: WheelEvent) {
      if (!this.timeline || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
        return;
      }

      const currentWindow = this.timeline.getWindow();
      const start = currentWindow.start.valueOf();
      const end = currentWindow.end.valueOf();
      let deltaX = event.deltaX;
      if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
        deltaX *= PIXELS_PER_WHEEL_LINE;
      } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
        deltaX *= PIXELS_PER_WHEEL_PAGE;
      }
      const diff = (deltaX / 120) * ((end - start) / 20);

      this.timeline.setWindow(new Date(start + diff), new Date(end + diff), {
        animation: false,
      });
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    openEditor: function () {
      this.$bvModal.show('edit-modal-' + this.editingEvent.id);
    },
    displayEvent: function (bucketId: string, event: IEvent): IEvent | null {
      const override = this.eventOverrides[`${bucketId}\0${event.id}`];
      return override === undefined ? event : override;
    },
    onEventSaved: function (event: IEvent, bucketId?: string) {
      this.editingEvent = event;
      this.overrideEvent(event.id, bucketId, event);
      this.$emit('event-saved', event);
    },
    onEventDeleted: function (event: IEvent, bucketId?: string) {
      this.overrideEvent(event.id, bucketId, null);
      this.$emit('event-deleted', event);
    },
    overrideEvent: function (eventId, bucketId: string | undefined, event: IEvent | null) {
      const bucket = bucketId || this.editingEventBucket;
      this.$set(this.eventOverrides, `${bucket}\0${eventId}`, event);
      if (this.timeline) {
        const w = this.timeline.getWindow();
        this.pendingWindowRestore = { start: w.start, end: w.end };
      }
      this.update();
    },
    onSelect: async function (properties) {
      if (properties.items.length == 0) {
        return;
      } else if (properties.items.length == 1) {
        const selected = this.itemEvents.get(properties.items[0]);
        if (!selected) return;
        if (selected.members) {
          this.expandedGroups = [...this.expandedGroups, selected.id];
          this.update(false);
          return;
        }
        const event = selected.event;
        const bucketId = selected.bucket.id;

        // Skip editing if event has no ID (e.g. merged query results) or bucket is a placeholder
        if (!event.id || !bucketId || bucketId === 'events' || bucketId === 'search') {
          console.log(
            'Event has no ID or bucket is a placeholder, skipping editor',
            event,
            bucketId
          );
          return;
        }

        // We retrieve the full event to ensure if's not cut-off by the query range
        // See: https://github.com/ActivityWatch/aw-webui/pull/320#issuecomment-1056921587
        this.editingEvent = await this.$aw.getEvent(bucketId, event.id);
        this.editingEventBucket = bucketId;

        this.$nextTick(() => {
          console.log('Editing event', event, ', in bucket', bucketId);
          this.openEditor();
        });
      } else {
        alert('selected multiple items: ' + JSON.stringify(properties.items));
      }
    },
    abbreviateBucketName(bucketId: string): string {
      // Kept for callers that don't know about multi-host. update() builds
      // labels directly via formatTimelineBucketLabelHtml so it can pass
      // the multi-host hint.
      return formatTimelineBucketLabelHtml(bucketId);
    },
    collapseGroups() {
      this.expandedGroups = [];
      this.update(false);
    },
    ensureUpdate() {
      // Will only run update() if data available and never ran before
      if (!this.updateHasRun) {
        this.update();
      }
    },
    update(resetWindow = true) {
      // Guard against the buckets/events watch firing before mounted's
      // $nextTick has constructed the vis Timeline. Otherwise revisiting
      // the route with the keep-alive cache cleared throws
      // "can't access property setData, this.timeline is null".
      if (!this.timeline) return;

      const index = this.eventIndex;
      // The window to show, applied after the data is synced below.
      let nextWindow: [number, number] | null = null;
      const { zoomMin, zoomMax } = this.options;
      let bounds: [number, number] | null = null;
      if (resetWindow) {
        const start = this.queriedInterval?.[0]?.valueOf() ?? index.entries[0]?.start;
        const end = this.queriedInterval?.[1]?.valueOf() ?? index.ends[index.ends.length - 1];
        if (start !== undefined && end !== undefined) {
          // Always bound scrolling to the queried interval when one is given, even
          // if the caller doesn't want the visible window reset (e.g. the Daily
          // Timeline on the Activity page, see #996).
          let boundsChanged = false;
          if (this.queriedInterval) {
            // vis-timeline doesn't re-clamp the visible window when min/max
            // change, so a view left zoomed into the previous day would stay out
            // of range. Reset the window when the bounds move, but keep the
            // user's zoom when the same interval is re-rendered.
            boundsChanged = this.options.min !== start || this.options.max !== end;
            bounds = [start, end];
          }
          // Only items near the window are rendered, so callers without bounds
          // still need the window to follow when a new dataset range loads.
          // An edit or refresh of the same dataset nudges its first/last
          // timestamp, so only treat the range as new when it barely overlaps
          // the previous one (Jaccard overlap below 0.5).
          let rangeChanged = false;
          if (!this.queriedInterval && this.lastDataRange !== null) {
            const [prevStart, prevEnd] = this.lastDataRange;
            const overlap = Math.min(prevEnd, end) - Math.max(prevStart, start);
            const union = Math.max(prevEnd, end) - Math.min(prevStart, start);
            // One far-off first or last event coming or going moves the range as
            // much as a new dataset does, so also require that the events changed.
            rangeChanged =
              (union > 0 ? overlap / union < 0.5 : prevStart !== start) &&
              !sharesMostEvents(this.lastEntries, index.entries);
            // A dataset that still overlaps the old one by half or more can
            // still leave the user's zoom pointing at empty space (e.g. 10:00-13:00
            // replaced by 11:00-14:00 while zoomed into 10:00-10:10), so also
            // refit when the visible window no longer touches the new data.
            // An auto-fitted window (still the fit of lastDataRange) also refits
            // when the span grows in place (10:00-13:00 → 10:00-15:00, Jaccard
            // 0.6) so the extra hours are not left offscreen. A pan past the
            // last event must survive a same-dataset growth: that window is
            // not the auto-fit and did not touch the previous span.
            if (!rangeChanged && (prevStart !== start || prevEnd !== end)) {
              const win = this.timeline.getWindow();
              const winStart = win.start.valueOf();
              const winEnd = win.end.valueOf();
              // Date/getWindow are whole milliseconds; event duration keeps
              // sub-ms precision (start + duration * 1000), so exact equality
              // misses an untouched auto-fit. 1 ms matches timelineIndex's
              // adjacency tolerance for the same truncation.
              const [fitStart, fitEnd] = fitWindow(prevStart, prevEnd, zoomMin, zoomMax);
              const windowIsAutoFit =
                Math.abs(winStart - fitStart) < 1 && Math.abs(winEnd - fitEnd) < 1;
              const touchedPrevious = winEnd >= prevStart && winStart <= prevEnd;
              rangeChanged =
                windowIsAutoFit || (touchedPrevious && (winEnd < start || winStart > end));
            }
          }
          if (boundsChanged || rangeChanged || !this.hasInitialRange) {
            this.hasInitialRange = true;
            // Queried bounds get their own zoomMax below, so keep the whole range.
            nextWindow = this.queriedInterval
              ? [start, end]
              : fitWindow(start, end, zoomMin, zoomMax);
          }
          if (!this.queriedInterval) {
            this.lastDataRange = [start, end];
            this.lastEntries = index.entries;
          }
        }
      }
      // Keep the user's view in place after an edit re-renders the data.
      if (this.pendingWindowRestore) {
        nextWindow = [
          this.pendingWindowRestore.start.valueOf(),
          this.pendingWindowRestore.end.valueOf(),
        ];
        this.pendingWindowRestore = null;
      }
      this.updateHasRun = true;

      const timelineWindow = this.timeline.getWindow();
      const [start, end] = nextWindow ?? [
        timelineWindow.start.valueOf(),
        timelineWindow.end.valueOf(),
      ];
      const buffer = (end - start) / 2;
      const previous = this.renderedViewport;
      // Reuse the loaded buffer for small pans and zooms, leaving 10% of a window
      // as overscan before refilling it. Every sync that adds or removes items
      // makes vis-timeline redraw all of them again. Zooming in refills once the
      // window is half as wide, to let go of the items outside.
      if (
        !resetWindow &&
        previous?.index === index &&
        previous.width <= 2 * (end - start) &&
        start >= previous.start &&
        end <= previous.end
      ) {
        return;
      }

      // Build groups
      const buckets = this.bucketsFromEither;

      // Decide whether to surface hostnames on labels. We do it
      // all-or-nothing: if ANY two host-attributed buckets share the same
      // shortened label (e.g. two "window" buckets on different hosts),
      // every host-attributed row gets the "@ host" suffix for
      // consistency. Buckets without a real hostname (stopwatch /
      // aw-watcher-web-*, which aren't per-host yet — see
      // https://github.com/ActivityWatch/activitywatch/issues/ for
      // host attribution of these watchers) are always shown bare.
      // TODO: drop the hostnameless-exception branch once
      // stopwatch/browser buckets are migrated to per-host ids.
      const realHost = (b: any): string | undefined => {
        const h = b && (b.hostname || (b.data && b.data.hostname));
        return h && h !== 'unknown' ? h : undefined;
      };
      const labelCounts: Record<string, number> = {};
      _.each(buckets, b => {
        if (b && b.id && realHost(b)) {
          const short = shortenBucketLabel(b.id) || b.id;
          labelCounts[short] = (labelCounts[short] || 0) + 1;
        }
      });
      const hasCollision = _.some(labelCounts, c => c > 1);

      let groups = _.map(buckets, bucket => {
        // If bucket id is not set, then if only one bucket is given, assume result of a search/query and set a constant placeholder one.
        // Otherwise, log a warning.
        if (bucket.id === undefined) {
          if (buckets.length === 1) {
            bucket.id = 'events';
          } else {
            console.warn(
              'Bucket id is not set, but there are multiple buckets. This is not supported.'
            );
          }
        }
        let label = '';
        if (this.showRowLabels) {
          const host = realHost(bucket);
          label = formatTimelineBucketLabelHtml(bucket.id, {
            hostname: hasCollision && host ? host : undefined,
          });
        }
        return { id: bucket.id, content: label };
      });

      if (this.categorizedEvents?.length) {
        groups.unshift({
          id: CATEGORIZED_ROW,
          content: this.showRowLabels ? String(i18n.t('timeline.categorizedRow')) : '',
        });
      }

      const visible = visibleTimelineEvents(index, start - buffer, end + buffer);
      this.itemEvents = new Map(visible.map(item => [item.id, item]));
      const styles = new Map<string, string>();
      const allCats = this.categorizedEvents?.length ? useCategoryStore().classes : [];
      const items = visible.map(item => {
        if (!resetWindow && this.preparedItems.has(item.id)) return this.preparedItems.get(item.id);
        const categorized = item.bucket.id === CATEGORIZED_ROW;
        const name = item.event.data.$category;
        const color = item.members
          ? '#777'
          : categorized
          ? getColorFromCategory(
              allCats.find(c => _.isEqual(c.name, name)),
              allCats
            )
          : getCategoryColorFromEvent(item.bucket, item.event);
        if (!styles.has(color)) {
          const border = Color(color).darken(0.3).toString();
          const text = getReadableTextColor(color, VIS_TEXT_COLOR);
          styles.set(color, `background-color: ${color}; border-color: ${border}; color: ${text}`);
        }
        // vis-timeline renders content as HTML (after its xss filter, which
        // keeps links), so category names and titles are escaped like tooltips.
        const content = item.members
          ? this.$t('ui.timeline.groupedEvents', {
              count: item.members.length,
              duration: this.formatGroupDuration(item.event.duration),
            })
          : categorized
          ? categoryPathLabel(name)
          : getEventDisplayTitle(item.bucket, item.event);
        return {
          id: item.id,
          group: item.bucket.id,
          content: _.escape(content),
          start: item.start,
          end: item.end,
          style: styles.get(color),
          className: `${item.members ? 'timeline-composite ' : ''}${barSpanClass(
            item.end - item.start
          )}`,
          // Only with swimlanes: vis-timeline re-measures a subgroup on every
          // item removed from it, which makes large removals quadratic.
          subgroup:
            this.swimlane && !categorized && !item.members
              ? getSwimlane(item.bucket, color, this.swimlane, item.event)
              : undefined,
        };
      });

      // Keep group rows stable while panning through gaps in a bucket's data.
      this.preparedItems = new Map(items.map(item => [item.id, item]));
      groups = groups.filter(group => index.groups.has(group.id));
      let isNested = false;
      if (this.showRowLabels) {
        const hostById = new Map<string, string | undefined>(buckets.map(b => [b.id, realHost(b)]));
        const nested = nestGroupsByHost(
          groups,
          id => hostById.get(id),
          formatTimelineHostLabelHtml
        );
        // nestGroupsByHost always returns explicit levels, so nesting is visible
        // in the rows themselves rather than in array identity.
        isNested = nested.some(g => g.id.startsWith(HOST_GROUP_PREFIX));
        // A host parent row carries the hostname, so its children drop the
        // "@ host" suffix. Flat rows have no parent row and keep it.
        groups = nested.map(g =>
          g.treeLevel === 1
            ? { ...g, content: formatTimelineBucketLabelHtml(g.id, { omitHost: true }) }
            : g
        );
      }
      // vis-timeline hid the children of a collapsed host by writing visible:false
      // into the group data. Once the host rows are gone, show the buckets again.
      if (this.hostNested && !isNested) groups = groups.map(g => ({ ...g, visible: true }));
      this.hostNested = isNested;
      if (this.queriedInterval && this.showQueriedInterval) {
        groups.push({ id: 'queried-interval', content: 'queried interval' });
        items.push({
          id: 'queried-interval',
          group: 'queried-interval',
          content: 'query',
          start: this.queriedInterval[0].valueOf(),
          end: this.queriedInterval[1].valueOf(),
          style: 'background-color: #aaa; height: 10px',
        });
      }
      // vis-timeline sorts rows by `order`. Without it they stay in the order they
      // arrived, and the categories arrive before or after the buckets.
      groups = groups.map((group, order) => ({ ...group, order }));
      syncTimelineData(this.groupData, groups);
      // vis-timeline lays out items one by one (forcing a reflow each) when they
      // are added inside the visible window, but in one batch when the window
      // moves onto them. Its default window spans the days around now, so it
      // usually overlaps the first data. Move it past the data for large syncs.
      const viewStart = timelineWindow.start.valueOf();
      const viewEnd = timelineWindow.end.valueOf();
      const addedInView = items.filter(
        item => item.start <= viewEnd && item.end >= viewStart && !this.itemData.get(item.id)
      );
      const restoreMax = this.options.max;
      const parkWindow = addedInView.length > MAX_ITEMS_ADDED_IN_VIEW;
      if (parkWindow) {
        nextWindow = nextWindow ?? [viewStart, viewEnd];
        const width = viewEnd - viewStart;
        const past = items.reduce((max, item) => Math.max(max, item.end), viewEnd) + width;
        // An upper bound would clamp the window back onto the data.
        if (restoreMax !== undefined) this.timeline.setOptions({ max: past + width });
        this.timeline.setWindow(past, past + width, { animation: false });
      }
      syncTimelineData(this.itemData, items);
      this.renderedViewport = {
        index,
        width: end - start,
        start: start - buffer * 0.8,
        end: end + buffer * 0.8,
      };
      if (bounds) {
        this.options.min = bounds[0];
        this.options.max = bounds[1];
        // vis-timeline cuts a window wider than zoomMax down to its middle part.
        this.options.zoomMax = Math.max(DEFAULT_ZOOM_MAX, bounds[1] - bounds[0]);
      }
      if (bounds || (parkWindow && restoreMax !== undefined)) {
        this.timeline.setOptions(this.options);
      }
      if (nextWindow) {
        this.timeline.setWindow(nextWindow[0], nextWindow[1], { animation: false });
      }
      this.items = items;
      this.groups = groups;
    },
  },
};
</script>
