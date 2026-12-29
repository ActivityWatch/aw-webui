import { shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import SelectableVisualization from '~/components/SelectableVisualization.vue';
import { useActivityStore } from '~/stores/activity';

beforeEach(() => setActivePinia(createPinia()));

describe('day-only clock mounting', () => {
  test.each([
    [[3600000, 'milliseconds'], false],
    [[86400000, 'milliseconds'], false],
    [[1, 'day'], true],
  ])('period %p mounts clock: %p', (periodLength, expected) => {
    const store = useActivityStore();
    store.$patch({
      query_options: { timeperiod: { start: '2026-10-20T13:00:00Z', length: periodLength } },
      buckets: { loaded: true, afk: ['afk'], window: ['window'] },
    } as any);
    const wrapper = shallowMount(SelectableVisualization, {
      props: { type: 'sunburst_clock', editable: false },
      global: { stubs: { 'aw-sunburst-clock': true, 'b-alert': true, icon: true } },
    });
    expect(wrapper.find('aw-sunburst-clock-stub').exists()).toBe(expected);
    wrapper.unmount();
  });
});

describe('sunburst height', () => {
  test.each([
    [null, '20em'],
    [1, 'min(36em, 85vw)'],
    [2, 'min(28em, 85vw)'],
    [3, '20em'],
  ])('chosen width %p draws it %s high', (width, expected) => {
    const wrapper: any = shallowMount(SelectableVisualization, {
      props: { type: 'category_sunburst', editable: false, width },
      global: { stubs: { 'b-alert': true, icon: true } },
    });
    expect(wrapper.vm.sunburstHeight).toBe(expected);
    wrapper.unmount();
  });
});

describe('unknown visualization type', () => {
  const mountUnknown = (type: string, editable: boolean) =>
    shallowMount(SelectableVisualization, {
      props: { id: 3, type, editable },
      global: {
        stubs: {
          'b-alert': { template: '<div class="alert"><slot /></div>' },
          'b-button': {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          'b-dropdown': true,
          'b-dropdown-header': true,
          'b-dropdown-item': true,
          icon: true,
        },
      },
    });

  test.each(['from_a_newer_version', 'constructor'])('%p shows a message', type => {
    const store = useActivityStore();
    store.$patch({ buckets: { loaded: true } } as any);
    const wrapper = mountUnknown(type, false);
    expect(wrapper.find('h5').text()).toBe(type);
    expect(wrapper.findAll('.alert')).toHaveLength(1);
    expect(wrapper.find('.alert').text()).toContain('does not know this visualization type');
    wrapper.unmount();
  });

  test('can be removed while editing', async () => {
    const wrapper = mountUnknown('from_a_newer_version', true);
    await wrapper.find('button').trigger('click');
    expect(wrapper.emitted().onRemove).toEqual([[3]]);
    wrapper.unmount();
  });
});
