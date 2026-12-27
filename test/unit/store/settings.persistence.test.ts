import axios from 'axios';
import { createPinia } from 'pinia';
import { useSettingsStore } from '~/stores/settings';
import { i18n } from '~/i18n';

const mockGetSettings = jest.fn();
const mockPost = jest.fn();
const mockDefaults = { timeout: 0 };

jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    get_settings: mockGetSettings,
    req: { post: mockPost, defaults: mockDefaults },
  }),
}));

// Model the JSON transport boundary: stores must not share object references
// with each other or with the server.
const jsonCopy = value => JSON.parse(JSON.stringify(value));

describe('settings persistence scope', () => {
  let server: Record<string, any>;
  const newSession = () => useSettingsStore(createPinia());
  const postedKeys = () => mockPost.mock.calls.map(([url]) => url.replace('/0/settings/', ''));

  beforeEach(() => {
    server = { theme: 'auto', startOfWeek: 'Monday', futureSetting: { enabled: true } };
    localStorage.clear();
    i18n.locale = 'en';
    mockDefaults.timeout = 0;
    mockGetSettings.mockReset().mockImplementation(async () => jsonCopy(server));
    mockPost.mockReset().mockImplementation(async (url, value) => {
      server[url.replace('/0/settings/', '')] = jsonCopy(value);
      return {};
    });
  });

  test('a delayed read cannot undo a newer supporter save', async () => {
    server.supporter = false;
    const store = newSession();
    await store.load();
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const oldSettings = jsonCopy(server);
    mockGetSettings.mockImplementationOnce(async () => {
      await gate;
      return oldSettings;
    });

    const homeReload = store.load();
    await store.update({ supporter: true });
    expect(store.supporter).toBe(true);
    release();
    await homeReload;

    expect(server.supporter).toBe(true);
    expect(store.supporter).toBe(true);
  });

  test('newer reads supersede older responses within a store, not across sessions', async () => {
    const a = newSession();
    const b = newSession();
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const oldSettings = jsonCopy(server);
    mockGetSettings.mockImplementationOnce(async () => {
      await gate;
      return oldSettings;
    });
    const older = a.load();
    server.theme = 'dark';
    await a.load();
    // Loading another session must not invalidate a's latest response.
    await b.load();
    release();
    await older;

    expect(a.theme).toBe('dark');
    expect(b.theme).toBe('dark');
  });

  test("a read in another session does not discard this session's pending refresh", async () => {
    const a = newSession();
    const b = newSession();
    server.theme = 'dark';
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    mockGetSettings.mockImplementationOnce(async () => {
      await gate;
      return jsonCopy(server);
    });
    const pendingRead = a.load();
    await b.load();
    release();
    await pendingRead;

    expect(a.loaded).toBe(true);
    expect(a.theme).toBe('dark');
    expect(b.theme).toBe('dark');
  });

  test('a stale session writes only its intended key and reloads confirmed unrelated settings', async () => {
    const a = newSession();
    const b = newSession();
    await a.load();
    await b.load();

    await a.update({ theme: 'dark' });
    expect(b.theme).toBe('auto');
    server.futureSetting.enabled = false;
    expect(b.$state['futureSetting']).toEqual({ enabled: true });
    mockPost.mockClear();
    await b.update({ startOfWeek: 'Sunday' });

    expect(postedKeys()).toEqual(['startOfWeek']);
    expect(server).toEqual({
      theme: 'dark',
      startOfWeek: 'Sunday',
      futureSetting: { enabled: false },
    });
    expect(b.theme).toBe('dark');
    expect(b.startOfWeek).toBe('Sunday');
    expect(localStorage.getItem('theme')).toBe('dark');
  });

  test('same-key updates remain last-writer-wins, including a return to the stale local value', async () => {
    const a = newSession();
    const b = newSession();
    await a.load();
    await b.load();
    await a.update({ theme: 'dark' });
    mockPost.mockClear();

    await b.update({ theme: 'auto' });

    expect(postedKeys()).toEqual(['theme']);
    expect(server.theme).toBe('auto');
  });

  test('fresh and same-session updates preserve earlier preferences and skip unchanged values', async () => {
    const a = newSession();
    await a.update({ theme: 'dark' });
    const fresh = newSession();
    await fresh.update({ startOfWeek: 'Sunday' });
    await fresh.update({ startOfDay: '05:00' });
    mockPost.mockClear();
    await fresh.update({ startOfWeek: 'Sunday' });

    expect(postedKeys()).toEqual([]);
    expect(server).toMatchObject({ theme: 'dark', startOfWeek: 'Sunday', startOfDay: '05:00' });
  });

  test('overlapping saves retain intended values after another save reloads the store', async () => {
    const store = newSession();
    await store.load();
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const firstRead = new Promise<void>(resolve => {
      releaseFirst = resolve;
    });
    const secondRead = new Promise<void>(resolve => {
      releaseSecond = resolve;
    });
    mockGetSettings
      .mockImplementationOnce(async () => {
        await firstRead;
        return jsonCopy(server);
      })
      .mockImplementationOnce(async () => {
        await secondRead;
        return jsonCopy(server);
      });

    const first = store.update({ theme: 'dark' });
    const second = store.update({ startOfWeek: 'Sunday' });
    releaseFirst();
    await first;
    expect(server).toMatchObject({ theme: 'dark', startOfWeek: 'Monday' });
    // The first save's reload must not hide the second edit from auto-save callers.
    expect(store.startOfWeek).toBe('Sunday');
    releaseSecond();
    await second;

    expect(postedKeys()).toEqual(['theme', 'startOfWeek']);
    expect(server).toMatchObject({ theme: 'dark', startOfWeek: 'Sunday' });
    expect(store.startOfWeek).toBe('Sunday');
  });

  test('a save captures nested values before transport waits and later local edits', async () => {
    const store = newSession();
    await store.load();
    store.$patch({ newReleaseCheckData: { timesChecked: 2 } });
    let release!: () => void;
    const read = new Promise<void>(resolve => {
      release = resolve;
    });
    mockGetSettings.mockImplementationOnce(async () => {
      await read;
      return jsonCopy(server);
    });

    const saving = store.save(['newReleaseCheckData']);
    store.newReleaseCheckData.timesChecked = 3;
    release();
    await saving;

    expect(postedKeys()).toEqual(['newReleaseCheckData']);
    expect(server.newReleaseCheckData.timesChecked).toBe(2);
    expect(store.newReleaseCheckData.timesChecked).toBe(2);
  });

  test('a rejected update propagates and its intended value can be retried without stale writes', async () => {
    const a = newSession();
    const b = newSession();
    await a.load();
    await b.load();
    await a.update({ theme: 'dark' });
    mockPost.mockClear();
    mockPost.mockRejectedValueOnce(new Error('offline'));

    await expect(b.update({ startOfWeek: 'Sunday' })).rejects.toThrow('offline');
    expect(b.startOfWeek).toBe('Sunday');
    expect(server.startOfWeek).toBe('Monday');
    expect(server.theme).toBe('dark');

    await b.save(['startOfWeek']);

    expect(postedKeys()).toEqual(['startOfWeek', 'startOfWeek']);
    expect(server).toMatchObject({ theme: 'dark', startOfWeek: 'Sunday' });
    expect(b.theme).toBe('dark');
  });

  test('a partial multi-key failure can retry the same update without reposting confirmed keys', async () => {
    const store = newSession();
    await store.load();
    const update = { startOfWeek: 'Sunday', startOfDay: '05:00' };
    mockPost
      .mockImplementationOnce(async (url, value) => {
        server[url.replace('/0/settings/', '')] = jsonCopy(value);
        return {};
      })
      .mockRejectedValueOnce(new Error('offline'));

    await expect(store.update(update)).rejects.toThrow('offline');
    expect(server.startOfDay).toBe('05:00');
    expect(server.startOfWeek).toBe('Monday');
    server.theme = 'dark';
    mockPost.mockClear();

    await store.update(update);

    expect(postedKeys()).toEqual(['startOfWeek']);
    expect(server).toMatchObject({ theme: 'dark', ...update });
  });

  test('empty updates and empty explicit saves never write unrelated differences', async () => {
    const store = newSession();
    await store.load();
    server.theme = 'dark';
    await store.update({});
    store.theme = 'light';
    await store.save([]);

    expect(postedKeys()).toEqual([]);
    expect(store.theme).toBe('dark');
  });

  test('save without keys retains full-state persistence and omits never-stored alerts', async () => {
    const store = newSession();
    await store.load();
    store.$patch({ theme: 'dark', landingpage: '/activity', durationDefault: 3600 });
    await store.save();

    expect(server).toMatchObject({
      theme: 'dark',
      landingpage: '/activity',
      durationDefault: 3600,
    });
    expect(server.alerts).toBeUndefined();
    expect(store.hasStoredAlerts).toBe(false);
    expect(localStorage.getItem('theme')).toBe('dark');
    expect(localStorage.getItem('landingpage')).toBe('/activity');
    expect(postedKeys().some(key => key.startsWith('_'))).toBe(false);
  });

  test('load with save migrates local settings and persists defaults without seeding alerts', async () => {
    server = {};
    localStorage.setItem('startOfWeek', 'Sunday');
    localStorage.setItem('locale', 'de');
    localStorage.setItem('requestTimeout', '45');
    const store = newSession();
    await store.load({ save: true });

    expect(server).toMatchObject({ startOfWeek: 'Sunday', locale: 'de', startOfDay: '04:00' });
    expect(server.alerts).toBeUndefined();
    expect(store.hasStoredAlerts).toBe(false);
    expect(i18n.locale).toBe('de');
    expect(mockDefaults.timeout).toBe(45000);
  });

  test('explicit empty alerts become stored only after a successful retry', async () => {
    const store = newSession();
    await store.load();
    mockPost.mockRejectedValueOnce(new Error('offline'));
    await expect(store.update({ alerts: [] })).rejects.toThrow('offline');
    expect(store.hasStoredAlerts).toBe(false);
    expect(server.alerts).toBeUndefined();

    await store.update({ alerts: [] });

    expect(postedKeys()).toEqual(['alerts', 'alerts']);
    expect(server.alerts).toEqual([]);
    expect(store.hasStoredAlerts).toBe(true);
    store.theme = 'dark';
    await store.save();
    expect(store.hasStoredAlerts).toBe(true);
  });

  test('scoped updates retain locale, timeout and early-render cache effects', async () => {
    const store = newSession();
    await store.update({
      locale: 'de',
      requestTimeout: 45,
      theme: 'dark',
      landingpage: '/activity',
    });

    expect(postedKeys().sort()).toEqual(['landingpage', 'locale', 'requestTimeout', 'theme']);
    expect(i18n.locale).toBe('de');
    expect(mockDefaults.timeout).toBe(45000);
    expect(localStorage.getItem('theme')).toBe('dark');
    expect(localStorage.getItem('landingpage')).toBe('/activity');
  });

  test('saves before loading and private keys remain excluded', async () => {
    const store = newSession();
    await store.save(['theme']);
    expect(mockGetSettings).not.toHaveBeenCalled();
    expect(mockPost).not.toHaveBeenCalled();
    await store.load();
    await store.save(['_loaded', '_storedKeys']);
    expect(mockPost).not.toHaveBeenCalled();
  });

  test('a landing page chosen in another browser reaches this one on load', async () => {
    localStorage.setItem('landingpage', '/buckets');
    server.landingpage = '/timeline';
    await newSession().load();
    expect(localStorage.getItem('landingpage')).toBe('/timeline');
  });

  test('a server without a landing page leaves the local copy alone', async () => {
    localStorage.setItem('landingpage', '/buckets');
    await newSession().load();
    expect(localStorage.getItem('landingpage')).toBe('/buckets');
  });

  test.each(['Zoom', '2048', 'true', 'null', '"Meet"', '[1]'])(
    'the pattern %s is stored and read back as typed',
    async pattern => {
      // Real axios, so its own serialization is part of the test.
      const http = axios.create({
        adapter: async config => {
          server[config.url.replace('/0/settings/', '')] = JSON.parse(config.data);
          return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
        },
      });
      mockPost.mockImplementation((url, value, config) => http.post(url, value, config));
      await newSession().update({ always_active_pattern: pattern });
      expect(server.always_active_pattern).toBe(pattern);

      const reloaded = newSession();
      await reloaded.load();
      expect(reloaded.always_active_pattern).toBe(pattern);
    }
  );

  test('a save repeated after a new API key stores the same value', async () => {
    const { installUnauthorizedHandler } = jest.requireActual('~/util/awclient');
    let rejected = 0;
    const http = axios.create({
      adapter: async config => {
        const response = { data: {}, status: 200, statusText: 'OK', headers: {}, config };
        if (!rejected++) {
          throw Object.assign(new Error('401'), { config, response: { ...response, status: 401 } });
        }
        server[config.url.replace('/0/settings/', '')] = JSON.parse(config.data);
        return response;
      },
    });
    installUnauthorizedHandler({ req: http }, async () => 'new-key');
    mockPost.mockImplementation((url, value, config) => http.post(url, value, config));

    const views = [{ id: 'summary', name: 'Summary', elements: [] }];
    await newSession().update({ views });
    expect(rejected).toBe(2);
    expect(server.views).toEqual(views);
  });

  test.each([
    [2048, '2048'],
    [true, 'true'],
    [[1], '[1]'],
    [null, ''],
  ])('an already stored pattern %j is read as the text %j', async (stored, text) => {
    server.always_active_pattern = stored;
    const store = newSession();
    await store.load();
    expect(store.always_active_pattern).toBe(text);
  });
});
