import { createLocalVue, shallowMount } from '@vue/test-utils';
import BootstrapVue from 'bootstrap-vue';
import { createPinia, setActivePinia } from 'pinia';
import TimelineComponent from '~/views/Timeline.vue';
import zhTW from '~/i18n/locales/zh-TW';

const Timeline: any = TimelineComponent;

beforeEach(() => {
  setActivePinia(createPinia());
});

test('Timeline filter labels do not render stray fullwidth or duplicate colons', () => {
  const localVue = createLocalVue();
  localVue.use(BootstrapVue);
  const wrapper = shallowMount(
    { ...Timeline, mounted: [], watch: {} },
    {
      localVue,
      stubs: ['vis-timeline', 'aw-devonly', 'aw-calendar', 'icon', 'input-timeinterval'],
    }
  );
  try {
    const labels = wrapper.findAll('.timeline-filters-panel th label').wrappers.map(w => w.text());
    expect(labels).toContain('Exclude inactive time:');
    expect(labels).toContain('Merge:');
    for (const label of labels) {
      expect(label).not.toContain('：');
      expect(label).not.toContain('::');
    }
  } finally {
    wrapper.destroy();
  }
});

test('Traditional Chinese ui.timeline.merge retains its colon', () => {
  expect(zhTW.ui.timeline.merge).toBe('合併：');
});
