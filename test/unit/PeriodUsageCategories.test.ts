import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PeriodUsage from '~/visualizations/PeriodUsage.vue';
import periodusage from '~/visualizations/periodusage';
import { timeperiodToStr } from '~/util/timeperiod';

const period: any = { start: '2026-09-01T04:00:00', length: [1, 'day'] };
const categories = [
  { duration: 60, data: { $category: ['Work'], $color: '#008800' } },
  { duration: 20, data: { $category: ['Media'], $color: '#cc0000' } },
];
const usage: any = [{ period, events: [{ duration: 100, data: { status: 'not-afk' } }] }];

beforeEach(() => setActivePinia(createPinia()));

test('category stacks preserve the total bar height and keep missing coverage grey', () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const click = jest.fn();
  periodusage.update(svg, usage, click);
  const originalHeight = svg.querySelector('rect').getAttribute('height');
  periodusage.update(svg, usage, click, undefined, {
    [timeperiodToStr(period)]: categories,
  } as any);
  const segments = svg.querySelectorAll('.period-category');
  expect(segments).toHaveLength(2);
  expect(segments[0].getAttribute('fill')).toBe('#008800');
  expect(svg.querySelector('rect').getAttribute('height')).toBe(originalHeight);
  expect(segments[0].querySelector('title').textContent).toContain('Work');
  expect(parseFloat(segments[0].getAttribute('height'))).toBeCloseTo(51);
  expect(parseFloat(segments[1].getAttribute('height'))).toBeCloseTo(17);
  segments[0].dispatchEvent(new MouseEvent('click'));
  expect(click).toHaveBeenCalledWith(period);
});

test.each([80, 100, 200])(
  'every category tooltip retains device active time with %i seconds of coverage',
  duration => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const click = jest.fn();
    periodusage.update(svg, usage, click);
    const activeTimeTitle = svg.querySelector('rect title').textContent;
    periodusage.update(svg, usage, click, undefined, {
      [timeperiodToStr(period)]: [{ ...categories[0], duration }],
    } as any);
    const segment = svg.querySelector('.period-category');
    expect(segment.querySelector('title').textContent).toContain(activeTimeTitle);
    expect(segment.querySelector('title').textContent).toContain('Work');
    segment.dispatchEvent(new MouseEvent('mouseover'));
    expect(segment.getAttribute('opacity')).toBe('0.75');
    segment.dispatchEvent(new MouseEvent('mouseout'));
    expect(segment.getAttribute('opacity')).toBe('1');
    segment.dispatchEvent(new MouseEvent('click'));
    expect(click).toHaveBeenCalledWith(period);
  }
);

test('empty and overlong category totals never create nonfinite or overflowing stacks', () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  periodusage.update(svg, usage, jest.fn(), undefined, {
    [timeperiodToStr(period)]: [{ ...categories[0], duration: 200 }],
  } as any);
  expect(parseFloat(svg.querySelector('.period-category').getAttribute('height'))).toBe(85);
  expect(svg.querySelector('.period-category title').textContent).toContain('shares scaled');
  periodusage.update(svg, [{ period, events: [] }], jest.fn(), undefined, {
    [timeperiodToStr(period)]: categories,
  } as any);
  expect(svg.querySelectorAll('.period-category')).toHaveLength(0);
});

test('wrapper opts out by default and redraws when category colouring changes', async () => {
  const wrapper = mount(PeriodUsage, {
    propsData: {
      periodusage_arr: usage,
      category_history: { [timeperiodToStr(period)]: categories },
    },
  });
  try {
    expect(wrapper.findAll('.period-category')).toHaveLength(0);
    await wrapper.setProps({ show_categories: true });
    expect(wrapper.findAll('.period-category')).toHaveLength(2);
    await wrapper.setProps({ show_categories: false });
    expect(wrapper.findAll('.period-category')).toHaveLength(0);
  } finally {
    wrapper.destroy();
  }
});

test('coloured bars retain an unmistakable selected-period marker above the segments', () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  periodusage.update(svg, usage, jest.fn(), undefined, {
    [timeperiodToStr(period)]: categories,
  } as any);
  const marker = svg.querySelector('.period-selected');
  expect(marker).not.toBeNull();
  expect(marker.getAttribute('pointer-events')).toBe('none');
  for (const segment of svg.querySelectorAll('.period-category')) {
    expect(segment.compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  }
});
