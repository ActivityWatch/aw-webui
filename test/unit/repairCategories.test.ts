import { createPinia, setActivePinia } from 'pinia';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { saveCategories } from '~/util/classes';
import { clearPresetCategorySetsCache, PRESET_GLOBAL_NAME } from '~/util/presetCategories';

const mockGetSettings = jest.fn();
const mockPost = jest.fn();
jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    get_settings: mockGetSettings,
    req: { post: mockPost, defaults: { timeout: 0 } },
  }),
}));

const regex = (pattern: string) => ({ type: 'regex', regex: pattern });

// Loads the settings the way the app does and returns what a query would contain.
async function queried(settings: Record<string, unknown>) {
  mockGetSettings.mockResolvedValue(JSON.parse(JSON.stringify(settings)));
  setActivePinia(createPinia());
  await useSettingsStore().load();
  const store = useCategoryStore();
  store.load();
  return store.classes_for_query;
}

describe('categories saved with null in the name or without a rule type (activitywatch#1355)', () => {
  beforeEach(() => {
    localStorage.clear();
    jest.spyOn(console, 'log').mockImplementation(jest.fn());
  });

  const damaged = [
    { id: 0, name: [null], rule: {} },
    { id: 1, name: [null, 'Programming'], rule: regex('GitHub') },
    { id: 2, name: ['Media'], rule: regex('VLC'), data: { color: '#F00' } },
  ];
  const repaired = [
    [['Programming'], regex('GitHub')],
    [['Media'], regex('VLC')],
  ];

  test('are repaired in the list of categories', async () => {
    expect(await queried({ classes: damaged })).toEqual(repaired);
  });

  test('are repaired in category sets', async () => {
    const category_sets = [{ id: 'default', categories: damaged }];
    expect(await queried({ category_sets, active_set_ids: ['default'] })).toEqual(repaired);
  });

  test('are repaired when they come from localStorage', async () => {
    localStorage.setItem('classes', JSON.stringify(damaged));
    expect(await queried({})).toEqual(repaired);
  });

  test('keep every pattern, also when the category was created again', async () => {
    const classes = [
      { name: [null, 'Work'], rule: regex('old') },
      { name: ['Work'], rule: regex('new') },
      { name: [null], rule: regex('nameless') },
    ];
    expect(await queried({ classes })).toEqual([
      [['Work (2)'], regex('old')],
      [['Work'], regex('new')],
      [['Unnamed'], regex('nameless')],
    ]);
  });

  test('keep subcategories under their renamed parent', async () => {
    const classes = [
      { name: [null, 'Work', 'Programming'], rule: regex('code') },
      { name: [null, 'Work'], rule: regex('old') },
      { name: ['Work'], rule: regex('new') },
    ];
    expect(await queried({ classes })).toEqual([
      [['Work (2)', 'Programming'], regex('code')],
      [['Work (2)'], regex('old')],
      [['Work'], regex('new')],
    ]);
  });

  test('stay under their parent when only their own name is missing', async () => {
    const classes = [
      { name: ['Work'], rule: regex('work') },
      { name: ['Work', null], rule: regex('nameless') },
      { name: ['Work', null, 'Coding'], rule: regex('code') },
      { name: ['Media', null], rule: {} },
    ];
    expect(await queried({ classes })).toEqual([
      [['Work'], regex('work')],
      [['Work', 'Unnamed'], regex('nameless')],
      [['Work', 'Coding'], regex('code')],
    ]);
  });

  test('get the same names in the list and in the sets', async () => {
    const active = [
      { name: ['Work'], rule: regex('new') },
      { name: [null, 'Work', 'Coding'], rule: regex('code') },
    ];
    const category_sets = [
      { id: 'default', categories: active },
      { id: 'inactive', categories: [{ name: [null, 'Work'], rule: regex('old') }] },
    ];
    await queried({ classes: active, category_sets, active_set_ids: ['default'] });
    const settings = useSettingsStore();
    expect(settings.classes).toEqual(settings.category_sets[0].categories);
  });

  test('do not hide a category of another active set', async () => {
    const category_sets = [
      { id: 'default', categories: [{ name: [null, 'Work'], rule: regex('old') }] },
      { id: 'other', categories: [{ name: ['Work'], rule: regex('new') }] },
    ];
    expect(await queried({ category_sets, active_set_ids: ['default', 'other'] })).toEqual([
      [['Work (2)'], regex('old')],
      [['Work'], regex('new')],
    ]);
  });

  test('do not hide a category of a preset set', async () => {
    const preset = { id: 'preset', categories: [{ name: ['Work'], rule: regex('new') }] };
    (globalThis as Record<string, unknown>)[PRESET_GLOBAL_NAME] = [preset];
    clearPresetCategorySetsCache();
    jest.spyOn(console, 'info').mockImplementation(jest.fn());
    try {
      const category_sets = [
        { id: 'default', categories: [{ name: [null, 'Work'], rule: regex('old') }] },
      ];
      expect(await queried({ category_sets, active_set_ids: ['default', 'preset'] })).toEqual([
        [['Work (2)'], regex('old')],
        [['Work'], regex('new')],
      ]);
    } finally {
      delete (globalThis as Record<string, unknown>)[PRESET_GLOBAL_NAME];
      clearPresetCategorySetsCache();
    }
  });

  test('stay deleted when they were deleted, and only those', async () => {
    const category_sets = [
      { id: 'default', categories: [], tombstones: ['[null,"Work"]', '["Games"]'] },
      {
        id: 'other',
        categories: [
          { name: [null, 'Work'], rule: regex('deleted') },
          { name: ['Games'], rule: regex('deleted') },
          { name: [null, 'Games'], rule: regex('kept') },
        ],
      },
    ];
    expect(await queried({ category_sets, active_set_ids: ['default', 'other'] })).toEqual([
      [['Games (2)'], regex('kept')],
    ]);
  });

  test('stay repaired after a rejected save', async () => {
    mockGetSettings.mockImplementation(async () => ({
      classes: JSON.parse(JSON.stringify(damaged)),
    }));
    mockPost.mockRejectedValue(new Error('offline'));
    setActivePinia(createPinia());
    const settings = useSettingsStore();
    await settings.load();
    // saveCategories skips persistence under NODE_ENV=test.
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      await expect(saveCategories([], [])).rejects.toThrow('offline');
    } finally {
      process.env.NODE_ENV = env;
    }
    expect(settings.classes.map(c => c.name)).toEqual([['Programming'], ['Media']]);
  });

  test('get the same name when only one of the two lists was saved', async () => {
    const broken = [{ name: [null, 'Work'], rule: regex('code') }];
    const fixed = [{ name: ['Work'], rule: regex('code') }];
    for (const [classes, categories] of [
      [fixed, broken],
      [broken, fixed],
    ]) {
      const category_sets = [{ id: 'default', categories }];
      expect(await queried({ classes, category_sets, active_set_ids: ['default'] })).toEqual([
        [['Work'], regex('code')],
      ]);
      expect(useSettingsStore().classes.map(c => c.name)).toEqual([['Work']]);
    }
  });

  test('get a rule type when they have none, which aw-server-rust requires', async () => {
    const classes = [
      { name: [null, 'Games'], rule: {} },
      { name: ['Work'], rule: { regex: 'Code' } },
    ];
    expect(await queried({ classes })).toEqual([
      [['Games'], { type: 'none' }],
      [['Work'], regex('Code')],
    ]);
  });

  test('intact categories stay as they are', async () => {
    const classes = [
      { id: 0, name: ['Work'], rule: { type: 'none' }, data: { score: 5 } },
      { id: 1, name: ['Work', 'null'], rule: regex('null') },
    ];
    await queried({ classes });
    expect(useSettingsStore().classes).toEqual(classes);
  });
});
