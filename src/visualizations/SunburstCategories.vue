<template lang="pug">
// Zoomable category sunburst. Replaces vue-d3-sunburst (Vue 2 only) with a
// small D3-backed component: hover highlights a category and its ancestors,
// clicking an arc zooms into it, clicking the center zooms back out.
div.sunburst(ref="container", @mouseleave="hovered = null")
  svg(:width="width", :height="height")
    g(:transform="`translate(${width / 2},${height / 2})`")
      //- An outermost label can run past its slice onto the page. Where the two
        need different colours, a gradient with a hard edge switches at the rim.
      defs
        linearGradient(
          v-for="node in labelledNodes.filter(n => n.gradient)",
          :id="node.gradient.id",
          :key="'gradient-' + node.key",
          gradientUnits="userSpaceOnUse",
          :x1="-node.gradient.ring",
          :x2="node.gradient.ring"
        )
          stop(
            v-for="(stop, i) in node.gradient.stops",
            :key="i",
            :offset="i < 2 ? 0 : 1",
            :stop-color="stop"
          )
      path.sunburst-arc(
        v-for="node in visibleNodes",
        :key="node.key",
        :d="node.path",
        :fill="node.color",
        :fill-opacity="isHighlighted(node.node) ? 1 : highlightOpacity",
        :class="{ 'sunburst-arc--root': node.node.depth === 0 }",
        @mouseover="hovered = node.node",
        @click="zoomTo(node.node)"
      )
      text.sunburst-label(
        v-for="node in labelledNodes",
        :key="'label-' + node.key",
        :transform="node.labelTransform",
        :text-anchor="node.labelAnchor",
        :dx="node.labelAnchor === 'start' ? 5 : -5",
        dy=".35em",
        :style="{ fontSize: node.labelPx + 'px', fill: node.labelFill + ' !important' }"
      ) {{ node.label }}

  div.info
    div(v-if="hovered")
      div.parent {{ hovered.data.parent ? categoryPathLabel(hovered.data.parent) : ' ' }}
      div.name {{ categorySegmentLabel(hovered.data.name) }}
      div {{ friendlyduration(hovered.value) }}
      div(v-if="root") ({{ Math.round((100 * hovered.value) / root.value) }}%)
</template>

<script lang="ts">
import { markRaw } from 'vue';
import { arc, hierarchy, interpolate, partition, scaleLinear, scaleSqrt, timer } from 'd3';
import { categoryPathLabel, categorySegmentLabel } from '~/util/categoryLabels';
import { getColorFromCategory, getReadableTextColor } from '~/util/color';
import { fitLabel, measureText, sunburstLabelFontPx } from '~/util/sunburstLabels';
import { friendlyduration } from '~/util/filters';

import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { isDarkThemeApplied } from '~/util/theme';

const example_data = {
  name: 'flare',
  children: [
    {
      name: 'analytics',
      children: [
        {
          name: 'cluster',
          children: [
            { name: 'AgglomerativeCluster', size: 3938 },
            { name: 'CommunityStructure', size: 3812 },
            { name: 'HierarchicalCluster', size: 6714 },
            { name: 'MergeEdge', size: 743 },
          ],
        },
        {
          name: 'optimization',
          children: [{ name: 'AspectRatioBanker', size: 7074 }],
        },
      ],
    },
  ],
};

const SEP = '>';
// Arcs thinner than this (in radians) are skipped, as are their labels.
const MIN_ANGLE = 0.005;
// Used before the container has been measured (and in jsdom, which has no layout).
const FALLBACK_SIZE = 320;
// How far labels on the outermost ring may extend past the chart. Matches the
// horizontal padding of .sunburst below.
const LABEL_OVERFLOW = 45;
const ZOOM_DURATION = 750;

function nodeKey(d): string {
  // Not joined with a separator: a category name can contain any character.
  return JSON.stringify(d.ancestors().map(n => n.data.name));
}

export default {
  name: 'aw-sunburst-categories',
  props: {
    data: {
      type: Object,
      default: () => example_data,
    },
    showLabels: {
      type: Boolean,
      default: true,
    },
    highlightOpacity: {
      type: Number,
      default: 0.3,
    },
  },
  data() {
    return {
      width: FALLBACK_SIZE,
      height: FALLBACK_SIZE,
      fontFamily: 'sans-serif',
      hovered: null,
      zoomed: null,
      // The visible window: angles [x0, x1] and depth [y0, 1] of the partition.
      domain: { x0: 0, x1: 1, y0: 0 },
    };
  },
  computed: {
    root() {
      // null while the data is still loading
      if (!this.data) return null;
      const root = hierarchy(this.data)
        .sum(d => d.size)
        .sort((a, b) => b.value - a.value);
      // d3 nodes are large, cyclic, and never mutated after layout: keep them out of reactivity.
      partition()(root);
      // Mark every node raw, not just the root: nodes also end up in reactive
      // state (hovered, zoomed), and a reactive proxy never === the raw node.
      root.each(node => markRaw(node));
      return root;
    },
    radius(): number {
      return Math.max(0, Math.min(this.width, this.height) / 2);
    },
    scales() {
      const x = scaleLinear()
        .domain([this.domain.x0, this.domain.x1])
        .range([0, 2 * Math.PI])
        .clamp(true);
      const y = scaleSqrt()
        .domain([this.domain.y0, 1])
        .range([this.domain.y0 ? 20 : 0, this.radius])
        .clamp(true);
      return { x, y };
    },
    arcGenerator() {
      const { x, y } = this.scales;
      return arc()
        .startAngle(d => x(d.x0))
        .endAngle(d => x(d.x1))
        .innerRadius(d => Math.max(0, y(d.y0)))
        .outerRadius(d => Math.max(0, y(d.y1)));
    },
    visibleNodes() {
      if (!this.root) return [];
      const { x, y } = this.scales;
      return this.root
        .descendants()
        .filter(d => x(d.x1) - x(d.x0) > MIN_ANGLE && y(d.y1) > y(d.y0))
        .map(d => ({
          node: d,
          key: nodeKey(d),
          path: this.arcGenerator(d),
          color: this.colorfunc(this.categoryForColor(d.data)),
          ...this.labelFor(d),
        }));
    },
    labelledNodes() {
      return this.showLabels ? this.visibleNodes.filter(n => n.label) : [];
    },
  },
  watch: {
    data() {
      // A running zoom animation would otherwise reapply the old slice.
      if (this.zoomTimer) this.zoomTimer.stop();
      this.zoomed = null;
      this.hovered = null;
      this.domain = { x0: 0, x1: 1, y0: 0 };
    },
  },
  mounted() {
    this.measure();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.measure());
      this.resizeObserver.observe(this.$refs.container);
    }
  },
  beforeUnmount() {
    if (this.resizeObserver) this.resizeObserver.disconnect();
    if (this.zoomTimer) this.zoomTimer.stop();
  },
  methods: {
    friendlyduration,
    // Display-only: arc text and hover info show translated default-category
    // names, while categoryForColor/colorfunc keep the stored names, which are
    // the category store's lookup keys.
    categoryPathLabel,
    categorySegmentLabel,
    measure() {
      const el = this.$refs.container;
      if (!el) return;
      this.width = Math.max(0, el.clientWidth - 2 * LABEL_OVERFLOW) || FALLBACK_SIZE;
      this.height = el.clientHeight || FALLBACK_SIZE;
      this.fontFamily = getComputedStyle(el).fontFamily || this.fontFamily;
    },
    categoryForColor(d): string {
      const category = d.parent ? d.parent.concat([d.name]) : [d.name];
      return category.join(SEP);
    },
    colorfunc(s: string): string {
      // 'All' needs to be bright if light theme, and dark if dark theme
      // ('auto' resolves to the theme actually applied to the page, so it
      // stays in sync with the dark stylesheet managed by App.vue/Theme.vue)
      if (s == 'All') {
        const theme = useSettingsStore().theme;
        const resolved = theme === 'auto' ? (isDarkThemeApplied() ? 'dark' : 'light') : theme;
        return resolved === 'dark' ? '#333' : '#fff';
      }

      const categoryStore = useCategoryStore();
      const cat = categoryStore.get_category(s.split(SEP));
      return getColorFromCategory(cat, categoryStore.classes);
    },
    isHighlighted(d): boolean {
      if (!this.hovered) return true;
      return this.hovered.ancestors().includes(d);
    },
    labelFor(d) {
      if (d.depth === 0) return { label: null };
      const { x, y } = this.scales;
      const r0 = y(d.y0);
      const ring = y(d.y1) - r0;
      const fontPx = sunburstLabelFontPx(d.depth - (this.zoomed ? this.zoomed.depth : 0));
      // Skip slices too thin for a line of text, where labels would overlap.
      if ((x(d.x1) - x(d.x0)) * (r0 + ring) < fontPx * 0.8) return { label: null };
      // Truncate to the radial space where the name stays visible: the ring itself
      // when child arcs are drawn over the next ring, otherwise the ring plus the
      // margin around the chart. Translate first, so the text shown is what's measured.
      const maxWidth = ring + (d.children ? 0 : LABEL_OVERFLOW) - 6;
      const label = fitLabel(categorySegmentLabel(d.data.name), maxWidth, t =>
        measureText(t, fontPx, this.fontFamily)
      );
      if (!label) return { label: null };

      const onSlice = getReadableTextColor(this.colorfunc(this.categoryForColor(d.data)));
      const onPage = getReadableTextColor(this.colorfunc('All'));
      // A label starts at x = 0 on the inner rim and runs right, or left on the
      // left half of the chart, so the gradient covers both directions.
      const gradient =
        !d.children && onSlice !== onPage
          ? {
              id: `sunburst-label-${this.$.uid}-${this.root.descendants().indexOf(d)}`,
              ring,
              stops: [onPage, onSlice, onSlice, onPage],
            }
          : null;
      const textAngle = (((x(d.x0) + x(d.x1)) / 2) * 180) / Math.PI;
      return {
        label,
        labelPx: fontPx,
        labelFill: gradient ? `url(#${gradient.id})` : onSlice,
        gradient,
        labelTransform: `rotate(${textAngle - 90}) translate(${r0},0) rotate(${
          textAngle < 180 ? 0 : 180
        })`,
        labelAnchor: textAngle < 180 ? 'start' : 'end',
      };
    },
    zoomTo(d) {
      // Clicking the current center zooms back out one level.
      const target = d === this.zoomed ? d.parent : d.depth === 0 ? null : d;
      this.zoomed = target;
      const to = target ? { x0: target.x0, x1: target.x1, y0: target.y0 } : { x0: 0, x1: 1, y0: 0 };
      const interp = interpolate({ ...this.domain }, to);

      if (this.zoomTimer) this.zoomTimer.stop();
      this.zoomTimer = timer(elapsed => {
        const t = Math.min(1, elapsed / ZOOM_DURATION);
        this.domain = interp(t);
        if (t === 1) this.zoomTimer.stop();
      });
    },
  },
};
</script>

<style lang="scss" scoped>
.sunburst {
  position: relative;
  // Room for the outermost labels, which would be clipped in a narrow container.
  padding: 0 45px;
  width: 100%;
  height: 100%;
  min-height: 12em;

  svg {
    display: block;
    margin: 0 auto;
    overflow: visible;
  }
}

.sunburst-arc {
  cursor: pointer;
  stroke: #fff;
  stroke-width: 0.5px;
  transition: fill-opacity 0.1s;
}

.sunburst-label {
  pointer-events: none;
  // Beats the dark theme's generic `svg text` rule, like the inline fill.
  text-shadow: none !important;
}

.info {
  width: 300px;
  height: 100px;
  padding: 20px;
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 10;
  pointer-events: none;
  text-align: center;
  margin-left: -150px;
  margin-top: -70px;

  .name {
    font-size: 1.5em;
  }

  .parent {
    font-size: 0.8em;
  }
}
</style>
