jest.mock('aw-client', () => ({
  AWClient: jest.fn().mockImplementation(() => ({
    req: {
      defaults: {
        headers: {
          common: {},
        },
      },
      interceptors: {
        response: { use: jest.fn() },
      },
    },
  })),
}));

describe('awclient auth bootstrap', () => {
  let AWClient;
  let createClient,
    deleteEvent,
    getApiTokenFromLocation,
    getStoredApiToken,
    loadApiTokenFromBrowser;

  beforeEach(async () => {
    jest.resetModules();
    ({ AWClient } = await import('aw-client'));
    ({
      createClient,
      deleteEvent,
      getApiTokenFromLocation,
      getStoredApiToken,
      loadApiTokenFromBrowser,
    } = await import('~/util/awclient'));
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  test('reads token from the URL query string', () => {
    expect(getApiTokenFromLocation({ search: '?token=secret&foo=bar' })).toBe('secret');
    expect(getApiTokenFromLocation({ search: '?token=   ' })).toBeNull();
    expect(getApiTokenFromLocation({ search: '?foo=bar' })).toBeNull();
  });

  test('loads token from URL, stores it for the tab, and strips it from the address bar', () => {
    window.history.replaceState({}, '', '/settings?token=secret&foo=bar#hash');

    expect(loadApiTokenFromBrowser()).toBe('secret');
    expect(getStoredApiToken()).toBe('secret');
    expect(window.location.pathname).toBe('/settings');
    expect(window.location.search).toBe('?foo=bar');
    expect(window.location.hash).toBe('#hash');
  });

  test('falls back to the stored token when the URL has none', () => {
    sessionStorage.setItem('aw-api-token', 'stored-secret');

    expect(loadApiTokenFromBrowser()).toBe('stored-secret');
  });

  test('createClient applies the Bearer token to default request headers', () => {
    window.history.replaceState({}, '', '/?token=secret');

    const client = createClient(true);

    expect(AWClient).toHaveBeenCalledWith(
      'aw-webui',
      expect.objectContaining({
        baseURL: 'http://127.0.0.1:5666',
        testing: true,
      })
    );
    expect(client.req.defaults.headers.common.Authorization).toBe('Bearer secret');
    expect(window.location.search).toBe('');
    expect(client.req.interceptors.response.use).toHaveBeenCalledTimes(1);
  });

  test('checks the API response before treating a delete as successful', async () => {
    const request = jest.fn().mockResolvedValue({ data: { success: 1 } });
    const client: any = {
      req: { delete: request },
      controller: { signal: undefined },
      queryCache: { old: 'answer' },
    };

    await expect(deleteEvent(client, 'bucket', 42)).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledWith('/0/buckets/bucket/events/42', { signal: undefined });
    expect(client.queryCache).toEqual({});

    request.mockResolvedValueOnce({ data: { success: 0 } });
    await expect(deleteEvent(client, 'bucket', 42)).rejects.toThrow('Some deletions failed.');
  });

  test.each([
    ['/', ''],
    ['/awdash/', '/awdash'],
  ])('a released page opened at %s sends its requests below that path', (pathname, baseURL) => {
    window.history.replaceState({}, '', pathname);
    (globalThis as any).PRODUCTION = true;
    try {
      createClient(true);
    } finally {
      delete (globalThis as any).PRODUCTION;
    }

    expect(AWClient).toHaveBeenCalledWith('aw-webui', expect.objectContaining({ baseURL }));
  });

  test('reads a one-time code from the URL fragment, not the query string', () => {
    const { getOneTimeCodeFromLocation } = require('~/util/awclient');
    expect(getOneTimeCodeFromLocation({ hash: '#code=abc123' })).toBe('abc123');
    expect(getOneTimeCodeFromLocation({ hash: '#/activity' })).toBeNull();
    expect(getOneTimeCodeFromLocation({ hash: '' })).toBeNull();
  });

  test('still finds the code after the router has put a slash in front of it', () => {
    const Vue = require('vue').default || require('vue');
    const VueRouter = require('vue-router').default || require('vue-router');
    const { getOneTimeCodeFromLocation } = require('~/util/awclient');
    Vue.use(VueRouter);
    window.history.replaceState({}, '', '/#code=abc123');
    // Hash mode, like src/route.ts, which main.ts imports before it reads the code.
    new VueRouter({ routes: [] });

    expect(window.location.hash).toBe('#/code=abc123');
    expect(getOneTimeCodeFromLocation(window.location)).toBe('abc123');
  });

  test('redeems the code for the key, stores it for the tab and clears the address', async () => {
    const { redeemOneTimeCode } = require('~/util/awclient');
    window.history.replaceState({}, '', '/?foo=bar#code=abc123');
    const client = createClient(true);
    client.req.post = jest.fn().mockResolvedValue({ data: { token: 'secret' } });

    await expect(redeemOneTimeCode(client)).resolves.toBe('secret');

    expect(client.req.post).toHaveBeenCalledWith(
      '/0/auth/exchange',
      { code: 'abc123' },
      expect.anything()
    );
    expect(client.req.defaults.headers.common.Authorization).toBe('Bearer secret');
    expect(getStoredApiToken()).toBe('secret');
    expect(window.location.search).toBe('?foo=bar');
    expect(window.location.hash).toBe('');
  });

  test('an unreachable server leaves the client without a key and the address clean', async () => {
    const { redeemOneTimeCode } = require('~/util/awclient');
    window.history.replaceState({}, '', '/#code=abc123');
    const client = createClient(true);
    client.req.post = jest.fn().mockRejectedValue(new Error('Network Error'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(redeemOneTimeCode(client)).resolves.toBeNull();

    expect(client.req.defaults.headers.common.Authorization).toBeUndefined();
    expect(getStoredApiToken()).toBeNull();
    expect(window.location.hash).toBe('');
    warn.mockRestore();
  });

  test('an exchange failure logs only the message, not axios request data containing the code', async () => {
    const axios = require('axios').default || require('axios');
    const { redeemOneTimeCode } = require('~/util/awclient');
    window.history.replaceState({}, '', '/#code=synthetic-private-code');
    const client = { req: axios.create() };
    client.req.defaults.adapter = async (config: any) => {
      throw new axios.AxiosError('Network Error', 'ERR_NETWORK', config);
    };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      await expect(redeemOneTimeCode(client)).resolves.toBeNull();
      expect(warn).toHaveBeenCalledWith(
        'Could not exchange the one-time code for an API key:',
        'Network Error'
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain('synthetic-private-code');
      expect(window.location.hash).toBe('');
      expect(getStoredApiToken()).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  test('a used code does not wait for the key prompt, which mounts only afterwards', async () => {
    const axios = require('axios').default || require('axios');
    const { installUnauthorizedHandler, redeemOneTimeCode } = require('~/util/awclient');
    window.history.replaceState({}, '', '/#/code=used');
    const askForToken = jest.fn(() => new Promise<string | null>(() => undefined));
    // A real axios instance with the real 401 handler, unlike the mocked client above.
    const client = { req: axios.create() };
    client.req.defaults.adapter = async (config: any) => {
      const response = { status: 401, data: { message: 'used' }, headers: {}, config };
      if (config.validateStatus(401)) return response;
      throw Object.assign(new Error('401'), { config, response });
    };
    installUnauthorizedHandler(client, askForToken);

    const outcome = await Promise.race([
      redeemOneTimeCode(client),
      new Promise(resolve => setTimeout(() => resolve('still waiting'), 500)),
    ]);

    expect(outcome).toBeNull();
    expect(askForToken).not.toHaveBeenCalled();
  });

  test('does nothing when there is no code', async () => {
    const { redeemOneTimeCode } = require('~/util/awclient');
    const client = createClient(true);
    client.req.post = jest.fn();

    await expect(redeemOneTimeCode(client)).resolves.toBeNull();
    expect(client.req.post).not.toHaveBeenCalled();
  });
});
