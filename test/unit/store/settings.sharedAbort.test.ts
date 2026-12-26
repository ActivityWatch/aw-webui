import { createPinia } from 'pinia';
import { createClient, getClient } from '~/util/awclient';
import { useSettingsStore } from '~/stores/settings';

// Real AWClient and axios instance; only the transport adapter is faked. Like
// the XHR adapter it honours config.signal. Announce GETs after installing the
// abort listener so tests can cancel a specific in-flight request without sleeps.
let serverSettings: Record<string, any>;
let gets: number;
let issuedGets: number;
let cancelledGets: number;
let onGet: (request: number) => void;
let failGets: number;

function installAdapter() {
  getClient().req.defaults.adapter = (config: any) =>
    new Promise((resolve, reject) => {
      const url: string = config.url;
      const method = (config.method || 'get').toLowerCase();
      const respond = () => {
        if (method === 'post' && url.startsWith('/0/settings/')) {
          serverSettings[url.replace('/0/settings/', '')] = JSON.parse(config.data);
          return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
        }
        gets++;
        if (failGets > 0) {
          failGets--;
          const e: any = new Error('Network Error');
          e.code = 'ERR_NETWORK';
          e.config = config;
          throw e;
        }
        const data = JSON.parse(JSON.stringify(serverSettings));
        return { data, status: 200, statusText: 'OK', headers: {}, config };
      };
      const t = setTimeout(() => {
        config.signal?.removeEventListener('abort', abort);
        try {
          resolve(respond());
        } catch (e) {
          reject(e);
        }
      }, 0);
      // Hoisted so the timer callback can unregister it before it is declared.
      function abort() {
        clearTimeout(t);
        config.signal?.removeEventListener('abort', abort);
        if (method === 'get') cancelledGets++;
        const e: any = new Error('canceled');
        e.code = 'ERR_CANCELED';
        e.config = config;
        reject(e);
      }
      config.signal?.addEventListener('abort', abort);
      if (method === 'get') onGet(++issuedGets);
    });
}

const dismissed = { isEnabled: false, minTotalSeconds: 3600, minRatio: 0.3 };

describe('settings writes vs. the Activity view aborting the shared client', () => {
  beforeEach(() => {
    serverSettings = {};
    gets = 0;
    issuedGets = 0;
    cancelledGets = 0;
    onGet = jest.fn();
    failGets = 0;
    localStorage.clear();
    createClient(true);
    installAdapter();
    jest.spyOn(console, 'log').mockImplementation(jest.fn());
    jest.spyOn(console, 'info').mockImplementation(jest.fn());
  });

  afterEach(() => jest.restoreAllMocks());

  test('an abort during the pre-save settings read does not lose the write', async () => {
    const store = useSettingsStore(createPinia());
    await store.load();
    // GET 1 loaded the store; GET 2 is the pre-save read. Changing the date or
    // host runs activity.ensure_loaded() -> getClient().abort().
    onGet = request => {
      if (request === 2) getClient().abort();
    };
    await expect(
      store.update({ uncategorizedNotificationData: dismissed })
    ).resolves.toBeUndefined();
    expect(cancelledGets).toBe(1);
    expect(issuedGets).toBe(4);
    expect(gets).toBe(3);
    expect(serverSettings.uncategorizedNotificationData).toEqual(dismissed);
    expect(store.uncategorizedNotificationData).toEqual(dismissed);
  });

  test('an abort during the post-save reload does not reject the write', async () => {
    const store = useSettingsStore(createPinia());
    await store.load();
    // GET 1 loaded the store; GET 2 is the pre-save read; GET 3 is the reload.
    onGet = request => {
      if (request === 3) getClient().abort();
    };
    await expect(
      store.update({ uncategorizedNotificationData: dismissed })
    ).resolves.toBeUndefined();
    expect(cancelledGets).toBe(1);
    expect(issuedGets).toBe(4);
    expect(gets).toBe(3);
    expect(serverSettings.uncategorizedNotificationData).toEqual(dismissed);
    expect(store.uncategorizedNotificationData).toEqual(dismissed);
  });

  test('other transport errors still reject the save without a retry', async () => {
    const store = useSettingsStore(createPinia());
    await store.load();
    const before = gets;
    failGets = 1;
    await expect(store.update({ uncategorizedNotificationData: dismissed })).rejects.toThrow(
      'Network Error'
    );
    expect(gets - before).toBe(1);
    expect(serverSettings.uncategorizedNotificationData).toBeUndefined();
  });
});
