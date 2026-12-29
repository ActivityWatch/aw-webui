import { shallowMount } from '@vue/test-utils';
import { createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from '~/plugins/bootstrap';
import { createPinia, setActivePinia } from 'pinia';
import TimelineComponent from '~/views/Timeline.vue';
import zhTW from '~/i18n/locales/zh-TW';

const Timeline: any = TimelineComponent;

beforeEach(() => {
  setActivePinia(createPinia());
});

test('Timeline filter labels do not render stray fullwidth or duplicate colons', () => {
  const wrapper = shallowMount(
    { ...Timeline, mounted: [], watch: {} },
    {
      global: {
        plugins: [createBootstrap(), bootstrapComponents],
        stubs: {
          'vis-timeline': true,
          'aw-devonly': true,
          'aw-calendar': true,
          icon: true,
          'input-timeinterval': true,
        },
      },
    }
  );
  try {
    const labels = wrapper.findAll('.timeline-filters-panel th label').map(w => w.text());
    expect(labels).toContain('Exclude inactive time:');
    expect(labels).toContain('Merge:');
    for (const label of labels) {
      expect(label).not.toContain('：');
      expect(label).not.toContain('::');
    }
  } finally {
    wrapper.unmount();
  }
});

test('Traditional Chinese ui.timeline.merge retains its colon', () => {
  expect(zhTW.ui.timeline.merge).toBe('合併：');
});
