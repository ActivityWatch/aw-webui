<template lang="pug">
div
  div.form-group
    select.form-control(v-model="vis_method")
      option(value="eventlist") {{ $t('ui.eventView.eventList') }}
      option(value="timeline") {{ $t('ui.eventView.timeline') }}
      option(value="summary") {{ $t('ui.eventView.summary') }}
      option(value="raw") {{ $t('ui.eventView.rawJson') }}

  div(v-if="vis_method == 'timeline' && canUseEventVisualizations")
    vis-timeline(:buckets="[{'id': 'search', 'type': 'search', 'events': events}]")
  div(v-else-if="vis_method == 'timeline'")
    pre.result-fallback {{ fallbackText }}
  div(v-if="vis_method == 'eventlist' && canUseEventVisualizations")
    aw-eventlist(:events="events" :timeline-links="timelineLinks")
  div(v-else-if="vis_method == 'eventlist'")
    pre.result-fallback {{ fallbackText }}
  div(v-if="vis_method == 'summary' && canUseEventVisualizations")
    input.form-control(type="text" v-model.lazy.trim="summaryKey" :placeholder="$t('ui.eventView.dataKey')" style="margin-bottom: 1em;")
    aw-summary(:fields="summaryEvents", :colorfunc="colorfunc", :namefunc="namefunc", :data-key="summaryKey")
  div(v-else-if="vis_method == 'summary'")
    pre.result-fallback {{ fallbackText }}
  div(v-if="vis_method == 'raw'")
    pre {{ events }}
</template>

<script lang="ts">
import _ from 'lodash';

import { formatQueryResult, isEventArray } from '~/util/queryResult';

export default {
  name: 'aw-selectable-eventview',
  props: {
    events: { type: null, default: () => [] },
    event_type: { type: String, default: 'currentwindow' },
    timelineLinks: { type: Boolean, default: false },
  },
  data: function () {
    return {
      vis_method: 'eventlist',

      /* Summary props */
      summaryKey: 'title',
      colorfunc: null,
      namefunc: null,
    };
  },
  computed: {
    canUseEventVisualizations: function () {
      return isEventArray(this.events);
    },
    fallbackText: function () {
      return formatQueryResult(this.events);
    },
    summaryEvents: function () {
      const positiveEvents = (this.events || []).filter(event => event.duration > 0);
      const groups = _.groupBy(positiveEvents, event =>
        JSON.stringify(this.summaryKeyFunc(event), (_key, value) =>
          _.isPlainObject(value)
            ? Object.fromEntries(
                Object.keys(value)
                  .sort()
                  .map(key => [key, value[key]])
              )
            : value
        )
      );
      const summed = _.map(groups, events => ({
        ...events[0],
        duration: _.sumBy(events, 'duration'),
      }));
      return _.orderBy(summed, 'duration', 'desc');
    },
  },
  mounted: async function () {
    this.colorfunc = this.summaryKeyFunc;
    this.namefunc = this.summaryKeyFunc;
  },
  methods: {
    summaryKeyFunc: function (e) {
      return e.data[this.summaryKey];
    },
  },
};
</script>
