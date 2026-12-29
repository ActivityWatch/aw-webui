<template lang="pug">
// Fixed height: avoids elements jumping when loading the Activity view, and the
// chart (maintainAspectRatio: false) sizes itself to this container.
div(v-if="datasets && datasets.length > 0")
  // Height set here to avoid elements jumping when loading Activity view
  div(:style="{ position: 'relative', height: height + 'px' }")
    bar(:data="chartData" :options="chartOptions")
div.small(v-else-if="datasets === null", style="font-size: 16pt; color: #aaa;")
  | {{ $t('visualizations.noData') }}
div.small(v-else, style="font-size: 16pt; color: #aaa;")
  .aw-loading {{ $t('common.loading') }}
</template>

<script lang="ts">
import _ from 'lodash';
import { ChartOptions } from 'chart.js';
import 'chart.js/auto';
import { Bar } from 'vue-chartjs';
import {
  format_date_short,
  format_weekday_short,
  get_hour_offset,
  get_short_month_labels,
} from '~/util/time';
import {
  EXACT_HOURLY_MAX_MS,
  MAX_DAILY_BUCKETS,
  exactBucketLabels,
  hourlyLabels,
  timeperiodsCalendarMonthsOfPeriod,
  timeperiodsHoursOfPeriod,
  timeperiodStartDate,
} from '~/util/timeperiod';
import { getAppLocale, i18n } from '~/i18n';
import { clampStackedHours } from '~/util/timelineClamp';

function hourToTick(hours: number): string {
  if (hours > 1) {
    return `${hours}h`;
  } else {
    if (hours == 1) {
      return '1h';
    } else if (hours == 0) {
      return '0';
    } else {
      return Math.round(hours * 60) + 'm';
    }
  }
}

export default {
  name: 'TimelineBarChart',
  components: { Bar },
  props: {
    datasets: {
      type: Array,
      default: () => [
        {
          label: i18n.global.t('ui.timeline.totalTime'),
          backgroundColor: '#6699ff',
          data: Array.from({ length: 40 }, () => Math.floor(Math.random() * 40)),
        },
      ],
    },
    timeperiod_start: {
      type: String,
      default: () => null,
    },
    timeperiod_length: {
      type: Array,
      default: () => [1, 'day'],
    },
    // The start of day the period was requested with; without it a DST-gap day
    // would get a bucket per wall-clock hour instead of per elapsed hour.
    timeperiod_offset: {
      type: String,
      default: undefined,
    },
    // Only hourly activity views (single-day or exact interval) should trim overlapping stacks.
    // Other callers (Trends, Report, multi-day Activity) reuse the default
    // `[1, 'day']` timeperiod but pass per-day values, which must not be clamped.
    clamp_hourly: {
      type: Boolean,
      default: false,
    },
    height: {
      type: Number,
      default: 330,
    },
  },
  computed: {
    labels() {
      const start = this.timeperiod_start;
      const [count, resolution] = this.timeperiod_length;
      // Use the same nominal date as calendar query advancement. A day start
      // in Nuuk's 23:00 gap resolves to the following date, not the first label.
      const calendarStart = () =>
        new Date(`${timeperiodStartDate(start, this.timeperiod_offset)}T12:00:00`);
      if (resolution === 'milliseconds') {
        // Exact interval: the same clipped buckets the category query uses
        return start ? exactBucketLabels({ start, length: [count, resolution] }) : [];
      }
      if (resolution.startsWith('day') && count == 1) {
        if (start) {
          return hourlyLabels({
            start,
            length: [count, resolution],
            offset: this.timeperiod_offset,
          });
        }
        // Reports aggregate by wall-clock hour without a selected calendar day.
        const hourOffset = get_hour_offset();
        return _.range(0, 24).map(h => `${(h + hourOffset) % 24}`);
      } else if (resolution.startsWith('day') && count > MAX_DAILY_BUCKETS) {
        // Long custom ranges are bucketed by calendar month (see timeperiodsForBarchart)
        const fmt = new Intl.DateTimeFormat(getAppLocale(), { month: 'short', year: 'numeric' });
        return timeperiodsCalendarMonthsOfPeriod({
          start,
          length: [count, resolution],
          offset: this.timeperiod_offset,
        }).map(p => fmt.format(new Date(p.start)));
      } else if (resolution.startsWith('day')) {
        return _.range(count).map(d => {
          const date = calendarStart();
          date.setDate(date.getDate() + d);
          return format_date_short(date, getAppLocale());
        });
      } else if (resolution === 'weeks') {
        // One bar per week (Trends), labelled with each week's start date
        return _.range(count).map(w => {
          const date = calendarStart();
          date.setDate(date.getDate() + 7 * w);
          return format_date_short(date, i18n.global.locale.value);
        });
      } else if (resolution.startsWith('week')) {
        // Look up days of the week from `start`
        return _.range(7).map(d => {
          const date = calendarStart();
          date.setDate(date.getDate() + d);
          return format_weekday_short(date);
        });
      } else if (resolution.startsWith('month')) {
        // How many days are in the month containing `start`?
        const date = new Date(start);
        const daysInMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
        return _.range(1, daysInMonth + 1).map(d =>
          format_date_short(new Date(date.getFullYear(), date.getMonth(), d, 12))
        );
      } else if (resolution == 'year') {
        return get_short_month_labels();
      } else {
        console.error(`Invalid resolution: ${resolution}`);
        return [];
      }
    },
    chartData() {
      let datasets = _.sortBy(this.datasets, d => d.label);
      const [count, resolution] = this.timeperiod_length;
      if (this.clamp_hourly) {
        if (
          (resolution.startsWith('day') && count === 1) ||
          (resolution === 'milliseconds' && count <= EXACT_HOURLY_MAX_MS)
        ) {
          const bucketHours = timeperiodsHoursOfPeriod({
            start: this.timeperiod_start,
            length: [count, resolution],
            offset: this.timeperiod_offset,
          }).map(period => period.length[0]);
          datasets = clampStackedHours(datasets, bucketHours);
        }
      }
      return {
        labels: this.labels,
        datasets,
        title: {
          display: true,
          text: i18n.global.t('timeline.title'),
        },
      };
    },
    chartOptions(): ChartOptions {
      const [count, resolution] = this.timeperiod_length;
      // Hourly buckets: a single day, or an exact interval of at most one day
      const singleDay =
        (resolution.startsWith('day') && count === 1) ||
        (resolution === 'milliseconds' && count <= EXACT_HOURLY_MAX_MS);
      return {
        responsive: true,
        // Fill the fixed-height container instead of keeping an aspect ratio
        maintainAspectRatio: false,
        plugins: {
          tooltip: {
            mode: 'point',
            intersect: false,
            callbacks: {
              label: function (context) {
                const value = context.parsed.y;
                let hours = Math.floor(value);
                let minutes = Math.round((value - hours) * 60);
                if (minutes == 60) {
                  minutes = 0;
                  hours += 1;
                }
                const minutes_str = minutes.toString().padStart(2, '0');
                const duration = `${hours}:${minutes_str}`;
                // Keep the category name: without it, every bar segment reads the same.
                const name = context.dataset.label;
                return name ? `${name}: ${duration}` : duration;
              },
            },
          },
          legend: {
            display: false,
          },
        },
        scales: {
          x: {
            stacked: true,
          },
          y: {
            stacked: true,
            min: 0,
            suggestedMax: singleDay ? 1 : undefined,
            ticks: {
              callback: hourToTick,
              stepSize: singleDay ? 0.25 : undefined,
            },
          },
        },
      };
    },
  },
};
</script>

<style></style>
