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

    // A switch is a transition between apps; summarizeDay() counts app runs
    // (prototype convention), so the strip shows one fewer.
    const transitions = Math.max(0, summary.switches - 1);
    const spanHours = (summary.window.end_s - summary.window.start_s) / 3600;
    expect(text).toContain('active');
    expect(text).toContain(`${transitions} switches`);
    expect(text).toContain(`${(transitions / spanHours).toFixed(1)} switches / elapsed hour`);
    expect(text).not.toContain('blocks under 5 min');
    wrapper.destroy();
  });

  test('exposes an accessible label summarizing the day', () => {
    const wrapper = mount(DaySummaryStrip, { propsData: { events: day } });
    const svg = wrapper.find('svg');

    expect(svg.attributes('role')).toBe('img');
    expect(svg.attributes('aria-label')).toContain('Day summary');
    expect(svg.attributes('aria-label')).toContain(
      `${Math.max(0, summarizeDay(day).switches - 1)} switches`
    );
    wrapper.destroy();
  });

  test('title churn does not expose an unvalidated short-block metric', () => {
    const events = Array.from({ length: 120 }, (_, i) => ({
      start_s: i * 60,
      duration_s: 60,
      app: 'code',
      category: 'Work',
    }));
    const wrapper = mount(DaySummaryStrip, { propsData: { events } });
    expect(wrapper.text()).toContain('2h 00m active');
    expect(wrapper.text()).toContain('0 switches');
    expect(wrapper.text()).not.toContain('blocks under 5 min');
    expect(wrapper.find('svg').attributes('aria-label')).not.toContain('blocks under 5 min');
    wrapper.destroy();
  });

  test('labels a rate including inactive gaps as elapsed hours', () => {
    const wrapper = mount(DaySummaryStrip, {
      propsData: {
        events: [
          { start_s: 9 * 3600, duration_s: 3600, app: 'a', category: 'Work' },
          { start_s: 18 * 3600, duration_s: 3600, app: 'b', category: 'Work' },
        ],
      },
    });
    expect(wrapper.text()).toContain('2h 00m active');
    expect(wrapper.text()).toContain('0.1 switches / elapsed hour');
    expect(wrapper.text()).not.toContain('switches / active hour');
    wrapper.destroy();
  });

  test('segment widths are proportional to the observed window', () => {
    const wrapper = mount(DaySummaryStrip, { propsData: { events: day } });
    const summary = summarizeDay(day);
    const span = summary.window.end_s - summary.window.start_s;
    const rects = wrapper.findAll('rect');

    summary.segments.forEach((segment, i) => {
      const expected = Math.max((segment.duration_s / span) * 100, 0.2);
      expect(parseFloat(rects.at(i).attributes('width') as string)).toBeCloseTo(expected, 3);
    });
    wrapper.destroy();
  });

  test.each(['constructor', 'toString', '__proto__'])(
    'treats %s as a literal category color key',
    async category => {
      const events = [{ start_s: 0, duration_s: 60, app: 'code', category }];
      const wrapper = mount(DaySummaryStrip, { propsData: { events } });
      expect(wrapper.find('rect').attributes('fill')).toBe('#a0aec0');
      await wrapper.setProps({ colors: { [category]: '#ff0000' } });
      expect((wrapper.vm as any).colorFor(category)).toBe('#ff0000');
      wrapper.destroy();
    }
  );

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
