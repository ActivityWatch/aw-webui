<template lang="pug">
// We want to use another colorscheme than the default 'schemeAccent',
// unfortunately it seems like the color-scheme prop is broken.
// See this issue: https://github.com/David-Desmaisons/Vue.D3.sunburst/issues/11
sunburst.sunburst-categories(:data="data", :colorScale="colorfunc", :getCategoryForColor="categoryForColor", :colorScheme="null" :showLabels="labelFor", ref="sunburst")
  // Add behaviors
  template(slot-scope="{ on, actions }")
    highlightOnHover(v-bind="{ on, actions }")
    zoomOnClick(v-bind="{ on, actions }")

  // Add information to be displayed on top of the graph
  div(slot="top", slot-scope="{ nodes }")
    //nodeInfoDisplayer(:current="nodes.mouseOver" :root="nodes.root" description="time spent" :show-all-number="false")
    div.info
      div(v-if="nodes.mouseOver !== null && nodes.mouseOver")
        div.parent {{ nodes.mouseOver.data.parent ? categoryPathLabel(nodes.mouseOver.data.parent) : " " }}
        div.name {{ categorySegmentLabel(nodes.mouseOver.data.name) }}
        div {{ nodes.mouseOver.value | friendlyduration }}
        div ({{ Math.round(100 * nodes.mouseOver.value / nodes.root.value) }}%)

  // Add legend
  //breadcrumbTrail(slot="legend" slot-scope="{ nodes, colorGetter, width }" :current="nodes.mouseOver" :root="nodes.root" :colorGetter="colorGetter" :from="nodes.clicked" :width="width" :item-width="100" :order="0")
</template>

<script lang="ts">
import {
  breadcrumbTrail,
  highlightOnHover,
  nodeInfoDisplayer,
  sunburst,
  zoomOnClick,
} from 'vue-d3-sunburst';
import 'vue-d3-sunburst/dist/vue-d3-sunburst.css';
import { categoryPathLabel, categorySegmentLabel } from '~/util/categoryLabels';
import { getColorFromCategory, getReadableTextColor } from '~/util/color';
import { fitLabel, measureText, sunburstLabelFontPx } from '~/util/sunburstLabels';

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

export default {
  components: {
    breadcrumbTrail,
    highlightOnHover,
    nodeInfoDisplayer,
    sunburst,
    zoomOnClick,
  },
  props: {
    data: {
      type: Object,
      default: () => example_data,
    },
  },
  methods: {
    // Display-only: arc text and hover info show translated default-category
    // names, while categoryForColor/colorfunc keep the stored names, which are
    // the category store's lookup keys.
    categoryPathLabel,
    categorySegmentLabel,
    // Called by vue-d3-sunburst for each arc with the node and its zoom context.
    // Truncates the name to the radial space where it stays visible: the ring
    // itself when child arcs are drawn over the next ring, otherwise the ring
    // plus the library's maxLabelText overflow (minus its 5px text offset).
    // Translates before fitting so truncation measures the text actually shown.
    labelFor: function (node) {
      this.queueLabelColors();
      const name = categorySegmentLabel(node.data.name);
      const chart = this.$refs.sunburst;
      if (!chart || !chart.scaleY) return name;
      const { scaleY, maxLabelText } = chart;
      const overflow = node.children ? 0 : maxLabelText;
      const maxWidth = scaleY(node.y1) - scaleY(node.y0) + overflow - 6;
      const fontPx = sunburstLabelFontPx(node.context.relativeDepth);
      const fontFamily = getComputedStyle(chart.$el).fontFamily;
      return fitLabel(name, maxWidth, s => measureText(s, fontPx, fontFamily));
    },
    // The chart asks for its labels on every draw, resize and zoom, and has no
    // option for their colour, so colour what it drew once it is done.
    queueLabelColors: function () {
      if (this.labelColorsQueued) return;
      this.labelColorsQueued = true;
      this.$nextTick(() => {
        this.labelColorsQueued = false;
        this.colorLabels();
      });
    },
    colorLabels: function () {
      const chart = this.$refs.sunburst;
      if (!chart?.vis) return;
      const { vis, scaleY } = chart;
      const onPage = getReadableTextColor(this.colorfunc('All'));
      const labels = vis.selectAll('text.node-info');
      const onSlice = d => getReadableTextColor(this.colorfunc(this.categoryForColor(d.data)));
      // An outermost label can run past its slice onto the page. Where the two
      // need different colours, a gradient with a hard edge switches at the rim.
      const split = labels.data().filter(d => !d.children && onSlice(d) !== onPage);
      const id = d => `sunburst-label-${this._uid}-${split.indexOf(d)}`;

      const defs = vis.select('defs');
      defs.selectAll('linearGradient').remove();
      split.forEach(d => {
        // A label starts at x = 0 on the inner rim and runs right, or left on
        // the left half of the chart, so the gradient covers both directions.
        const ring = scaleY(d.y1) - scaleY(d.y0);
        const gradient = defs
          .append('linearGradient')
          .attr('id', id(d))
          .attr('gradientUnits', 'userSpaceOnUse')
          .attr('x1', -ring)
          .attr('x2', ring);
        [onPage, onSlice(d), onSlice(d), onPage].forEach((color, i) => {
          gradient
            .append('stop')
            .attr('offset', i < 2 ? 0 : 1)
            .attr('stop-color', color);
        });
      });

      // Inline !important beats the dark theme's generic `svg text` rule.
      labels
        .style('fill', d => (split.includes(d) ? `url(#${id(d)})` : onSlice(d)), 'important')
        .style('text-shadow', 'none', 'important');
    },
    categoryForColor: function (d) {
      const category = d.parent ? d.parent.concat([d.name]) : [d.name];
      return category.join(SEP);
    },
    colorfunc: function (s) {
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
      const color = getColorFromCategory(cat, categoryStore.classes);
      return color;
    },
  },
};
</script>

<style lang="scss" scoped>
// Labels on the outermost ring may extend past the chart radius by up to the
// sunburst's maxLabelText (45px by default). The chart sizes itself to fit the
// container, so reserve that space on the sides or the labels get clipped when
// the container is narrow (e.g. on phones).
.sunburst-categories {
  padding: 0 45px;
}

.info {
  width: 300px;
  height: 100px;
  padding: 20px;
  position: absolute;
  top: 50%;
  left: 50%;
  z-level: 10;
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
