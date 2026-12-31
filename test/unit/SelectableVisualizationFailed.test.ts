import { shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import SelectableVisualization from '~/components/SelectableVisualization.vue';
import { useActivityStore } from '~/stores/activity';

const FAILED = '[data-testid="vis-load-failed"]';
const period = { start: '2026-12-27T00:00:00Z', length: [1, 'day'] };

function mountCard(type: string) {
  return shallowMount(SelectableVisualization, {
    propsData: { type, editable: false },
    stubs: {
      'b-alert': { template: '<div class="alert"><slot /></div>' },
      'aw-summary': true,
      'aw-categorytree': true,
      'aw-sunburst-categories': true,
      'aw-timeline-barchart': true,
      'aw-score': true,
      icon: true,
    },
  });
}

describe('a card whose query failed', () => {
  let store: ReturnType<typeof useActivityStore>;

  beforeEach(() => {
    setActivePinia(createPinia());
    store = useActivityStore();
    store.start_loading({ host: 'a', timeperiod: period, include_stopwatch: true } as any);
    store.buckets.loaded = true;
    for (const part of ['window', 'browser', 'editor', 'category', 'stopwatch'] as const) {
      store[part].available = true;
    }
  });

  test.each([
    ['top_apps', 'main', 'aw-summary-stub'],
    ['top_titles', 'main', 'aw-summary-stub'],
    ['top_domains', 'main', 'aw-summary-stub'],
    ['top_stopwatches', 'main', 'aw-summary-stub'],
    ['top_categories', 'main', 'aw-summary-stub'],
    ['category_tree', 'main', 'aw-categorytree-stub'],
    ['category_sunburst', 'main', 'aw-sunburst-categories-stub'],
    ['score', 'main', 'aw-score-stub'],
    ['top_editor_files', 'editor', 'aw-summary-stub'],
    ['timeline_barchart', 'category_history', 'aw-timeline-barchart-stub'],
  ])('%s says so once the %s query failed, and not before', async (type, section, content) => {
    const wrapper = mountCard(type);
    expect(wrapper.find(FAILED).exists()).toBe(false);
    expect(wrapper.find(content).exists()).toBe(true);

    store.failed_sections = [section as any];
    await wrapper.vm.$nextTick();
    expect(wrapper.find(FAILED).text()).toBe('The request failed.');
    expect(wrapper.find(content).exists()).toBe(false);

    // Refresh: loading again
    store.start_loading({ host: 'a', timeperiod: period } as any);
    await wrapper.vm.$nextTick();
    expect(wrapper.find(FAILED).exists()).toBe(false);
    wrapper.destroy();
  });

  test('another section failing leaves the card loading', () => {
    store.failed_sections = ['editor', 'active_history'];
    const wrapper = mountCard('top_apps');
    expect(wrapper.find(FAILED).exists()).toBe(false);
    wrapper.destroy();
  });

  test.each(['top_apps', 'top_editor_files', 'timeline_barchart', 'top_stopwatches'])(
    '%s says so when the buckets could not be loaded',
    type => {
      setActivePinia(createPinia());
      store = useActivityStore();
      store.start_loading({ host: 'a', timeperiod: period } as any);
      store.failed_sections = ['main', 'active_history', 'editor', 'category_history'];
      const wrapper = mountCard(type);
      expect(wrapper.find(FAILED).exists()).toBe(true);
      wrapper.destroy();
    }
  );

  test('a card without its watcher asks for the watcher instead', () => {
    store.browser.available = false;
    store.failed_sections = ['main'];
    const wrapper = mountCard('top_domains');
    expect(wrapper.find(FAILED).exists()).toBe(false);
    expect(wrapper.find('.alert').exists()).toBe(true);
    wrapper.destroy();
  });

  test.each([
    ['an Android or browser-only device', false, true],
    ['a load without stopwatches', true, false],
  ])('the stopwatch card does not blame %s', (_, desktop, include_stopwatch) => {
    store.window.available = desktop;
    store.query_options = { ...store.query_options, include_stopwatch };
    store.failed_sections = ['main'];
    const wrapper = mountCard('top_stopwatches');
    expect(wrapper.find(FAILED).exists()).toBe(false);
    wrapper.destroy();
  });

  test('data that did arrive is shown', () => {
    // Android: the browser query can fail after the app query answered.
    store.query_window_completed();
    store.failed_sections = ['main'];
    const apps = mountCard('top_apps');
    const domains = mountCard('top_domains');
    expect(apps.find(FAILED).exists()).toBe(false);
    expect(domains.find(FAILED).exists()).toBe(true);
    apps.destroy();
    domains.destroy();
  });
});
