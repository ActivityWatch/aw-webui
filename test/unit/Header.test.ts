import { createLocalVue, mount, shallowMount } from '@vue/test-utils';
import BootstrapVue from 'bootstrap-vue';
import VueRouter from 'vue-router';
const flushPromises = () => new Promise(resolve => setTimeout(resolve));
import { createPinia, setActivePinia } from 'pinia';
import Header from '~/components/Header.vue';

const mockEnsureLoaded = jest.fn().mockResolvedValue(undefined);
const passthroughStub = { template: '<div><slot /></div>' };

jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => ({
    ensureLoaded: mockEnsureLoaded,
    buckets: [],
  }),
}));

describe('Header research edition badge', () => {
  afterEach(() => {
    delete (global as any).AW_RESEARCH_EDITION;
  });

  beforeEach(() => {
    setActivePinia(createPinia());
    mockEnsureLoaded.mockClear();
  });

  function mountHeader(buildFlag) {
    if (buildFlag === undefined) {
      delete (global as any).AW_RESEARCH_EDITION;
    } else {
      (global as any).AW_RESEARCH_EDITION = buildFlag;
    }

    return shallowMount(Header, {
      mocks: {
        $isAndroid: false,
        $t: key => key,
      },
      stubs: {
        'notice-bell': true,
        'b-navbar': passthroughStub,
        'b-navbar-nav': passthroughStub,
        'b-navbar-brand': passthroughStub,
        'b-navbar-toggle': passthroughStub,
        'b-collapse': passthroughStub,
        'b-nav-item': passthroughStub,
        'b-nav-item-dropdown': passthroughStub,
        'b-dropdown-item': passthroughStub,
        'b-badge': passthroughStub,
        'b-sidebar': true,
        icon: passthroughStub,
      },
    });
  }

  test('renders a badge in both brand sites for research builds', () => {
    const wrapper = mountHeader(true);

    expect(wrapper.findAll('[data-testid="research-edition-badge"]')).toHaveLength(2);
  });

  test('renders no badge for standard builds', () => {
    const wrapper = mountHeader(false);

    expect(wrapper.findAll('[data-testid="research-edition-badge"]')).toHaveLength(0);
  });

  test('links to the standalone Category Builder from the tools menu', () => {
    const wrapper = mountHeader(false);

    expect(wrapper.find('[data-testid="nav-category-builder"]').attributes('to')).toBe(
      '/category-builder'
    );
  });

  test('renders no badge when the build flag is absent', () => {
    const wrapper = mountHeader(undefined);

    expect(wrapper.findAll('[data-testid="research-edition-badge"]')).toHaveLength(0);
  });
});

describe('Header phone navigation drawer', () => {
  let mediaListeners;

  beforeEach(() => {
    setActivePinia(createPinia());
    mockEnsureLoaded.mockClear();
    mediaListeners = [];
    window.matchMedia = jest.fn().mockReturnValue({
      matches: false,
      addEventListener: (_event, fn) => mediaListeners.push(fn),
      removeEventListener: jest.fn(),
    });
  });

  afterEach(() => {
    delete window.matchMedia;
  });

  function mountFullHeader(router?: VueRouter) {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    if (router) {
      localVue.use(VueRouter);
    }
    return mount(Header, {
      localVue,
      router,
      attachTo: document.body,
      mocks: {
        $isAndroid: false,
        $t: key => key,
      },
      stubs: { icon: true, 'notice-bell': true },
    });
  }

  test('the toggle opens the drawer as a modal dialog', async () => {
    const wrapper = mountFullHeader();
    await flushPromises();

    const toggle = wrapper.find('[data-testid="nav-drawer-toggle"]');
    expect(toggle.attributes('aria-controls')).toBe('nav-drawer');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect((wrapper.vm as any).drawerOpen).toBe(false);

    // v-b-toggle attaches its click listener in requestAnimationFrame
    await new Promise(resolve => setTimeout(resolve, 50));
    await toggle.trigger('click');
    await flushPromises();

    expect((wrapper.vm as any).drawerOpen).toBe(true);
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.find('#nav-drawer').attributes('aria-modal')).toBe('true');
    wrapper.destroy();
  });

  test('the drawer lists the same entries as the desktop navbar', async () => {
    const wrapper = shallowMount(Header, {
      mocks: { $isAndroid: false, $t: key => key },
      stubs: {
        'notice-bell': true,
        'b-navbar': passthroughStub,
        'b-navbar-nav': passthroughStub,
        'b-collapse': passthroughStub,
        'b-sidebar': passthroughStub,
        'b-nav-item': passthroughStub,
        'b-nav-item-dropdown': passthroughStub,
        'b-dropdown-item': passthroughStub,
        'b-navbar-brand': true,
        'b-navbar-toggle': true,
        icon: true,
      },
    });
    await wrapper.find('[data-testid="phone-tools-toggle"]').trigger('click');
    const desktopText = wrapper.find('#nav-collapse').text();
    const drawerText = wrapper.find('#nav-drawer').text();
    for (const key of [
      'nav.timeline',
      'nav.stopwatch',
      'nav.search',
      'nav.rawData',
      'nav.settings',
    ]) {
      expect(desktopText).toContain(key);
      expect(drawerText).toContain(key);
    }
  });

  test('navigating to another page closes the drawer', async () => {
    const router = new VueRouter({
      routes: [
        { path: '/', component: { render: h => h('div') } },
        { path: '/stopwatch', component: { render: h => h('div') } },
      ],
    });
    const wrapper = mountFullHeader(router);
    await flushPromises();
    await wrapper.setData({ drawerOpen: true });
    await flushPromises();

    await router.push('/stopwatch');
    await flushPromises();

    expect(wrapper.vm.$route.path).toBe('/stopwatch');
    expect((wrapper.vm as any).drawerOpen).toBe(false);
    wrapper.destroy();
  });

  test('Escape closes the drawer', async () => {
    const wrapper = mountFullHeader();
    await flushPromises();
    await wrapper.setData({ drawerOpen: true });
    await flushPromises();

    await wrapper.find('#nav-drawer').trigger('keydown', { keyCode: 27 });
    await flushPromises();

    expect((wrapper.vm as any).drawerOpen).toBe(false);
    wrapper.destroy();
  });

  test('falls back to the legacy MediaQueryList listener API', async () => {
    const legacyListeners = [];
    const removeListener = jest.fn();
    window.matchMedia = jest.fn().mockReturnValue({
      matches: false,
      addListener: fn => legacyListeners.push(fn),
      removeListener,
    });
    const wrapper = mountFullHeader();
    await flushPromises();
    await wrapper.setData({ drawerOpen: true });

    legacyListeners.forEach(fn => fn({ matches: true }));
    await flushPromises();

    expect((wrapper.vm as any).drawerOpen).toBe(false);
    wrapper.destroy();
    expect(removeListener).toHaveBeenCalledWith(legacyListeners[0]);
  });

  test('growing to desktop width closes the drawer', async () => {
    const wrapper = mountFullHeader();
    await flushPromises();
    await wrapper.setData({ drawerOpen: true });

    mediaListeners.forEach(fn => fn({ matches: true }));
    await flushPromises();

    expect((wrapper.vm as any).drawerOpen).toBe(false);
    wrapper.destroy();
  });
});

describe('Header native Android actions', () => {
  let bridge;

  // Mirrors the object aw-android injects through WebMessageListener.
  function installBridge({ actions }: { actions?: string[] } = {}) {
    const listeners = [];
    bridge = {
      sent: [],
      postMessage: jest.fn(msg => {
        bridge.sent.push(JSON.parse(msg));
        if (actions && JSON.parse(msg).type === 'hello') {
          const reply = JSON.stringify({ type: 'capabilities', version: 1, actions });
          listeners.forEach(fn => fn({ data: reply }));
        }
      }),
      addEventListener: jest.fn((_type, fn) => listeners.push(fn)),
      removeEventListener: jest.fn(),
      emit: data => listeners.forEach(fn => fn({ data })),
    };
    (window as any).awNativeBridge = bridge;
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    window.matchMedia = jest.fn().mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    });
  });

  afterEach(() => {
    delete (window as any).awNativeBridge;
    delete window.matchMedia;
  });

  function mountWithDrawer() {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    return mount(Header, {
      localVue,
      attachTo: document.body,
      mocks: { $isAndroid: false, $t: key => key },
      stubs: { icon: true, 'notice-bell': true },
    });
  }

  test('browsers without the bridge show no native actions', async () => {
    const wrapper = mountWithDrawer();
    await wrapper.setData({ drawerOpen: true });
    await flushPromises();

    expect(wrapper.findAll('[data-testid*="native-"]')).toHaveLength(0);
    wrapper.destroy();
  });

  test('a bridge that reports no capabilities shows no native actions', async () => {
    installBridge();
    const wrapper = mountWithDrawer();
    await wrapper.setData({ drawerOpen: true });
    await flushPromises();

    expect(bridge.sent[0]).toEqual({ type: 'hello', features: ['open-menu'] });
    expect(wrapper.findAll('[data-testid*="native-"]')).toHaveLength(0);
    wrapper.destroy();
  });

  test('shows only the reported, known actions and runs them on tap', async () => {
    installBridge({ actions: ['sync-settings', 'open-in-browser', 'open-url'] });
    const wrapper = mountWithDrawer();
    await wrapper.setData({ drawerOpen: true });
    await flushPromises();

    // jsdom never runs the lazy drawer's open transition, so this checks the
    // desktop entries; the shallow test below covers the drawer's copy.
    expect(wrapper.find('[data-testid="navbar-native-sync-settings"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="navbar-native-open-in-browser"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="navbar-native-auth-settings"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-testid="navbar-native-open-url"]')).toHaveLength(0);

    const entry = wrapper.find('[data-testid="navbar-native-sync-settings"]');
    await (entry.element.tagName === 'A' ? entry : entry.find('a')).trigger('click');
    await flushPromises();

    expect(bridge.sent).toContainEqual({ type: 'action', action: 'sync-settings' });
    expect((wrapper.vm as any).drawerOpen).toBe(false);
    wrapper.destroy();
  });

  test('native actions render in the phone drawer as well as the desktop navbar', () => {
    installBridge({ actions: ['sync-settings', 'auth-settings', 'open-in-browser'] });
    const wrapper = shallowMount(Header, {
      mocks: { $isAndroid: false, $t: key => key },
      stubs: {
        'notice-bell': true,
        'b-navbar': passthroughStub,
        'b-navbar-nav': passthroughStub,
        'b-collapse': passthroughStub,
        'b-sidebar': passthroughStub,
        'b-nav-item': passthroughStub,
        'b-nav-item-dropdown': passthroughStub,
        'b-dropdown-item': passthroughStub,
        'b-navbar-brand': true,
        'b-navbar-toggle': true,
        icon: true,
      },
    });
    for (const selector of ['#nav-collapse', '#nav-drawer']) {
      const text = wrapper.find(selector).text();
      for (const key of ['nav.syncSettings', 'nav.apiAuthentication', 'nav.openInBrowser']) {
        expect(text).toContain(key);
      }
    }
  });

  test('the desktop navbar groups native actions in one dropdown', async () => {
    installBridge({ actions: ['sync-settings', 'auth-settings', 'open-in-browser'] });
    const wrapper = mountWithDrawer();
    await flushPromises();

    const navbar = wrapper.find('#nav-collapse');
    const menu = navbar.find('[data-testid="navbar-native-menu"]');
    expect(menu.exists()).toBe(true);
    expect(menu.findAll('[data-testid^="navbar-native-"]').length).toBeGreaterThanOrEqual(3);
    // No inline native links next to the centered brand.
    expect(navbar.findAll('[data-testid^="nav-native-"]')).toHaveLength(0);

    await menu.find('[data-testid="navbar-native-open-in-browser"]').trigger('click');
    await flushPromises();
    expect(bridge.sent).toContainEqual({ type: 'action', action: 'open-in-browser' });
    wrapper.destroy();
  });

  test('the desktop navbar shows no native dropdown without the bridge', async () => {
    const wrapper = mountWithDrawer();
    await flushPromises();
    expect(wrapper.find('[data-testid="navbar-native-menu"]').exists()).toBe(false);
    wrapper.destroy();
  });

  test('the logging entry follows what the app reports after a toggle', async () => {
    installBridge({ actions: ['pause-logging'] });
    const wrapper = mountWithDrawer();
    await wrapper.setData({ drawerOpen: true });
    await flushPromises();
    expect(wrapper.find('[data-testid="navbar-native-pause-logging"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="navbar-native-resume-logging"]').exists()).toBe(false);

    await wrapper.find('[data-testid="navbar-native-pause-logging"]').trigger('click');
    bridge.emit(JSON.stringify({ type: 'capabilities', version: 1, actions: ['resume-logging'] }));
    await flushPromises();
    expect(wrapper.find('[data-testid="navbar-native-pause-logging"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="navbar-native-resume-logging"]').exists()).toBe(true);
    wrapper.destroy();
  });

  test('advertises web menu support and accepts the native edge-swipe request', async () => {
    installBridge({ actions: ['sync-settings'] });
    const wrapper = mountWithDrawer();
    await flushPromises();
    expect(bridge.sent[0]).toEqual({ type: 'hello', features: ['open-menu'] });
    bridge.emit(JSON.stringify({ type: 'open-menu', version: 1 }));
    await flushPromises();
    expect((wrapper.vm as any).drawerOpen).toBe(true);
    expect(bridge.sent).toContainEqual({ type: 'menu', open: true });
    wrapper.destroy();
  });

  test.each(['toggle', 'native request'])(
    'acknowledges repeated native open-menu after opening via %s',
    async source => {
      installBridge({ actions: ['sync-settings'] });
      const wrapper = mountWithDrawer();
      await flushPromises();
      if (source === 'toggle') {
        // v-b-toggle attaches its click listener in requestAnimationFrame.
        await new Promise(resolve => setTimeout(resolve, 50));
        await wrapper.find('[data-testid="nav-drawer-toggle"]').trigger('click');
      } else {
        bridge.emit(JSON.stringify({ type: 'open-menu', version: 1 }));
      }
      await flushPromises();
      expect((wrapper.vm as any).drawerOpen).toBe(true);
      expect(bridge.sent.filter(message => message.type === 'menu')).toEqual([
        { type: 'menu', open: true },
      ]);

      for (let request = 0; request < 2; request++) {
        bridge.sent.length = 0;
        bridge.emit(JSON.stringify({ type: 'open-menu', version: 1 }));
        await flushPromises();
        expect((wrapper.vm as any).drawerOpen).toBe(true);
        expect(bridge.sent).toEqual([{ type: 'menu', open: true }]);
      }
      wrapper.destroy();
    }
  );

  test('a wide page explicitly declines native open-menu so the app can fall back', async () => {
    installBridge({ actions: ['sync-settings'] });
    const wrapper = mountWithDrawer();
    await flushPromises();
    await wrapper.setData({ desktopQuery: { matches: true }, drawerOpen: false });
    bridge.emit(JSON.stringify({ type: 'open-menu', version: 1 }));
    await flushPromises();
    expect((wrapper.vm as any).drawerOpen).toBe(false);
    expect(bridge.sent).toContainEqual({ type: 'menu', open: false });
    wrapper.destroy();
  });

  test('logging Cancel keeps the menu open and waits for the app state', async () => {
    installBridge({ actions: ['pause-logging'] });
    const wrapper = mountWithDrawer();
    await wrapper.setData({ drawerOpen: true });
    await wrapper.find('[data-testid="navbar-native-pause-logging"]').trigger('click');
    await flushPromises();
    expect(bridge.sent).toContainEqual({ type: 'action', action: 'pause-logging' });
    expect((wrapper.vm as any).drawerOpen).toBe(true);
    expect((wrapper.vm as any).nativeActions).toEqual(['pause-logging']);
    expect(wrapper.find('[data-testid="navbar-native-pause-logging"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="navbar-native-resume-logging"]').exists()).toBe(false);
    // Cancel reports the unchanged capabilities; do not optimistically flip.
    bridge.emit(JSON.stringify({ type: 'capabilities', version: 1, actions: ['pause-logging'] }));
    await flushPromises();
    expect((wrapper.vm as any).nativeActions).toContain('pause-logging');
    expect((wrapper.vm as any).drawerOpen).toBe(true);
    wrapper.destroy();
  });

  test('reports drawer state and closes on a native close-menu request', async () => {
    installBridge({ actions: ['sync-settings'] });
    const wrapper = mountWithDrawer();
    await flushPromises();

    await wrapper.setData({ drawerOpen: true });
    await flushPromises();
    expect(bridge.sent).toContainEqual({ type: 'menu', open: true });

    bridge.emit(JSON.stringify({ type: 'close-menu' }));
    await flushPromises();
    expect((wrapper.vm as any).drawerOpen).toBe(false);
    expect(bridge.sent).toContainEqual({ type: 'menu', open: false });

    // Malformed or unexpected messages are ignored.
    await wrapper.setData({ drawerOpen: true });
    bridge.emit('not json');
    bridge.emit(JSON.stringify({ type: 'capabilities', version: 2, actions: ['auth-settings'] }));
    await flushPromises();
    expect((wrapper.vm as any).drawerOpen).toBe(true);
    expect(wrapper.findAll('[data-testid$="native-auth-settings"]')).toHaveLength(0);

    wrapper.destroy();
    expect(bridge.removeEventListener).toHaveBeenCalled();
  });
});

describe('Header draft B rows', () => {
  const views = [
    { hostname: 'phone', name: 'phone (Android)', type: 'android', pathUrl: '/activity/phone' },
    {
      hostname: 'laptop',
      name: 'A very long laptop name',
      type: 'default',
      pathUrl: '/activity/laptop',
    },
  ];
  beforeEach(async () => {
    setActivePinia(createPinia());
    const { useSettingsStore } = await import('~/stores/settings');
    useSettingsStore().devmode = false;
  });

  async function drawer(path = '/activity/phone/day/2026-12-29') {
    const wrapper = shallowMount(Header, {
      mocks: { $isAndroid: false, $t: key => key, $route: { path } },
      stubs: {
        'notice-bell': true,
        'b-navbar': passthroughStub,
        'b-navbar-nav': passthroughStub,
        'b-collapse': passthroughStub,
        'b-sidebar': passthroughStub,
        'b-nav-item': passthroughStub,
        'b-nav-item-dropdown': passthroughStub,
        'b-dropdown-item': passthroughStub,
        'b-navbar-brand': true,
        'b-navbar-toggle': true,
        icon: true,
      },
    });
    await flushPromises();
    await wrapper.setData({ activityViews: views });
    return wrapper;
  }

  test('selected Activity moves to the device when expanded', async () => {
    const wrapper = await drawer();
    const parent = wrapper.find('[data-testid="phone-activity-toggle"]');
    expect(parent.classes()).toContain('selected');
    await parent.trigger('click');
    expect(parent.classes()).not.toContain('selected');
    expect(parent.attributes('aria-expanded')).toBe('true');
    const devices = wrapper.findAll('[data-testid="phone-device"]');
    expect(devices.at(0).classes()).toContain('selected');
    expect(devices.at(1).classes()).not.toContain('selected');
    wrapper.destroy();
  });

  test('a single device is a plain Activity link', async () => {
    const wrapper = await drawer();
    await wrapper.setData({ activityViews: views.slice(0, 1) });
    expect(wrapper.find('[data-testid="phone-activity-toggle"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="phone-activity-link"]').attributes('to')).toBe(
      '/activity/phone'
    );
    wrapper.destroy();
  });

  test('This phone requires the hostname reported by the native app', async () => {
    const wrapper = await drawer();
    await wrapper.find('[data-testid="phone-activity-toggle"]').trigger('click');
    expect(wrapper.find('[data-testid="phone-menu"]').text()).not.toContain('nav.thisPhone');
    await wrapper.setData({ nativeHostname: 'phone' });
    expect(wrapper.findAll('[data-testid="phone-device"]').at(0).text()).toBe('nav.thisPhone');
    expect(wrapper.findAll('[data-testid="phone-device"]').at(1).text()).toBe(views[1].name);
    wrapper.destroy();
  });

  test('the logging switch follows capabilities and is not optimistically toggled', async () => {
    const wrapper = await drawer();
    expect(wrapper.find('[data-testid="phone-logging"]').exists()).toBe(false);
    await wrapper.setData({ nativeActions: ['pause-logging'], drawerOpen: true });
    const toggle = wrapper.find('[data-testid="phone-logging"]');
    expect(toggle.attributes('aria-checked')).toBe('true');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-checked')).toBe('true');
    expect((wrapper.vm as any).drawerOpen).toBe(true);
    await wrapper.setData({ nativeActions: ['resume-logging'] });
    expect(toggle.attributes('aria-checked')).toBe('false');
    wrapper.destroy();
  });

  test('browser menu omits native footer and preserves developer tools', async () => {
    const wrapper = await drawer('/query');
    expect(wrapper.find('.phone-footer').exists()).toBe(false);
    expect(wrapper.find('[data-testid="phone-tools-toggle"]').classes()).toContain('selected');
    await wrapper.find('[data-testid="phone-tools-toggle"]').trigger('click');
    expect(wrapper.find('[data-testid="phone-tool-query"]').classes()).toContain('selected');
    expect(wrapper.find('[data-testid="phone-tool-trends"]').exists()).toBe(false);

    const { useSettingsStore } = await import('~/stores/settings');
    useSettingsStore().devmode = true;
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="phone-tool-trends"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="phone-tool-graph"]').exists()).toBe(true);
    wrapper.destroy();
  });
});
