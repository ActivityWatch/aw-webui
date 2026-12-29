import { shallowMount } from '@vue/test-utils';
import { createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from '~/plugins/bootstrap';
import { createTestingPinia } from '@pinia/testing';
import Theme from '~/views/settings/Theme.vue';
import LanguageSettings from '~/views/settings/LanguageSettings.vue';
import DaystartSettings from '~/views/settings/DaystartSettings.vue';
import ActivePatternSettings from '~/views/settings/ActivePatternSettings.vue';
import ReleaseNotificationSettings from '~/views/settings/ReleaseNotificationSettings.vue';
import ColorSettings from '~/views/settings/ColorSettings.vue';
import DeveloperSettings from '~/views/settings/DeveloperSettings.vue';
import UncategorizedHintSettings from '~/views/settings/UncategorizedHintSettings.vue';
import TimelineDurationSettings from '~/views/settings/TimelineDurationSettings.vue';
import LandingPageSettings from '~/views/settings/LandingPageSettings.vue';
import { useSettingsStore } from '~/stores/settings';

// ActivityWatch/aw-webui#1415: these auto-save controls called update() without
// handling a rejection, so a failed save looked saved until reload.
const cases: [string, any, (vm: any) => void][] = [
  ['Theme', Theme, vm => (vm.theme = 'dark')],
  ['LanguageSettings', LanguageSettings, vm => (vm.locale = 'en')],
  ['DaystartSettings start of day', DaystartSettings, vm => (vm.startOfDay = '05:00')],
  ['DaystartSettings start of week', DaystartSettings, vm => (vm.startOfWeek = 'Sunday')],
  ['ActivePatternSettings', ActivePatternSettings, vm => (vm.always_active_pattern = 'Zoom')],
  ['ReleaseNotificationSettings', ReleaseNotificationSettings, vm => (vm.isEnabled = false)],
  ['ColorSettings', ColorSettings, vm => (vm.useColorFallback = true)],
  ['DeveloperSettings devmode', DeveloperSettings, vm => (vm.devmode = true)],
  ['DeveloperSettings request timeout', DeveloperSettings, vm => (vm.requestTimeout = 60)],
  [
    'DeveloperSettings hide unsupported',
    DeveloperSettings,
    vm => (vm.hideUnsupportedVisualizations = false),
  ],
  ['UncategorizedHintSettings enabled', UncategorizedHintSettings, vm => (vm.isEnabled = false)],
  [
    'UncategorizedHintSettings minimum time',
    UncategorizedHintSettings,
    vm => (vm.minTotalMinutes = 5),
  ],
  [
    'UncategorizedHintSettings minimum share',
    UncategorizedHintSettings,
    vm => (vm.minRatioPct = 5),
  ],
  [
    'TimelineDurationSettings group granularity',
    TimelineDurationSettings,
    vm => (vm.timelineGroupGranularity = 5),
  ],
  [
    'TimelineDurationSettings duration',
    TimelineDurationSettings,
    vm => (vm.durationDefault = 3600),
  ],
  [
    'TimelineDurationSettings time format',
    TimelineDurationSettings,
    vm => (vm.timelineTimeFormat = '12h'),
  ],
  ['LandingPageSettings', LandingPageSettings, vm => (vm.landingpage = '/timeline')],
];

describe.each(cases)('%s save error', (_name, component, change) => {
  function mountWidget() {
    const pinia = createTestingPinia({ createSpy: jest.fn });
    const settings: any = useSettingsStore();
    settings.$patch({ _loaded: true, theme: 'auto', locale: 'en', startOfDay: '04:00' });
    const wrapper: any = shallowMount(component, {
      global: {
        plugins: [createBootstrap(), bootstrapComponents, pinia],
        mocks: { $t: (key: string, args?: any) => (args ? `${key} ${args.error}` : key) },
      },
    });
    return { wrapper, settings };
  }

  async function flush(wrapper: any) {
    await new Promise(resolve => setTimeout(resolve, 0));
    await wrapper.vm.$nextTick();
  }

  test('a rejected update shows an inline error', async () => {
    const { wrapper, settings } = mountWidget();
    settings.update.mockRejectedValueOnce(new Error('offline'));

    change(wrapper.vm);
    await flush(wrapper);

    const errorAlert = wrapper.find('[role="alert"]');
    expect(errorAlert.exists()).toBe(true);
    expect(errorAlert.text()).toContain('offline');
    wrapper.unmount();
  });

  test('a later successful update clears the error', async () => {
    const { wrapper, settings } = mountWidget();
    settings.update.mockRejectedValueOnce(new Error('offline'));
    change(wrapper.vm);
    await flush(wrapper);

    settings.update.mockResolvedValueOnce(undefined);
    change(wrapper.vm);
    await flush(wrapper);

    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test('a stale rejection does not override a newer successful save', async () => {
    const { wrapper, settings } = mountWidget();
    let rejectFirst: (error: Error) => void;
    settings.update.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectFirst = reject;
      })
    );
    change(wrapper.vm);
    settings.update.mockResolvedValueOnce(undefined);
    change(wrapper.vm);
    await flush(wrapper);

    rejectFirst(new Error('late failure'));
    await flush(wrapper);

    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// Greptile on #1443: start of day and start of week save independently, so a
// newer save of one must not swallow the failure of the other.
describe('DaystartSettings independent controls', () => {
  test('a failed start-of-day save still shows after a later start-of-week save succeeds', async () => {
    const pinia = createTestingPinia({ createSpy: jest.fn });
    const settings: any = useSettingsStore();
    settings.$patch({ _loaded: true, startOfDay: '04:00' });
    const wrapper: any = shallowMount(DaystartSettings, {
      global: {
        plugins: [createBootstrap(), bootstrapComponents, pinia],
        mocks: { $t: (key: string, args?: any) => (args ? `${key} ${args.error}` : key) },
      },
    });
    let rejectDay: (error: Error) => void;
    settings.update.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectDay = reject;
      })
    );
    wrapper.vm.startOfDay = '05:00';
    settings.update.mockResolvedValueOnce(undefined);
    wrapper.vm.startOfWeek = 'Sunday';
    await new Promise(resolve => setTimeout(resolve, 0));

    rejectDay(new Error('day failed'));
    await new Promise(resolve => setTimeout(resolve, 0));
    await wrapper.vm.$nextTick();

    const errorAlert = wrapper.find('[role="alert"]');
    expect(errorAlert.exists()).toBe(true);
    expect(errorAlert.text()).toContain('day failed');
    wrapper.unmount();
  });
});
