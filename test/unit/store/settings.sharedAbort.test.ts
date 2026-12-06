import { createPinia } from 'pinia';
import { createClient, getClient } from '~/util/awclient';
import { useSettingsStore } from '~/stores/settings';

// Real AWClient and axios instance; only the transport adapter is faked. Like
// the XHR adapter it honours config.signal, and it adds a little latency so a
// view can abort the shared client while a settings request is in flight.
let serverSettings: Record<string, any>;
let gets: number;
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
        try {
          resolve(respond());
        } catch (e) {
          reject(e);
        }
      }, 20);
      config.signal?.addEventListener('abort', () => {
        clearTimeout(t);
        const e: any = new Error('canceled');
        e.code = 'ERR_CANCELED';
        e.config = config;
        reject(e);
      });
    });
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const dismissed = { isEnabled: false, minTotalSeconds: 3600, minRatio: 0.3 };

describe('settings writes vs. the Activity view aborting the shared client', () => {
  beforeEach(() => {
    serverSettings = {};
    gets = 0;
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
    const save = store.update({ uncategorizedNotificationData: dismissed });
    // Changing the date or host runs activity.ensure_loaded() -> getClient().abort().
    await sleep(5);
    getClient().abort();
    await expect(save).resolves.toBeUndefined();
    expect(serverSettings.uncategorizedNotificationData).toEqual(dismissed);
    expect(store.uncategorizedNotificationData).toEqual(dismissed);
  });

  test('an abort during the post-save reload does not reject the write', async () => {
    const store = useSettingsStore(createPinia());
    await store.load();
    const save = store.update({ uncategorizedNotificationData: dismissed });
    // Pre-save GET ends at ~20ms, the POST at ~40ms; the reload GET is in flight.
    await sleep(50);
    getClient().abort();
    await expect(save).resolves.toBeUndefined();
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
