<template lang="pug">
div
  h3.mb-0.activity-heading {{ $t('activity.title') }} #[span.d-sm-inline.d-none {{ $t('activity.for') }} ]
    span.text-muted.activity-period(:title="periodReadableRange")
      span(v-if="periodIsBrowseable") {{ timeperiod | friendlyperiod }}
      span(v-else) {{ periodLengthTitle }}

  div.mb-3.text-muted.activity-metadata(style="font-size: 0.9em;")
    ul.list-group.list-group-horizontal-md
      li.list-group-item.pl-0.pr-3.py-0.border-0
        b.mr-1 {{ isMultidevice ? $t('activity.devices') : $t('activity.host') }}
        span(v-if="selectableHosts.length <= 1 && !isMultidevice") {{ host }}
        // Device selector: a single device, a subset, or "All devices".
        // The selection is encoded in the route's :host param, see util/multidevice.ts.
        b-dropdown.host-selector(
          v-else
          size="sm"
          variant="link"
          toggle-class="p-0 text-muted host-selector-toggle"
          data-testid="host-selector"
        )
          template(v-slot:button-content="")
            span {{ hostLabel }}
          b-dropdown-item(
            :to="routeForHost(allDevicesParam)"
            :active="hostSelection.all"
            data-testid="host-selector-all"
          )
            icon.mr-1(name="layer-group")
            | {{ $t('activity.allDevices') }}
          b-dropdown-divider
          b-dropdown-form.host-selector-form
            div.small.mb-2(v-if="selectableHosts.length > 1")
              strong.d-block {{ $t('activity.overlapPriority') }}
              span {{ $t('activity.overlapPriorityHint') }}
            div.text-danger.small(v-if="priorityError" role="alert") {{ $t('common.requestFailed') }}
            div.d-flex.align-items-center.justify-content-between.host-selector-row(
              v-for="(h, index) in selectableHosts"
              :key="h"
            )
              b-form-checkbox.mr-3(
                :checked="selectedHosts.includes(h)"
                :disabled="selectedHosts.length === 1 && selectedHosts.includes(h)"
                @change="toggleHost(h)"
                :data-testid="'host-selector-host-' + h"
              )
                icon.mr-1(:name="isMobileHost(h) ? 'mobile' : 'desktop'" scale="0.8")
                | {{ h }}
              div.d-flex.align-items-center
                b-button(
                  v-if="selectableHosts.length > 1"
                  size="sm"
                  variant="link"
                  :disabled="index === 0 || prioritySaving"
                  :aria-label="$t('activity.moveDeviceUp', { host: h })"
                  :title="$t('activity.moveDeviceUp', { host: h })"
                  :data-testid="'host-priority-up-' + h"
                  @click.stop="moveHost(h, -1)"
                ) ↑
                b-button(
                  v-if="selectableHosts.length > 1"
                  size="sm"
                  variant="link"
                  :disabled="index === selectableHosts.length - 1 || prioritySaving"
                  :aria-label="$t('activity.moveDeviceDown', { host: h })"
                  :title="$t('activity.moveDeviceDown', { host: h })"
                  :data-testid="'host-priority-down-' + h"
                  @click.stop="moveHost(h, 1)"
                ) ↓
                router-link.small(:to="routeForHost(hostParamFor([h]))")
                  | {{ $t('activity.onlyThisDevice') }}
            // Devices named in the URL that have no activity data (e.g. removed
            // buckets): shown, but not as selected, since they aren't queried.
            div.host-selector-row.text-muted(
              v-for="h in unavailableHosts"
              :key="'unavailable-' + h"
              :data-testid="'host-selector-unavailable-' + h"
            )
              b-form-checkbox.mr-3(:checked="false" disabled)
                | {{ h }} {{ $t('visualizations.noData') }}
      li.list-group-item.pl-0.pr-3.py-0.border-0(:title="$t('activity.timeActiveTooltip')")
        b.mr-1 {{ $t('activity.timeActive') }}
        //- Unknown, not zero, when the query for it failed
        span(v-if="activeDurationFailed") –
        span(v-else) {{ activityStore.active.duration | friendlyduration }}
      // One compact stacked bar whatever the device count; click it for a
      // per-device table, which grows vertically instead of wrapping.
      li.list-group-item.pl-0.pr-3.py-0.border-0(
        v-if="isMultidevice && hostDurations.length > 1"
        data-testid="device-breakdown"
      )
        a.device-breakdown-toggle#device-breakdown-toggle-btn(
          href="#"
          role="button"
          :aria-expanded="showDeviceBreakdown ? 'true' : 'false'"
          :title="$t('activity.deviceBreakdownTooltip')"
          @click.prevent="() => {}"
          data-testid="device-breakdown-toggle"
        )
          span.device-breakdown-bar
            span.device-breakdown-segment(
              v-for="(d, i) in hostDurations"
              :key="d.host"
              :style="{ width: deviceShare(d) + '%', backgroundColor: deviceColor(i) }"
              :title="d.host + ': ' + secondsToDuration(d.duration)"
            )
          icon.ml-1(:name="showDeviceBreakdown ? 'caret-down' : 'caret-right'" scale="0.8")
        b-popover(
          target="device-breakdown-toggle-btn"
          placement="bottomright"
          triggers="click blur"
          custom-class="device-breakdown-popover"
          @show="showDeviceBreakdown = true"
          @hide="showDeviceBreakdown = false"
          data-testid="device-breakdown-popover"
        )
          table.table.table-sm.table-borderless.small.mb-0.device-breakdown-table(
            data-testid="device-breakdown-table"
          )
            tr(v-for="(d, i) in hostDurations" :key="d.host")
              td.pl-0.text-truncate.device-breakdown-host(:title="d.host")
                span.device-breakdown-swatch.mr-1(:style="{ backgroundColor: deviceColor(i) }")
                | {{ d.host }}
              td.text-right.text-nowrap {{ d.duration | friendlyduration }}
              td.text-muted.text-nowrap
                span(v-if="d.overlap >= 60") ({{ secondsToDuration(d.overlap) }} {{ $t('activity.overlap') }})
    b-alert.alert-compact.mb-1.small(
      v-if="isMultidevice && !multideviceNoteDismissed"
      show
      variant="info"
      dismissible
      @dismissed="dismissMultideviceNote"
      data-testid="multidevice-note"
    ) {{ $t('activity.multideviceNote') }}
    ul.list-group.list-group-horizontal-md(v-if="periodLength != 'day'")
      li.list-group-item.pl-0.pr-3.py-0.border-0
        b.mr-1 {{ $t('activity.queryRange') }}
        span {{ periodReadableRange }}

  b-alert(v-if="invalidUrlPeriod" variant="warning" show) {{ $t('activity.invalidUrlPeriod') }}
  b-alert(v-if="invalidRange" variant="warning" show) {{ periodLength === 'interval' ? $t('activity.invalidInterval') : $t('activity.invalidRange') }}
  b-alert.py-1(v-if="intervalIssue" variant="warning" show data-testid="interval-issue")
    span {{ intervalIssue.message }}
    b-form-select.ml-2(
      v-if="intervalIssue.options"
      size="sm"
      style="width: auto"
      :options="intervalIssue.options"
      :aria-label="intervalIssue.message"
      @change="editInterval(intervalIssue.field, intervalIssue.wall, $event)"
    )
  b-alert.activity-diagnostic(
    v-if="activityDiagnostic"
    variant="warning"
    show
    data-testid="activity-diagnostic"
  )
    span {{ activityDiagnosticMessage }}
    router-link.ml-1(to="/buckets") {{ $t('activity.diagnosticOpenRawData') }}

  div.activity-toolbar.d-flex.flex-wrap.align-items-center
    div.d-flex.mr-2
      b-button-group
        b-button.px-3(
          v-for="opt in primaryPeriods"
          :key="opt.value"
          :pressed="(unknownUrlPeriod ? 'day' : periodLength) === opt.value"
          @click="setDate(_date, opt.value)"
          variant="outline-dark"
          size="sm"
        ) {{ opt.text }}
        // If an extended period is active (week/month/year), surface it as
        // an extra pressed pill so the user sees what's selected — the kebab
        // alone wouldn't communicate that. Click toggles it back off (back
        // to "day") so it's not stuck.
        b-button.px-3(
          v-if="!isPrimaryPeriod"
          pressed
          variant="outline-dark"
          size="sm"
          @click="setDate(_date, 'day')"
        ) {{ extendedPeriodLabel }}
      // Kebab sits outside the b-button-group so the last pressed pill
      // (whichever it is) keeps its rounded right corner.
      b-dropdown.kebab-dropdown.ml-1(
        size="sm"
        variant="outline-secondary"
        toggle-class="border-0"
        no-caret
        right
        :title="$t('ui.activity.moreRanges')"
        :aria-label="$t('ui.activity.moreDateRanges')"
      )
        template(v-slot:button-content="")
          icon(name="ellipsis-v")
        b-dropdown-item-button(
          v-for="opt in extendedPeriods"
          :key="opt.value"
          :active="periodLength === opt.value"
          @click="setDate(_date, opt.value)"
        ) {{ opt.text }}

    b-input-group.mr-2(v-if="!invalidRange && periodLength !== 'all'" size="sm" style="width: auto")
      b-input-group-prepend
        b-button.px-2(:to="{ path: link_prefix + '/' + previousPeriod() + '/' + subview + '/' + currentViewId, query: $route.query }",
                 variant="outline-dark",
                 :title="$t('activity.previousPeriod', { period: unknownUrlPeriod ? 'day' : periodLength })",
                 :aria-label="$t('activity.previousPeriod', { period: unknownUrlPeriod ? 'day' : periodLength })")
          icon(name="arrow-left")
      template(v-if="dateRange")
        input-date.activity-dateinput(
          :value="dateRange.start"
          :max="dateRange.end"
          :aria-label="$t('activity.rangeStart')"
          :title="$t('activity.rangeStart')"
          @input="setRange($event, dateRange.end)"
        )
        input-date.activity-dateinput(
          :value="dateRange.end"
          :min="dateRange.start"
          :max="todayDate"
          :aria-label="$t('activity.rangeEnd')"
          :title="$t('activity.rangeEnd')"
          @input="setRange(dateRange.start, $event)"
        )
      template(v-else-if="exactInterval")
        input.form-control.form-control-sm.activity-datetimeinput(
          type="datetime-local"
          step="1"
          :value="instantToWall(exactInterval.start)"
          :aria-label="$t('activity.intervalStart')"
          :title="$t('activity.intervalStart')"
          data-testid="interval-start"
          @change="editInterval('start', $event.target.value)"
        )
        input.form-control.form-control-sm.activity-datetimeinput(
          type="datetime-local"
          step="1"
          :value="instantToWall(exactInterval.end)"
          :aria-label="$t('activity.intervalEnd')"
          :title="$t('activity.intervalEnd')"
          data-testid="interval-end"
          @change="editInterval('end', $event.target.value)"
        )
      input-date.activity-dateinput(
        v-else
        :value="_date"
        :max="todayDate"
        :title="periodIsBrowseable ? periodReadableRange : ''"
        @input="setDate($event, periodLength)"
      )
      b-input-group-append
        b-button.px-2(:to="{ path: link_prefix + '/' + nextPeriod() + '/' + subview + '/' + currentViewId, query: $route.query }",
                      :disabled="nextDisabled", variant="outline-dark",
                      :title="$t('activity.nextPeriod', { period: unknownUrlPeriod ? 'day' : periodLength })",
                      :aria-label="$t('activity.nextPeriod', { period: unknownUrlPeriod ? 'day' : periodLength })")
          icon(name="arrow-right")

    div.ml-auto
      b-button-group(size="sm")
        b-button.px-2(:pressed.sync="showOptions", variant="outline-dark", :title="$t('activity.filters')" :aria-label="$t('activity.filters')")
          icon(name="filter")
          span.d-none.d-md-inline
            |  {{ $t('activity.filters') }}
            b-badge(pill, variant="secondary" v-if="filters_set > 0").ml-2 {{ filters_set }}
        b-button.px-2(@click="refresh(true)", variant="outline-dark", :title="$t('activity.refresh')" :aria-label="$t('activity.refresh')")
          icon(name="sync")
          span.d-none.d-md-inline
            |  {{ $t('activity.refresh') }}

  div.row.activity-options-row(v-if="showOptions").my-3.py-3
    div.col-md-12
      h5 {{ $t('activity.filtersTitle') }}
    div.col-md-6
      b-form-checkbox(v-model="filter_afk" size="sm")
        | {{ $t('activity.excludeAfk') }}
        icon#filterAFKHelp(name="question-circle" style="opacity: 0.4")
        b-tooltip(target="filterAFKHelp" v-b-tooltip.hover :title="$t('activity.filterAfkTooltip')")
      b-form-checkbox(v-model="include_audible" :disabled="!filter_afk" size="sm")
        | {{ $t('activity.audibleActive') }}
        icon#includeAudibleHelp(name="question-circle" style="opacity: 0.4")
        b-tooltip(target="includeAudibleHelp" v-b-tooltip.hover :title="$t('activity.filterAudibleTooltip')")

      b-form-checkbox(v-model="showPeriodCategories" :disabled="!periodCategoriesAvailable" size="sm")
        | {{ $t('activity.colorPeriodCategories') }}
        icon#periodCategoriesHelp(name="question-circle" style="opacity: 0.4")
        b-tooltip(target="periodCategoriesHelp" v-b-tooltip.hover :title="$t('activity.periodCategoryHint')")

      b-form-checkbox(v-if="devmode" v-model="include_stopwatch" size="sm")
        // WIP: https://github.com/ActivityWatch/aw-webui/pull/368
        | {{ $t('activity.includeStopwatch') }}
        br
        | {{ $t('activity.stopwatchWipNote') }}

    div.col-md-6.mt-2.mt-md-0
      b-form-group(:label="$t('activity.showCategory')" label-cols="5" label-cols-lg="4" style="font-size: 0.88em")
        b-form-select(v-model="filter_category", :options="categoryOptions" size="sm")
      b-form-group(
        :label="$t('activity.hideCategories')"
        :description="$t('activity.hideCategoriesHelp')"
        label-cols="5"
        label-cols-lg="4"
        style="font-size: 0.88em"
      )
        aw-select-categories(v-model="hidden_categories" include-uncategorized)


  // Multi-request loads (Year, All time, long custom ranges, and the
  // day-split week/month views) report their progress; show it for all of
  // them, not only for All time. Kept outside the v-if/v-else-if chain
  // below so the period-usage chart stays mounted while loading.
  .activity-progress-slot
    b-progress(
      v-if="activityStore.progress && activityStore.progress.total > 1"
      :value="activityStore.progress.done"
      :max="activityStore.progress.total"
      height="0.25rem"
    )
  div.mb-2.small.text-muted(v-if="periodLength === 'all'")
    span(:title="$t('activity.allTimeSlowHint')") 🐌 {{ $t('activity.allTimeSlowHint') }}
  // Neighbouring periods of a custom range aren't meaningful, and 31 of
  // them can span decades of AFK data for long ranges.
  div(v-else-if="periodLength !== 'range' && periodLength !== 'interval'")
    aw-periodusage(:periodusage_arr="periodusage", :category_history="activityStore.periodCategoryHistory", :show_categories="showPeriodCategories && periodCategoriesAvailable", @update="setUsagePeriod")
    span.small.text-danger(v-if="periodCategoriesAvailable && periodCategoryError", role="status")
      | {{ $t('activity.periodCategoryError') }}

  aw-watcher-liveness-banner(v-if="host" :host="host")

  div.row.mt-4.activity-view-navigation
    ul.nav.nav-tabs.activity-view-tabs
      li.nav-item(v-for="view in views" :key="view.id")
        router-link.nav-link(:to="{ name: 'activity-view', params: {...$route.params, view_id: view.id}, query: $route.query}" :class="{'router-link-exact-active': currentView.id == view.id}")
          h6 {{view.name}}

    b-button.nav-link.activity-add-view(
      variant="link"
      :disabled="viewSavePending"
      :aria-label="$t('activity.newView')"
      :title="$t('activity.newView')"
      @click="$refs.new_view.show()"
    )
      h6
        icon(name="plus")
        span.d-none.d-md-inline
          | {{ $t('activity.newView') }}

  b-modal(id="new_view" ref="new_view" :title="$t('activity.newViewTitle')" :ok-disabled="viewSavePending" :cancel-disabled="newViewSaving" :hide-header-close="newViewSaving" :no-close-on-backdrop="newViewSaving" :no-close-on-esc="newViewSaving" @show="resetModal" @hidden="resetModal" @ok="handleOk")
    div.my-1
      b-alert(:show="newViewError !== ''" variant="danger") {{ newViewError }}
      b-input-group.my-1(:prepend="$t('activity.viewId')")
        b-form-input(v-model="new_view.id" :disabled="viewSavePending")
      b-input-group.my-1(:prepend="$t('activity.viewName')")
        b-form-input(v-model="new_view.name" :disabled="viewSavePending")

  div
    router-view

    aw-devonly
      b-btn(id="load-demo", @click="load_demo")
        | {{ $t('activity.loadDemo') }}
</template>

<style lang="scss" scoped>
@import '../../style/globals';

.activity-period {
  display: inline-block;
}

.activity-view-navigation {
  display: flex;
  flex-wrap: nowrap;
  border-bottom: 1px solid $lightBorderColor;
}

.nav.activity-view-tabs {
  flex: 1;
  min-width: 0;
  flex-wrap: nowrap;
  overflow-x: auto;
  border-bottom: 0;

  .nav-link {
    white-space: nowrap;
  }
}

.activity-add-view {
  flex: none;
  align-self: stretch;
  padding: 0.25rem 1rem;
  color: inherit;
  border: 0;

  h6 {
    margin-bottom: 0;
  }
}

@media (max-width: 575.98px) {
  .activity-heading {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    font-size: 1.25rem;
    white-space: nowrap;
  }

  .activity-period {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .activity-metadata > .list-group:first-child {
    flex-direction: row;
    flex-wrap: wrap;
  }
}

.activity-options-row {
  background-color: #eee;
}

.activity-toolbar {
  // row-gap kicks in only when items wrap to a second line, so the
  // single-row case stays compact without piling mb-2 on every child.
  row-gap: 0.5rem;
}

// Reuse the toolbar's half-rem gap while the query is in flight.
.activity-progress-slot {
  height: 0.5rem;
  padding-block: 0.125rem;

  .progress {
    background-color: rgba(128, 128, 128, 0.2);
  }
}

.device-breakdown-toggle {
  display: inline-flex;
  align-items: center;
  color: inherit;
}

.device-breakdown-bar {
  display: inline-flex;
  width: 10rem;
  height: 0.6rem;
  border-radius: 0.2rem;
  overflow: hidden;
  background-color: $lightBorderColor;
}

.device-breakdown-segment {
  height: 100%;
}

.device-breakdown-table {
  width: auto;

  td {
    padding-top: 0;
    padding-bottom: 0;
  }
}

.device-breakdown-host {
  max-width: 14rem;
}

.device-breakdown-swatch {
  display: inline-block;
  width: 0.6rem;
  height: 0.6rem;
  border-radius: 0.1rem;
}

.host-selector-row {
  white-space: nowrap;
  line-height: 1.8;
}

.activity-datetimeinput {
  // Wide enough for "2026-10-20 13:00" plus the native picker icon, but still
  // allowed to shrink so both inputs fit a phone-width toolbar.
  width: 12.5rem;
  min-width: 0;
  flex: 1 1 10rem;
}

.activity-dateinput {
  // Keep the date picker compact and aligned with the period button-group
  // regardless of mode (day / week / month / year / N days). The full
  // human-readable range remains available via the input's tooltip and the
  // page heading.
  width: 10.5rem;
  min-width: 10.5rem;
}

.nav {
  border-bottom: 1px solid $lightBorderColor;

  .nav-item {
    margin-bottom: 0px;

    &:first-child {
      margin-left: 0;
    }

    .nav-link {
      // default bootstrap vertical padding was too high
      padding: 0.25rem 1rem;

      color: lighten(black, 40%);
      cursor: pointer;
      border: none;

      &:hover {
        color: black !important;
        border-bottom: 3px solid lighten(black, 70%);
        border-radius: 0;
      }

      &.router-link-exact-active {
        color: $activeHighlightColor !important;
        border-bottom: 3px solid lighten($activeHighlightColor, 15%);
        border-radius: 0;

        // Does nothing for Verala Round
        font-weight: bold;
      }
    }
  }
}
</style>

<script lang="ts">
import { mapState } from 'pinia';
import moment from 'moment';
import { get_day_start_with_offset, get_today_with_offset, seconds_to_duration } from '~/util/time';
import {
  DateRange,
  TimePeriod,
  ExactInterval,
  dateRangeToTimeperiod,
  exactIntervalReadable,
  exactIntervalToTimeperiod,
  formatDateRange,
  formatExactInterval,
  instantToWall,
  parseDateRange,
  parseExactInterval,
  shiftExactInterval,
  wallTimeInstants,
  MAX_INTERVAL_MS,
  formatInstant,
  periodStartDate,
  shiftDateRange,
  timeperiodEnd,
  periodReadable,
} from '~/util/timeperiod';
import _ from 'lodash';
import { readCategoryFilter } from '~/util/categoryFilter';

import 'vue-awesome/icons/arrow-left';
import 'vue-awesome/icons/arrow-right';
import 'vue-awesome/icons/sync';
import 'vue-awesome/icons/plus';
import 'vue-awesome/icons/edit';
import 'vue-awesome/icons/times';
import 'vue-awesome/icons/save';
import 'vue-awesome/icons/question-circle';
import 'vue-awesome/icons/filter';
import 'vue-awesome/icons/ellipsis-v';
import 'vue-awesome/icons/layer-group';
import 'vue-awesome/icons/mobile';
import 'vue-awesome/icons/desktop';
import 'vue-awesome/icons/caret-down';
import 'vue-awesome/icons/caret-right';

import InputDate from '~/components/InputDate.vue';
import { useSettingsStore } from '~/stores/settings';
import { useCategoryStore } from '~/stores/categories';
import { useActivityStore, QueryOptions } from '~/stores/activity';
import { useViewsStore } from '~/stores/views';
import { useBucketsStore } from '~/stores/buckets';
import { useNoticesStore } from '~/stores/notices';
import {
  ALL_DEVICES,
  HostSelection,
  eligibleMultideviceHosts,
  formatHostParam,
  isMultiHostSelection,
  parseHostParam,
  orderMultideviceHosts,
  resolveHostSelection,
  toggleHostInSelection,
} from '~/util/multidevice';
import type { HostDuration } from '~/util/multidevice';
import { schemeTableau10 } from 'd3';
import { getClient } from '~/util/awclient';
import { nextEarliestDate } from '~/util/earliestEvent';
import {
  isMultideviceNoteDismissed,
  persistMultideviceNoteDismissed,
} from '~/util/multideviceNote';
import {
  ActivityDiagnostic,
  activityDiagnostic as diagnoseActivity,
} from '~/util/activityDiagnostics';

// Category colors query every neighbouring bar in daily chunks: 31 bars x 7
// days is ~217 requests on Week, but ~930 on Month and ~11k on Year, which
// never finishes in practice. Offer them only where the request count stays
// bounded.
const PERIOD_CATEGORY_LENGTHS = ['day', 'week', 'last7d'];

export default {
  name: 'Activity',
  components: {
    'input-date': InputDate,
    'aw-watcher-liveness-banner': () => import('~/components/WatcherLivenessBanner.vue'),
  },
  props: {
    host: String,
    date: {
      type: String,
      // NOTE: This does not work as you'd might expect since the default is set on
      // initialization, which would lead to the same date always being returned,
      // even if the day has changed.
      // Instead, use the computed _date.
      //default: get_today(),
    },
    periodLength: {
      type: String,
      default: 'day',
    },
  },
  data: function () {
    return {
      activityStore: useActivityStore(),
      categoryStore: useCategoryStore(),
      viewsStore: useViewsStore(),
      settingsStore: useSettingsStore(),
      priorityDisposed: false,
      prioritySaving: false,
      // Hidden-category saves in flight (see saveHiddenCategories).
      hiddenCategorySaves: 0,
      // The last hidden-categories choice known to be saved.
      hiddenCategoriesConfirmed: [] as string[][],
      priorityRefreshPending: false,
      priorityRefreshForce: false,
      // A host switch on All time during a save; its abort runs once the save settles.
      deferredHostAbort: false,
      priorityError: false,
      bucketsStore: useBucketsStore(),

      // Bumped only when the reporting day really changes (see syncDayClock), so
      // computeds that read it are invalidated at the day boundary and nowhere else.
      dayClock: 0,
      // The notice above the tabs as of the last finished query, and the device
      // and period it was for. A refresh of the same period keeps it on screen
      // until the new result is in, so the tabs don't move while loading.
      settledDiagnostic: null as { key: string; value: ActivityDiagnostic | null } | null,
      // Force flag handed from a refresh() that deferred to the timeperiod watcher.
      deferredRolloverForce: false,
      // Retained across the earliest-date lookup until the next Activity load.
      deferredAllTimeForce: false,
      navigationTimer: null as ReturnType<typeof setInterval> | null,
      showOptions: false,
      periodCategoryError: false,
      multideviceNoteDismissed: isMultideviceNoteDismissed(),
      showDeviceBreakdown: false,
      // First day with data for the host, used by All time
      earliestDate: null,
      earliestDateGeneration: 0,
      // Problem with the last exact start/end edit (nonexistent or repeated DST time, bad order)
      intervalIssue: null,
      navigationNow: Date.now(),

      include_audible: true,
      // Include stopwatch events when a stopwatch bucket exists. The
      // store query falls back to noop if no bucket is present, so this
      // is safe for users without stopwatch data. Enabling by default
      // means the "Top Stopwatch Events" visualization shows real
      // numbers as soon as a user records a session; previously a
      // stopwatch run produced "No data" unless they also flipped the
      // dev-only "Include manually logged events" checkbox.
      include_stopwatch: true,
      refreshing: false,
      refreshGeneration: 0,
      filter_afk: true,
      new_view: {},
      newViewSaving: false,
      newViewError: '',
    };
  },
  computed: {
    periodCategoriesAvailable(): boolean {
      return (
        PERIOD_CATEGORY_LENGTHS.includes(this.periodLength) && this.activityStore.category.available
      );
    },
    hostPriorityKey(): string {
      // Settings reloads replace the array even when its contents are identical.
      return JSON.stringify(this.settingsStore.multideviceHostOrder);
    },
    viewSavePending() {
      return this.newViewSaving || this.viewsStore.saving;
    },
    categoryOptions() {
      return this.categoryStore.category_select(true, key => this.$t(key) as string);
    },

    views(): import('~/stores/views').View[] {
      return this.viewsStore.viewsForHost(this.host);
    },
    ...mapState(useSettingsStore, ['devmode']),
    ...mapState(useSettingsStore, ['always_active_pattern']),

    // number of filters currently set (different from defaults)
    filters_set() {
      return (
        (this.filter_category ? 1 : 0) +
        (!this.filter_afk ? 1 : 0) +
        (this.hidden_categories.length > 0 ? 1 : 0)
      );
    },

    // getter and setter for filter_category, getting and setting $route.query
    filter_category: {
      get() {
        return readCategoryFilter(this.$route.query);
      },
      set(value) {
        const query = _.omit(this.$route.query, ['category', 'categoryPath']);
        this.$router.push({ query: value == null ? query : { ...query, categoryPath: value } });
      },
    },

    // Categories hidden by default, persisted in settings (not the URL) so
    // that e.g. Uncategorized stays hidden across sessions.
    // Remembered in the settings, like the hidden categories below.
    showPeriodCategories: {
      get(): boolean {
        return this.settingsStore.activityPeriodCategories === true;
      },
      set(value: boolean) {
        this.settingsStore
          .update({ activityPeriodCategories: value })
          .catch(e => console.error('Failed to save the category colors choice', e));
      },
    },

    hidden_categories: {
      get(): string[][] {
        return this.settingsStore.activityHiddenCategories || [];
      },
      set(value: string[][]) {
        this.saveHiddenCategories(value);
      },
    },

    periodLengths: function () {
      const periods: Record<string, string> = {
        day: this.$t('activity.periodDay').toString(),
        week: this.$t('activity.periodWeek').toString(),
        month: this.$t('activity.periodMonth').toString(),
        year: this.$t('activity.periodYear').toString(),
        last7d: this.$t('activity.periodLast7d').toString(),
        last30d: this.$t('activity.periodLast30d').toString(),
        range: this.$t('activity.periodCustomRange').toString(),
        interval: this.$t('activity.periodExactInterval').toString(),
        all: this.$t('activity.periodAllTime').toString() + ' 🐌',
      };
      return periods;
    },
    periodLengthTitle: function () {
      if (this.periodLength === 'last7d') {
        return this.$t('activity.periodLast7dTitle');
      }
      if (this.periodLength === 'last30d') {
        return this.$t('activity.periodLast30dTitle');
      }
      if (this.periodLength === 'range' || this.periodLength === 'interval') {
        return this.periodReadableRange;
      }
      if (this.periodLength === 'all') {
        return this.$t('activity.periodAllTime');
      }
      // An unknown period falls back to a single day; name that day instead of
      // leaving the heading as a bare "Activity for".
      if (this.unknownUrlPeriod && this.timeperiod) {
        return periodReadable(this.timeperiod);
      }
      return '';
    },
    periodLengthsButtons: function () {
      return Object.entries(this.periodLengths).map(([value, text]) => ({ value, text }));
    },
    primaryPeriods: function () {
      return this.periodLengthsButtons.filter(p => ['day', 'last7d', 'last30d'].includes(p.value));
    },
    extendedPeriods: function () {
      return this.periodLengthsButtons.filter(p => !['day', 'last7d', 'last30d'].includes(p.value));
    },
    isPrimaryPeriod: function () {
      return this.unknownUrlPeriod || ['day', 'last7d', 'last30d'].includes(this.periodLength);
    },
    extendedPeriodLabel: function () {
      const opt = this.extendedPeriods.find(p => p.value === this.periodLength);
      return opt ? opt.text : '';
    },
    periodIsBrowseable: function () {
      return ['day', 'week', 'month', 'year'].includes(this.periodLength);
    },
    currentView: function () {
      return this.views.find(v => v.id == this.$route.params.view_id) || this.views[0];
    },
    needsCategoryHistory() {
      return !!this.currentView?.elements.some(el => el.type === 'timeline_barchart');
    },
    currentViewId: function () {
      // If localStore is not yet initialized, then currentView can be undefined. In that case, we return an empty string (which should route to the default view)
      return this.currentView !== undefined ? this.currentView.id : '';
    },
    // Set when periodLength is 'range' and the :date segment is a valid `start..end` range
    dateRange: function (): DateRange | null {
      if (this.periodLength !== 'range') return null;
      return parseDateRange(this.date);
    },
    // Set when periodLength is 'interval' and the :date segment is a valid exact `start..end`
    exactInterval: function (): ExactInterval | null {
      if (this.periodLength !== 'interval') return null;
      return parseExactInterval(this.date);
    },
    // All time is the range from the host's first day with data to today
    allTimeRange: function (): DateRange | null {
      if (this.periodLength !== 'all' || !this.earliestDate) return null;
      void this.dayClock;
      const today = get_today_with_offset(this.settingsStore.startOfDay);
      return { start: this.earliestDate < today ? this.earliestDate : today, end: today };
    },
    invalidRange: function () {
      return (
        (this.periodLength === 'range' && !this.dateRange) ||
        (this.periodLength === 'interval' && !this.exactInterval)
      );
    },
    // A :periodLength that is not a period at all. hasOwnProperty, not `in`:
    // names inherited from Object.prototype ("constructor", …) are not periods.
    unknownUrlPeriod: function (): boolean {
      return !Object.prototype.hasOwnProperty.call(this.periodLengths, this.periodLength);
    },
    // An unknown :periodLength, or a :date that isn't a real YYYY-MM-DD day
    // (range and interval are validated by invalidRange). Falls back to today.
    invalidUrlPeriod: function (): boolean {
      if (this.unknownUrlPeriod) return true;
      if (['range', 'interval', 'all'].includes(this.periodLength) || !this.date) return false;
      return !moment(this.date, 'YYYY-MM-DD', true).isValid();
    },
    activeDurationFailed: function (): boolean {
      return (
        this.activityStore.active.duration === null &&
        this.activityStore.failed_sections.includes('main')
      );
    },
    activityQueryComplete: function (): boolean {
      return this.activityStore.loaded && this.activityStore.window.top_apps !== null;
    },
    activityDiagnosticKey: function (): string {
      return JSON.stringify([this.host, this.timeperiod]);
    },
    currentActivityDiagnostic: function (): ActivityDiagnostic | null {
      return diagnoseActivity({
        host: this.host,
        buckets: this.bucketsStore.buckets,
        isMultidevice: this.isMultidevice,
        isMobile: this.isMobileHost(this.host),
        queryComplete: this.activityQueryComplete,
        rawWindowDuration: this.activityStore.window.raw_duration,
        notAfkDuration: this.activityStore.window.not_afk_duration,
        notAfkWindowDuration: this.activityStore.window.not_afk_window_duration,
      });
    },
    activityDiagnostic: function (): ActivityDiagnostic | null {
      const settled = this.settledDiagnostic;
      // Only while loading: a failed load must not leave the old notice up.
      if (
        this.refreshing &&
        !this.activityQueryComplete &&
        settled &&
        settled.key === this.activityDiagnosticKey
      ) {
        return settled.value;
      }
      return this.currentActivityDiagnostic;
    },
    activityDiagnosticMessage: function (): string {
      if (!this.activityDiagnostic) return '';
      const params = { host: this.activityDiagnostic.host };
      if (this.activityDiagnostic.kind === 'ambiguous-window') {
        return this.$t('activity.diagnosticAmbiguousWindow', {
          ...params,
          buckets: this.activityDiagnostic.bucketIds.join(', '),
        }).toString();
      }
      if (this.activityDiagnostic.kind === 'mismatched-hostnames') {
        return this.$t('activity.diagnosticMismatchedHostnames', {
          ...params,
          windowHosts: this.activityDiagnostic.windowHosts.join(', '),
          afkHosts: this.activityDiagnostic.afkHosts.join(', '),
        }).toString();
      }
      if (this.activityDiagnostic.kind === 'partial-window-events') {
        return this.$t('activity.diagnosticPartialWindowEvents', {
          active: seconds_to_duration(this.activityDiagnostic.active),
          recorded: seconds_to_duration(this.activityDiagnostic.recorded),
        }).toString();
      }
      const key = {
        'missing-window': 'diagnosticMissingWindow',
        'missing-afk': 'diagnosticMissingAfk',
        'no-window-events': 'diagnosticNoWindowEvents',
      }[this.activityDiagnostic.kind];
      return this.$t(`activity.${key}`, params).toString();
    },
    _date: function () {
      // Only implicit Today selections depend on the clock; explicit historical
      // dates must not invalidate timeperiod and restart their loads overnight.
      if (this.periodLength === 'range') {
        return this.dateRange ? this.dateRange.start : this.todayDate;
      }
      if (this.periodLength === 'interval') {
        return this.exactInterval
          ? moment(this.exactInterval.start).format('YYYY-MM-DD')
          : this.todayDate;
      }
      // A valid day in the URL still applies when the period segment is unknown,
      // so the date picker changes what is shown while the warning is up.
      const urlDateIsDay = !!this.date && moment(this.date, 'YYYY-MM-DD', true).isValid();
      const baseDate = urlDateIsDay ? this.date : this.todayDate;
      if (['week', 'month', 'year'].includes(this.periodLength)) {
        return periodStartDate(baseDate, this.periodLength);
      }
      return baseDate;
    },
    todayDate: function () {
      // dayClock invalidates this cache only when the reporting day changes,
      // not on every clock tick (which would also invalidate timeperiod).
      void this.dayClock;
      return get_today_with_offset(this.settingsStore.startOfDay);
    },
    nextDisabled: function () {
      const today = this.todayDate;
      if (this.exactInterval) {
        return moment(shiftExactInterval(this.exactInterval, 1).start).isSameOrAfter(
          this.navigationNow
        );
      }
      if (this.dateRange) {
        return shiftDateRange(this.dateRange, 1).start > today;
      }
      return this.nextPeriod() > today;
    },
    subview: function () {
      return this.$route.meta.subview;
    },
    filter_categories: function () {
      if (this.filter_category) {
        const cats = this.categoryStore.all_categories;
        const isChild = p => c => c.length > p.length && _.isEqual(p, c.slice(0, p.length));
        const children = _.filter(cats, isChild(this.filter_category));
        return [this.filter_category].concat(children);
      } else {
        return null;
      }
    },
    // exclude_keyvals matches exact paths, so hiding a category must also
    // list its subcategories.
    exclude_categories: function (): string[][] {
      const hidden = this.hidden_categories;
      if (hidden.length === 0) return [];
      const cats = this.categoryStore.all_categories;
      const isChild = p => c => c.length > p.length && _.isEqual(p, c.slice(0, p.length));
      const children = _.flatMap(hidden, p => _.filter(cats, isChild(p)));
      return _.uniqWith([...hidden, ...children], _.isEqual);
    },
    // The device selection encoded in the :host route param
    hostSelection(): HostSelection {
      return parseHostParam(this.host, this.bucketsStore.hosts);
    },
    hostDurations(): HostDuration[] {
      return this.activityStore.window.host_durations;
    },
    isMultidevice(): boolean {
      return isMultiHostSelection(this.hostSelection);
    },
    // Hosts with activity data, which can be picked in the device selector
    selectableHosts(): string[] {
      const hosts = eligibleMultideviceHosts(
        this.bucketsStore.hosts,
        this.bucketsStore.bucketsWindow,
        this.bucketsStore.bucketsAFK,
        this.bucketsStore.bucketsAndroid,
        { includeFakedata: this.hostSelection.hosts.some(h => h.startsWith('fakedata')) }
      );
      // A single host is queried whatever buckets it has, so keep it listed
      if (!this.isMultidevice) {
        this.hostSelection.hosts.forEach(h => {
          if (!hosts.includes(h)) hosts.push(h);
        });
      }
      return orderMultideviceHosts(
        hosts,
        this.settingsStore.multideviceHostOrder,
        this.bucketsStore.bucketsWindow,
        this.bucketsStore.bucketsAFK,
        this.bucketsStore.bucketsAndroid
      );
    },
    // Hosts named in a multi-device URL that have no activity data
    // (and are therefore left out of the query)
    unavailableHosts(): string[] {
      if (!this.isMultidevice) return [];
      return this.hostSelection.hosts.filter(h => !this.selectableHosts.includes(h));
    },
    selectedHosts(): string[] {
      return resolveHostSelection(this.hostSelection, this.selectableHosts);
    },
    hostLabel(): string {
      if (this.hostSelection.all) {
        return this.$t('activity.allDevicesCount', { count: this.selectedHosts.length }).toString();
      }
      return this.hostSelection.hosts.join(', ');
    },
    allDevicesParam(): string {
      return ALL_DEVICES;
    },
    // Canonical (URI-safe) form of the :host param for building links
    hostParam(): string {
      return formatHostParam(this.hostSelection);
    },
    link_prefix: function () {
      // An unknown period cannot be browsed, so Previous/Next build day links.
      // A known period with only a bad date keeps its period (week stays week).
      const period = this.unknownUrlPeriod ? 'day' : this.periodLength;
      return `/activity/${this.hostParam}/${period}`;
    },
    periodusage: function () {
      // Neighbouring periods of an exact interval would be ±15 sub-day slices
      if (!this.timeperiod || this.periodLength === 'interval') return [];
      return this.activityStore.getActiveHistoryAroundTimeperiod(this.timeperiod);
    },
    noticePeriod() {
      return { periodLength: this.periodLength, timeperiod: this.timeperiod };
    },
    timeperiod: function () {
      const settingsStore = useSettingsStore();

      if (this.exactInterval) {
        // Exact instants: no start-of-day offset applies
        return exactIntervalToTimeperiod(this.exactInterval);
      } else if (this.dateRange) {
        return dateRangeToTimeperiod(this.dateRange, settingsStore.startOfDay);
      } else if (this.periodLength === 'all') {
        // null until the earliest date is known; refresh() waits for it
        return this.allTimeRange
          ? dateRangeToTimeperiod(this.allTimeRange, settingsStore.startOfDay)
          : null;
      } else if (this.periodLength === 'range' || this.periodLength === 'interval') {
        // Invalid range in the URL: fall back to today (a warning is shown)
        return {
          start: get_day_start_with_offset(this._date, settingsStore.startOfDay),
          length: [1, 'day'],
          offset: settingsStore.startOfDay,
        };
      } else if (this.periodIsBrowseable) {
        // The URL date isn't necessarily aligned to the period (e.g. /week with no
        // date falls back to today), so snap it to the start of the week/month/year.
        return {
          start: get_day_start_with_offset(
            periodStartDate(this._date, this.periodLength),
            settingsStore.startOfDay
          ),
          length: [1, this.periodLength],
          offset: settingsStore.startOfDay,
        };
      } else {
        // An unknown period in the URL shows a single day (a warning is shown).
        // Own-property lookup: "constructor" must not resolve to Object's function.
        type Length = [number, moment.unitOfTime.DurationConstructor];
        const knownLengths: Record<string, Length> = {
          last7d: [7, 'days'],
          last30d: [30, 'days'],
        };
        const len: Length = Object.prototype.hasOwnProperty.call(knownLengths, this.periodLength)
          ? knownLengths[this.periodLength]
          : [1, 'day'];
        return {
          start: get_day_start_with_offset(
            moment(this._date).subtract(len[0] - 1, len[1]),
            settingsStore.startOfDay
          ),
          length: len,
          offset: settingsStore.startOfDay,
        };
      }
    },
    periodReadableRange: function () {
      if (this.exactInterval) {
        return exactIntervalReadable(this.timeperiod);
      }
      if (
        this.periodLength === 'range' ||
        this.periodLength === 'interval' ||
        this.periodLength === 'all'
      ) {
        // Show both ends as picked/derived (end inclusive)
        const range = this.dateRange || this.allTimeRange || { start: this._date, end: this._date };
        return `${range.start}—${range.end}`;
      }

      const dateFormatString = 'YYYY-MM-DD';
      // Labels are calendar dates, not instants: discard the day-start time
      // and avoid local clock-change gaps while computing the last date.
      const periodStart = moment.utc(moment(this.timeperiod.start).format(dateFormatString));

      // it's helpful to render a range for the week as opposed to just the start of the week
      // or the number of the week so users can easily determine (a) if we are using monday/sunday as the week
      // start and exactly when the week ends. The formatting code ends up being a bit more wonky, but it's
      // worth the tradeoff. https://github.com/ActivityWatch/aw-webui/pull/284

      let periodLength;
      if (this.periodIsBrowseable) {
        periodLength = [1, this.periodLength];
      } else {
        if (this.periodLength === 'last7d') {
          periodLength = [7, 'day'];
        } else if (this.periodLength === 'last30d') {
          periodLength = [30, 'day'];
        } else {
          // Unknown period in the URL: timeperiod falls back to a single day
          periodLength = [1, 'day'];
        }
      }

      const startOfPeriod = periodStart.format(dateFormatString);
      // The period end is exclusive: show the last day inside it, as the
      // range/interval branch above does.
      const endOfPeriod = periodStart
        .add(...periodLength)
        .subtract(1, 'day')
        .format(dateFormatString);
      return `${startOfPeriod}—${endOfPeriod}`;
    },
  },
  watch: {
    // The uncategorized notice lives in the app-wide notice host, outside this view.
    noticePeriod: {
      handler(value) {
        useNoticesStore().activityPeriod = value;
      },
      immediate: true,
    },
    currentActivityDiagnostic: 'settleActivityDiagnostic',
    activityQueryComplete: 'settleActivityDiagnostic',
    hostPriorityKey() {
      // moveHost refreshes after save: an early refresh aborts the shared
      // client's in-flight settings request, losing persistence on reload.
      if (this.isMultidevice && !this.prioritySaving) this.refresh();
    },
    // Fires for the toggle and when the remembered choice arrives with the settings.
    showPeriodCategories() {
      this.loadPeriodCategories();
    },
    async needsCategoryHistory(needed) {
      // Switched to a view with the timeline barchart after a load that skipped it
      if (needed && !this.refreshing) {
        await this.activityStore.ensure_category_history();
      }
    },
    host: function () {
      // All time has no timeperiod until the new host's earliest date is known,
      // so refresh() below returns early and never aborts the old host's
      // chunked load; it would keep running and writing into the store.
      // Aborting the shared client also cancels an in-flight save (a settings
      // read that has not written yet), so a pending save defers the abort to
      // flushDeferredRefresh(), which runs it as soon as the save settles.
      if (this.periodLength === 'all') {
        if (this.prioritySaving || this.viewSavePending || this.hiddenCategorySaves > 0)
          this.deferredHostAbort = true;
        else getClient().abort();
      }
      this.earliestDate = null;
      this.loadEarliestDate();
      this.refresh();
    },
    periodLength: function () {
      if (['range', 'interval', 'all'].includes(this.periodLength)) {
        // All time has no timeperiod until the earliest date arrives, so
        // refresh() can return before its finally block cancels category work.
        // Leave the shared client alone: it may be saving settings or looking up that date.
        this.activityStore.periodCategoryGeneration++;
        this.periodCategoryError = false;
      }
      this.loadEarliestDate();
    },
    viewSavePending(isPending) {
      if (!isPending) this.flushDeferredRefresh();
    },
    timeperiod: function () {
      this.intervalIssue = null;
      this.refresh();
    },
    filter_category: function () {
      this.refresh();
    },
    exclude_categories: function (value, old) {
      if (!_.isEqual(value, old)) this.refresh();
    },
    filter_afk: function () {
      this.refresh();
    },
    include_audible: function () {
      this.refresh();
    },
  },

  created: function () {
    this.navigationTimer = setInterval(this.updateNavigationClock, 60000);
    window.addEventListener('focus', this.updateNavigationClock);
    document.addEventListener('visibilitychange', this.updateNavigationClock);
    document.addEventListener('focusin', this.updateNavigationClock);
  },

  mounted: async function () {
    this.viewsStore.load();
    this.categoryStore.load();
    this.loadEarliestDate();
    try {
      await this.refresh();
    } catch (e) {
      if (e.message !== 'canceled') {
        console.error(e);
        throw e;
      }
    }
  },

  beforeDestroy: async function () {
    if (this.navigationTimer !== null) clearInterval(this.navigationTimer);
    window.removeEventListener('focus', this.updateNavigationClock);
    document.removeEventListener('visibilitychange', this.updateNavigationClock);
    document.removeEventListener('focusin', this.updateNavigationClock);
    useNoticesStore().activityPeriod = null;
    this.priorityDisposed = true;
    // Cancels pending requests and resets store
    await this.activityStore.reset();
  },

  methods: {
    settleActivityDiagnostic: function () {
      if (!this.activityQueryComplete) return;
      // After a host or period switch this watcher runs before the new load
      // starts, while the store still holds the previous query's result. Saving
      // that under the new key would show the old device's notice on the new one.
      const loaded = this.activityStore.query_options;
      if (
        !loaded ||
        JSON.stringify([loaded.host, loaded.timeperiod]) !== this.activityDiagnosticKey
      )
        return;
      this.settledDiagnostic = {
        key: this.activityDiagnosticKey,
        value: this.currentActivityDiagnostic,
      };
    },
    // Compares against the cached todayDate, which tracks startOfDay reactively,
    // so a settings change never counts as a day change. Returns true on a change.
    syncDayClock: function (): boolean {
      if (get_today_with_offset(this.settingsStore.startOfDay) === this.todayDate) return false;
      this.dayClock++;
      return true;
    },
    updateNavigationClock: function () {
      this.navigationNow = Date.now();
      this.syncDayClock();
    },
    async loadPeriodCategories() {
      this.periodCategoryError = false;
      if (
        this.priorityDisposed ||
        !this.showPeriodCategories ||
        !PERIOD_CATEGORY_LENGTHS.includes(this.periodLength)
      ) {
        this.activityStore.periodCategoryGeneration++;
        return;
      }
      if (!this.timeperiod || this.refreshing) return;
      const loading = this.activityStore.ensure_period_category_history(this.timeperiod);
      const generation = this.activityStore.periodCategoryGeneration;
      try {
        await loading;
      } catch (e) {
        if (
          e.message !== 'canceled' &&
          this.showPeriodCategories &&
          generation === this.activityStore.periodCategoryGeneration
        )
          this.periodCategoryError = true;
      }
    },
    secondsToDuration(seconds: number): string {
      return seconds_to_duration(seconds);
    },
    // By position rather than a hash of the hostname, so neighbouring
    // segments never share a colour (up to ten devices).
    deviceColor(index: number): string {
      return schemeTableau10[index % schemeTableau10.length];
    },
    deviceShare(d: HostDuration): number {
      const total = this.hostDurations.reduce((sum, h) => sum + h.duration, 0);
      return total > 0 ? (100 * d.duration) / total : 0;
    },
    dismissMultideviceNote: function () {
      this.multideviceNoteDismissed = true;
      persistMultideviceNoteDismissed();
    },
    previousPeriod: function () {
      if (this.exactInterval) {
        return formatExactInterval(shiftExactInterval(this.exactInterval, -1));
      }
      if (this.dateRange) {
        return formatDateRange(shiftDateRange(this.dateRange, -1));
      }
      // Step from the period start the view shows, not the (possibly mid-period) URL date.
      const base = this.periodIsBrowseable ? moment(this.timeperiod.start) : moment(this._date);
      return base
        .subtract(
          this.timeperiod.length[0],
          this.timeperiod.length[1] as moment.unitOfTime.DurationConstructor
        )
        .format('YYYY-MM-DD');
    },
    nextPeriod: function () {
      if (this.exactInterval) {
        return formatExactInterval(shiftExactInterval(this.exactInterval, 1));
      }
      if (this.dateRange) {
        const next = shiftDateRange(this.dateRange, 1);
        // Clip at today, like setRange (only reachable when next.start <= today)
        if (next.end > this.todayDate && next.start <= this.todayDate) {
          next.end = this.todayDate;
        }
        return formatDateRange(next);
      }
      // Step from the period start the view shows, not the (possibly mid-period) URL date.
      const base = this.periodIsBrowseable ? moment(this.timeperiod.start) : moment(this._date);
      return base
        .add(
          this.timeperiod.length[0],
          this.timeperiod.length[1] as moment.unitOfTime.DurationConstructor
        )
        .format('YYYY-MM-DD');
    },

    instantToWall,

    // Edit one end of the exact interval from a local wall time. A wall time that
    // does not exist (spring-forward gap) is rejected, and one that happens twice
    // (fall-back) asks which occurrence is meant instead of silently choosing.
    editInterval: function (field: 'start' | 'end', wall: string, pick?: string) {
      this.intervalIssue = null;
      const current = this.exactInterval;
      if (!current || !wall) return;
      const candidates = wallTimeInstants(wall);
      if (candidates.length === 0) {
        this.intervalIssue = {
          message: this.$t('activity.intervalNonexistentTime').toString(),
        };
        return;
      }
      if (candidates.length > 1 && !candidates.includes(pick)) {
        this.intervalIssue = {
          message: this.$t('activity.intervalAmbiguousTime').toString(),
          field,
          wall,
          options: [
            { value: null, text: '—', disabled: true },
            ...candidates.map(c => ({ value: c, text: moment(c).format('HH:mm Z') })),
          ],
        };
        return;
      }
      const next = { ...current, [field]: candidates.length > 1 ? pick : candidates[0] };
      const span = moment(next.end).valueOf() - moment(next.start).valueOf();
      if (span <= 0) {
        this.intervalIssue = { message: this.$t('activity.intervalEndAfterStart').toString() };
        return;
      }
      if (span > MAX_INTERVAL_MS) {
        this.intervalIssue = { message: this.$t('activity.intervalTooLong').toString() };
        return;
      }
      this.pushPeriod('interval', formatExactInterval(next));
    },

    setRange: function (start: string, end: string) {
      // Cap at today: later days have no data
      if (end > this.todayDate) end = this.todayDate;
      const range = parseDateRange(formatDateRange({ start, end }));
      if (!range) {
        return;
      }
      this.pushPeriod('range', formatDateRange(range));
    },

    pushPeriod: function (periodLength: string, date: string | null) {
      const datePart = date ? `/${date}` : '';
      const path = `/activity/${this.hostParam}/${periodLength}${datePart}/${this.subview}/${this.currentViewId}`;
      if (this.$route.path !== path) {
        this.$router.push({
          path,
          query: this.$route.query,
        });
      }
    },

    setUsagePeriod: function (period: TimePeriod) {
      const anchor = moment(period.start);
      if (this.periodLength === 'last7d' || this.periodLength === 'last30d') {
        anchor.add(period.length[0] - 1, 'days');
      }
      this.setDate(anchor.format('YYYY-MM-DD'));
    },

    setDate: function (date, periodLength) {
      // periodLength is an optional argument, default to this.periodLength
      if (!periodLength) {
        periodLength = this.periodLength;
      }
      // Date-input and usage-bar navigation should leave an unsupported URL
      // period behind, just like Previous/Next. Explicit period switches stay intact.
      if (this.unknownUrlPeriod && periodLength === this.periodLength) {
        periodLength = 'day';
      }

      const momentJsDate = moment(date);
      if (!momentJsDate.isValid()) {
        return;
      }

      if (periodLength === 'all') {
        this.pushPeriod('all', null);
        return;
      }

      if (periodLength === 'interval') {
        // Entering exact-times mode: start from the interval the view shows now
        // (clipped to the interval budget), so the bounds are exact and editable.
        if (!this.timeperiod || this.periodLength === 'interval') return;
        const start = moment(this.timeperiod.start);
        const end = timeperiodEnd(this.timeperiod);
        const capped = moment.min(end, start.clone().add(MAX_INTERVAL_MS, 'milliseconds'));
        this.pushPeriod(
          'interval',
          formatExactInterval({ start: formatInstant(start), end: formatInstant(capped) })
        );
        return;
      }

      if (periodLength === 'range') {
        // Entering (or moving within) custom range mode: keep the length of
        // the currently shown period, starting at `date` (the start of the
        // current period, or a clicked period in the period-usage bar).
        // The end is clipped to today so e.g. "this week" doesn't reach
        // into the future.
        if (!this.timeperiod) {
          // All time's earliest-date lookup is still in flight, so there is
          // no current period to take the length from: start from one day.
          const d = momentJsDate.format('YYYY-MM-DD');
          this.setRange(d, d);
          return;
        }
        const days = Math.max(
          1,
          Math.round(
            moment(this.timeperiod.start)
              .add(...this.timeperiod.length)
              .diff(moment(this.timeperiod.start), 'days', true)
          )
        );
        const start = this.periodLength === 'range' ? momentJsDate : moment(this.timeperiod.start);
        let end = start.clone().add(days - 1, 'days');
        const today = moment(get_today_with_offset(this.settingsStore.startOfDay));
        if (end.isAfter(today) && !start.isAfter(today)) {
          end = today;
        }
        this.setRange(start.format('YYYY-MM-DD'), end.format('YYYY-MM-DD'));
        return;
      }

      // When switching between period buttons (day/week/month/year), prefer
      // today's date if today falls inside the source period. Otherwise the
      // user gets thrown across the calendar — e.g. year(2026) → month →
      // week lands on 2025-12-29 because startOf("week") of Jan 1 walks
      // back into the previous year.
      let anchorDate = momentJsDate;
      const today = moment(get_today_with_offset(this.settingsStore.startOfDay));
      if (this.periodIsBrowseable) {
        const sourceStart = moment(
          periodStartDate(momentJsDate.format('YYYY-MM-DD'), this.periodLength)
        );
        const sourceEnd = sourceStart
          .clone()
          .add(1, this.periodLength as moment.unitOfTime.DurationConstructor);
        if (today.isSameOrAfter(sourceStart) && today.isBefore(sourceEnd)) {
          anchorDate = today;
        }
      }

      let new_date;
      if (periodLength == '7 days') {
        periodLength = 'last7d';
        new_date = anchorDate.clone().add(1, 'days').format('YYYY-MM-DD');
      } else if (periodLength == '30 days') {
        periodLength = 'last30d';
        new_date = anchorDate.clone().add(1, 'days').format('YYYY-MM-DD');
      } else if (periodLength === 'last7d' || periodLength === 'last30d') {
        new_date = anchorDate.format('YYYY-MM-DD');
      } else {
        new_date = periodStartDate(anchorDate.format('YYYY-MM-DD'), periodLength);
      }
      this.pushPeriod(periodLength, new_date);
    },

    // `reload` redoes the lookup even when a date is known, e.g. on Refresh:
    // the lookup may have fallen back to (late) bucket creation dates, or
    // older data may have been imported since. Returns whether the date
    // changed.
    loadEarliestDate: async function (reload = false) {
      if (this.periodLength !== 'all' || (this.earliestDate && !reload)) return false;
      const host = this.host;
      const generation = ++this.earliestDateGeneration;
      const isCurrent = () =>
        generation === this.earliestDateGeneration &&
        host === this.host &&
        this.periodLength === 'all' &&
        !this.priorityDisposed;
      while (isCurrent()) {
        const signal = getClient().controller.signal;
        let result;
        let canceled = false;
        try {
          result = await this.activityStore.get_earliest_date(host, { force: reload });
        } catch (e) {
          if (e.message !== 'canceled') throw e;
          canceled = true;
        }
        // A canceled store lookup can resolve with a bucket-creation fallback.
        // Never publish it, or retry work a newer lookup/navigation replaced.
        if (!isCurrent()) return false;
        if (signal.aborted || canceled) {
          // Unrelated activity loads can abort the shared client more than
          // once. Keep recovering the range while this lookup is current,
          // yielding between attempts so repeated cancellation cannot spin.
          // abort() installs a fresh controller for the next request.
          await new Promise(resolve => setTimeout(resolve, 100));
          continue;
        }
        const { date: found, approximate } = result;
        // No data at all: fall back to today
        const date = nextEarliestDate(
          this.earliestDate,
          found || get_today_with_offset(this.settingsStore.startOfDay),
          { approximate }
        );
        const changed = date !== this.earliestDate;
        this.earliestDate = date;
        return changed;
      }
      return false;
    },

    refresh: async function (force) {
      if (this.priorityDisposed) return;
      // Activity loads abort the shared client, including an in-flight settings
      // read. Coalesce navigation and manual refreshes until the save settles
      // (a device priority save or a layout save).
      if (this.prioritySaving || this.viewSavePending || this.hiddenCategorySaves > 0) {
        this.priorityRefreshPending = true;
        this.priorityRefreshForce = this.priorityRefreshForce || !!force;
        return;
      }
      // Invalidate the cached navigation boundary when refreshing newly recorded activity.
      this.navigationNow = Date.now();
      if (this.deferredRolloverForce) {
        force = true;
        this.deferredRolloverForce = false;
      }
      const periodBefore = this.timeperiod;
      if (this.syncDayClock() && this.timeperiod !== periodBefore) {
        // The new day changed the timeperiod; its watcher refreshes. Loading here
        // as well would start a second, competing load, so hand over the force flag.
        this.deferredRolloverForce = !!force;
        return;
      }
      if (force && this.periodLength === 'all') {
        // Set before awaiting: the timeperiod watcher can run before this
        // refresh resumes, and must force its load without repeating the lookup.
        this.deferredAllTimeForce = true;
        // Cancel the running All time query now rather than after the lookup
        getClient().abort();
        if (await this.loadEarliestDate(true)) {
          // The new date changes the timeperiod, whose watcher loads it;
          // loading here as well would start a second, competing load.
          return;
        }
      }
      // A save may have started while the All time lookup was awaiting.
      if (this.priorityDisposed) return;
      if (this.prioritySaving || this.viewSavePending || this.hiddenCategorySaves > 0) {
        this.priorityRefreshPending = true;
        this.priorityRefreshForce = this.priorityRefreshForce || !!force;
        return;
      }
      if (!this.timeperiod) {
        // All time before the earliest date is known; the timeperiod watcher refreshes later
        return;
      }
      if (this.deferredAllTimeForce) {
        force = true;
        this.deferredAllTimeForce = false;
      }
      const queryOptions: QueryOptions = {
        timeperiod: this.timeperiod,
        host: this.host,
        force: force,
        filter_afk: this.filter_afk,
        include_audible: this.include_audible,
        include_stopwatch: this.include_stopwatch,
        include_category_history: this.needsCategoryHistory,
        filter_categories: this.filter_categories,
        exclude_categories: this.exclude_categories,
        always_active_pattern: this.always_active_pattern,
        skip_active_history:
          this.periodLength === 'range' ||
          this.periodLength === 'interval' ||
          this.periodLength === 'all',
        all_time: this.periodLength === 'all',
      };
      const generation = ++this.refreshGeneration;
      this.refreshing = true;
      try {
        let loadError = null;
        try {
          await this.activityStore.ensure_loaded(queryOptions);
        } catch (e) {
          if (e.message === 'canceled') throw e;
          loadError = e;
        }
        // The view may have changed to one that shows it while loading. Fetch
        // it even after a failed section, or Timebars stays on "Loading...".
        if (generation === this.refreshGeneration && this.needsCategoryHistory) {
          try {
            await this.activityStore.ensure_category_history();
          } catch (e) {
            if (!loadError) throw e;
          }
        }
        if (loadError) throw loadError;
      } catch (e) {
        if (e.message !== 'canceled') throw e;
      } finally {
        if (generation === this.refreshGeneration) {
          this.refreshing = false;
          if (this.showPeriodCategories) await this.loadPeriodCategories();
        }
      }
    },

    hostParamFor(hosts: string[]): string {
      return formatHostParam(hosts);
    },
    isMobileHost(host: string): boolean {
      return (
        this.bucketsStore.bucketsAndroid(host).length > 0 &&
        this.bucketsStore.bucketsWindow(host).length === 0
      );
    },
    // Same view for other devices: keep the route's date part as-is, which is
    // a custom range for 'range', absent for 'all' (and for today), like pushPeriod.
    routeForHost(hostParam: string) {
      const datePart = this.date ? `/${this.date}` : '';
      return {
        path: `/activity/${hostParam}/${this.periodLength}${datePart}/${this.subview}/${this.currentViewId}`,
        query: this.$route.query,
      };
    },
    async moveHost(host: string, direction: number) {
      if (this.prioritySaving) return;
      const index = this.selectableHosts.indexOf(host);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= this.selectableHosts.length) return;
      this.prioritySaving = true;
      this.priorityError = false;
      let previous: string[] | undefined;
      try {
        await this.settingsStore.ensureLoaded();
        if (this.priorityDisposed) return;
        previous = [...this.settingsStore.multideviceHostOrder];
        const ordered = [...this.selectableHosts];
        const current = ordered.indexOf(host);
        const next = current + direction;
        if (current < 0 || next < 0 || next >= ordered.length) return;
        [ordered[current], ordered[next]] = [ordered[next], ordered[current]];
        // Refill visible slots in the saved order, keeping offline devices in place.
        let visibleIndex = 0;
        const savedOrder = previous.map(h => (ordered.includes(h) ? ordered[visibleIndex++] : h));
        savedOrder.push(...ordered.slice(visibleIndex));
        await this.settingsStore.update({ multideviceHostOrder: savedOrder });
        if (this.isMultidevice) this.priorityRefreshPending = true;
      } catch (error) {
        if (this.priorityDisposed) {
          if (previous) {
            // Do not retain the optimistic order or start requests from a dead view.
            // The POST may have landed: let the next consumer reload server truth.
            this.settingsStore.$patch({ multideviceHostOrder: previous, _loaded: false });
          }
          return;
        }
        if (previous) {
          try {
            // Missing stored keys keep their current value during load(). Reset
            // the optimistic patch first, then reconcile any accepted POST.
            this.settingsStore.$patch({ multideviceHostOrder: previous });
            // A POST may have succeeded before the final settings reload failed.
            await this.settingsStore.load({ save: false });
            if (this.isMultidevice) this.priorityRefreshPending = true;
          } catch {
            this.settingsStore.$patch({ multideviceHostOrder: previous });
          }
        }
        this.priorityError = true;
        console.error('Failed to save device overlap priority', error);
      } finally {
        this.prioritySaving = false;
        // Use the current route, even on failure or a switch to one device.
        await this.flushDeferredRefresh();
      }
    },

    // The store patches the value before saving, so the exclude_categories
    // watcher refreshes at once, and a refresh aborts the shared client,
    // cancelling this save's settings request. Count the save as pending so
    // refresh() defers, and refresh once it settles.
    async saveHiddenCategories(value: string[][]) {
      if (this.hiddenCategorySaves === 0) {
        this.hiddenCategoriesConfirmed = this.settingsStore.activityHiddenCategories || [];
      }
      this.hiddenCategorySaves++;
      try {
        await this.settingsStore.update({ activityHiddenCategories: value });
        this.hiddenCategoriesConfirmed = value;
      } catch (error) {
        // Show that the change did not stick, unless a newer choice replaced
        // it. Restore the last saved choice, not another edit still pending.
        // This runs even after dispose: the store outlives the component, so
        // skipping it would leave the unpersisted value as the default the
        // next visit displays (settingsStore.update only rolls back the
        // appearance keys).
        // Only roll back when this is the last save in flight: a newer edit
        // that has not patched the store yet still owns the displayed value,
        // and its own failure restores the same baseline.
        if (
          this.hiddenCategorySaves === 1 &&
          _.isEqual(this.settingsStore.activityHiddenCategories, value)
        ) {
          // The rejection may come from the reload after the POST landed (a
          // refresh or reset aborts the shared client), so the server may hold
          // this value after all. Mark settings stale so the next load shows
          // what the server stores, as moveHost does.
          this.settingsStore.$patch({
            activityHiddenCategories: this.hiddenCategoriesConfirmed,
            _loaded: false,
          });
        }
        if (!this.priorityDisposed) console.error('Failed to save hidden categories', error);
      } finally {
        this.hiddenCategorySaves--;
        await this.flushDeferredRefresh();
      }
    },

    // Replays the abort and refresh that a save deferred. A no-op while any
    // save is still pending: the last save to settle runs it.
    flushDeferredRefresh: async function () {
      if (
        this.priorityDisposed ||
        this.prioritySaving ||
        this.viewSavePending ||
        this.hiddenCategorySaves > 0
      )
        return;
      if (this.deferredHostAbort) {
        this.deferredHostAbort = false;
        if (this.periodLength === 'all') {
          getClient().abort();
          // The abort also cancels the new host's earliest-date lookup if it
          // was still running; without a date All time would never load.
          if (this.earliestDate === null) this.loadEarliestDate();
        }
      }
      const refreshPending = this.priorityRefreshPending;
      const force = this.priorityRefreshForce;
      this.priorityRefreshPending = false;
      this.priorityRefreshForce = false;
      if (refreshPending) await this.refresh(force);
    },

    toggleHost(host: string) {
      const next = toggleHostInSelection(this.hostSelection, host, this.selectableHosts);
      const param = formatHostParam(next);
      if (param !== this.hostParam) {
        this.$router.push(this.routeForHost(param));
      }
    },

    load_demo: async function () {
      await this.activityStore.load_demo();
    },

    checkFormValidity() {
      // All checks must be false for check to pass
      const checks: [string, boolean][] = [
        [
          this.$t('activity.errIdNotUnique').toString(),
          this.viewsStore.isViewIdTaken(this.new_view.id),
        ],
        [this.$t('activity.errMissingId').toString(), this.new_view.id === ''],
        // The view route treats "default" as an alias for the first view
        [this.$t('activity.errIdReserved').toString(), this.new_view.id === 'default'],
        [this.$t('activity.errMissingName').toString(), this.new_view.name === ''],
      ];
      const errors = checks.filter(([, v]) => v).map(([k]) => k);
      const valid = errors.length == 0;
      if (!valid) {
        alert(this.$t('activity.invalidForm', { errors: errors.join(', ') }));
      }
      return valid;
    },

    handleOk(event) {
      // Prevent modal from closing
      event.preventDefault();
      // Trigger submit handler
      this.handleSubmit();
    },

    async handleSubmit() {
      // Check before adding: a pending save will reload its earlier snapshot.
      if (this.viewSavePending || !this.checkFormValidity()) return;

      const viewsStore = useViewsStore();
      const id = this.new_view.id;
      this.newViewSaving = true;
      this.newViewError = '';
      try {
        // Persist on top of the stored layout so unsaved edits stay drafts.
        await viewsStore.saveNewView({ id, name: this.new_view.name, elements: [] });
      } catch (error) {
        this.newViewError = error instanceof Error ? error.message : String(error);
        return;
      } finally {
        this.newViewSaving = false;
      }
      // Navigation can unmount the form while persistence is pending.
      this.$refs.new_view?.hide();
    },

    resetModal() {
      this.newViewError = '';
      this.new_view = {
        id: '',
        name: '',
      };
    },
  },
};
</script>
