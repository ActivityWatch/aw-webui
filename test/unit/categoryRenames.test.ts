import { createPinia, setActivePinia } from 'pinia';
import { useCategoryStore } from '~/stores/categories';
import { Category } from '~/util/classes';
import { moveSettingsPaths } from '~/util/categoryRenames';

let mockServer: Record<string, any>;
const mockUpdate = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
jest.mock('~/stores/settings', () => ({
  useSettingsStore: () => ({ update: mockUpdate, $patch: mockPatch, alerts: ['stored'] }),
}));
jest.mock('~/util/awclient', () => ({
  getClient: () => ({ get_settings: async () => mockServer, req: { post: mockPost } }),
}));
// Run the real helper: only bypass its guard against writing in tests.
jest.mock('~/util/classes', () => {
  const actual = jest.requireActual('~/util/classes');
  return {
    ...actual,
    saveCategories: (...args) => {
      const env = process.env.NODE_ENV;
      process.env.NODE_ENV = 'development';
      try {
        return actual.saveCategories(...args);
      } finally {
        process.env.NODE_ENV = env;
      }
    },
  };
});
// Settings updates other than the categories themselves.
const movedUpdates = () => mockUpdate.mock.calls.map(c => c[0]).filter(p => !('classes' in p));

const category = (...name: string[]): Category => ({ name, rule: { type: 'none' } });
const goal = (...path: string[]) => ({ name: 'goal', category: path, goal: 60 });

let store: ReturnType<typeof useCategoryStore>;
const rename = (from: string[], to: string[]) =>
  store.updateClass({ ...store.get_category(from), name: to });

beforeEach(() => {
  mockServer = {};
  mockUpdate.mockReset().mockResolvedValue(undefined);
  mockPatch.mockReset();
  mockPost.mockReset().mockResolvedValue(undefined);
  setActivePinia(createPinia());
  store = useCategoryStore();
  store.load([category('Work'), category('Work', 'Code'), category('Media')]);
});

test('a goal on a child follows a renamed parent when categories are saved', async () => {
  mockServer = { alerts: [goal('Work', 'Code'), goal('Media')] };
  rename(['Work'], ['Job']);
  expect(mockUpdate).not.toHaveBeenCalled();

  await store.save();

  expect(movedUpdates()).toEqual([{ alerts: [goal('Job', 'Code'), goal('Media')] }]);
  expect(mockPost).not.toHaveBeenCalled();

  // Applied once: the next save has nothing to move.
  await store.save();
  expect(movedUpdates()).toHaveLength(1);
});

test('hidden categories and notification alerts follow a move to a new parent', async () => {
  const reminder = { label: null, thresholds_minutes: [60], positive: true };
  mockServer = {
    activityHiddenCategories: [['Work', 'Code'], ['Work']],
    'aw-notify': {
      enabled: true,
      http_port: 5667,
      alerts: [
        { ...reminder, category: 'Work > Code' },
        { ...reminder, category: 'All' },
      ],
    },
  };
  rename(['Work', 'Code'], ['Media', 'Code']);
  await store.save();

  expect(movedUpdates()).toEqual([{ activityHiddenCategories: [['Media', 'Code'], ['Work']] }]);
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockPost.mock.calls[0].slice(0, 2)).toEqual([
    '/0/settings/aw-notify',
    {
      enabled: true,
      http_port: 5667,
      alerts: [
        { ...reminder, category: 'Media > Code' },
        { ...reminder, category: 'All' },
      ],
    },
  ]);
});

test('discarded renames move nothing', async () => {
  mockServer = { alerts: [goal('Work')] };
  rename(['Work'], ['Job']);
  store.load([category('Work')]);
  await store.save();
  expect(movedUpdates()).toEqual([]);
});

test('a failed update is reported and retried by the next save', async () => {
  mockServer = { alerts: [goal('Work')] };
  mockUpdate.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'));
  rename(['Work'], ['Job']);
  await expect(store.save()).rejects.toThrow('offline');
  expect(store.classes_unsaved_changes).toBe(true);
  // The store goes back to what the server still holds.
  expect(mockPatch).toHaveBeenCalledWith({ alerts: ['stored'] });

  await store.save();
  expect(movedUpdates()).toEqual(Array(2).fill({ alerts: [goal('Job')] }));
  expect(store.classes_unsaved_changes).toBe(false);
});

test('a save queued behind a failed one applies the renames of both', async () => {
  mockServer = { alerts: [goal('Work')] };
  mockUpdate.mockRejectedValueOnce(new Error('offline'));
  rename(['Work'], ['Job']);
  const first = store.save();
  rename(['Job'], ['Career']);
  const second = store.save();

  await expect(first).rejects.toThrow('offline');
  await second;
  expect(movedUpdates()).toEqual([{ alerts: [goal('Career')] }]);
});

test('a retry does not move a path that the failed save already moved', async () => {
  const reminder = { label: null, thresholds_minutes: [60], positive: true };
  mockServer = {
    alerts: [goal('Work')],
    'aw-notify': { alerts: [{ ...reminder, category: 'Work' }] },
  };
  mockUpdate.mockImplementation(async patch => Object.assign(mockServer, patch));
  mockPost.mockRejectedValueOnce(new Error('offline'));
  // Swap Work and Media.
  rename(['Work'], ['Tmp']);
  rename(['Media'], ['Work']);
  rename(['Tmp'], ['Media']);
  await expect(store.save()).rejects.toThrow('offline');
  await store.save();

  expect(mockServer.alerts).toEqual([goal('Media')]);
  expect(mockPost.mock.calls[1][1]).toEqual({ alerts: [{ ...reminder, category: 'Media' }] });
});

test('renames apply in order and match whole segments', () => {
  const settings = { alerts: [goal('A', 'x'), goal('AB')], activityHiddenCategories: null };
  const renames = [
    { from: ['A'], to: ['B'] },
    { from: ['B', 'x'], to: ['C'] },
  ];
  expect(moveSettingsPaths(settings, renames)).toEqual({ alerts: [goal('C'), goal('AB')] });
});

test('the reserved "All" of a notification alert is not a category', () => {
  const settings = { 'aw-notify': { alerts: [{ category: 'All' }, { category: 'All > x' }] } };
  expect(moveSettingsPaths(settings, [{ from: ['All'], to: ['Everything'] }])).toEqual({
    'aw-notify': { alerts: [{ category: 'All' }, { category: 'Everything > x' }] },
  });
});

describe('with two category sets', () => {
  beforeEach(() => {
    mockServer = { alerts: [goal('Work')] };
    store.category_sets = [
      { id: 'a', categories: [category('Work')] },
      { id: 'b', categories: [category('Work')] },
    ];
    store.active_set_ids = ['a'];
    store.discardChanges();
    rename(['Work'], ['Job']);
  });

  test.each([
    ['deleting the renamed set', () => store.deleteSet('a')],
    ['switching to the other set', () => store.switchToSet('b')],
  ])('%s leaves goals on the name that is still in use', async (_name, change) => {
    change();
    await store.save();
    expect(movedUpdates()).toEqual([]);
  });

  test.each([
    ['back to the renamed set', ['b', 'a'], [{ alerts: [goal('Job')] }]],
    ['back and forth again', ['b', 'a', 'b'], []],
  ])('switching to the other set and %s', async (_name, sets: string[], moved) => {
    for (const id of sets) store.switchToSet(id);
    await store.save();
    expect(movedUpdates()).toEqual(moved);
  });

  test('a rename in each set follows the set that is active at the save', async () => {
    store.switchToSet('b');
    rename(['Work'], ['Office']);
    store.switchToSet('a');
    await store.save();
    expect(movedUpdates()).toEqual([{ alerts: [goal('Job')] }]);
  });

  test('a rename that no longer applies does not take the others with it', async () => {
    store.load([category('Work'), category('Media')]);
    mockServer = { alerts: [goal('Work'), goal('Media')] };
    rename(['Work'], ['Job']);
    rename(['Media'], ['Film']);
    store.removeClass(store.get_category(['Film']).id);
    store.setActiveSets(['a', 'b']);
    await store.save();
    expect(movedUpdates()).toEqual([{ alerts: [goal('Job'), goal('Media')] }]);
  });

  test('a child moved out of a deleted parent keeps the parent rename it needs', async () => {
    store.load([category('Work'), category('Work', 'Code'), category('Media')]);
    mockServer = { alerts: [goal('Work', 'Code')] };
    rename(['Work'], ['Job']);
    rename(['Job', 'Code'], ['Media', 'Code']);
    store.removeClass(store.get_category(['Job']).id);
    store.setActiveSets(['a', 'b']);
    await store.save();
    expect(movedUpdates()).toEqual([{ alerts: [goal('Media', 'Code')] }]);
  });

  test('a category renamed twice and deleted leaves no goal on a name it had in between', async () => {
    store.category_sets = [
      { id: 'a', categories: [category('Work')] },
      { id: 'b', categories: [category('Job')] },
    ];
    store.discardChanges();
    rename(['Work'], ['Job']);
    rename(['Job'], ['Career']);
    store.removeClass(store.get_category(['Career']).id);
    store.setActiveSets(['a', 'b']);
    await store.save();
    expect(movedUpdates()).toEqual([]);
  });

  test('a name that is freed and used again does not catch the first goal', async () => {
    store.load([category('Work'), category('Media')]);
    mockServer = { alerts: [goal('Work'), goal('Media')] };
    rename(['Work'], ['Job']);
    rename(['Job'], ['Career']);
    rename(['Media'], ['Job']);
    rename(['Job'], ['Film']);
    store.removeClass(store.get_category(['Career']).id);
    store.setActiveSets(['a', 'b']);
    await store.save();
    expect(movedUpdates()).toEqual([{ alerts: [goal('Work'), goal('Film')] }]);
  });

  test('a rename in the other set after switching to it moves the goal', async () => {
    store.switchToSet('b');
    rename(['Work'], ['Office']);
    await store.save();
    expect(movedUpdates()).toEqual([{ alerts: [goal('Office')] }]);
  });

  test('adding a second set keeps the move', async () => {
    store.setActiveSets(['a', 'b']);
    await store.save();
    expect(movedUpdates()).toEqual([{ alerts: [goal('Job')] }]);
  });
});
