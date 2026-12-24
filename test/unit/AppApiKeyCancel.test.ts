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

function mountApp() {
  return shallowMount(App as any, { localVue, i18n, mocks: { $route: { meta: {} } }, stubs });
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

  test.each([false, true])('reports non-auth errors to Vue (retry: %s)', async retry => {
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
      wrapper.destroy();
    } finally {
      Vue.config.errorHandler = previousGlobal;
      localVue.config.errorHandler = previousLocal;
    }
  });
});
