import { mount } from '@vue/test-utils';
import DaySummaryStrip from '~/components/DaySummaryStrip.vue';
import { summarizeDay } from '~/util/daySummary';

import reference from './fixtures/daySummaryReference.json';

const day = (reference as any)['1'].events;

describe('DaySummaryStrip', () => {
  test('renders one rect per same-category segment', () => {
    const wrapper = mount(DaySummaryStrip, { propsData: { events: day } });
    const expected = summarizeDay(day).segments.length;

    expect(wrapper.findAll('rect')).toHaveLength(expected);
    wrapper.destroy();
  });

  test('numeric line carries the readings the strip must not show alone', () => {
    const wrapper = mount(DaySummaryStrip, { propsData: { events: day } });
    const summary = summarizeDay(day);
    const text = wrapper.text();

    expect(text).toContain('active');
    expect(text).toContain(`${summary.switches} switches`);
    expect(text).toContain(`${summary.switches_per_active_hour.toFixed(1)} switches / active hour`);
    expect(text).toContain(`${summary.short_block_pct}% of time in blocks under 5 min`);
    wrapper.destroy();
  });

  test('exposes an accessible label summarizing the day', () => {
    const wrapper = mount(DaySummaryStrip, { propsData: { events: day } });
    const svg = wrapper.find('svg');

    expect(svg.attributes('role')).toBe('img');
    expect(svg.attributes('aria-label')).toContain('Day summary');
    expect(svg.attributes('aria-label')).toContain(`${summarizeDay(day).switches} switches`);
    wrapper.destroy();
  });

  test('segment widths are proportional to the observed window', () => {
    const wrapper = mount(DaySummaryStrip, { propsData: { events: day } });
    const summary = summarizeDay(day);
    const span = summary.window.end_s - summary.window.start_s;
    const rects = wrapper.findAll('rect');

    summary.segments.forEach((segment, i) => {
      const expected = Math.max((segment.duration_s / span) * 100, 0.2);
      expect(parseFloat(rects.at(i).attributes('width'))).toBeCloseTo(expected, 3);
    });
    wrapper.destroy();
  });

  test('accepts category color overrides', () => {
    const wrapper = mount(DaySummaryStrip, {
      propsData: { events: day, colors: { Work: '#ff0000' } },
    });
    const summary = summarizeDay(day);
    const workIndex = summary.segments.findIndex(s => s.category === 'Work');

    expect(wrapper.findAll('rect').at(workIndex).attributes('fill')).toBe('#ff0000');
    wrapper.destroy();
  });
});
