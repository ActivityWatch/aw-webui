import {
  clearPresetCategorySetsCache,
  getPresetCategorySets,
  parsePresetCategorySets,
  PRESET_GLOBAL_NAME,
} from '~/util/presetCategories';

describe('parsePresetCategorySets field rules', () => {
  test('preserves rules with a pattern per field', () => {
    const sets = parsePresetCategorySets([
      {
        id: 'p',
        categories: [
          { name: ['A'], rule: { type: 'regex', regex: 'x' } },
          { name: ['F'], rule: { type: 'regex', regex: '', fields: { app: 'Code' } } },
        ],
      },
    ]);
    expect(sets[0].categories.map(c => c.name[0])).toEqual(['A', 'F']);
    expect(sets[0].categories[1].rule).toEqual({
      type: 'regex',
      regex: '',
      fields: { app: 'Code' },
    });
  });

  test('normalizes and validates rules with a pattern per field', () => {
    const sets = parsePresetCategorySets([
      {
        id: 'fields',
        categories: [
          {
            name: ['Missing regex'],
            rule: {
              type: 'regex',
              fields: { app: 'Code', title: 'project' },
              ignore_case: true,
              priority: 5,
            },
          },
          { name: ['Bad field regex'], rule: { type: 'regex', regex: '', fields: { app: '[' } } },
          {
            name: ['JS only field regex'],
            rule: { type: 'regex', regex: '', fields: { title: '(?<year>\\d{4})' } },
          },
          { name: ['Empty fields'], rule: { type: 'regex', regex: '', fields: { app: '' } } },
          {
            name: ['Combined regex'],
            rule: { type: 'regex', regex: 'x', fields: { app: 'Code' } },
          },
          {
            name: ['Combined select keys'],
            rule: { type: 'regex', fields: { app: 'Code' }, select_keys: ['title'] },
          },
        ],
      },
    ]);
    expect(sets[0].categories.map(c => c.name[0])).toEqual(['Missing regex']);
    expect(sets[0].categories[0].rule).toEqual({
      type: 'regex',
      regex: '',
      fields: { app: 'Code', title: 'project' },
      ignore_case: true,
      priority: 5,
    });
  });
});

describe('getPresetCategorySets field rules', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)[PRESET_GLOBAL_NAME];
    clearPresetCategorySetsCache();
  });

  test('does not share field patterns with its cache', () => {
    (globalThis as Record<string, unknown>)[PRESET_GLOBAL_NAME] = [
      {
        id: 'fields',
        categories: [
          { name: ['Code'], rule: { type: 'regex', regex: '', fields: { app: 'Code' } } },
        ],
      },
    ];
    clearPresetCategorySetsCache();

    const first = getPresetCategorySets();
    const fields = first[0].categories[0].rule.fields;
    expect(fields).toEqual({ app: 'Code' });
    if (fields) fields.app = 'mutated';

    expect(getPresetCategorySets()[0].categories[0].rule.fields).toEqual({ app: 'Code' });
  });
});
