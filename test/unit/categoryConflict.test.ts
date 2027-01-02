import { createPinia, setActivePinia } from 'pinia';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import type { Category } from '~/util/classes';

const clone = value => JSON.parse(JSON.stringify(value));
let mockServer: Record<string, any>;
const mockGetSettings = jest.fn(async () => clone(mockServer));
const mockPost = jest.fn(async (path, value) => {
  mockServer[path.split('/').pop()] = clone(value);
});
jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    get_settings: mockGetSettings,
    req: { post: mockPost, defaults: {} },
  }),
}));
const category = (name: string): Category => ({
  name: [name],
  rule: { type: 'regex', regex: name.toLowerCase() },
});
const originalEnv = process.env.NODE_ENV;
beforeEach(() => {
  process.env.NODE_ENV = 'development';
  localStorage.clear();
  mockPost.mockClear();
  mockGetSettings.mockReset().mockImplementation(async () => clone(mockServer));
  mockServer = {
    category_sets: [{ id: 'default', categories: [category('Work')] }],
    active_set_ids: ['default'],
    classes: [category('Work')],
  };
});
afterEach(() => {
  process.env.NODE_ENV = originalEnv;
});

async function editor() {
  // Create stores as in the production bundle, without development devtools'
  // per-action Proxy wrappers. Still exercise the real persistence code below.
  process.env.NODE_ENV = 'test';
  const pinia = createPinia();
  setActivePinia(pinia);
  const settings = useSettingsStore(pinia);
  await settings.load();
  const categories = useCategoryStore(pinia);
  categories.load();
  process.env.NODE_ENV = 'development';
  return { settings, categories };
}

// Different Pinia roots model independently loaded browser tabs/native windows.
test('a stale editor cannot erase categories imported and saved by another window', async () => {
  const first = await editor();
  const second = await editor();
  second.categories.importSetOnTop('imported', [category('Custom')]);
  await second.categories.save();
  const newer = clone(mockServer);
  mockPost.mockClear();

  first.categories.updateClass({
    ...first.categories.get_category(['Work']),
    rule: { type: 'regex', regex: 'edited' },
  });
  await expect(first.categories.save()).rejects.toThrow(/changed.*(window|tab|elsewhere)/i);
  expect(mockPost).not.toHaveBeenCalled();
  expect(mockServer).toEqual(newer);
  expect(first.categories.get_category(['Work']).rule.regex).toBe('edited');
  expect(first.categories.hasUnsavedChanges).toBe(true);
});

test.each(['classes', 'category_sets', 'active_set_ids'])(
  'a change to %s alone blocks every category POST',
  async key => {
    const { categories } = await editor();
    mockServer[key] =
      key === 'classes'
        ? [category('New')]
        : key === 'category_sets'
        ? [{ id: 'new', categories: [category('New')] }]
        : ['new'];
    const newer = clone(mockServer);
    categories.addClass(category('Draft'));
    await expect(categories.save()).rejects.toThrow(/changed/);
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockServer).toEqual(newer);
    expect(categories.get_category(['Draft']).name).toEqual(['Draft']);
  }
);

test('an unrelated preference reload cannot rebase a stale category draft', async () => {
  const { categories, settings } = await editor();
  mockServer.classes.push(category('Remote'));
  mockServer.category_sets[0].categories.push(category('Remote'));
  await settings.update({ theme: 'dark' }); // Reload observes Remote, editor has not.
  mockPost.mockClear();
  categories.addClass(category('Draft'));
  await expect(categories.save()).rejects.toThrow(/changed/);
  expect(mockPost).not.toHaveBeenCalled();
  expect(mockServer.theme).toBe('dark');
  expect(mockServer.classes.map(c => c.name)).toContainEqual(['Remote']);
});

test('unrelated server preferences do not cause category conflicts', async () => {
  const { categories } = await editor();
  mockServer.theme = 'dark';
  categories.addClass(category('Draft'));
  await categories.save();
  expect(mockServer.theme).toBe('dark');
  expect(mockServer.classes.map(c => c.name)).toContainEqual(['Draft']);
});

test('missing server category keys still allow migrating localStorage categories', async () => {
  mockServer = {};
  localStorage.setItem('classes', JSON.stringify([category('Local')]));
  const { categories } = await editor();
  categories.addClass(category('Draft'));
  await categories.save();
  expect(mockServer.classes.map(c => c.name)).toEqual([['Local'], ['Draft']]);
  categories.addClass(category('Second'));
  await categories.save();
  expect(mockServer.classes.map(c => c.name)).toContainEqual(['Second']);
});

test('raw damaged categories can be repaired and saved without a false conflict', async () => {
  mockServer = { classes: [{ name: [null, 'Work'], rule: { type: 'regex', regex: 'code' } }] };
  const { categories } = await editor();
  categories.addClass(category('Draft'));
  await categories.save();
  expect(mockServer.classes.map(c => c.name)).toEqual([['Work'], ['Draft']]);
});

test('queued edits use the successful predecessor as their server baseline', async () => {
  const { categories } = await editor();
  categories.addClass(category('First'));
  const first = categories.save();
  categories.addClass(category('Second'));
  const second = categories.save();
  await Promise.all([first, second]);
  expect(mockServer.classes.map(c => c.name)).toEqual([['Work'], ['First'], ['Second']]);
  expect(categories.hasUnsavedChanges).toBe(false);
});

test('a rejected write retains its draft and permits a retry when nothing was written', async () => {
  const { categories } = await editor();
  categories.addClass(category('Draft'));
  mockPost.mockRejectedValueOnce(new Error('offline'));
  await expect(categories.save()).rejects.toThrow('offline');
  expect(categories.hasUnsavedChanges).toBe(true);
  await categories.save();
  expect(mockServer.classes.map(c => c.name)).toContainEqual(['Draft']);
  expect(categories.hasUnsavedChanges).toBe(false);
});

test('a partial write can finish when every server key matches the baseline or intent', async () => {
  const { categories } = await editor();
  categories.addClass(category('Draft'));
  mockPost
    .mockImplementationOnce(async (path, value) => {
      mockServer[path.split('/').pop()] = clone(value);
    })
    .mockRejectedValueOnce(new Error('offline'));
  await expect(categories.save()).rejects.toThrow('offline');
  await categories.save();
  expect(mockServer.classes.map(c => c.name)).toEqual([['Work'], ['Draft']]);
  expect(mockServer.category_sets[0].categories.map(c => c.name)).toEqual([['Work'], ['Draft']]);
  expect(categories.hasUnsavedChanges).toBe(false);
});

test('discard after a conflict adopts the newer categories and their matching baseline', async () => {
  const { categories } = await editor();
  mockServer.classes.push(category('Remote'));
  mockServer.category_sets[0].categories.push(category('Remote'));
  categories.addClass(category('Discarded'));
  await expect(categories.save()).rejects.toThrow(/changed/);
  categories.load(); // Same action as CategorizationSettings' Discard button.
  expect(categories.get_category(['Remote']).name).toEqual(['Remote']);
  categories.addClass(category('Kept'));
  await categories.save();
  expect(mockServer.classes.map(c => c.name)).toEqual([['Work'], ['Remote'], ['Kept']]);
});

test('a reference-rename failure can retry its already saved category payload', async () => {
  mockServer.alerts = [{ name: 'goal', category: ['Work'], goal: 60 }];
  const { categories } = await editor();
  categories.updateClass({ ...categories.get_category(['Work']), name: ['Job'] });
  const post = mockPost.getMockImplementation();
  mockPost.mockImplementation(async (path, value) => {
    if (path.endsWith('/alerts')) throw new Error('reference failed');
    return post(path, value);
  });
  await expect(categories.save()).rejects.toThrow('reference failed');
  mockPost.mockImplementation(post);
  await categories.save();
  expect(mockServer.alerts[0].category).toEqual(['Job']);
  expect(categories.hasUnsavedChanges).toBe(false);
});

test('a queued draft cannot rebase through a reload during a pending save', async () => {
  const { categories, settings } = await editor();
  let reject!: (error: Error) => void;
  const waiting = new Promise<void>((_resolve, rej) => {
    reject = rej;
  });
  mockPost.mockImplementationOnce(() => waiting);
  categories.addClass(category('First'));
  const first = categories.save().catch(error => error);
  categories.addClass(category('Queued'));
  const second = categories.save().catch(error => error);
  // Wait until the first request has passed its check and reached transport.
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mockPost).toHaveBeenCalledTimes(1);
  mockServer.classes.push(category('Remote'));
  mockServer.category_sets[0].categories.push(category('Remote'));
  await settings.load();
  categories.load();
  const adopted = clone(categories.server_snapshot);
  reject(new Error('offline'));
  expect(await first).toEqual(new Error('offline'));
  expect((await second).message).toMatch(/changed/);
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(categories.server_snapshot).toEqual(adopted);
  expect(categories.classes_unsaved_changes).toBe(true);
  expect(categories.hasUnsavedChanges).toBe(true);
  expect(mockServer.classes.map(c => c.name)).toEqual([['Work'], ['Remote']]);
});

test('Discard cannot combine an optimistic category draft with a newer server baseline', async () => {
  const { categories, settings } = await editor();
  let release!: (value: any) => void;
  mockGetSettings.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve;
      })
  );
  categories.addClass(category('Draft'));
  const saving = categories.save().catch(error => error);
  await new Promise(resolve => setTimeout(resolve, 0));
  mockServer.classes.push(category('Remote'));
  mockServer.category_sets[0].categories.push(category('Remote'));
  const newer = clone(mockServer);
  await settings.load(); // pendingValues retains Draft in the settings store.
  categories.load(); // A discard/remount while the save is pending.
  release(clone(mockServer));
  expect(await saving).toBeInstanceOf(Error);
  categories.addClass(category('SecondDraft'));
  mockPost.mockClear();
  await expect(categories.save()).rejects.toThrow(/changed/);
  expect(mockPost).not.toHaveBeenCalled();
  expect(mockServer).toEqual(newer);
});

test('a failed reload after successful category writes allows retrying rename references', async () => {
  mockServer.alerts = [{ name: 'goal', category: ['Work'], goal: 60 }];
  const { categories } = await editor();
  categories.updateClass({ ...categories.get_category(['Work']), name: ['Job'] });
  mockGetSettings
    .mockResolvedValueOnce(clone(mockServer))
    .mockRejectedValueOnce(new Error('reload offline'));
  await expect(categories.save()).rejects.toThrow('reload offline');
  expect(mockServer.classes[0].name).toEqual(['Job']);
  expect(mockServer.alerts[0].category).toEqual(['Work']);
  await categories.save();
  expect(mockServer.alerts[0].category).toEqual(['Job']);
  expect(categories.hasUnsavedChanges).toBe(false);
});

test('an older full settings response cannot undo a category recovery read', async () => {
  const { settings } = await editor();
  const old = clone(mockServer);
  old.saved_queries = [{ name: 'Remote query', query: 'RETURN [];' }];
  let release!: (value: any) => void;
  mockGetSettings.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve;
      })
  );
  const staleLoad = settings.load();
  mockServer.classes.push(category('Remote'));
  mockServer.category_sets[0].categories.push(category('Remote'));
  await settings.reloadCategorySettings();
  release(old);
  await staleLoad;
  expect(settings._serverCategorySettings).toEqual(mockServer);
  expect(settings.classes.map(c => c.name)).toContainEqual(['Remote']);
  expect(settings.saved_queries).toEqual(old.saved_queries);
});

test('partial retries compare JSON values when modal metadata contains undefined', async () => {
  const { categories } = await editor();
  categories.updateClass({
    ...categories.get_category(['Work']),
    data: { color: undefined, score: undefined },
  });
  mockPost
    .mockImplementationOnce(async (path, value) => {
      mockServer[path.split('/').pop()] = clone(value);
    })
    .mockRejectedValueOnce(new Error('offline'));
  await expect(categories.save()).rejects.toThrow('offline');
  await categories.save();
  expect(categories.hasUnsavedChanges).toBe(false);
});

test('editing again after an own partial write preserves and saves the newer draft', async () => {
  const { categories } = await editor();
  categories.addClass(category('Draft'));
  mockPost
    .mockImplementationOnce(async (path, value) => {
      mockServer[path.split('/').pop()] = clone(value);
    })
    .mockRejectedValueOnce(new Error('offline'));
  await expect(categories.save()).rejects.toThrow('offline');
  categories.addClass(category('Draft2'));
  await categories.save();
  expect(mockServer.classes.map(c => c.name)).toEqual([['Work'], ['Draft'], ['Draft2']]);
  expect(categories.hasUnsavedChanges).toBe(false);
});
