const mockGet = jest.fn();
const mockPost = jest.fn();
const mockGetBuckets = jest.fn();
const mockGetEvents = jest.fn();
const mockCategoryStore = { classes_for_query: [[['Media'], {}]], load: jest.fn() };
jest.mock('~/stores/categories', () => ({ useCategoryStore: () => mockCategoryStore }));
const SUGGESTED_ROW = { label: '', category: 'Media', thresholdStr: '45', positive: false };
const mockGetSettings = jest.fn();

jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    req: { get: mockGet, post: mockPost },
    getBuckets: mockGetBuckets,
    getEvents: mockGetEvents,
    get_settings: mockGetSettings,
  }),
}));

import { createLocalVue, enableAutoDestroy, mount, shallowMount } from '@vue/test-utils';
import BootstrapVue from 'bootstrap-vue';
import { saveRenamedPaths } from '~/util/categoryRenames';
import AwNotifySettings from '~/views/settings/AwNotifySettings.vue';

// Desktop switches from aw-notify's NotificationConfig::default().
const NOTIFICATION_DEFAULTS = {
  hourly_checkins: false,
  new_day_greetings: true,
  server_monitoring: true,
  productivity_score: true,
  http_port: 0,
};

// Enabled settings mounts start a polling interval; release every wrapper,
// including when an assertion fails before a test's explicit destroy().
enableAutoDestroy(afterEach);

const flushPromises = () => new Promise(resolve => setTimeout(resolve, 0));

describe('AwNotifySettings', () => {
  beforeEach(() => {
    mockCategoryStore.load.mockClear();
    mockCategoryStore.classes_for_query = [[['Media'], {}]];
    mockGet.mockReset();
    mockPost.mockReset();
    mockPost.mockResolvedValue({});
    mockGetBuckets.mockReset();
    mockGetBuckets.mockResolvedValue({});
    mockGetEvents.mockReset();
    mockGetEvents.mockResolvedValue([]);
  });

  test('exposes built-in notification switches with the Rust defaults and saves edits', async () => {
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    const wrapper: any = mount(AwNotifySettings, {
      localVue,
      mocks: { $t: key => key },
    });
    await flushPromises();

    for (const key of [
      'hourly_checkins',
      'new_day_greetings',
      'server_monitoring',
      'productivity_score',
    ]) {
      const checkbox = wrapper.find(`[data-testid="${key}"]`);
      expect(checkbox.exists()).toBe(true);
      expect(checkbox.element.checked).toBe(NOTIFICATION_DEFAULTS[key]);
      // Flip away from the default so the edit, not the default, reaches the payload.
      await checkbox.setChecked(!NOTIFICATION_DEFAULTS[key]);
    }
    const port = wrapper.find('[data-testid="http_port"]');
    expect(port.element.value).toBe('0');
    await port.setValue('5667');
    await wrapper.vm.save();
    expect(mockPost).toHaveBeenLastCalledWith(
      '/0/settings/aw-notify',
      expect.objectContaining({
        hourly_checkins: true,
        new_day_greetings: false,
        server_monitoring: false,
        productivity_score: false,
        http_port: 5667,
      }),
      expect.anything()
    );
    wrapper.destroy();
  });

  test.each(['', '-1', '65536', '1.5', '12e2', 'abc'])(
    'rejects invalid HTTP port %s without posting',
    async port => {
      mockGet.mockResolvedValue({ data: { enabled: true, alerts: [], http_port: 5667 } });
      const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
      await flushPromises();
      wrapper.vm.httpPort = port;
      await wrapper.vm.save();
      expect(mockPost).not.toHaveBeenCalled();
      expect(wrapper.vm.error).toBe('settings.notifications.httpPortInvalid');
    }
  );

  test.each(['0', '1', '65535'])('saves valid HTTP port boundary %s', async port => {
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
    const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
    await flushPromises();
    wrapper.vm.httpPort = port;
    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1].http_port).toBe(Number(port));
  });

  test('an invalid hidden HTTP port does not prevent disabling notifications', async () => {
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [], http_port: 5667 } });
    const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
    await flushPromises();
    wrapper.vm.httpPort = 'invalid';
    wrapper.vm.enabled = false;
    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1]).toMatchObject({ enabled: false, http_port: 5667 });
  });

  test.each([false, true])(
    'disabling discards unsaved switch edits after failed save: %s',
    async failed => {
      mockGet.mockResolvedValue({ data: { enabled: true, alerts: [], hourly_checkins: true } });
      const localVue = createLocalVue();
      localVue.use(BootstrapVue);
      const wrapper: any = mount(AwNotifySettings, { localVue, mocks: { $t: key => key } });
      await flushPromises();
      await wrapper.find('[data-testid="hourly_checkins"]').setChecked(false);
      if (failed) {
        mockPost.mockRejectedValueOnce(new Error('offline'));
        await wrapper.vm.save();
      }
      wrapper.vm.enabled = false;
      await wrapper.vm.save();
      expect(mockPost.mock.calls[mockPost.mock.calls.length - 1][1]).toEqual({
        enabled: false,
        alerts: [],
        hourly_checkins: true,
      });
      wrapper.destroy();
    }
  );

  test('keeps a switch edit made during an in-flight save', async () => {
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [], hourly_checkins: true } });
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    const wrapper: any = mount(AwNotifySettings, { localVue, mocks: { $t: key => key } });
    await flushPromises();
    let complete!: (value: object) => void;
    mockPost.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          complete = resolve;
        })
    );
    const saving = wrapper.vm.save();
    await wrapper.find('[data-testid="hourly_checkins"]').setChecked(false);
    complete({});
    await saving;
    await flushPromises();
    expect(wrapper.find('[data-testid="hourly_checkins"]').element.checked).toBe(false);
    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1].hourly_checkins).toBe(true);
    expect(mockPost.mock.calls[1][1].hourly_checkins).toBe(false);
    wrapper.destroy();
  });

  test('loads saved switches and port instead of their defaults', async () => {
    mockGet.mockResolvedValue({
      data: {
        enabled: true,
        alerts: [],
        hourly_checkins: false,
        new_day_greetings: false,
        server_monitoring: false,
        productivity_score: false,
        http_port: 5667,
      },
    });
    const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
    await flushPromises();
    expect(wrapper.vm.httpPort).toBe('5667');
    expect(wrapper.vm.config.hourly_checkins).toBe(false);
    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1].http_port).toBe(5667);
  });

  // aw-server-rust returns 200 with a null body for a setting that was never saved.
  test.each([
    ['a null response', () => mockGet.mockResolvedValue({ data: null })],
    ['a 404 response', () => mockGet.mockRejectedValue({ response: { status: 404 } })],
  ])('falls back to default alerts on %s', async (_name, setup) => {
    setup();
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();

    expect(wrapper.vm.error).toBe('');
    expect(wrapper.vm.alerts).toEqual([SUGGESTED_ROW]);
  });

  test('shows an error for a malformed saved setting', async () => {
    mockGet.mockResolvedValue({ data: { alerts: 'bad' } });
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();

    expect(wrapper.vm.error).toBe('settings.notifications.loadFailed');
  });

  // The tray toggle stores only `enabled` when nothing was saved before
  // (ActivityWatch/activitywatch#1649).
  test('an enabled-only setting suggests one alert and says aw-notify uses its own config', async () => {
    mockGet.mockResolvedValue({ data: { enabled: true } });
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();

    expect(wrapper.vm.error).toBe('');
    expect(wrapper.vm.enabled).toBe(true);
    expect(wrapper.vm.alerts).toEqual([SUGGESTED_ROW]);
    expect(wrapper.vm.usesModuleConfig).toBe(true);
    expect(wrapper.text()).toContain('settings.notifications.moduleConfig');

    // Disabling must not store an empty list the user never saved: it would replace
    // the alerts in aw-notify's own config file.
    wrapper.vm.enabled = false;
    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1]).toEqual({ enabled: false });
  });

  test('saving an enabled-only setting stores what the form shows', async () => {
    mockGet.mockResolvedValue({ data: { enabled: true } });
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();

    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1]).toEqual({
      ...NOTIFICATION_DEFAULTS,
      enabled: true,
      alerts: [{ label: null, category: 'Media', thresholds_minutes: [45], positive: false }],
    });
    expect(wrapper.vm.usesModuleConfig).toBe(false);
  });

  test('a new opt-in stores its editable suggested reminder with one threshold', async () => {
    mockGet.mockResolvedValue({ data: null });
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();
    expect(wrapper.vm.alerts).toEqual([SUGGESTED_ROW]);
    expect(wrapper.vm.usesModuleConfig).toBe(false);

    wrapper.vm.enabled = true;
    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1]).toEqual({
      ...NOTIFICATION_DEFAULTS,
      enabled: true,
      alerts: [{ label: null, category: 'Media', thresholds_minutes: [45], positive: false }],
    });
  });

  test('warns when the suggested category is absent and lets the user remove it', async () => {
    mockCategoryStore.classes_for_query = [[['Work'], {}]];
    mockGet.mockResolvedValue({ data: null });
    const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
    await flushPromises();
    wrapper.vm.enabled = true;
    await wrapper.vm.$nextTick();
    expect(mockCategoryStore.load).toHaveBeenCalled();
    expect(wrapper.text()).toContain('settings.notifications.suggested');
    expect(wrapper.text()).toContain('settings.notifications.categoryMissing');
    wrapper.vm.alerts = [];
    wrapper.vm.enabled = true;
    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1].alerts).toEqual([]);
    mockCategoryStore.classes_for_query = [[['Media'], {}]];
  });

  test.each(['', '   ', ' All ', ' Media ', 'Media '])(
    'checks the saved category rather than raw input %p',
    async category => {
      mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
      const localVue = createLocalVue();
      localVue.use(BootstrapVue);
      const wrapper: any = mount(AwNotifySettings, {
        localVue,
        mocks: { $t: key => key },
      });
      await flushPromises();
      wrapper.vm.addAlert();
      await wrapper.vm.$nextTick();
      const input = wrapper.find('input[placeholder="settings.notifications.all"]');
      await input.setValue(category);
      expect(wrapper.text()).not.toContain('settings.notifications.categoryMissing');
      await wrapper.vm.save();
      expect(mockPost.mock.calls[0][1].alerts[0].category).toBe(category.trim() || 'All');
    }
  );

  test('an explicitly saved empty list is never refilled', async () => {
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
    const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
    await flushPromises();
    expect(wrapper.vm.alerts).toEqual([]);
    expect(wrapper.text()).not.toContain('settings.notifications.suggested');
    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1].alerts).toEqual([]);
  });

  test('saved alerts from the earlier defaults stay as they are', async () => {
    const alerts = [
      {
        label: '📺 Media',
        category: 'Media',
        thresholds_minutes: [30, 60, 120, 240],
        positive: false,
      },
      {
        label: '💼 Work',
        category: 'Work',
        thresholds_minutes: [15, 30, 60, 120, 240],
        positive: true,
      },
    ];
    mockGet.mockResolvedValue({ data: { enabled: true, alerts, hourly_checkins: true } });
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();

    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1]).toMatchObject({ alerts, hourly_checkins: true });
  });

  test('a stored setting without http_port still says aw-notify uses its own config', async () => {
    mockGet.mockResolvedValue({
      data: {
        enabled: true,
        alerts: [],
        hourly_checkins: false,
        new_day_greetings: true,
        server_monitoring: true,
        productivity_score: true,
      },
    });
    const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
    await flushPromises();
    expect(wrapper.vm.usesModuleConfig).toBe(true);
  });

  test('turning on a saved disabled setting warns before Save replaces the daemon config', async () => {
    mockGet.mockResolvedValue({ data: { enabled: false } });
    const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
    await flushPromises();
    expect(wrapper.vm.usesModuleConfig).toBe(false);
    wrapper.vm.enabled = true;
    expect(wrapper.vm.usesModuleConfig).toBe(true);
  });

  test('on Android the desktop options do not count as missing', async () => {
    const mocks = { $t: key => key, $isAndroid: true };
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
    const saved: any = shallowMount(AwNotifySettings, { mocks });
    await flushPromises();
    expect(saved.vm.usesModuleConfig).toBe(false);

    mockGet.mockResolvedValue({ data: { enabled: true } });
    const flagOnly: any = shallowMount(AwNotifySettings, { mocks });
    await flushPromises();
    expect(flagOnly.vm.usesModuleConfig).toBe(true);
  });

  test('save() while disabled stores no alerts when nothing was stored', async () => {
    mockGet.mockResolvedValue({ data: null });
    const wrapper: any = shallowMount(AwNotifySettings);
    await flushPromises();

    await wrapper.vm.save();
    expect(mockPost.mock.calls[0][1]).toEqual({ enabled: false });
  });

  test('reflects enabled: true from saved config', async () => {
    mockGet.mockResolvedValue({
      data: { enabled: true, alerts: [] },
    });
    const wrapper: any = shallowMount(AwNotifySettings);
    await flushPromises();

    expect(wrapper.vm.enabled).toBe(true);
  });

  test('defaults enabled to false when the key is absent', async () => {
    mockGet.mockResolvedValue({ data: { alerts: [] } });
    const wrapper: any = shallowMount(AwNotifySettings);
    await flushPromises();

    expect(wrapper.vm.enabled).toBe(false);
  });

  test('save() writes enabled: true and preserves existing alerts', async () => {
    const savedAlert = { label: null, category: 'All', thresholds_minutes: [60], positive: false };
    mockGet.mockResolvedValue({ data: { enabled: false, alerts: [savedAlert] } });
    const wrapper: any = shallowMount(AwNotifySettings);
    await flushPromises();

    wrapper.vm.enabled = true;
    await wrapper.vm.save();

    expect(wrapper.vm.error).toBe('');
    expect(mockPost).toHaveBeenCalledWith(
      expect.stringContaining('aw-notify'),
      expect.objectContaining({
        enabled: true,
        alerts: expect.arrayContaining([expect.objectContaining({ category: 'All' })]),
      }),
      expect.anything()
    );
  });

  test('save() with enabled: false succeeds even when a hidden alert edit is invalid', async () => {
    const savedAlert = { label: null, category: 'Work', thresholds_minutes: [120], positive: true };
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [savedAlert] } });
    const wrapper: any = shallowMount(AwNotifySettings);
    await flushPromises();

    // Simulate a pending invalid edit in the (now-hidden) alert row
    wrapper.vm.alerts[0].thresholdStr = 'not-a-number';
    wrapper.vm.enabled = false;
    await wrapper.vm.save();

    expect(wrapper.vm.error).toBe('');
    // The hidden invalid edit must be ignored: the payload carries the
    // last-saved snapshot, not the pending form state.
    expect(mockPost).toHaveBeenCalledWith(
      expect.stringContaining('aw-notify'),
      expect.objectContaining({ enabled: false, alerts: [savedAlert] }),
      expect.anything()
    );
  });

  test('save() with enabled: false discards even valid unsaved edits (reverts to last-saved state)', async () => {
    // Intentional contract: disabling sends the last-saved snapshot, so any
    // pending edit — valid or not — is dropped. Documented in save().
    const savedAlert = { label: null, category: 'Work', thresholds_minutes: [120], positive: true };
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [savedAlert] } });
    const wrapper: any = shallowMount(AwNotifySettings);
    await flushPromises();

    // A valid pending edit that was never saved
    wrapper.vm.alerts[0].thresholdStr = '30';
    wrapper.vm.enabled = false;
    await wrapper.vm.save();

    expect(wrapper.vm.error).toBe('');
    expect(mockPost).toHaveBeenCalledWith(
      expect.stringContaining('aw-notify'),
      expect.objectContaining({ enabled: false, alerts: [savedAlert] }),
      expect.anything()
    );
  });

  test('save() with enabled: false retains alerts added in the same session', async () => {
    // Regression: this.config was never updated after a successful save, so a
    // disable-save on the same page would send this.config.alerts (stale load),
    // not the newly-added alerts.
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
    const wrapper: any = shallowMount(AwNotifySettings);
    await flushPromises();

    // Add an alert and save (enabled=true) — this should update this.config.
    wrapper.vm.alerts.push({ label: 'Work', category: 'Work', thresholdStr: '60', positive: true });
    await wrapper.vm.save();
    mockPost.mockClear();

    // Now disable and save again — the newly-added alert must survive.
    wrapper.vm.enabled = false;
    await wrapper.vm.save();

    expect(wrapper.vm.error).toBe('');
    const [, body] = mockPost.mock.calls[0];
    expect(body.enabled).toBe(false);
    expect(body.alerts).toHaveLength(1);
    expect(body.alerts[0].category).toBe('Work');
  });

  test('save() preserves unknown config keys (e.g. http_port)', async () => {
    mockGet.mockResolvedValue({ data: { enabled: false, alerts: [], http_port: 5600 } });
    const wrapper: any = shallowMount(AwNotifySettings);
    await flushPromises();

    await wrapper.vm.save();

    expect(mockPost).toHaveBeenCalledWith(
      expect.stringContaining('aw-notify'),
      expect.objectContaining({ http_port: 5600 }),
      expect.anything()
    );
  });

  // A failed or unparseable load leaves the form on empty defaults; saving it
  // would overwrite the user's stored alerts (and unknown keys) with nothing.
  test.each([
    ['a server error', () => mockGet.mockRejectedValue(new Error('timeout'))],
    ['an unsupported format', () => mockGet.mockResolvedValue({ data: { alerts: 'bad' } })],
  ])('does not overwrite the saved setting after %s on load', async (_name, setup) => {
    setup();
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();

    wrapper.vm.enabled = true;
    wrapper.vm.addAlert();
    await wrapper.vm.save();

    expect(mockPost).not.toHaveBeenCalled();
    expect(wrapper.vm.error).not.toBe('');
  });

  // A failed load hides the form behind the error, so the Save button must be
  // unclickable and the banner needs a way back that is not a page refresh.
  test('disables Save and offers a Retry that reloads after a failed load', async () => {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    mockGet.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({
      data: { enabled: true, alerts: [] },
    });
    const wrapper: any = mount(AwNotifySettings, {
      localVue,
      mocks: { $t: (key: string) => key },
    });
    await flushPromises();

    expect(wrapper.vm.loadFailed).toBe(true);
    const saveButton = wrapper.find('button.btn-primary');
    expect(saveButton.attributes('disabled')).toBe('disabled');
    // No editor to type into: edits could not be saved and Retry would drop them.
    expect(wrapper.find('input[type="checkbox"]').exists()).toBe(false);

    const retry = wrapper.findAll('button').filter(b => b.text() === 'common.retry');
    expect(retry).toHaveLength(1);
    await retry.at(0).trigger('click');
    await flushPromises();

    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(wrapper.vm.loadFailed).toBe(false);
    expect(wrapper.vm.error).toBe('');
    expect(wrapper.vm.enabled).toBe(true);
    expect(wrapper.find('button.btn-primary').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('input[type="checkbox"]').exists()).toBe(true);
    // Retry, not a page reload, must start the 15 s liveness poll when the
    // recovered config is enabled. mounted() already ran and saw a failed load.
    expect(wrapper.vm.livenessTimer).not.toBeNull();
    wrapper.destroy();
  });

  test('shows aw-notify liveness from a fresh heartbeat bucket when enabled', async () => {
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
    mockGetBuckets.mockResolvedValue({ 'aw-notify_host': {}, 'aw-watcher-afk_host': {} });
    mockGetEvents.mockResolvedValue([{ timestamp: new Date().toISOString(), duration: 5 }]);
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();

    expect(mockGetEvents).toHaveBeenCalledTimes(1);
    expect(mockGetEvents).toHaveBeenCalledWith('aw-notify_host', { limit: 1 });
    expect(wrapper.vm.liveness).toBe('running');
    expect(wrapper.find('[data-test="aw-notify-liveness"]').text()).toBe(
      'settings.notifications.livenessRunning'
    );
  });

  test('enabling hides the reading from page load until a new one arrives', async () => {
    mockGet.mockResolvedValue({ data: { enabled: false, alerts: [] } });
    mockGetBuckets.mockResolvedValue({ 'aw-notify_host': {} });
    mockGetEvents.mockResolvedValue([{ timestamp: new Date().toISOString(), duration: 5 }]);
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();
    expect(wrapper.vm.liveness).toBe('running');

    // aw-notify has stopped since, and the server is slow to say so.
    let answer: (events: unknown[]) => void;
    mockGetEvents.mockReturnValue(new Promise(resolve => (answer = resolve)));
    wrapper.vm.enabled = true;
    await wrapper.vm.save();
    await flushPromises();
    expect(wrapper.find('[data-test="aw-notify-liveness"]').exists()).toBe(false);

    // Saving starts nothing, so an old heartbeat reads as stopped at once.
    answer([{ timestamp: new Date(Date.now() - 3_600_000).toISOString(), duration: 5 }]);
    await flushPromises();
    expect(wrapper.find('[data-test="aw-notify-liveness"]').text()).toBe(
      'settings.notifications.livenessStopped'
    );
  });

  describe('liveness polling', () => {
    beforeEach(() => {
      // Keep setTimeout real so flushPromises still works.
      jest.useFakeTimers({ doNotFake: ['setTimeout', 'nextTick', 'setImmediate'] });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    test('re-checks liveness periodically while enabled and stops on destroy', async () => {
      mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
      mockGetBuckets.mockResolvedValue({ 'aw-notify_host': {} });
      mockGetEvents.mockResolvedValue([]);
      const wrapper: any = shallowMount(AwNotifySettings, {
        mocks: { $t: key => key },
      });
      await flushPromises();
      expect(wrapper.vm.liveness).toBe('never');

      mockGetEvents.mockResolvedValue([{ timestamp: new Date().toISOString(), duration: 5 }]);
      jest.advanceTimersByTime(15_000);
      await flushPromises();
      expect(wrapper.vm.liveness).toBe('running');

      wrapper.destroy();
      const calls = mockGetBuckets.mock.calls.length;
      jest.advanceTimersByTime(60_000);
      await flushPromises();
      expect(mockGetBuckets.mock.calls.length).toBe(calls);
    });

    test('polls settings but not heartbeats while disabled, then reads both after saving', async () => {
      mockGet.mockResolvedValue({ data: { enabled: false, alerts: [] } });
      const wrapper: any = shallowMount(AwNotifySettings, {
        mocks: { $t: key => key },
      });
      await flushPromises();
      expect(wrapper.vm.livenessTimer).not.toBeNull();
      const settingsCalls = mockGet.mock.calls.length;
      const calls = mockGetBuckets.mock.calls.length;
      jest.advanceTimersByTime(60_000);
      await flushPromises();
      expect(mockGetBuckets.mock.calls.length).toBe(calls);
      expect(mockGet.mock.calls.length).toBeGreaterThan(settingsCalls);

      wrapper.vm.enabled = true;
      await wrapper.vm.save();
      await flushPromises();
      // Saving refreshes immediately, then keeps polling.
      expect(mockGetBuckets.mock.calls.length).toBe(calls + 1);
      expect(wrapper.vm.livenessTimer).not.toBeNull();
      // The server now answers with the value saved above.
      mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
      jest.advanceTimersByTime(15_000);
      await flushPromises();
      expect(mockGetBuckets.mock.calls.length).toBe(calls + 2);
      wrapper.destroy();
    });

    test.each([false, true])(
      'follows a tray toggle from enabled=%s without losing pending form edits',
      async enabled => {
        const savedAlert = {
          label: 'Work',
          category: 'Work',
          thresholds_minutes: [60],
          positive: true,
        };
        mockGet.mockResolvedValue({ data: { enabled, alerts: [savedAlert] } });
        mockGetBuckets.mockResolvedValue({ 'aw-notify_host': {} });
        mockGetEvents.mockResolvedValue([{ timestamp: new Date().toISOString(), duration: 5 }]);
        const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
        await flushPromises();
        wrapper.vm.alerts[0].thresholdStr = '45';
        wrapper.vm.notificationSwitches.hourly_checkins = false;
        wrapper.vm.httpPort = '5667';

        mockGet.mockResolvedValue({ data: { enabled: !enabled, alerts: [savedAlert] } });
        jest.advanceTimersByTime(15_000);
        await flushPromises();

        expect(wrapper.vm.config.enabled).toBe(!enabled);
        expect(wrapper.vm.enabled).toBe(!enabled);
        expect(wrapper.vm.alerts[0].thresholdStr).toBe('45');
        expect(wrapper.vm.notificationSwitches.hourly_checkins).toBe(false);
        expect(wrapper.vm.httpPort).toBe('5667');
        expect(wrapper.find('[data-test="aw-notify-liveness"]').exists()).toBe(!enabled);
        expect(mockPost).not.toHaveBeenCalled();
      }
    );

    test.each([
      ['a failed read', () => mockGet.mockRejectedValue(new Error('offline'))],
      ['invalid settings', () => mockGet.mockResolvedValue({ data: { enabled: 'yes' } })],
    ])('keeps form edits and saved enabled state after %s', async (_name, failRead) => {
      mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
      const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
      await flushPromises();
      wrapper.vm.httpPort = '5667';
      failRead();
      jest.advanceTimersByTime(15_000);
      await flushPromises();
      expect(wrapper.vm.enabled).toBe(true);
      expect(wrapper.vm.config.enabled).toBe(true);
      expect(wrapper.vm.httpPort).toBe('5667');
      expect(wrapper.vm.error).toBe('');
      expect(wrapper.vm.liveness).toBeNull();
    });

    test.each([
      ['an empty setting', () => mockGet.mockResolvedValue({ data: null })],
      ['a missing setting', () => mockGet.mockRejectedValue({ response: { status: 404 } })],
    ])('reconciles %s as disabled without resetting the editor', async (_name, unset) => {
      mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
      const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
      await flushPromises();
      wrapper.vm.httpPort = '5667';
      unset();
      jest.advanceTimersByTime(15_000);
      await flushPromises();
      expect(wrapper.vm.enabled).toBe(false);
      expect(wrapper.vm.config.enabled).toBe(false);
      expect(wrapper.vm.httpPort).toBe('5667');
      expect(wrapper.vm.error).toBe('');
    });

    test('a poll leaves an unsaved enabled toggle alone', async () => {
      mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
      const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
      await flushPromises();
      wrapper.vm.enabled = false;
      jest.advanceTimersByTime(15_000);
      await flushPromises();
      expect(wrapper.vm.enabled).toBe(false);
      expect(wrapper.vm.config.enabled).toBe(true);
    });

    test.each([false, true])(
      'keeps an unsaved toggle across a tray round trip from %s',
      async enabled => {
        mockGet.mockResolvedValue({ data: { enabled, alerts: [] } });
        const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
        await flushPromises();
        wrapper.vm.enabled = !enabled;
        for (const savedEnabled of [!enabled, enabled]) {
          mockGet.mockResolvedValue({ data: { enabled: savedEnabled, alerts: [] } });
          jest.advanceTimersByTime(15_000);
          await flushPromises();
          expect(wrapper.vm.config.enabled).toBe(savedEnabled);
          expect(wrapper.vm.enabled).toBe(!enabled);
        }
      }
    );

    test.each(['during', 'after'])(
      'an old settings response %s a save cannot undo the saved toggle',
      async timing => {
        mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
        const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
        await flushPromises();
        let answer!: (value: any) => void;
        mockGet.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
        jest.advanceTimersByTime(15_000);
        await flushPromises();
        let finishSave!: (value: any) => void;
        mockPost.mockReturnValueOnce(new Promise(resolve => (finishSave = resolve)));
        wrapper.vm.enabled = false;
        const saving = wrapper.vm.save();
        await flushPromises();
        if (timing === 'during') {
          answer({ data: { enabled: true, alerts: [] } });
          await flushPromises();
          expect(wrapper.vm.enabled).toBe(false);
        }
        finishSave({});
        await saving;
        if (timing === 'after') answer({ data: { enabled: true, alerts: [] } });
        await flushPromises();
        expect(mockGet).toHaveBeenCalledTimes(2);
        expect(wrapper.vm.enabled).toBe(false);
        expect(wrapper.vm.config.enabled).toBe(false);
      }
    );

    test('a slow poll still applies when the next tick fires before it finishes', async () => {
      mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
      mockGetBuckets.mockResolvedValue({ 'aw-notify_host': {} });
      const wrapper: any = shallowMount(AwNotifySettings, {
        mocks: { $t: key => key },
      });
      await flushPromises();

      let resolveSlow!: (value: any) => void;
      mockGetEvents.mockReturnValueOnce(
        new Promise(resolve => {
          resolveSlow = resolve;
        })
      );
      jest.advanceTimersByTime(15_000);
      await flushPromises();
      const callsDuringSlow = mockGetEvents.mock.calls.length;

      jest.advanceTimersByTime(15_000);
      await flushPromises();
      expect(mockGetEvents.mock.calls.length).toBe(callsDuringSlow);

      resolveSlow([{ timestamp: new Date().toISOString(), duration: 5 }]);
      await flushPromises();
      expect(wrapper.vm.liveness).toBe('running');
      wrapper.destroy();
    });

    test.each(['success', 'failure'])(
      'ignores an older polling %s after a save refresh',
      async outcome => {
        mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
        mockGetBuckets.mockResolvedValue({ 'aw-notify_host': {} });
        const wrapper: any = shallowMount(AwNotifySettings, {
          mocks: { $t: key => key },
        });
        await flushPromises();

        let resolveOld!: (value: any) => void;
        let rejectOld!: (reason: Error) => void;
        mockGetEvents.mockReturnValueOnce(
          new Promise((resolve, reject) => {
            resolveOld = resolve;
            rejectOld = reject;
          })
        );
        jest.advanceTimersByTime(15_000);
        await flushPromises();

        mockGetEvents.mockResolvedValue([{ timestamp: new Date().toISOString(), duration: 5 }]);
        await wrapper.vm.save();
        await flushPromises();
        expect(wrapper.vm.liveness).toBe('running');

        if (outcome === 'success') resolveOld([]);
        else rejectOld(new Error('Older request failed'));
        await flushPromises();
        expect(wrapper.vm.liveness).toBe('running');
        wrapper.destroy();
      }
    );

    test('does not start polling if destroyed before the settings load', async () => {
      let resolveGet!: (v: any) => void;
      mockGet.mockReturnValue(new Promise(r => (resolveGet = r)));
      const wrapper: any = shallowMount(AwNotifySettings, {
        mocks: { $t: key => key },
      });
      wrapper.destroy();
      resolveGet({ data: { enabled: true, alerts: [] } });
      await flushPromises();
      expect(wrapper.vm.livenessTimer).toBeNull();
    });
  });

  test('hides liveness while notifications are disabled', async () => {
    mockGet.mockResolvedValue({ data: { enabled: false, alerts: [] } });
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key },
    });
    await flushPromises();

    expect(wrapper.vm.liveness).toBe('never');
    expect(wrapper.find('[data-test="aw-notify-liveness"]').exists()).toBe(false);
  });

  test('on Android neither shows nor asks for liveness', async () => {
    mockGet.mockResolvedValue({ data: { enabled: true, alerts: [] } });
    const wrapper: any = shallowMount(AwNotifySettings, {
      mocks: { $t: key => key, $isAndroid: true },
    });
    await flushPromises();

    expect(mockGetBuckets).not.toHaveBeenCalled();
    expect(wrapper.vm.livenessTimer).toBeNull();
    expect(wrapper.find('[data-test="aw-notify-liveness"]').exists()).toBe(false);
  });

  describe('after a category was renamed in the section above', () => {
    const storedAlert = (category: string) => ({
      label: null,
      category,
      thresholds_minutes: [30],
      positive: false,
    });
    const rename = () => saveRenamedPaths([{ from: ['Work'], to: ['Job'] }]);
    const savedAlerts = () => mockPost.mock.calls[mockPost.mock.calls.length - 1][1].alerts;
    const openForm = async (enabled: boolean) => {
      const stored = { enabled, alerts: [storedAlert('Work > Code'), storedAlert('All')] };
      mockGet.mockResolvedValue({ data: stored });
      mockGetSettings.mockResolvedValue({ 'aw-notify': stored });
      const wrapper: any = shallowMount(AwNotifySettings, { mocks: { $t: key => key } });
      await flushPromises();
      return wrapper;
    };

    test('shows the new name, keeps unsaved edits, and saves both', async () => {
      const wrapper = await openForm(true);
      wrapper.vm.alerts[0].thresholdStr = '45';
      wrapper.vm.addAlert();
      wrapper.vm.alerts[2].category = 'Work';

      await rename();
      expect(wrapper.vm.alerts.map(row => row.category)).toEqual(['Job > Code', 'All', 'Job']);

      await wrapper.vm.save();
      expect(savedAlerts().map(a => a.category)).toEqual(['Job > Code', 'All', 'Job']);
      expect(savedAlerts()[0].thresholds_minutes).toEqual([45]);
    });

    test('a save with notifications off keeps the new name too', async () => {
      const wrapper = await openForm(false);
      await rename();
      await wrapper.vm.save();
      expect(savedAlerts()).toEqual([storedAlert('Job > Code'), storedAlert('All')]);
    });

    // A small server, so that the order of reads and writes decides what is stored.
    const serve = () => {
      const server = { stored: { enabled: true, alerts: [storedAlert('Work')] } as any };
      const later = <T>(answer: () => T) =>
        new Promise<T>(resolve => setTimeout(() => resolve(answer()), 5));
      mockGet.mockImplementation(() => later(() => ({ data: server.stored })));
      mockGetSettings.mockImplementation(() => later(() => ({ 'aw-notify': server.stored })));
      mockPost.mockImplementation((_url, data) => later(() => (server.stored = data)));
      return server;
    };

    test.each([
      ['save first', (w: any) => [w.vm.save(), rename()]],
      ['rename first', (w: any) => [rename(), w.vm.save()]],
      [
        'save while the rename is under way',
        (w: any) => [rename(), new Promise(r => setTimeout(r, 12)).then(() => w.vm.save())],
      ],
    ])('a rename and a save at the same time both last: %s', async (_name, start) => {
      const wrapper = await openForm(true);
      const server = serve();
      await wrapper.vm.load();
      wrapper.vm.alerts[0].thresholdStr = '45';

      await Promise.all(start(wrapper));

      const expected = [{ ...storedAlert('Job'), thresholds_minutes: [45] }];
      expect(server.stored.alerts).toEqual(expected);
      expect(wrapper.vm.config.alerts).toEqual(expected);
    });

    test('a save queued behind a rename captures edits at the click, with the new name', async () => {
      const wrapper = await openForm(true);
      let finishRename!: (value: any) => void;
      mockPost.mockImplementationOnce(() => new Promise(resolve => (finishRename = resolve)));
      const renaming = rename();
      await flushPromises();
      wrapper.vm.alerts[0].thresholdStr = '45';
      const saving = wrapper.vm.save();
      expect(wrapper.vm.saving).toBe(true);
      wrapper.vm.alerts[0].thresholdStr = '90';
      wrapper.vm.enabled = false;
      await flushPromises();
      finishRename({});
      await Promise.all([renaming, saving]);
      expect(savedAlerts()[0].category).toBe('Job > Code');
      expect(savedAlerts()[0].thresholds_minutes).toEqual([45]);
      expect(mockPost.mock.calls[1][1].enabled).toBe(true);
      expect(wrapper.vm.enabled).toBe(false);
      expect(wrapper.vm.alerts[0].thresholdStr).toBe('90');
    });

    test.each(['mount', 'retry'])(
      'cannot save while a %s load waits behind a rename',
      async mode => {
        let stored: any = {
          ...NOTIFICATION_DEFAULTS,
          enabled: true,
          alerts: [storedAlert('Work')],
          http_port: 5667,
          future_option: 'keep',
        };
        mockGet.mockImplementation(() => Promise.resolve({ data: stored }));
        mockGetSettings.mockImplementation(() => Promise.resolve({ 'aw-notify': stored }));
        const localVue = createLocalVue();
        localVue.use(BootstrapVue);
        let wrapper: any;
        if (mode === 'retry') {
          mockGet.mockRejectedValueOnce(new Error('offline'));
          wrapper = mount(AwNotifySettings, { localVue, mocks: { $t: key => key } });
          await flushPromises();
          expect(wrapper.vm.loadFailed).toBe(true);
        }

        let finishRename!: () => void;
        mockPost.mockImplementationOnce(
          (_url, data) =>
            new Promise(resolve => {
              finishRename = () => {
                stored = data;
                resolve({});
              };
            })
        );
        const renaming = rename();
        await flushPromises();
        expect(mockPost).toHaveBeenCalledTimes(1);
        if (mode === 'mount') {
          wrapper = mount(AwNotifySettings, { localVue, mocks: { $t: key => key } });
        } else {
          await wrapper
            .findAll('button')
            .filter(b => b.text() === 'common.retry')
            .at(0)
            .trigger('click');
        }
        try {
          // Both the button and method must reject a save before the queued GET starts.
          await wrapper.vm.$nextTick();
          expect(wrapper.find('button.btn-primary').attributes('disabled')).toBe('disabled');
          expect(wrapper.find('.spinner-border').exists()).toBe(true);
          expect(wrapper.find('input[type="checkbox"]').exists()).toBe(false);
          await wrapper.vm.save();
          expect(mockPost).toHaveBeenCalledTimes(1);
        } finally {
          finishRename();
          await renaming;
          await flushPromises();
        }
        expect(wrapper.vm.config).toEqual(stored);
        expect(wrapper.vm.alerts[0].category).toBe('Job');
        expect(wrapper.find('button.btn-primary').attributes('disabled')).toBeUndefined();
        await wrapper.find('button.btn-primary').trigger('click');
        await flushPromises();
        expect(mockPost).toHaveBeenCalledTimes(2);
        expect(mockPost.mock.calls[1][1]).toEqual(stored);
      }
    );

    test('a rename while the form loads shows the new name', async () => {
      const wrapper = await openForm(true);
      serve();
      await Promise.all([wrapper.vm.load(), rename()]);
      expect(wrapper.vm.alerts.map(row => row.category)).toEqual(['Job']);
    });

    test('a rename that could not be stored leaves the form alone', async () => {
      const wrapper = await openForm(true);
      mockPost.mockRejectedValueOnce(new Error('offline'));
      await expect(rename()).rejects.toThrow('offline');
      expect(wrapper.vm.alerts[0].category).toBe('Work > Code');
    });

    test('a closed form no longer listens', async () => {
      const wrapper = await openForm(true);
      wrapper.destroy();
      await rename();
      expect(wrapper.vm.alerts[0].category).toBe('Work > Code');
    });
  });
});
