import { shallowMount } from '@vue/test-utils';
import { createTestingPinia } from '@pinia/testing';
import Home from '~/views/Home.vue';
import Buckets from '~/views/Buckets.vue';
import Timeline from '~/views/Timeline.vue';

import en from '~/i18n/locales/en';
import { useSettingsStore } from '~/stores/settings';
import { useBucketsStore } from '~/stores/buckets';

beforeEach(() => {
  createTestingPinia();
  (useSettingsStore().load as jest.Mock).mockResolvedValue(undefined);
  (useBucketsStore().ensureLoaded as jest.Mock).mockResolvedValue(undefined);
});

test.each([
  ['Home', Home, en.home.trackingIntro, 'watchers'],
  ['Buckets', Buckets, en.buckets.intro, 'buckets-and-events'],
  ['Timeline', Timeline, en.timeline.intro, 'watchers'],
])(
  '%s keeps explanations behind a focusable help icon',
  (_name, component, explanation, docsPage) => {
    const wrapper = shallowMount(component, {
      global: {
        renderStubDefaultSlot: true,
        mocks: { $isAndroid: false },
        stubs: {
          'b-alert': true,
          'b-button': true,
          'b-popover': true,
          'router-link': true,
          icon: true,
          'b-card': true,
          'b-card-group': true,
          'b-modal': true,
          'b-form-file': true,
          'b-button-group': true,
          'b-dropdown': true,
          'b-dropdown-header': true,
          'b-dropdown-item-button': true,
          'b-form-checkbox': true,
          'input-timeinterval': true,
          'aw-devonly': true,
          'aw-bucket-merge': true,
          'aw-bucket-validate': true,
        },
      },
    });
    const button = wrapper.find('h3 button');
    expect(button.exists()).toBe(true);
    expect(button.attributes('type')).toBe('button');
    expect(button.attributes('aria-label')).toBe('More information');
    expect(button.find('icon-stub').attributes('name')).toBe('question-circle');
    const help = wrapper.find('b-popover-stub');
    expect(help.attributes('target')).toBe(button.attributes('id'));
    // Opens on hover and focus unless told otherwise.
    expect(help.attributes()).not.toHaveProperty('manual');
    expect(help.attributes()).not.toHaveProperty('click');
    expect(help.text()).toContain(explanation);
    const docs = help.find('a');
    expect(docs.attributes('href')).toBe(
      `https://docs.activitywatch.net/en/latest/${docsPage}.html`
    );
    expect(docs.attributes('target')).toBe('_blank');
    expect(docs.attributes('rel')).toBe('noopener');
    expect(wrapper.findAll('p').filter(p => p.text().includes(explanation))).toHaveLength(0);
    wrapper.unmount();
  }
);

test('Data has a short title and keeps bucket terminology in contextual help', () => {
  const wrapper = shallowMount(Buckets, {
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        'b-popover': true,
        'b-alert': true,
        icon: true,
        'b-card': true,
        'b-card-group': true,
        'b-modal': true,
        'b-button': true,
        'b-form-file': true,
        'aw-devonly': true,
        'aw-bucket-merge': true,
        'aw-bucket-validate': true,
      },
    },
  });
  expect(wrapper.find('h3').text()).toBe('Data');
  expect(wrapper.find('b-popover-stub').text()).toContain(en.buckets.intro);
  wrapper.unmount();
  expect(en.buckets.title).toBe('Data');
  expect(en.nav.rawData).toBe('Data');
  expect(en.ui.bucketDetail.client).toBe('Client:');
  expect(en.ui.bucketDetail.hostname).toBe('Device:');
  expect(en.buckets.intro).toContain('bucket');
  expect(en.buckets.intro).toContain('events');
});

test('English controls explain inactivity and missing data without asserting the user is inactive', () => {
  expect(en.activity.excludeAfk).toBe('Exclude inactive time');
  // The Timeline filter row renders both side by side, so they must not repeat each other.
  expect(en.timeline.filterAfk).toBe('Filter window events');
  expect(en.activity.filterAfkTooltip).toContain('keyboard or mouse');
  expect(en.common.requiresAfk).toContain('idle-detection data');
  expect(en.visualizations.missingWatcher).toContain('missing data');
  expect(en.settings.activePattern.help1).toContain('inactive');
});
