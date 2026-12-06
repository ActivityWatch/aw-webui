import { createPinia } from 'pinia';
import { useSettingsStore } from '~/stores/settings';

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

  test('two different values quickly: last value must win', async () => {
    const store = useSettingsStore(createPinia());
    await store.load();
    const first = store.update({ startOfWeek: 'Sunday' });
    await delay(2);
    const second = store.update({ startOfWeek: 'Saturday' });
    await Promise.all([first, second]);
    expect(server.startOfWeek).toBe('Saturday');
    expect(store.startOfWeek).toBe('Saturday');
  });
});
