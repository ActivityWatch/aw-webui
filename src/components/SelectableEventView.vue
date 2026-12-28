<template lang="pug">
div
  div.view-controls(:class="{ 'list-view-controls': vis_method == 'list' }")
    div.form-group.view-mode-select
      select.form-control(v-model="vis_method")
        option(value="list") {{ $t('ui.eventView.list') }}
        option(value="eventlist") {{ $t('ui.eventView.eventList') }}
        option(value="timeline") {{ $t('ui.eventView.timeline') }}
        option(value="summary") {{ $t('ui.eventView.summary') }}
        option(value="raw") {{ $t('ui.eventView.rawJson') }}
    div.list-selection-actions(v-if="vis_method == 'list' && canUseEventVisualizations")
      label.list-select-all
        input(type="checkbox" :checked="allSelected" :disabled="deleting" @change="toggleAll")
        span.ml-2 {{ $t('ui.eventView.selectAll') }}
      div.list-actions(v-if="selectedEvents.length || deleting")
        b-button(
          v-if="deletable"
          size="sm"
          variant="outline-danger"
          :disabled="deleting"
          @click="deleteSelected"
        )
          icon(v-if="deleting" name="spinner" pulse)
          icon(v-else name="trash")
          span {{ deleting ? $t('buckets.deleting') : $t('common.delete') }}
          span.ml-1 ({{ deleting ? deleteRemaining : selectedEvents.length }})
        b-button(size="sm" variant="outline-secondary" :disabled="deleting" @click="exportSelected")
          icon(name="download")
          | {{ $t('common.export') }} ({{ selectedEvents.length }})
    div.raw-actions(v-if="vis_method == 'raw'")
      b-button(size="sm" variant="outline-secondary" @click="exportJson()")
        icon(name="download")
        | {{ $t('common.export') }}

  div.search-results(v-if="vis_method == 'list' && canUseEventVisualizations")
    div.search-result-card(
      v-for="(event, index) in events"
      :key="eventKey(event) + ':' + index"
      :class="{ 'search-result-selected': isSelected(event) }"
      @click="toggleEventFromRow(event, $event)"
    )
      input.search-result-checkbox(
        type="checkbox"
        :checked="isSelected(event)"
        :disabled="deleting"
        @change="toggleEvent(event, $event)"
        @click.stop
      )
      div.search-result-main
        div.search-result-title {{ event.data.title || event.data.app || event.data.url || event_type }}
        a.search-result-url(v-if="event.data.url" :href="event.data.url" target="_blank" rel="noopener") {{ event.data.url }}
        div.search-result-meta
          span.search-field(v-if="event.data.app")
            span.search-field-label {{ $t('nav.app') }}:
            span.search-field-value {{ event.data.app }}
          span.search-field
            span.search-field-label {{ $t('extraViews.search.timestamp') }}:
            span.search-field-value {{ event.timestamp | shortdate }} {{ event.timestamp | shorttime }}
          span.search-field
            span.search-field-label {{ $t('extraViews.search.duration') }}:
            span.search-field-value {{ event.duration | friendlyduration }}
      b-button.search-delete(
        v-if="deletable"
        size="sm"
        variant="outline-danger"
        :disabled="deleting"
        @click.stop="$emit('delete', event)"
      )
        icon(name="trash")
        span.ml-1 {{ $t('common.delete') }}

  div(v-else-if="vis_method == 'list'")
    pre.result-fallback {{ fallbackText }}

  div(v-if="vis_method == 'timeline' && canUseEventVisualizations")
    vis-timeline(:buckets="[{'id': 'search', 'type': 'search', 'events': events}]")
  div(v-else-if="vis_method == 'timeline'")
    pre.result-fallback {{ fallbackText }}
  div(v-if="vis_method == 'eventlist' && canUseEventVisualizations")
    aw-eventlist(:events="events")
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
import 'vue-awesome/icons/trash';
import 'vue-awesome/icons/download';
import 'vue-awesome/icons/spinner';

export default {
  name: 'aw-selectable-eventview',
  props: {
    events: { type: null, default: () => [] },
    event_type: { type: String, default: 'currentwindow' },
    deletable: { type: Boolean, default: false },
    deleting: { type: Boolean, default: false },
    deleteRemaining: { type: Number, default: 0 },
  },
  data: function () {
    return {
      vis_method: 'list',
      selectedKeys: [],

      /* Summary props */
      summaryKey: 'title',
      colorfunc: null,
      namefunc: null,
    };
  },
  computed: {
    allSelected: function () {
      return (
        this.canUseEventVisualizations &&
        this.events.length > 0 &&
        this.events.every(event => this.isSelected(event))
      );
    },
    selectedEvents: function () {
      return this.canUseEventVisualizations
        ? this.events.filter(event => this.isSelected(event))
        : [];
    },
    selectedKeySet: function () {
      return new Set(this.selectedKeys);
    },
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
  watch: {
    deleting: function (deleting, wasDeleting) {
      if (wasDeleting && !deleting) this.selectedKeys = [];
    },
  },
  mounted: async function () {
    this.colorfunc = this.summaryKeyFunc;
    this.namefunc = this.summaryKeyFunc;
  },
  methods: {
    eventKey: function (event) {
      if (event.id != null) return `${event._bucket_id || ''}:${event.id}`;
      return `${event.timestamp}:${JSON.stringify(event.data)}`;
    },
    isSelected: function (event) {
      return this.selectedKeySet.has(this.eventKey(event));
    },
    toggleEvent: function (event, $event) {
      if (this.deleting) return;
      const key = this.eventKey(event);
      if ($event.target.checked) {
        if (!this.selectedKeys.includes(key)) this.selectedKeys.push(key);
      } else {
        this.selectedKeys = this.selectedKeys.filter(selectedKey => selectedKey !== key);
      }
    },
    toggleEventFromRow: function (event, $event) {
      if (this.deleting) return;
      if ($event.target.closest('a, button, input') || window.getSelection()?.toString()) return;
      const key = this.eventKey(event);
      if (this.selectedKeys.includes(key)) {
        this.selectedKeys = this.selectedKeys.filter(selectedKey => selectedKey !== key);
      } else {
        this.selectedKeys.push(key);
      }
    },
    toggleAll: function ($event) {
      if (this.deleting || !this.canUseEventVisualizations) return;
      if ($event.target.checked) {
        this.selectedKeys = (this.events || []).map(event => this.eventKey(event));
      } else {
        this.selectedKeys = [];
      }
    },
    deleteSelected: function () {
      if (!this.deletable || this.deleting) return;
      this.$emit('delete-selected', this.selectedEvents);
    },
    exportSelected: function () {
      this.exportJson(this.selectedEvents);
    },
    summaryKeyFunc: function (e) {
      return e.data[this.summaryKey];
    },
    exportJson: function (events = this.events) {
      const blob = new Blob([JSON.stringify(events, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'activitywatch-search-results.json';
      link.click();
      URL.revokeObjectURL(url);
    },
  },
};
</script>

<style scoped>
.view-controls {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 0.75rem;
}

.list-view-controls {
  position: sticky;
  top: 61px;
  z-index: 100;
  padding: 0.75rem 0;
  background: #fff;
  box-shadow: 0 4px 8px -6px rgba(0, 0, 0, 0.35);
}

.view-mode-select {
  min-width: 12rem;
  margin: 0;
}

.list-selection-actions,
.raw-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.list-selection-actions {
  flex: 1;
  min-width: 0;
}

.list-actions {
  display: flex;
  gap: 0.5rem;
  flex: 0 0 auto;
}

.search-results {
  display: grid;
  gap: 0.65rem;
  margin-top: 0.75rem;
}

.list-select-all {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  margin: 0;
  font-weight: 500;
  white-space: nowrap;
}

.search-result-card {
  content-visibility: auto;
  contain-intrinsic-size: auto 110px;
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0.85rem 1rem;
  border: 1px solid #e3e6ea;
  border-radius: 0.65rem;
  background: #fff;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.055);
  cursor: pointer;
}

.search-result-selected {
  background: #dbeaff;
  border-color: #5b9cf5;
  box-shadow: 0 2px 8px rgba(13, 110, 253, 0.18);
}

.search-result-checkbox {
  flex: 0 0 auto;
}

.search-result-main {
  min-width: 0;
  flex: 1;
}

.search-result-title {
  font-weight: 600;
  margin-bottom: 0.2rem;
  overflow-wrap: anywhere;
}

.search-result-url {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-result-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.8rem;
  color: #6c757d;
  font-size: 0.85rem;
  margin-top: 0.25rem;
}

.search-field-label {
  color: #8a9199;
  margin-right: 0.25rem;
}

.search-field-value {
  color: #343a40;
  font-weight: 500;
}

.search-delete {
  flex: 0 0 auto;
}

@media (max-width: 575px) {
  .view-controls {
    align-items: stretch;
    flex-direction: column;
  }

  .list-view-controls {
    top: 0;
  }

  .view-mode-select,
  .view-mode-select .form-control,
  .list-selection-actions,
  .raw-actions {
    width: 100%;
  }

  .list-selection-actions {
    align-items: stretch;
    flex-direction: column;
  }

  .list-select-all {
    width: 100%;
  }

  .list-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    width: 100%;
  }

  .search-result-card {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  .search-delete {
    width: 100%;
  }
}
</style>
