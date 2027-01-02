import { execFileSync } from 'child_process';
import path from 'path';
import { createLocalVue, mount, shallowMount } from '@vue/test-utils';
import BootstrapVue, { BModal } from 'bootstrap-vue';
import { Rule, matchString } from '~/util/classes';
import { createTestingPinia } from '@pinia/testing';
import { PiniaVuePlugin, setActivePinia, createPinia } from 'pinia';
import CategoryBuilderComponent from '~/views/settings/CategoryBuilder.vue';
import Settings from '~/views/settings/Settings.vue';
import QueryOptions from '~/components/QueryOptions.vue';
import { useBucketsStore } from '~/stores/buckets';
import { useCategoryStore } from '~/stores/categories';
import { useServerStore } from '~/stores/server';
import { useSettingsStore } from '~/stores/settings';
import { getClient as getClientImpl } from '~/util/awclient';

jest.mock('~/util/awclient', () => ({ getClient: jest.fn() }));

// Tests call Options API members directly, which the Vue constructor type doesn't expose.
const CategoryBuilder: any = CategoryBuilderComponent;
const getClient = getClientImpl as jest.Mock;

const localVue = createLocalVue();
localVue.use(PiniaVuePlugin);
localVue.component('aw-query-options', QueryOptions);
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const androidBucket = {
  id: 'aw-watcher-android-legacy',
  hostname: 'unknown',
  type: 'currentwindow',
  data: {},
};
const events = app => [[{ data: { app }, duration: 120 }]];
const deferred = <T = unknown>() => {
  let resolve, reject;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('CategoryBuilder loading', () => {
  let wrapper, pinia, buckets, categories, query;

  beforeEach(() => {
    pinia = createTestingPinia({ createSpy: jest.fn });
    buckets = useBucketsStore();
    buckets.buckets = [androidBucket];
    categories = useCategoryStore();
    query = jest.fn().mockResolvedValue(events('Firefox'));
    getClient.mockReturnValue({ query });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    wrapper?.destroy();
    jest.restoreAllMocks();
  });

  function mountBuilder(realOptions = false, routeQuery = {}) {
    wrapper = (realOptions ? mount : shallowMount)(CategoryBuilder, {
      localVue,
      pinia,
      mocks: { $route: { query: routeQuery } },
      stubs: {
        'aw-query-options': !realOptions,
        'b-button': true,
        'b-spinner': true,
        'b-modal': true,
        'b-form': true,
        'b-form-group': true,
        'b-form-select': true,
        'b-form-select-option': true,
        'b-form-input': true,
        'b-form-checkbox': true,
      },
    });
    return wrapper;
  }

  test('the mounted unload listener uses the component state and is removed on destroy', async () => {
    const addListener = jest.spyOn(window, 'addEventListener');
    const removeListener = jest.spyOn(window, 'removeEventListener');
    mountBuilder();
    wrapper.vm.$t = key => key;
    await flush();
    const handler = addListener.mock.calls.find(([type]) => type === 'beforeunload')[1];
    expect(handler).toBe(wrapper.vm.beforeUnload);

    categories.classes_unsaved_changes = false;
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    wrapper.vm.categoryStore.classes_unsaved_changes = true;
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.classes_unsaved_changes).toBe(true);
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);

    wrapper.destroy();
    expect(removeListener).toHaveBeenCalledWith('beforeunload', handler);
    const afterDestroy = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(afterDestroy);
    expect(afterDestroy.defaultPrevented).toBe(false);
  });

  test('loads an Android-only unknown host without opening options or querying AFK', async () => {
    mountBuilder();
    await flush();
    expect(wrapper.vm.queryOptions.hostname).toBe('unknown');
    expect(query).toHaveBeenCalledTimes(1);
    const code = query.mock.calls[0][1].join('\n');
    expect(code).toContain(androidBucket.id);
    expect(code).not.toContain('aw-watcher-afk');
    expect(wrapper.text()).toContain('Firefox');
    expect(wrapper.text()).not.toContain('Loading...');
  });

  test.each([
    ['laptop', '2026-12-21', 'laptop', '2026-12-21'],
    ['laptop,phone', 'yesterday', 'laptop', expect.stringMatching(/^\d{4}-\d\d-\d\d$/)],
  ])('opens on the device and days of a link (%s, %s)', async (host, start, shown, from) => {
    buckets.buckets = ['laptop', 'phone'].map(hostname => ({
      ...androidBucket,
      id: `aw-watcher-android-${hostname}`,
      hostname,
    }));
    mountBuilder(false, { host, start, stop: '2026-12-25' });
    await flush();
    expect(wrapper.vm.queryOptions).toMatchObject({ hostname: shown, start: from });
    expect(query).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.loading).toBe(false);
  });

  // Local and UTC midnight are the same on a UTC runner, and Node reads TZ once
  // at startup, so replay the next test in a fresh process with another zone.
  if (process.env.TZ !== 'Europe/Stockholm') {
    test('queries the linked days correctly in Europe/Stockholm', () => {
      const report = execFileSync(
        process.execPath,
        [
          require.resolve('jest/bin/jest'),
          '--selectProjects',
          'jsdom',
          '--runInBand',
          '--coverage=false',
          '--json',
          '--testNamePattern',
          'from local midnight',
          '--runTestsByPath',
          __filename,
        ],
        {
          cwd: path.resolve(__dirname, '../..'),
          env: { ...process.env, TZ: 'Europe/Stockholm' },
          stdio: 'pipe',
          timeout: 90000,
          encoding: 'utf8',
        }
      );
      // Jest also exits with 0 when the name matches no test.
      expect(JSON.parse(report).numPassedTests).toBe(1);
    }, 95000);
  }

  test('queries the linked days from local midnight, not UTC midnight', async () => {
    mountBuilder(false, { start: '2026-12-07', stop: '2026-12-08' });
    await flush();
    expect(query.mock.calls[0][0]).toEqual([
      { start: new Date(2026, 11, 7), end: new Date(2026, 11, 8) },
    ]);
  });

  test.each(['buckets', 'categories', 'query'])(
    'recovers from a %s failure using Retry',
    async stage => {
      // A known host also exercises failures independently of unknown-host selection.
      buckets.buckets = [{ ...androidBucket, hostname: 'phone' }];
      const action = { buckets: buckets.ensureLoaded, categories: categories.load, query }[stage];
      action.mockRejectedValueOnce(new Error('Server unavailable'));
      mountBuilder();
      await flush();
      expect(wrapper.text()).not.toContain('Loading...');
      expect(wrapper.find('[role="alert"]').text()).toContain('Could not load');
      const retry = wrapper.findAll('b-button-stub').wrappers.find(w => w.text() === 'Retry');
      await retry.vm.$emit('click');
      await flush();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(wrapper.text()).toContain('Firefox');
    }
  );

  test('stops loading when there are no buckets', async () => {
    buckets.buckets = [];
    mountBuilder();
    await flush();
    expect(query).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('No device');
    expect(wrapper.text()).not.toContain('Loading...');
  });

  test('opens on this computer when there are several devices', async () => {
    useServerStore().info = { hostname: 'laptop' } as any;
    const win = { ...androidBucket, id: 'aw-watcher-window_laptop', hostname: 'laptop' };
    const afk = { ...win, id: 'aw-watcher-afk_laptop', type: 'afkstatus' };
    const phone = { ...androidBucket, hostname: 'phone', last_updated: '2099-01-01' };
    const stopwatch = { ...androidBucket, id: 'aw-stopwatch', type: 'general.stopwatch' };
    buckets.buckets = [stopwatch, phone, win, afk];
    const titled = [{ data: { app: 'Firefox', title: 'Firefox News' }, duration: 120 }];
    query.mockResolvedValue([{ titled, events: titled }]);
    mountBuilder();
    await flush();
    expect(wrapper.vm.queryOptions.hostname).toBe('laptop');
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1].join('\n')).toContain('aw-watcher-window_laptop');
    expect(wrapper.text()).toContain('Firefox');
  });

  test('passes over a device that has no activity of its own', async () => {
    useServerStore().info = { hostname: 'mac.local' } as any;
    const web = { ...androidBucket, id: 'web', type: 'web.tab.current', hostname: 'mac.local' };
    buckets.buckets = [web, { ...androidBucket, hostname: 'mac' }];
    mountBuilder();
    await flush();
    expect(wrapper.vm.queryOptions.hostname).toBe('mac');
    expect(wrapper.text()).toContain('Firefox');
  });

  test.each([
    ['a phone used today over an old desktop', {}, 'phone'],
    ['only the devices that a link names', { host: 'old,tablet' }, 'tablet'],
  ])('prefers %s', async (_name, routeQuery, shown) => {
    // This computer only has a browser bucket.
    useServerStore().info = { hostname: 'mac.local' } as any;
    const desktop = { ...androidBucket, hostname: 'old', last_updated: '2025-01-01' };
    buckets.buckets = [
      { ...androidBucket, id: 'web', type: 'web.tab.current', hostname: 'mac.local' },
      { ...desktop, id: 'aw-watcher-window_old' },
      { ...desktop, id: 'aw-watcher-afk_old', type: 'afkstatus' },
      {
        ...androidBucket,
        id: 'aw-watcher-android-t',
        hostname: 'tablet',
        last_updated: '2026-06-01',
      },
      {
        ...androidBucket,
        id: 'aw-watcher-android-p',
        hostname: 'phone',
        last_updated: '2027-01-01',
      },
    ];
    mountBuilder(false, routeQuery);
    await flush();
    expect(wrapper.vm.queryOptions.hostname).toBe(shown);
    expect(query).toHaveBeenCalledTimes(1);
  });

  test('does not query nonexistent desktop buckets for an unsupported host', async () => {
    buckets.buckets = [{ ...androidBucket, id: 'browser-only', type: 'web.tab.current' }];
    mountBuilder();
    await flush();
    expect(query).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('This device has no activity data.');
    expect(wrapper.text()).not.toContain('Loading...');
  });

  test('uses the actual desktop bucket IDs and enables AFK filtering by default', async () => {
    buckets.buckets = [
      { ...androidBucket, id: 'custom-window', hostname: 'desktop' },
      { ...androidBucket, id: 'custom-afk', hostname: 'desktop', type: 'afkstatus' },
    ];
    const titled = { data: { app: 'Firefox', title: 'Firefox News' }, duration: 120 };
    query.mockResolvedValue([
      {
        titled: [titled],
        // Pieces of the same time, and a window without a title
        events: [
          { ...titled, duration: 60 },
          { data: { app: 'Terminal' }, duration: 90 },
        ],
      },
    ]);
    mountBuilder();
    await flush();
    const code = query.mock.calls[0][1].join('\n');
    expect(code).toContain('custom-window');
    expect(code).toContain('custom-afk');
    expect(code).toContain('filter_period_intersect');
    expect(code).toContain('titled = merge_events_by_keys(events, ["app", "title"])');
    expect(wrapper.text()).toContain('Firefox News (120s)');
    expect(wrapper.text()).toContain('Terminal (90s)');
  });

  test('suggests an app of several words that is over a minute only with a tab about it (#1623)', async () => {
    const event = (app, title, duration) => ({ duration, data: { app, title } });
    query.mockResolvedValue([
      [event('Visual Studio Code', 'notes', 30), event('Google Chrome', 'Visual Studio Code', 90)],
    ]);
    mountBuilder();
    await flush();
    expect(wrapper.vm.words_by_duration).toContainEqual(
      expect.objectContaining({ word: 'Visual Studio Code', duration: 120 })
    );
  });

  test('prefers ScreenTime and preserves its title merge key', async () => {
    buckets.buckets.push({ ...androidBucket, id: 'aw-import-screentime-phone', type: 'app' });
    mountBuilder();
    await flush();
    const code = query.mock.calls[0][1].join('\n');
    expect(code).toContain('aw-import-screentime-phone');
    expect(code).not.toContain(androidBucket.id);
    expect(code).toContain('merge_events_by_keys(events, ["app", "title"])');
  });

  test('preserves the chosen host and dates when reopening options', async () => {
    buckets.buckets = ['phone', 'tablet'].map(hostname => ({ ...androidBucket, hostname }));
    mountBuilder(true);
    await flush();
    await wrapper.setData({
      queryOptions: {
        hostname: 'tablet',
        start: '2026-01-01',
        stop: '2026-01-02',
        filter_afk: false,
      },
    });
    await flush();
    const chosen = { ...wrapper.vm.queryOptions };
    for (let i = 0; i < 2; i++) {
      await wrapper.setData({ show_options: true });
      await flush();
      expect(wrapper.findComponent(QueryOptions).vm.queryOptionsData).toEqual(chosen);
      expect(wrapper.vm.queryOptions).toEqual(chosen);
      await wrapper.setData({ show_options: false });
    }
  });

  test('an old completion cannot hide the spinner for a newer pending query', async () => {
    const old = deferred();
    const current = deferred();
    query.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    mountBuilder();
    await flush();
    wrapper.vm.queryOptions.start = '2026-01-01';
    await flush();
    old.resolve(events('StaleApp'));
    await flush();
    expect(wrapper.text()).toContain('Loading...');
    current.resolve(events('Firefox'));
    await flush();
    expect(wrapper.text()).toContain('Firefox');
    expect(wrapper.text()).not.toContain('Loading...');
  });

  test.each(['resolve', 'reject'])('ignores an old query that later %ss', async completion => {
    buckets.buckets = [{ ...androidBucket, hostname: 'phone' }];
    const old = deferred();
    query.mockReturnValueOnce(old.promise);
    mountBuilder();
    await flush();
    wrapper.vm.queryOptions.start = '2026-01-01';
    await flush();
    expect(wrapper.text()).toContain('Firefox');
    if (completion === 'resolve') old.resolve(events('StaleApp'));
    else old.reject(new Error('Old query failed'));
    await flush();
    expect(wrapper.text()).toContain('Firefox');
    expect(wrapper.text()).not.toContain('StaleApp');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });
});
// "Ignore" used to only push to component state, so ignored words came back on
// reload. They now persist via the settings store.
// See https://github.com/ActivityWatch/aw-webui/issues/486
describe('CategoryBuilder ignored words', () => {
  function ctx(ignored = []) {
    const settingsStore = {
      category_builder_ignored_words: ignored,
      // $patch mirrors pinia's synchronous patch — update properties in place.
      $patch: jest.fn(state => Object.assign(settingsStore, state)),
      update: jest.fn(async state => Object.assign(settingsStore, state)),
    };
    const vm: any = { settingsStore, show_ignored: true, fetchWords: jest.fn() };
    vm.persistIgnoredWords = next => CategoryBuilder.methods.persistIgnoredWords.call(vm, next);
    // The component reads ignored_words through this computed.
    Object.defineProperty(vm, 'ignored_words', {
      get: () => CategoryBuilder.computed.ignored_words.call(vm),
    });
    return vm;
  }
  const call = (name, vm, ...args) => CategoryBuilder.methods[name].call(vm, ...args);

  test('ignoreWord persists the word to settings', async () => {
    const vm = ctx(['foo']);
    await call('ignoreWord', vm, 'bar');
    expect(vm.settingsStore.update).toHaveBeenCalledWith({
      category_builder_ignored_words: ['foo', 'bar'],
    });
    expect(vm.ignored_words).toEqual(['foo', 'bar']);
  });

  test('ignoreWord does not duplicate an already-ignored word', async () => {
    const vm = ctx(['foo']);
    await call('ignoreWord', vm, 'foo');
    expect(vm.settingsStore.update).not.toHaveBeenCalled();
  });

  test('unignoreWord removes the word and refetches so it can reappear', async () => {
    const vm = ctx(['foo', 'bar']);
    await call('unignoreWord', vm, 'foo');
    expect(vm.settingsStore.update).toHaveBeenCalledWith({
      category_builder_ignored_words: ['bar'],
    });
    expect(vm.fetchWords).toHaveBeenCalled();
  });

  test('resetIgnoredWords clears the list and refetches', async () => {
    const vm = ctx(['foo', 'bar']);
    await call('resetIgnoredWords', vm);
    expect(vm.settingsStore.update).toHaveBeenCalledWith({ category_builder_ignored_words: [] });
    expect(vm.show_ignored).toBe(false);
    expect(vm.fetchWords).toHaveBeenCalled();
  });

  test('missing setting reads as no ignored words', () => {
    const vm = ctx(undefined);
    expect(vm.ignored_words).toEqual([]);
  });

  test('ignoreWord patches store synchronously so overlapping calls read the updated list', async () => {
    // Simulate two rapid Ignore clicks before either async update resolves.
    // The second call must see the first word in the list, not the stale snapshot.
    const vm = ctx([]);
    // Fire both ignores without awaiting the first one
    const p1 = call('ignoreWord', vm, 'foo');
    const p2 = call('ignoreWord', vm, 'bar');
    await Promise.all([p1, p2]);
    // Both words must end up in the final list — neither should be lost.
    expect(vm.ignored_words).toEqual(expect.arrayContaining(['foo', 'bar']));
    expect(vm.ignored_words).toHaveLength(2);
  });

  test('ignoreWord calls $patch synchronously before the async update', async () => {
    const vm = ctx(['existing']);
    await call('ignoreWord', vm, 'new');
    // $patch must have been called (synchronous guard against read-modify-write race)
    expect(vm.settingsStore.$patch).toHaveBeenCalledWith({
      category_builder_ignored_words: ['existing', 'new'],
    });
  });
});

// The mocked-store tests above cannot see save()'s trailing load(), which patches
// server state back over local state. This runs the real settings store against a
// slow fake server to check overlapping clicks still converge on every word.
describe('CategoryBuilder ignored words with the real settings store', () => {
  const KEY = 'category_builder_ignored_words';
  const STEP = 20;
  const delay = () => new Promise(resolve => setTimeout(resolve, STEP));
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  function setup(initial = []) {
    setActivePinia(createPinia());
    // Seed the server with every default so a save only has to post KEY.
    const defaults = JSON.parse(JSON.stringify(useSettingsStore().$state));
    Object.keys(defaults).forEach(k => k.startsWith('_') && delete defaults[k]);
    const server = { ...defaults, [KEY]: initial };
    getClient.mockReturnValue({
      req: {
        defaults: {},
        post: jest.fn(async (url, value) => {
          await delay();
          server[url.split('/').pop()] = JSON.parse(JSON.stringify(value));
        }),
      },
      get_settings: jest.fn(async () => {
        await delay();
        return JSON.parse(JSON.stringify(server));
      }),
    });
    const settingsStore = useSettingsStore();
    settingsStore.$patch({ _loaded: true });
    const vm: any = { settingsStore, show_ignored: true, fetchWords: jest.fn() };
    vm.persistIgnoredWords = next => CategoryBuilder.methods.persistIgnoredWords.call(vm, next);
    Object.defineProperty(vm, 'ignored_words', {
      get: () => CategoryBuilder.computed.ignored_words.call(vm),
    });
    return { vm, server, settingsStore };
  }
  const call = (name, vm, ...args) => CategoryBuilder.methods[name].call(vm, ...args);

  test('overlapping ignores persist every word', async () => {
    const { vm, server, settingsStore } = setup();
    // The first save is mid-flight (3 server round trips of STEP each) when the
    // second click lands, just before its trailing load() patches stale state back.
    const first = call('ignoreWord', vm, 'foo');
    await wait(STEP * 2.5);
    const second = call('ignoreWord', vm, 'bar');
    await Promise.all([first, second]);
    expect(server[KEY]).toEqual(['foo', 'bar']);
    expect(settingsStore[KEY]).toEqual(['foo', 'bar']);
  });

  test('overlapping unignores persist every removal', async () => {
    const { vm, server, settingsStore } = setup(['foo', 'bar', 'baz']);
    await settingsStore.load();
    const first = call('unignoreWord', vm, 'foo');
    await wait(STEP * 2.5);
    const second = call('unignoreWord', vm, 'bar');
    await Promise.all([first, second]);
    expect(server[KEY]).toEqual(['baz']);
    expect(settingsStore[KEY]).toEqual(['baz']);
  });

  test('a failed save does not block later saves', async () => {
    const { vm, server } = setup();
    const client = getClient();
    client.req.post.mockRejectedValueOnce(new Error('offline'));
    await expect(call('ignoreWord', vm, 'foo')).rejects.toThrow('offline');
    await call('ignoreWord', vm, 'bar');
    expect(server[KEY]).toEqual(expect.arrayContaining(['bar']));
  });
});

describe('CategoryBuilder navigation guards', () => {
  beforeEach(() => {
    setActivePinia(createTestingPinia({ createSpy: jest.fn }));
  });

  describe.each([
    ['standalone CategoryBuilder', CategoryBuilder],
    ['Settings parent of the embedded builder', Settings],
  ])('%s beforeRouteLeave', (_name, component) => {
    function makeVm(unsavedChanges, msgBoxConfirmResult) {
      const categoryStore = useCategoryStore();
      categoryStore.classes_unsaved_changes = unsavedChanges;
      const msgBoxConfirm = jest.fn().mockResolvedValue(msgBoxConfirmResult);
      return { $t: key => key, $bvModal: { msgBoxConfirm } };
    }

    test('calls next() immediately when there are no unsaved changes', async () => {
      const vm = makeVm(false, undefined);
      const next = jest.fn();
      await component.beforeRouteLeave.call(vm, {}, {}, next);
      expect(next).toHaveBeenCalledWith();
      expect(next).toHaveBeenCalledTimes(1);
    });

    test('calls next() when user confirms leaving with unsaved changes', async () => {
      const vm = makeVm(true, true);
      const next = jest.fn();
      await component.beforeRouteLeave.call(vm, {}, {}, next);
      expect(vm.$bvModal.msgBoxConfirm).toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith();
    });

    test('calls next(false) when user cancels leaving with unsaved changes', async () => {
      const vm = makeVm(true, false);
      const next = jest.fn();
      await component.beforeRouteLeave.call(vm, {}, {}, next);
      expect(vm.$bvModal.msgBoxConfirm).toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(false);
    });
  });

  describe('beforeUnload', () => {
    function makeVm(unsavedChanges) {
      return {
        classes_unsaved_changes: unsavedChanges,
        $t: key => key,
      };
    }

    test('does nothing when there are no unsaved changes', () => {
      const vm = makeVm(false);
      const e = { preventDefault: jest.fn(), returnValue: '' };
      const result = CategoryBuilder.methods.beforeUnload.call(vm, e);
      expect(e.preventDefault).not.toHaveBeenCalled();
      expect(e.returnValue).toBe('');
      expect(result).toBeUndefined();
    });

    test('sets returnValue and returns the message when there are unsaved changes', () => {
      const vm = makeVm(true);
      const e = { preventDefault: jest.fn(), returnValue: '' };
      const result = CategoryBuilder.methods.beforeUnload.call(vm, e);
      expect(e.preventDefault).toHaveBeenCalled();
      expect(e.returnValue).toBe('settings.unsavedCategoriesLeave');
      expect(result).toBe('settings.unsavedCategoriesLeave');
    });
  });
});

describe('CategoryBuilder mounted append rule', () => {
  let wrapper;
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    wrapper?.destroy();
    process.env.NODE_ENV = originalNodeEnv;
    jest.restoreAllMocks();
  });

  test.each<Rule>([
    { type: 'regex', regex: '', ignore_case: true, select_keys: ['title'] },
    { type: 'none' },
    { type: 'regex', regex: 'browser', ignore_case: true },
  ])('appends an escaped word through the modal to %j', async rule => {
    const modalVue = createLocalVue();
    modalVue.use(BootstrapVue);
    modalVue.use(PiniaVuePlugin);
    const pinia = createPinia();
    setActivePinia(pinia);
    const categories = useCategoryStore();
    const settings = useSettingsStore();
    settings.category_sets = [{ id: 'default', categories: [{ name: ['Work'], rule }] }];
    settings.active_set_ids = ['default'];
    jest.spyOn(settings, 'ensureLoaded').mockResolvedValue(undefined);
    const update = jest.spyOn(settings, 'update').mockImplementation(async value => {
      settings.$patch(JSON.parse(JSON.stringify(value)));
    });
    const buckets = useBucketsStore();
    buckets.buckets = [{ ...androidBucket, device_id: 'phone' }];
    jest.spyOn(buckets, 'ensureLoaded').mockResolvedValue(undefined);
    getClient.mockReturnValue({ query: jest.fn().mockResolvedValue(events('editor.exe')) });
    const save = jest.spyOn(categories, 'save');
    wrapper = mount(CategoryBuilder, {
      localVue: modalVue,
      pinia,
      mocks: { $t: key => key },
      stubs: {
        'aw-query-options': true,
        'b-modal': { extends: BModal, props: { static: { default: true } } },
      },
    });
    await flush();
    const append = wrapper
      .findAll('button')
      .wrappers.find(b => b.text() === 'ui.categoryBuilder.appendRule');
    await append.trigger('click');
    await flush();
    const modal = wrapper.findComponent(BModal);
    const select = modal.find('select');
    select.element.selectedIndex = 0;
    await select.trigger('change');
    expect(wrapper.vm.append.word).toBe('editor\\.exe');
    expect(wrapper.vm.valid).toBe(true);
    const ok = modal.findAll('button').wrappers.find(b => b.text() === 'OK');
    expect(ok.attributes('disabled')).toBeUndefined();
    // Exercise real serialization instead of save()'s NODE_ENV=test early return.
    process.env.NODE_ENV = 'development';
    await ok.trigger('click');
    await flush();

    expect(save).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(categories.classes_unsaved_changes).toBe(false);
    const saved = update.mock.calls[0][0].classes;
    expect(matchString('editor.exe', saved)?.name).toEqual(['Work']);
    expect(matchString('totally unrelated', saved)).toBeNull();
    expect(matchString('editorXexe', saved)).toBeNull();
    if (rule.ignore_case) expect(matchString('EDITOR.EXE', saved)?.name).toEqual(['Work']);
    if (rule.regex === 'browser') expect(matchString('browser', saved)?.name).toEqual(['Work']);
    expect(saved[0].rule.ignore_case).toBe(rule.ignore_case);
    expect(saved[0].rule.select_keys).toEqual(rule.select_keys);
    expect(categories.classes[0].rule).toEqual(saved[0].rule);
  });
});

// Embedded in Settings → Categorization, the builder shares the categories store
// with the editor, so it must neither reload nor save it (aw-webui#1328 item 1).
describe('CategoryBuilder embedded in the category editor', () => {
  let wrapper, categories;

  beforeEach(() => {
    const pinia = createTestingPinia({ createSpy: jest.fn, stubActions: false });
    const buckets: any = useBucketsStore();
    buckets.buckets = [androidBucket];
    jest.spyOn(buckets, 'ensureLoaded').mockResolvedValue(undefined);
    jest.spyOn(useSettingsStore(), 'ensureLoaded').mockResolvedValue(undefined);
    categories = useCategoryStore();
    categories.load([{ name: ['Work'], rule: { type: 'regex', regex: 'Editor' } }]);
    getClient.mockReturnValue({ query: jest.fn().mockResolvedValue(events('Firefox')) });
    wrapper = shallowMount(CategoryBuilder, {
      localVue,
      pinia,
      propsData: { embedded: true },
      stubs: { 'aw-query-options': true, 'b-button': true, 'b-modal': true },
      mocks: { $bvModal: { hide: jest.fn(), show: jest.fn(), msgBoxConfirm: jest.fn() } },
    });
  });

  afterEach(() => {
    wrapper?.destroy();
    jest.restoreAllMocks();
  });

  const names = () => categories.classes.map(c => c.name.join('>'));
  const edit = () =>
    categories.addClass({ name: ['Unsaved'], rule: { type: 'regex', regex: 'UnsavedPattern' } });
  // Results accumulate across tests, so read the client this test mounted.
  const queryCalls = () => getClient.mock.results.at(-1).value.query.mock.calls;

  test('loading words keeps the editor’s unsaved edits', async () => {
    // Pin the host so fetchWords queries instead of waiting for the picker.
    wrapper.vm.queryOptions = { ...wrapper.vm.queryOptions, hostname: 'unknown' };
    edit();
    await wrapper.vm.fetchWords();
    await flush();
    expect(wrapper.text()).toContain('Firefox');
    expect(names()).toContain('Unsaved');
    expect(categories.classes_unsaved_changes).toBe(true);
    // The unsaved rule really reaches the query; the words above would still be
    // returned by this fake client even if it did not.
    expect(queryCalls().at(-1)[1].join('\n')).toContain('UnsavedPattern');
  });

  test.each([
    [true, 'with'],
    [false, 'without'],
  ])('New rule → Cancel keeps the list and its page (%s, %s other edits)', async dirty => {
    if (dirty) edit();
    wrapper.vm.queryOptions = { ...wrapper.vm.queryOptions, hostname: 'unknown' };
    await flush();
    const query = getClient.mock.results.at(-1).value.query;
    query.mockClear();
    const before = names();
    wrapper.vm.createRule('Firefox');
    // The modal edits the rule by id, so the placeholder must exist.
    expect(wrapper.vm.create.categoryId).not.toBeNull();
    expect(names()).toContain('Firefox');
    // …but the suggestions must not follow it while the user is deciding.
    await flush();
    expect(query).not.toHaveBeenCalled();
    await wrapper.vm.createRuleCancel();
    expect(wrapper.vm.create.categoryId).toBeNull();
    expect(names()).toEqual(before);
    await flush();
    expect(query).not.toHaveBeenCalled();
    expect(categories.classes_unsaved_changes).toBe(dirty);
  });

  test('New rule → Cancel keeps existing subcategories of the draft name', async () => {
    // 'Games' exists only as the parent of 'Games>Chess'; cancelling a draft named
    // 'Games' must drop only the draft, not the subtree (removeClass cascades).
    // With an entry of its own, the subtree would stay in any case.
    categories.addClass({ name: ['Games', 'Chess'], rule: { type: 'regex', regex: 'chess' } });
    expect(names()).not.toContain('Games');
    wrapper.vm.createRule('Games');
    await wrapper.vm.createRuleCancel();
    expect(names()).toContain('Games>Chess');
    expect(names()).not.toContain('Games');
  });

  test('New rule → Cancel keeps subcategories whose parent is not a category itself', async () => {
    // Nothing but the draft is named 'Media' here, so a cascading remove would
    // take 'Media>Films' along without a question (#1487).
    categories.addClass({ name: ['Media', 'Films'], rule: { type: 'regex', regex: 'film' } });
    wrapper.vm.createRule('Media');
    await wrapper.vm.createRuleCancel();
    expect(names()).toEqual(['Work', 'Media>Films']);
  });

  test('New rule tells the modal that it edits a draft', async () => {
    wrapper.vm.createRule('Media');
    await wrapper.vm.$nextTick();
    expect(wrapper.findComponent({ name: 'CategoryEditModal' }).props('isDraft')).toBe(true);
  });

  test('New rule opens the modal by putting the placeholder in the store', async () => {
    // CategoryEditModal renders only for a non-null id, so holding the draft
    // out of the store made New rule do nothing at all.
    wrapper.vm.createRule('Firefox');
    expect(wrapper.vm.create.categoryId).not.toBeNull();
    expect(names()).toContain('Firefox');
    await wrapper.vm.createRuleCancel();
    expect(wrapper.vm.create.categoryId).toBeNull();
  });

  test('Cancel after a real save landed mid-draft leaves no false unsaved warning', async () => {
    const response = deferred<void>();
    const settings = useSettingsStore();
    jest.spyOn(settings, 'update').mockReturnValue(response.promise);
    const env = process.env.NODE_ENV;
    let saving;
    edit();
    try {
      process.env.NODE_ENV = 'development';
      saving = categories.save();
    } finally {
      process.env.NODE_ENV = env;
    }
    expect(settings.update).toHaveBeenCalledTimes(1);
    wrapper.vm.createRule('Firefox');
    response.resolve();
    await saving;
    expect(names()).toContain('Firefox');
    expect(categories.classes_unsaved_changes).toBe(true);
    await wrapper.vm.createRuleCancel();
    expect(names()).toEqual(['Work', 'Unsaved']);
    expect(categories.classes_unsaved_changes).toBe(false);
  });

  test('Cancel keeps the warning while a newer category-set save is pending', async () => {
    const settings = useSettingsStore();
    categories.category_sets = [
      { id: 'default', categories: categories.classes_clean },
      { id: 'extra', categories: [] },
    ];
    const response = deferred<void>();
    const update = jest.spyOn(settings, 'update').mockResolvedValue(undefined);
    const save = () => {
      const env = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'development';
        return categories.save();
      } finally {
        process.env.NODE_ENV = env;
      }
    };
    edit();
    await save();
    categories.setActiveSets(['default', 'extra']);
    update.mockReturnValueOnce(response.promise);
    const saving = save();
    categories.setActiveSets(['default']);
    wrapper.vm.createRule('Firefox');
    await wrapper.vm.createRuleCancel();
    expect(categories.classes_unsaved_changes).toBe(true);
    response.resolve();
    await saving;
    expect(categories.classes_unsaved_changes).toBe(true);
  });

  test('Remove keeps the warning when the last save failed', async () => {
    // Greptile's scenario: a save lands (extra set enabled), the user turns the
    // set back off, and the save of that revert fails. The server still has the
    // extra set, so Remove must not mark the editor clean.
    const settings = useSettingsStore();
    categories.category_sets = [
      { id: 'default', categories: categories.classes_clean },
      { id: 'extra', categories: [] },
    ];
    const update = jest.spyOn(settings, 'update').mockResolvedValue(undefined);
    const save = () => {
      const env = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'development';
        return categories.save();
      } finally {
        process.env.NODE_ENV = env;
      }
    };
    categories.setActiveSets(['default', 'extra']);
    await save();
    expect(categories.classes_unsaved_changes).toBe(false);
    categories.setActiveSets(['default']);
    update.mockRejectedValueOnce(new Error('settings reload failed'));
    await expect(save()).rejects.toThrow('settings reload failed');
    wrapper.vm.createRule('Firefox');
    categories.removeClass(wrapper.vm.create.categoryId);
    await flush();
    await wrapper.vm.createRuleCancel();
    expect(categories.hasUnsavedChanges).toBe(true);
    expect(categories.classes_unsaved_changes).toBe(true);
  });

  test.each(['switch', 'extra set', 'defaults', 'import', 'discard', 'delete'])(
    'refreshes suggestions after %s changes the effective rules',
    async action => {
      await flush();
      const query = getClient().query;
      query.mockClear();
      categories.category_sets = [
        { id: 'default', categories: categories.classes_clean },
        { id: 'extra', categories: [{ name: ['Other'], rule: { type: 'regex', regex: 'Other' } }] },
      ];
      if (action === 'switch') categories.switchToSet('extra');
      if (action === 'extra set') categories.setActiveSets(['default', 'extra']);
      if (action === 'defaults') categories.restoreDefaultClasses();
      if (action === 'import') categories.import([{ name: ['Imported'], rule: { type: 'none' } }]);
      if (action === 'discard') categories.load([]);
      if (action === 'delete') categories.deleteSet('default');
      await flush();
      expect(query).toHaveBeenCalled();
      const code = query.mock.calls.at(-1)[1].join('\n');
      if (['switch', 'extra set', 'delete'].includes(action)) expect(code).toContain('Other');
      if (['switch', 'discard', 'delete', 'import'].includes(action)) {
        expect(code).not.toContain('Editor');
      }
    }
  );

  test('New rule → OK keeps the rule unsaved instead of saving the editor', async () => {
    edit();
    wrapper.vm.createRule('Firefox');
    await wrapper.vm.createRuleOk();
    // The modal also emits `hidden` after OK.
    await wrapper.vm.createRuleCancel();
    expect(categories.save).not.toHaveBeenCalled();
    expect(names()).toEqual(expect.arrayContaining(['Unsaved', 'Firefox']));
    expect(categories.classes_unsaved_changes).toBe(true);
  });

  test('Append rule leaves the change unsaved', async () => {
    edit();
    wrapper.vm.append.word = 'Firefox';
    wrapper.vm.append.category = ['Work'];
    await wrapper.vm.appendRuleOk();
    expect(categories.save).not.toHaveBeenCalled();
    expect(categories.get_category(['Work']).rule.regex).toBe('Editor|Firefox');
    expect(names()).toContain('Unsaved');
  });

  test('Append rule refreshes once instead of racing a second fetch', async () => {
    // Pin the host so fetchWords does not just wait for a host pick.
    wrapper.vm.queryOptions = { ...wrapper.vm.queryOptions, hostname: 'unknown' };
    await flush();
    const fetchSpy = jest.spyOn(wrapper.vm, 'fetchWords');
    wrapper.vm.append.word = 'Firefox';
    wrapper.vm.append.category = ['Work'];
    await wrapper.vm.appendRuleOk();
    await flush();
    // appendClassRule changes the rules, so the watcher already refreshes; an
    // explicit fetchWords started a second one that reset the list and spinner.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  // Pins the host, opens New rule and lets the paused watcher run, as a click would.
  const openNewRule = async () => {
    wrapper.vm.queryOptions = { ...wrapper.vm.queryOptions, hostname: 'unknown' };
    await flush();
    const query = getClient.mock.results.at(-1).value.query;
    query.mockClear();
    wrapper.vm.createRule('Firefox');
    await flush();
    return query;
  };

  test.each([false, true])(
    'New rule → OK refreshes exactly once (rule edited in the modal: %s)',
    async edited => {
      const query = await openNewRule();
      // The modal writes its edits to the store right before emitting `ok`.
      if (edited) {
        categories.updateClass({
          id: wrapper.vm.create.categoryId,
          name: ['Firefox'],
          rule: { type: 'regex', regex: 'EditedPattern' },
        });
      }
      await wrapper.vm.createRuleOk();
      await wrapper.vm.createRuleCancel();
      await flush();
      expect(query).toHaveBeenCalledTimes(1);
      // Reopening an up-to-date builder must not reset the user's page.
      await wrapper.setProps({ visible: false });
      await wrapper.setProps({ visible: true });
      await flush();
      expect(query).toHaveBeenCalledTimes(1);
    }
  );

  test('Cancel does not delete a rule that inherited the draft id after an import', async () => {
    edit();
    wrapper.vm.createRule('Firefox');
    const draftId = wrapper.vm.create.categoryId;
    expect(names()).toContain('Firefox');
    // An unnamed category import replaces the effective list and renumbers ids,
    // so the draft's id can now name an imported rule.
    categories.import([
      { name: ['Imported'], rule: { type: 'none' } },
      { name: ['Imported', 'Child'], rule: { type: 'none' } },
      { name: ['Imported', 'Third'], rule: { type: 'none' } },
    ]);
    expect(categories.classes[draftId].name).toEqual(['Imported', 'Third']);
    await flush();
    // The draft is gone from the list, so the modal is closed instead of
    // letting Cancel (or OK) write through the stale id.
    expect(wrapper.vm.$bvModal.hide).toHaveBeenCalledWith('edit');
    await wrapper.vm.createRuleCancel();
    expect(wrapper.vm.create.categoryId).toBeNull();
    expect(names()).toEqual(['Imported', 'Imported>Child', 'Imported>Third']);
  });

  test('removing the new rule in the modal leaves no false unsaved warning', async () => {
    // The editor is clean, so dropping the draft restores the saved state.
    wrapper.vm.createRule('Firefox');
    expect(categories.classes_unsaved_changes).toBe(true);
    categories.removeClass(wrapper.vm.create.categoryId);
    await flush();
    await wrapper.vm.createRuleCancel();
    expect(categories.classes_unsaved_changes).toBe(false);
  });

  test('removing the new rule in the modal does not swallow the next refresh', async () => {
    const query = await openNewRule();
    // The modal's Remove button drops the placeholder, then hides the modal.
    categories.removeClass(wrapper.vm.create.categoryId);
    await flush();
    await wrapper.vm.createRuleCancel();
    await flush();
    expect(query).not.toHaveBeenCalled();
    edit();
    await flush();
    expect(query).toHaveBeenCalledTimes(1);
  });

  test('a collapsed builder does not query and refreshes once when reopened', async () => {
    wrapper.vm.queryOptions = { ...wrapper.vm.queryOptions, hostname: 'unknown' };
    await flush();
    const query = getClient.mock.results.at(-1).value.query;
    await wrapper.setProps({ visible: false });
    await flush();
    query.mockClear();

    edit();
    await flush();
    expect(query).not.toHaveBeenCalled();

    // A second change while still collapsed must not pile up work.
    categories.addClass({ name: ['Second'], rule: { type: 'regex', regex: 'SecondPattern' } });
    await flush();
    expect(query).not.toHaveBeenCalled();

    await wrapper.setProps({ visible: true });
    await flush();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1].join('\n')).toContain('SecondPattern');
  });
});
