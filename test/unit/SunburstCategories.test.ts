import { mount } from '@vue/test-utils';
import { i18n } from '~/i18n';
import { createPinia, setActivePinia } from 'pinia';
import SunburstCategoriesComponent from '~/visualizations/SunburstCategories.vue';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { DARK_THEME_HREF } from '~/util/theme';

// Tests call Options API members directly, which the Vue constructor type doesn't expose.
const SunburstCategories: any = SunburstCategoriesComponent;

describe('SunburstCategories', () => {
  beforeEach(() => {
    setActivePinia(createPinia());

    useSettingsStore().theme = 'light';
    useCategoryStore().load([
      {
        name: ['Work'],
        rule: { type: 'none' },
        data: { color: '#336699' },
      },
      {
        name: ['Work', 'Code'],
        rule: { type: 'none' },
        data: { color: '#669933' },
      },
      {
        name: ['Code'],
        rule: { type: 'none' },
        data: { color: '#669933' },
      },
    ]);
  });

  test('renders the sunburst graph', async () => {
    const wrapper = mount(SunburstCategories, {
      attachTo: document.body,
      props: {
        data: {
          name: 'All',
          children: [
            {
              name: 'Work',
              children: [{ name: 'Code', size: 3600 }],
            },
          ],
        },
      },
    });

    await wrapper.vm.$nextTick();

    expect(wrapper.find('svg').exists()).toBe(true);
    expect(wrapper.findAll('path').length).toBeGreaterThan(0);

    wrapper.unmount();
  });

  describe('root ("All") color', () => {
    const rootColor = theme => {
      useSettingsStore().theme = theme;
      return SunburstCategories.methods.colorfunc('All');
    };
    // Mimic how App.vue/Theme.vue apply the dark theme: by adding/removing
    // the dark stylesheet <link> in the document head. Shares DARK_THEME_HREF
    // with production so this tracks the real stylesheet path, not a copy.
    const setDarkApplied = dark => {
      document.querySelector(`head link[href="${DARK_THEME_HREF}"]`)?.remove();
      if (dark) {
        const link = document.createElement('link');
        link.href = DARK_THEME_HREF;
        link.rel = 'stylesheet';
        document.head.appendChild(link);
      }
    };
    afterEach(() => setDarkApplied(false));

    test('is light in light theme and dark in dark theme', () => {
      expect(rootColor('light')).toBe('#fff');
      expect(rootColor('dark')).toBe('#333');
    });

    test("follows the theme applied to the page when theme is 'auto'", () => {
      setDarkApplied(false);
      expect(rootColor('auto')).toBe('#fff');
      setDarkApplied(true);
      expect(rootColor('auto')).toBe('#333');
    });
  });

  test('truncates labels that would overflow their ring', async () => {
    const longName = 'ActivityWatch Development';
    const wrapper = mount(SunburstCategories, {
      props: {
        data: {
          name: 'All',
          children: [{ name: 'Work', children: [{ name: longName, size: 3600 }] }],
        },
      },
    });
    await wrapper.vm.$nextTick();

    const labels = wrapper.findAll('text.sunburst-label').map(w => w.text());
    const truncated = labels.find(l => l.endsWith('…'));
    expect(truncated).toBeDefined();
    expect(longName.startsWith(truncated.slice(0, -1))).toBe(true);
    wrapper.unmount();
  });

  test('renders nothing while the data is loading', () => {
    const wrapper = mount(SunburstCategories, { props: { data: null } });
    expect(wrapper.findAll('path')).toHaveLength(0);
    wrapper.unmount();
  });

  test('keeps the hovered arc highlighted', async () => {
    const wrapper = mount(SunburstCategories, {
      props: {
        data: {
          name: 'All',
          children: [
            { name: 'Work', children: [{ name: 'Code', size: 3600 }] },
            { name: 'Code', size: 1800 },
          ],
        },
      },
    });
    const arcs = wrapper.findAll('path');
    const hovered = arcs[arcs.length - 1];
    await hovered.trigger('mouseover');

    expect(hovered.attributes('fill-opacity')).toBe('1');
    // Arcs outside the hovered one's ancestry are dimmed
    expect(arcs.some(a => a.attributes('fill-opacity') !== '1')).toBe(true);
    wrapper.unmount();
  });

  describe('label colour', () => {
    const DARK = '#333';
    const WHITE = '#fff';

    beforeEach(() => {
      // Missing in jsdom; the chart measures the labels on its left half.
      (SVGElement.prototype as any).getComputedTextLength = () => 0;
      useCategoryStore().load([
        { name: ['Night'], rule: { type: 'none' }, data: { color: '#112233' } },
        { name: ['Night', 'Owl'], rule: { type: 'none' } },
        { name: ['Sun'], rule: { type: 'none' }, data: { color: '#FFEE66' } },
      ]);
    });
    afterEach(() => {
      delete (SVGElement.prototype as any).getComputedTextLength;
    });

    // Per label: its colour on the slice, and past the rim if that differs.
    const colors = wrapper =>
      Object.fromEntries(
        wrapper.findAll('text.node-info').map(w => {
          const el = w.element as any;
          const id = /url\(["']?#(.*?)["']?\)/.exec(el.style.fill)?.[1];
          const stops = id
            ? Array.from(document.getElementById(id).children).map(
                stop => `${stop.getAttribute('offset')} ${stop.getAttribute('stop-color')}`
              )
            : el.style.fill;
          return [el.__data__.data.name, stops];
        })
      );
    const night = (...children) => ({
      name: 'Night',
      ...(children[0] ? { children } : { size: 9 }),
    });
    const mountChart = async children => {
      const wrapper = mount(SunburstCategories, {
        attachTo: document.body,
        props: { data: { name: 'All', children } },
      });
      await wrapper.vm.$nextTick();
      return wrapper;
    };
    const split = (slice, page) => [`0 ${page}`, `0 ${slice}`, `1 ${slice}`, `1 ${page}`];

    test.each([
      ['light', { Night: split(WHITE, DARK), Sun: DARK }],
      ['dark', { Night: WHITE, Sun: split(DARK, WHITE) }],
    ])('suits the slice, and the page past the rim, in the %s theme', async (theme, expected) => {
      useSettingsStore().theme = theme as any;
      const wrapper = await mountChart([night(), { name: 'Sun', size: 9 }]);
      expect(colors(wrapper)).toMatchObject(expected);
      wrapper.unmount();
    });

    test.each(['light', 'dark'])('splits at both slice rims after resizing in %s', async theme => {
      useSettingsStore().theme = theme as any;
      // Both halves need a split, in opposite text directions.
      const color = theme === 'light' ? '#112233' : '#FFEE66';
      useCategoryStore().load(
        ['Night', 'Sun'].map(name => ({
          name: [name],
          rule: { type: 'none' },
          data: { color },
        }))
      );
      (SVGElement.prototype as any).getComputedTextLength = () => 80;
      const wrapper = await mountChart([night(), { name: 'Sun', size: 9 }]);
      const chart = wrapper.vm.$refs.sunburst as any;
      try {
        for (const size of [600, 300]) {
          // Supply jsdom's missing layout, then use the library's real resize/draw.
          Object.defineProperty(chart.viewport, 'clientWidth', { configurable: true, value: size });
          Object.defineProperty(chart.viewport, 'clientHeight', {
            configurable: true,
            value: size,
          });
          chart.resize();
          await wrapper.vm.$nextTick();
          expect(chart.radius).toBe(size / 2);
          const labels = wrapper
            .findAll('text.node-info')
            .filter(w => !(w.element as any).__data__.children);
          expect(labels).toHaveLength(2);
          expect(labels.map(w => w.attributes('text-anchor')).sort()).toEqual(['end', 'start']);
          for (const label of labels) {
            // Its transform starts the label at the inner rim. In user space,
            // each hard colour stop must therefore land at +/- (outer - inner).
            const inner = Number(
              /translate\(([^,]+),0\)/.exec(label.element.getAttribute('transform'))[1]
            );
            expect(inner).toBeGreaterThan(0);
            expect(inner).toBeLessThan(size / 2);
            const id = /url\(["']?#(.*?)["']?\)/.exec((label.element as SVGElement).style.fill)[1];
            const gradient = document.getElementById(id);
            expect(gradient.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
            expect(inner + Number(gradient.getAttribute('x2'))).toBeCloseTo(size / 2);
            expect(inner - Number(gradient.getAttribute('x1'))).toBeCloseTo(size / 2);
          }
          expect(colors(wrapper)).toMatchObject({
            Night: theme === 'light' ? split(WHITE, DARK) : split(DARK, WHITE),
            Sun: theme === 'light' ? split(WHITE, DARK) : split(DARK, WHITE),
          });
        }
      } finally {
        wrapper.unmount();
      }
    });

    test('follows new data', async () => {
      const wrapper = await mountChart([{ name: 'Sun', size: 9 }]);
      const owl = { name: 'Owl', parent: ['Night'], size: 9 };
      await wrapper.setProps({ data: { name: 'All', children: [night(owl)] } });
      await wrapper.vm.$nextTick();
      // Night's label ends inside its ring, so it needs one colour only.
      expect(colors(wrapper)).toMatchObject({ Night: WHITE, Owl: split(WHITE, DARK) });
      wrapper.unmount();
    });
  });

  describe('translated default category names', () => {
    beforeEach(() => {
      i18n.global.locale.value = 'de';
    });
    afterEach(() => {
      i18n.global.locale.value = 'en';
    });

    test('arc labels show the translated name', async () => {
      const wrapper = mount(SunburstCategories, {
        attachTo: document.body,
        props: {
          data: { name: 'All', children: [{ name: 'Games', size: 3600 }] },
        },
      });
      await wrapper.vm.$nextTick();

      // The leaf may be truncated in jsdom, but what remains is German text.
      const labels = wrapper.findAll('text.node-info').map(w => w.text());
      const label = labels.find(l => l.length > 0);
      expect(label).toBeDefined();
      expect(label.startsWith('Spi')).toBe(true);
      expect('Spiele'.startsWith(label.replace(/…$/, ''))).toBe(true);

      wrapper.unmount();
    });

    test('hover info shows the translated parent path and name', async () => {
      const wrapper = mount(SunburstCategories, {
        attachTo: document.body,
        props: {
          data: {
            name: 'All',
            children: [
              {
                name: 'Work',
                children: [{ name: 'Programming', parent: ['Work'], size: 3600 }],
              },
            ],
          },
        },
      });
      await wrapper.vm.$nextTick();

      // Hover through the library's own handler with the d3 node it would pass.
      const leaf = wrapper
        .findAll('path')
        .map(w => (w.element as any).__data__)
        .find(d => d?.data?.name === 'Programming');
      expect(leaf).toBeDefined();
      (wrapper.vm.$refs.sunburst as any).mouseOver({ node: leaf });
      await wrapper.vm.$nextTick();

      expect(wrapper.find('.parent').text()).toBe('Arbeit');
      expect(wrapper.find('.name').text()).toBe('Programmierung');

      wrapper.unmount();
    });

    test('colour lookup keeps the stored names', () => {
      const key = SunburstCategories.methods.categoryForColor({ parent: ['Work'], name: 'Code' });
      expect(key).toBe('Work>Code');
      expect(SunburstCategories.methods.colorfunc(key)).toBe('#669933');
    });
  });
});
