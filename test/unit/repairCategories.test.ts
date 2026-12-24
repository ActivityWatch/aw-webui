import { createPinia, setActivePinia } from 'pinia';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';

const mockGetSettings = jest.fn();
jest.mock('~/util/awclient', () => ({
  getClient: () => ({ get_settings: mockGetSettings, req: { post: jest.fn(), defaults: {} } }),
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
