import { shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useSettingsStore } from '~/stores/settings';
import ActivePatternSettings from '~/views/settings/ActivePatternSettings.vue';
import UncategorizedHintSettings from '~/views/settings/UncategorizedHintSettings.vue';

const mockGetSettings = jest.fn();
const mockPost = jest.fn();
const mockDefaults = { timeout: 0 };

jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    get_settings: mockGetSettings,
    req: { post: mockPost, defaults: mockDefaults },
  }),
}));

const jsonCopy = (v: any) => JSON.parse(JSON.stringify(v));
const delay = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('overlapping settings update() on one key (#1408)', () => {
  let server: Record<string, any>;
  beforeEach(() => {
    server = { theme: 'auto', startOfWeek: 'Monday' };
    localStorage.clear();
    // Realistic latency: GET and POST each take a few ms.
    mockGetSettings.mockReset().mockImplementation(async () => {
      const snap = jsonCopy(server);
      await delay(5);
      return snap;
    });
    mockPost.mockReset().mockImplementation(async (url, value) => {
      await delay(5);
      server[url.replace('/0/settings/', '')] = jsonCopy(value);
      return {};
    });
    jest.spyOn(console, 'log').mockImplementation(jest.fn());
  });

  test('toggle away and back quickly: last value must win', async () => {
    const store = useSettingsStore(createPinia());
    await store.load();
    const first = store.update({ startOfWeek: 'Sunday' });
    const second = store.update({ startOfWeek: 'Monday' }); // user's final intent
    await Promise.all([first, second]);
    expect(server.startOfWeek).toBe('Monday');
    expect(store.startOfWeek).toBe('Monday');
  });

  test('turning a never-stored default-true setting off is persisted (#1451)', async () => {
    const store = useSettingsStore(createPinia());
    await store.load();
    expect(store.timelineShowCategorized).toBe(true);
    expect(server.timelineShowCategorized).toBeUndefined();
    await store.update({ timelineShowCategorized: false });
    expect(server.timelineShowCategorized).toBe(false);
    // A reload (new store, same server) must keep the row hidden.
    const reloaded = useSettingsStore(createPinia());
    await reloaded.load();
    expect(reloaded.timelineShowCategorized).toBe(false);
  });

  test('partial nested updates preserve the other configured fields', async () => {
    server.uncategorizedNotificationData = {
      isEnabled: true,
      minTotalSeconds: 5400,
      minRatio: 0.5,
    };
    const store = useSettingsStore(createPinia());
    await store.load();
    await store.update({ uncategorizedNotificationData: { isEnabled: false } });
    expect(server.uncategorizedNotificationData).toEqual({
      isEnabled: false,
      minTotalSeconds: 5400,
      minRatio: 0.5,
    });
  });

  test('updates to dynamically loaded keys retain their complete value', async () => {
    server.futureSetting = { enabled: true, mode: 'custom' };
    const store = useSettingsStore(createPinia());
    await store.load();
    await store.update({ futureSetting: { enabled: false } });
    expect(server.futureSetting).toEqual({ enabled: false, mode: 'custom' });
    expect(store.$state['futureSetting']).toEqual(server.futureSetting);
  });

  // Hold the first write until pending edits or a reload have reached the caller.
  const holdFirstPost = () => {
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    const entered = new Promise<void>(resolve => (started = resolve));
    mockPost.mockImplementationOnce(async (url, value) => {
      started();
      await gate;
      server[url.replace('/0/settings/', '')] = jsonCopy(value);
      return {};
    });
    return { release, entered };
  };

  test.each([
    ['activityHiddenCategories', [[], ['Work']], [['Work']]],
    [
      'alerts',
      [{ name: ' Work ', category: ['Work'], goal: '10' }, { name: '' }],
      [{ name: 'Work', category: ['Work'], goal: 10 }],
    ],
  ])('pending %s values cannot bypass reload sanitization', async (key, input, expected) => {
    const store = useSettingsStore(createPinia());
    await store.load();
    const gate = holdFirstPost();
    const update = store.update({ [key as string]: input });
    await gate.entered;
    await store.load();
    const visible = jsonCopy(store[key as string]);
    gate.release();
    await update;
    expect(visible).toEqual(expected);
    expect(store[key as string]).toEqual(expected);
    expect(server[key as string]).toEqual(expected);
  });

  test('queued values remain visible even across an unrelated reload', async () => {
    const store = useSettingsStore(createPinia());
    await store.load();
    const gate = holdFirstPost();
    const first = store.update({ startOfWeek: 'Sunday' });
    await gate.entered;
    const second = store.update({ startOfWeek: 'Saturday' });
    await delay(0);
    await store.load();
    const visible = store.startOfWeek;
    gate.release();
    await Promise.all([first, second]);
    expect(visible).toBe('Saturday');
    expect(server.startOfWeek).toBe('Saturday');
    expect(store.startOfWeek).toBe('Saturday');
    expect(mockPost.mock.calls.map(([, value]) => value)).toEqual(['Sunday', 'Saturday']);
  });

  test.each([
    [ActivePatternSettings, 'always_active_pattern'],
    [UncategorizedHintSettings, 'uncategorizedNotificationData'],
  ])('three edits through %s keep the final intent', async (component, key) => {
    setActivePinia(createPinia());
    const store = useSettingsStore();
    await store.load();
    const updates: Promise<unknown>[] = [];
    const unsubscribe = store.$onAction(({ name, after, onError }) => {
      if (name === 'update') {
        updates.push(
          new Promise((resolve, reject) => {
            after(resolve);
            onError(reject);
          })
        );
      }
    });
    const wrapper = shallowMount(component, {
      global: {
        mocks: { $t: message => message },
        stubs: {
          'b-form-input': true,
          'b-form-checkbox': true,
          'b-form-group': true,
          'b-input': true,
          'b-input-group': true,
        },
      },
    });
    const gate = holdFirstPost();
    if (key === 'always_active_pattern') {
      await wrapper.setData({ always_active_pattern_editing: 'a' });
      await gate.entered;
      await wrapper.setData({ always_active_pattern_editing: 'ab' });
      await delay(0);
      await wrapper.setData({ always_active_pattern_editing: 'a' });
    } else {
      const vm = wrapper.vm as any;
      vm.isEnabled = false;
      await gate.entered;
      vm.minTotalMinutes = 90;
      await delay(0);
      vm.minRatioPct = 50;
    }
    await delay(0);
    gate.release();
    await Promise.all(updates);
    wrapper.unmount();
    unsubscribe();
    const expected =
      key === 'always_active_pattern'
        ? 'a'
        : { isEnabled: false, minTotalSeconds: 5400, minRatio: 0.5 };
    expect(server[key]).toEqual(expected);
    expect(store[key]).toEqual(expected);
    expect(updates).toHaveLength(3);
  });
});
