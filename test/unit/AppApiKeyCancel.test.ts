const mockGetSettings = jest.fn();
const mockGetInfo = jest.fn();
jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    get_settings: mockGetSettings,
    req: { defaults: { timeout: 0 }, post: jest.fn() },
  }),
}));
jest.mock('~/stores/server', () => ({ useServerStore: () => ({ getInfo: mockGetInfo }) }));

import Vue from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createLocalVue, shallowMount } from '@vue/test-utils';

import App from '~/App.vue';
import { i18n } from '~/i18n';
import asyncErrorCapturedMixin from '~/mixins/asyncErrorCaptured';

const localVue = createLocalVue();
localVue.mixin(asyncErrorCapturedMixin);

const stubs = [
  'aw-header',
  'aw-footer',
  'error-boundary',
  'user-satisfaction-poll',
  'new-release-notification',
  'notice-host',
  'router-view',
  'b-button',
];

const flush = async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  await Vue.nextTick();
};

// What the 401 interceptor rethrows after the API key prompt is cancelled.
const unauthorized = () => Object.assign(new Error('401'), { response: { status: 401 } });

function mountApp(mocks = {}) {
  return shallowMount(App as any, {
    localVue,
    i18n,
    mocks: { $route: { meta: {} }, $router: { onReady: ready => ready() }, ...mocks },
    stubs,
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  mockGetSettings.mockReset();
  mockGetInfo.mockReset().mockResolvedValue(undefined);
  jest.spyOn(console, 'log').mockImplementation(jest.fn());
});
afterEach(() => jest.restoreAllMocks());

describe('capability probe startup ordering', () => {
  test.each([false, true])('waits for the probe before mounting views (retry: %s)', async retry => {
    if (retry) mockGetSettings.mockRejectedValueOnce(unauthorized());
    mockGetSettings.mockResolvedValue({});
    let finishProbe: () => void;
    mockGetInfo.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          finishProbe = resolve;
        })
    );
    const wrapper = mountApp();
    await flush();
    if (retry) {
      expect(mockGetInfo).not.toHaveBeenCalled();
      wrapper.find('b-button-stub').vm.$emit('click');
      await flush();
    }
    expect(mockGetInfo).toHaveBeenCalledTimes(1);
    expect(wrapper.find('#wrapper').exists()).toBe(false);
    finishProbe();
    await flush();
    expect(wrapper.find('#wrapper').exists()).toBe(true);
    expect(mockGetInfo).toHaveBeenCalledTimes(1);
    wrapper.destroy();
  });
});

describe('cancelled API key prompt', () => {
  test('shows a retry message instead of a blank page, and retrying loads the app', async () => {
    mockGetSettings.mockRejectedValueOnce(unauthorized()).mockResolvedValue({});
    const wrapper = mountApp();
    await flush();

    expect(wrapper.find('#wrapper').exists()).toBe(false);
    expect(wrapper.text()).toContain(i18n.t('apiToken.cancelled'));
    const retry = wrapper.find('b-button-stub');
    expect(retry.exists()).toBe(true);

    // The button re-issues the settings request, which re-opens the prompt.
    retry.vm.$emit('click');
    await flush();

    expect(mockGetSettings).toHaveBeenCalledTimes(2);
    expect(wrapper.find('#wrapper').exists()).toBe(true);
    expect(wrapper.text()).not.toContain(i18n.t('apiToken.cancelled'));
    wrapper.destroy();
  });

  test.each([false, true])(
    'reports non-auth errors to Vue and on the page (retry: %s)',
    async retry => {
      const failure = new Error('network down');
      if (retry) mockGetSettings.mockRejectedValueOnce(unauthorized());
      mockGetSettings.mockRejectedValue(failure);
      jest.spyOn(console, 'error').mockImplementation(jest.fn());
      const errors: unknown[] = [];
      const previousGlobal = Vue.config.errorHandler;
      const previousLocal = localVue.config.errorHandler;
      Vue.config.errorHandler = localVue.config.errorHandler = err => {
        errors.push(err);
      };
      try {
        const wrapper = mountApp();
        await flush();
        if (retry) {
          expect(errors).toEqual([]);
          wrapper.find('b-button-stub').vm.$emit('click');
          await flush();
        }
        expect(errors).toEqual([failure]);
        expect(wrapper.text()).not.toContain(i18n.t('apiToken.cancelled'));

        // Not a blank page: say what is wrong and offer another try.
        expect(wrapper.text()).toContain(i18n.t('startError.title'));
        mockGetSettings.mockResolvedValue({});
        wrapper.find('b-button-stub').vm.$emit('click');
        await flush();
        expect(wrapper.find('#wrapper').exists()).toBe(true);
        expect(wrapper.text()).not.toContain(i18n.t('startError.title'));
        wrapper.destroy();
      } finally {
        Vue.config.errorHandler = previousGlobal;
        localVue.config.errorHandler = previousLocal;
      }
    }
  );
});

describe('start page chosen in another browser', () => {
  test.each([
    ['/', '/home', ['/timeline']],
    ['/', '/timeline', []],
    // A link or bookmark to a page wins over the start page.
    [undefined, '/home', []],
  ])('redirected from %s to %s: replaces with %j', async (redirectedFrom, fullPath, expected) => {
    mockGetSettings.mockResolvedValue({ landingpage: '/timeline' });
    const replace = jest.fn().mockResolvedValue(undefined);
    const wrapper = mountApp({
      $route: { meta: {}, redirectedFrom, fullPath },
      $router: { replace, onReady: ready => ready() },
    });
    await flush();

    expect(replace.mock.calls.map(([to]) => to)).toEqual(expected);
    expect(wrapper.find('#wrapper').exists()).toBe(true);
    wrapper.destroy();
  });

  test('waits for the first page when the server answers before it is loaded', async () => {
    mockGetSettings.mockResolvedValue({ landingpage: '/timeline' });
    const replace = jest.fn().mockResolvedValue(undefined);
    let ready: () => void;
    // vue-router's start route: no redirectedFrom yet.
    const $route: any = { meta: {}, fullPath: '/' };
    const wrapper = mountApp({ $route, $router: { replace, onReady: cb => (ready = cb) } });
    await flush();
    expect(replace).not.toHaveBeenCalled();

    Object.assign($route, { redirectedFrom: '/', fullPath: '/home' });
    ready();
    await flush();
    expect(replace).toHaveBeenCalledWith('/timeline');
    wrapper.destroy();
  });

  test('a first page that fails to load does not leave the app blank', async () => {
    mockGetSettings.mockResolvedValue({ landingpage: '/timeline' });
    const wrapper = mountApp({
      $router: { replace: jest.fn(), onReady: (_ready, failed) => failed(new Error('chunk')) },
    });
    await flush();
    expect(wrapper.find('#wrapper').exists()).toBe(true);
    wrapper.destroy();
  });
});
