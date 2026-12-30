const mockGetSettings = jest.fn();
const mockPost = jest.fn();
jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    get_settings: mockGetSettings,
    req: { post: mockPost, defaults: { timeout: 0 } },
  }),
}));

import { createPinia, setActivePinia } from 'pinia';
import { useSettingsStore } from '~/stores/settings';
import { useViewsStore } from '~/stores/views';
import QueryExplorerComponent from '~/views/QueryExplorer.vue';
import { withTabLock } from '~/util/tabLock';

const QueryExplorer: any = QueryExplorerComponent;
const copy = value => JSON.parse(JSON.stringify(value));

// One lock per name, granted in order, as the browser does across tabs.
function fakeLocks() {
  const tails: Record<string, Promise<unknown>> = {};
  return {
    request: (name: string, task: () => Promise<unknown>) => {
      const run = (tails[name] || Promise.resolve()).then(task);
      tails[name] = run.catch(() => undefined);
      return run;
    },
  };
}

let server: Record<string, any>;
beforeEach(() => {
  server = { views: [{ id: 'summary', name: 'Summary', elements: [] }], saved_queries: [] };
  localStorage.clear();
  mockGetSettings.mockReset().mockImplementation(async () => copy(server));
  mockPost.mockReset().mockImplementation(async (url, value) => {
    server[url.replace('/0/settings/', '')] = copy(value);
  });
  Object.defineProperty(navigator, 'locks', { value: fakeLocks(), configurable: true });
  jest.spyOn(console, 'log').mockImplementation(jest.fn());
});
afterEach(() => {
  delete (navigator as any).locks;
  jest.restoreAllMocks();
});

// A tab has its own stores; the server and the locks are shared.
function openTab() {
  const pinia = createPinia();
  setActivePinia(pinia);
  return { settings: useSettingsStore(pinia), views: useViewsStore(pinia) };
}

test('two tabs that save a query at the same moment keep both', async () => {
  const save = (name: string) => {
    const vm = { settingsStore: openTab().settings, saved_query_error: '' };
    return QueryExplorer.methods.persistSavedQueries.call(vm, current => [
      ...current,
      { id: name, name, query_code: 'RETURN = 1;' },
    ]);
  };
  expect(await Promise.all([save('a'), save('b')])).toEqual([true, true]);
  expect(server.saved_queries.map(q => q.id)).toEqual(['a', 'b']);
});

test('two tabs that add a view at the same moment keep both', async () => {
  const tabs = [openTab(), openTab()];
  for (const { settings, views } of tabs) {
    await settings.load();
    views.loadViews(settings.views);
  }
  // The views store looks up the active settings store when an action starts.
  const add = ({ settings, views }, id: string) => {
    setActivePinia((settings as any)._p);
    return views.saveNewView({ id, name: id, elements: [] });
  };
  await Promise.all([add(tabs[0], 'a'), add(tabs[1], 'b')]);
  expect(server.views.map(v => v.id)).toEqual(['summary', 'a', 'b']);
});

test('a failed task releases the lock, and a browser without locks still runs it', async () => {
  await expect(withTabLock('x', () => Promise.reject(new Error('offline')))).rejects.toThrow(
    'offline'
  );
  expect(await withTabLock('x', async () => 1)).toBe(1);
  delete (navigator as any).locks;
  expect(await withTabLock('x', async () => 2)).toBe(2);
});
