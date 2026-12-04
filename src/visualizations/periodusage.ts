import * as d3 from 'd3';
import _ from 'lodash';
import moment from 'moment';

import { seconds_to_duration } from '../util/time.ts';
import { TimePeriod, timeperiodToStr } from '../util/timeperiod';
import { IEvent } from '../util/interfaces';

function create(svg_elem: SVGElement) {
  // Clear element
  svg_elem.innerHTML = '';
}

function set_status(svg_elem: SVGElement, msg: string) {
  // Select svg canvas
  svg_elem.innerHTML = '';
  const svg = d3.select(svg_elem);

  svg
    .append('text')
    .attr('x', '50%')
    .attr('y', '25pt')
    .text(msg)
    .attr('font-family', 'sans-serif')
    .attr('font-size', '20pt')
    .attr('text-anchor', 'middle')
    .attr('fill', '#AAA');
}

const diagramcolor = '#aaa';
const diagramcolor_selected = '#fc5';
const diagramcolor_focused = '#adf';

function update(
  svg_elem: SVGElement,
  usage_arr: { period: TimePeriod; events: IEvent[] }[],
  onPeriodClicked: (period: TimePeriod) => void,
  labels: { noData: string; today: string; normalized?: string } = {
    noData: 'No data',
    today: 'Today',
  },
  categoryHistory: Record<string, IEvent[]> = {}
) {
  const dateformat = 'YYYY-MM-DD';

  // No periods at all, sets status to "No data"
  if (!usage_arr || usage_arr.length <= 0) {
    set_status(svg_elem, labels.noData);
    return;
  }
  svg_elem.innerHTML = '';
  const svg = d3.select(svg_elem);

  function get_usage_time(day_events) {
    return _.sumBy(
      day_events.filter(e => e.data.status === 'not-afk'),
      'duration'
    );
  }

  const usage_times = usage_arr.map(({ events }) => get_usage_time(events));
  let longest_usage = Math.max.apply(null, usage_times);
  // Avoid division by zero
  if (longest_usage <= 0) {
    longest_usage = 0.00000000001;
  }

  const padding = 0.3 * (100 / usage_arr.length);
  const width = 100 / usage_arr.length - padding;
  const center_elem = Math.floor(usage_arr.length / 2);

  const now = moment();
  let todayLabelX: number | null = null;
  _.each(usage_arr, ({ period, events }, i: number) => {
    const usage_time = get_usage_time(events);
    const height = 85 * (usage_time / longest_usage);
    const [start, end] = timeperiodToStr(period)
      .split('/')
      .map(value => moment(value));
    const date = start.format(dateformat);
    const label =
      period.length[0] === 1 && period.length[1].startsWith('day')
        ? date
        : `${date} – ${end.clone().subtract(1, 'day').format(dateformat)}`;
    const categoryEvents = categoryHistory[timeperiodToStr(period)];
    const color = categoryEvents
      ? diagramcolor
      : i === center_elem
      ? diagramcolor_selected
      : diagramcolor;
    const offset = 50;

    const x = i * padding + i * width + 0.25 * width;

    if (now.isSameOrAfter(start) && now.isBefore(end)) {
      svg
        .append('line')
        .attr('x1', x + width / 2 + '%')
        .attr('y1', 0)
        .attr('x2', x + width / 2 + '%')
        .attr('y2', 200)
        .attr('style', 'stroke: #888; stroke-width: 2px;')
        .attr('stroke-dasharray', '4, 2');

      // Preserve the original placement to the right of today's bar.
      todayLabelX = x + 1.5 * width;
    }

    const rect = svg
      .append('rect')
      .attr('x', x + '%')
      .attr('y', 101 - height + '%') // Draw rect bottom-up
      .attr('rx', 3)
      .attr('ry', 3)
      .attr(
        'style',
        i === center_elem ? 'stroke: black; stroke-width: 1;' : 'stroke: #222; stroke-width: 1;'
      )
      .attr('width', width + '%')
      .attr('height', height + offset + '%')
      .attr('color', color)
      .attr('date', date)
      .style('fill', color)
      .on('mouseover', () => {
        rect.style('fill', diagramcolor_focused);
      })
      .on('mouseout', e => {
        rect.style('fill', (e.target as Element).getAttribute('color') ?? color);
      })
      .on('click', function () {
        onPeriodClicked(period);
      });
    // This is device active time (not-AFK, always-active and audible periods on desktop,
    // usage events on mobile), independent of category filters;
    // the "Time active" headline additionally intersects with window events and
    // applies the active filters (see #722), so bars can be slightly higher.
    const activeTimeTitle =
      label + '\n' + seconds_to_duration(usage_time) + '\n(device active time)';
    rect.append('title').text(activeTimeTitle);

    // Keep active-duration heights comparable. Missing category coverage stays
    // grey; overlapping or rounded category totals cannot exceed the bar.
    const positive = (categoryEvents || []).filter(
      e => Number.isFinite(e.duration) && e.duration > 0
    );
    const total = _.sumBy(positive, 'duration');
    const normalized = total > usage_time;
    const scale = usage_time > 0 ? height / Math.max(usage_time, total) : 0;
    let stacked = 0;
    for (const event of positive) {
      const segmentHeight = event.duration * scale;
      if (segmentHeight <= 0) continue;
      stacked += segmentHeight;
      const segment = svg
        .append('rect')
        .attr('class', 'period-category')
        .attr('x', x + '%')
        .attr('width', width + '%')
        .attr('y', 101 - stacked + '%')
        .attr('height', segmentHeight + '%')
        .attr('fill', event.data['$color'] || diagramcolor)
        .on('mouseover', () => segment.attr('opacity', 0.75))
        .on('mouseout', () => segment.attr('opacity', 1))
        .on('click', () => onPeriodClicked(period));
      segment
        .append('title')
        .text(
          activeTimeTitle +
            '\n' +
            (event.data['$category'] || ['Uncategorized']).join(' > ') +
            '\n' +
            seconds_to_duration(event.duration) +
            (normalized
              ? '\n' + (labels.normalized || 'Category shares scaled to fit device active time')
              : '')
        );
    }
  });

  // Category fills replace the amber selected fill, so retain a distinct,
  // non-interactive marker above every segment (including missing coverage).
  if (Object.keys(categoryHistory).length > 0) {
    const selectedX = center_elem * (padding + width) + 0.25 * width;
    svg
      .append('line')
      .attr('class', 'period-selected')
      .attr('x1', selectedX + '%')
      .attr('x2', selectedX + width + '%')
      .attr('y1', '96%')
      .attr('y2', '96%')
      .attr('stroke', diagramcolor_selected)
      .attr('stroke-width', 4)
      .attr('pointer-events', 'none');
  }

  // Drawn after every bar so no bar is painted over it.
  if (todayLabelX !== null) {
    svg
      .append('text')
      .attr('x', todayLabelX + '%')
      .attr('text-anchor', 'start')
      // It may overlap a neighbouring bar; let clicks and hovers reach the bar.
      .attr('pointer-events', 'none')
      .attr('y', '30')
      .text(labels.today);
  }
}

export default {
  create: create,
  update: update,
  set_status: set_status,
};
