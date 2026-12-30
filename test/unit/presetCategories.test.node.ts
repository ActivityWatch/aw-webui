import { setActivePinia, createPinia } from 'pinia';

import {
  parsePresetCategorySets,
  getPresetCategorySets,
  clearPresetCategorySetsCache,
  PRESET_GLOBAL_NAME,
} from '~/util/presetCategories';
import {
  loadCategories,
  loadClasses,
  matchString,
  mergeCategorySets,
  getDefaultClasses,
  classifyEvents,
  defaultCategories,
  Category,
  CategorySet,
} from '~/util/classes';
import { useSettingsStore } from '~/stores/settings';
import { useCategoryStore } from '~/stores/categories';

const presetSet: CategorySet = {
  id: 'study',
  categories: [
    { name: ['Music & Audio'], rule: { type: 'regex', regex: '^Music & Audio$' } },
    { name: ['Video Streaming'], rule: { type: 'regex', regex: '^Video Streaming$' } },
    { name: ['Excluded'], rule: { type: 'regex', regex: '^Excluded$' } },
  ],
};

const extraSet: CategorySet = {
  id: 'extra',
  categories: [{ name: ['Extra'], rule: { type: 'regex', regex: '^Extra$' } }],
};

function setPresetGlobal(value: unknown) {
  if (value === undefined) {
    delete (globalThis as Record<string, unknown>)[PRESET_GLOBAL_NAME];
  } else {
    (globalThis as Record<string, unknown>)[PRESET_GLOBAL_NAME] = value;
  }
  clearPresetCategorySetsCache();
}

beforeEach(() => {
  setPresetGlobal(undefined);
  setActivePinia(createPinia());
});

afterAll(() => {
  setPresetGlobal(undefined);
});

describe('parsePresetCategorySets', () => {
  test('parses a JSON string holding a list of sets', () => {
    const sets = parsePresetCategorySets(JSON.stringify([presetSet]));
    expect(sets).toHaveLength(1);
    expect(sets[0].id).toEqual('study');
    expect(sets[0].categories).toHaveLength(3);
  });

  test('accepts an already-parsed value and a single set', () => {
    expect(parsePresetCategorySets([presetSet])).toHaveLength(1);
    expect(parsePresetCategorySets(presetSet)).toHaveLength(1);
  });

  test('returns empty list for absent or empty input', () => {
    expect(parsePresetCategorySets(undefined)).toEqual([]);
    expect(parsePresetCategorySets(null)).toEqual([]);
    expect(parsePresetCategorySets('')).toEqual([]);
    expect(parsePresetCategorySets('   ')).toEqual([]);
    expect(parsePresetCategorySets('[]')).toEqual([]);
  });

  test('never throws on malformed input', () => {
    expect(parsePresetCategorySets('not json')).toEqual([]);
    expect(parsePresetCategorySets(42)).toEqual([]);
    expect(parsePresetCategorySets([{ categories: [] }])).toEqual([]);
    expect(parsePresetCategorySets([{ id: 'x' }])).toEqual([]);
    expect(parsePresetCategorySets([{ id: '', categories: [] }])).toEqual([]);
  });

  test('drops invalid categories but keeps the valid ones', () => {
    const sets = parsePresetCategorySets([
      {
        id: 'mixed',
        categories: [
          { name: ['Good'], rule: { type: 'regex', regex: '^Good$' } },
          { name: [], rule: { type: 'regex', regex: 'x' } }, // empty name
          { name: ['Bad regex'], rule: { type: 'regex', regex: '[' } }, // uncompilable
          { name: ['JS only'], rule: { type: 'regex', regex: '(?<year>\\d{4})' } }, // invalid in Python
          { name: ['No rule'] }, // missing rule
          { name: ['Weird'], rule: { type: 'glob' } }, // unknown rule type
          'nonsense',
        ],
      },
    ]);
    expect(sets).toHaveLength(1);
    expect(sets[0].categories.map(c => c.name[0])).toEqual(['Good']);
  });

  test('drops sets left without any valid category', () => {
    expect(
      parsePresetCategorySets([{ id: 'empty', categories: [{ name: ['x'], rule: { type: 42 } }] }])
    ).toEqual([]);
  });

  test('normalizes legacy null rule type to none, and keeps data/ignore_case', () => {
    const sets = parsePresetCategorySets([
      {
        id: 'set',
        categories: [
          { name: ['Parent'], rule: { type: null } },
          {
            name: ['Child'],
            rule: { type: 'regex', regex: 'x', ignore_case: true },
            data: { color: '#FFF' },
          },
        ],
      },
    ]);
    expect(sets[0].categories[0].rule).toEqual({ type: 'none' });
    expect(sets[0].categories[1].rule.ignore_case).toBe(true);
    expect(sets[0].categories[1].data).toEqual({ color: '#FFF' });
  });

  test('preserves select_keys on regex rules and drops empty/duplicate lists', () => {
    const sets = parsePresetCategorySets([
      {
        id: 'set',
        categories: [
          {
            name: ['App only'],
            rule: { type: 'regex', regex: 'Chrome', select_keys: ['app'] },
          },
          {
            name: ['Empty keys'],
            rule: { type: 'regex', regex: 'x', select_keys: [] },
          },
          {
            name: ['Dup keys'],
            rule: { type: 'regex', regex: 'x', select_keys: ['title', 'app', 'title', ''] },
          },
        ],
      },
    ]);
    expect(sets[0].categories[0].rule.select_keys).toEqual(['app']);
    expect(sets[0].categories[1].rule.select_keys).toBeUndefined();
    expect(sets[0].categories[2].rule.select_keys).toEqual(['title', 'app']);
  });

  test('preserves integer priority and the weight alias on regex rules', () => {
    const sets = parsePresetCategorySets([
      {
        id: 'set',
        categories: [
          {
            name: ['Priority'],
            rule: { type: 'regex', regex: 'x', priority: 25 },
          },
          {
            name: ['Weight'],
            rule: { type: 'regex', regex: 'y', weight: -5 },
          },
        ],
      },
    ]);
    expect(sets[0].categories[0].rule.priority).toBe(25);
    expect(sets[0].categories[1].rule.priority).toBe(-5);
    expect(sets[0].categories[1].rule.weight).toBeUndefined();
  });

  test('drops preset categories with non-integer priority values', () => {
    const sets = parsePresetCategorySets([
      {
        id: 'set',
        categories: [
          {
            name: ['Bad'],
            rule: { type: 'regex', regex: 'x', priority: 1.5 },
          },
        ],
      },
    ]);
    expect(sets).toEqual([]);
  });

  test('keeps the first of duplicate set ids', () => {
    const sets = parsePresetCategorySets([
      presetSet,
      { id: 'study', categories: [{ name: ['Other'], rule: { type: 'none' } }] },
    ]);
    expect(sets).toHaveLength(1);
    expect(sets[0].categories).toHaveLength(3);
  });
});

describe('getPresetCategorySets', () => {
  test('is empty on a stock build', () => {
    expect(getPresetCategorySets()).toEqual([]);
  });

  test('reads presets injected on the global', () => {
    setPresetGlobal(JSON.stringify([presetSet]));
    expect(getPresetCategorySets().map(s => s.id)).toEqual(['study']);
  });

  test('does not hand out a mutable reference to its cache', () => {
    setPresetGlobal([presetSet]);
    const first = getPresetCategorySets();
    first[0].categories[0].name[0] = 'mutated';
    first[0].categories.pop();
    expect(getPresetCategorySets()[0].categories.map(c => c.name[0])).toEqual([
      'Music & Audio',
      'Video Streaming',
      'Excluded',
    ]);
  });
});

describe('mergeCategorySets', () => {
  const setA: CategorySet = {
    id: 'a',
    categories: [
      { name: ['Shared'], rule: { type: 'regex', regex: 'from-a' } },
      { name: ['OnlyA'], rule: { type: 'regex', regex: 'a' } },
    ],
  };
  const setB: CategorySet = {
    id: 'b',
    categories: [
      { name: ['Shared'], rule: { type: 'regex', regex: 'from-b' } },
      { name: ['OnlyB'], rule: { type: 'regex', regex: 'b' } },
    ],
  };

  test('first set wins on name collision', () => {
    const merged = mergeCategorySets([setA, setB]);
    const shared = merged.filter(c => c.name[0] === 'Shared');
    expect(shared).toHaveLength(1);
    expect(shared[0].rule.regex).toEqual('from-a');
  });

  test('priority follows argument order', () => {
    const merged = mergeCategorySets([setB, setA]);
    expect(merged.find(c => c.name[0] === 'Shared').rule.regex).toEqual('from-b');
  });

  test('keeps non-colliding categories from every set, in order', () => {
    const merged = mergeCategorySets([setA, setB]);
    expect(merged.map(c => c.name[0])).toEqual(['Shared', 'OnlyA', 'OnlyB']);
  });

  test('collision is on the full category path, not just the leaf name', () => {
    const merged = mergeCategorySets([
      { id: 'a', categories: [{ name: ['Work', 'Email'], rule: { type: 'regex', regex: 'a' } }] },
      { id: 'b', categories: [{ name: ['Comms', 'Email'], rule: { type: 'regex', regex: 'b' } }] },
    ]);
    expect(merged).toHaveLength(2);
  });

  test('only the primary masks inherited names, without masking its own categories', () => {
    const primary = {
      ...setA,
      tombstones: [JSON.stringify(['Shared']), JSON.stringify(['OnlyB'])],
    };
    const secondary = { ...setB, tombstones: [JSON.stringify(['OnlyA'])] };
    expect(mergeCategorySets([primary, secondary]).map(c => c.name[0])).toEqual([
      'Shared',
      'OnlyA',
    ]);
    // Masks are contextual: the untouched source can still be used alone.
    expect(mergeCategorySets([secondary]).map(c => c.name[0])).toEqual(['Shared', 'OnlyB']);
  });

  test('tombstones distinguish a literal separator from nested category paths', () => {
    const sets: CategorySet[] = [
      { id: 'mine', categories: [], tombstones: [JSON.stringify(['Work', 'Email'])] },
      {
        id: 'shared',
        categories: [
          { name: ['Work', 'Email'], rule: { type: 'none' } },
          { name: ['Work>Email'], rule: { type: 'none' } },
        ],
      },
    ];
    expect(mergeCategorySets(sets).map(c => c.name)).toEqual([['Work>Email']]);
  });

  test('keeps two categories with the same name from one set', () => {
    const merged = mergeCategorySets([
      {
        id: 'default',
        categories: [
          { name: ['Work'], rule: { type: 'regex', regex: 'aaa' } },
          { name: ['Work'], rule: { type: 'regex', regex: 'bbb' } },
        ],
      },
    ]);
    expect(merged.map(c => c.rule.regex)).toEqual(['aaa', 'bbb']);
  });

  test('a same-named category in one set still loses to an earlier set', () => {
    const merged = mergeCategorySets([
      { id: 'a', categories: [{ name: ['Work'], rule: { type: 'regex', regex: 'from-a' } }] },
      {
        id: 'b',
        categories: [
          { name: ['Work'], rule: { type: 'regex', regex: 'b1' } },
          { name: ['Work'], rule: { type: 'regex', regex: 'b2' } },
        ],
      },
    ]);
    expect(merged.map(c => c.rule.regex)).toEqual(['from-a']);
  });

  test('empty input yields no categories', () => {
    expect(mergeCategorySets([])).toEqual([]);
  });
});

describe('getDefaultClasses', () => {
  test('falls back to the built-in categories without presets', () => {
    expect(getDefaultClasses()).toEqual(defaultCategories);
  });

  test('uses the preset when the build ships one', () => {
    setPresetGlobal([presetSet]);
    expect(getDefaultClasses().map(c => c.name[0])).toEqual([
      'Music & Audio',
      'Video Streaming',
      'Excluded',
    ]);
  });

  test('uses only the first preset — the one activated on a fresh install', () => {
    // Otherwise "Restore defaults" + save would fold inactive presets into the
    // active set via syncToPrimarySet().
    setPresetGlobal([presetSet, extraSet]);
    expect(getDefaultClasses().map(c => c.name[0])).not.toContain('Extra');
  });

  test('restores the categories of the named preset set', () => {
    setPresetGlobal([presetSet, extraSet]);
    expect(getDefaultClasses('extra').map(c => c.name[0])).toEqual(['Extra']);
  });

  test('restores the built-in categories for a set the build does not ship', () => {
    // Never hand one set's categories to another set — the caller writes these
    // into the active set on save.
    setPresetGlobal([presetSet, extraSet]);
    expect(getDefaultClasses('my-own-set')).toEqual(defaultCategories);
  });
});

describe('loadCategories with presets', () => {
  const PRE_KATE_FIX =
    'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|kate|Ghidra|Scite|iTerm|Visual Studio Code';
  const PRE_WORD_BOUNDARY = PRE_KATE_FIX.replace('kate', '^kate$');
  test.each([
    ['pre-Kate-fix', PRE_KATE_FIX, false],
    ['pre-Kate-fix', PRE_KATE_FIX, true],
    ['pre-word-boundary', PRE_WORD_BOUNDARY, false],
    ['pre-word-boundary', PRE_WORD_BOUNDARY, true],
  ])(
    '%s defaults (%s) preserve preset activation unless customized (edited=%s)',
    (_name, programming, edited) => {
      setPresetGlobal([presetSet]);
      const oldRules: Record<string, string> = {
        Work: 'Google Docs|Google Sheets|libreoffice|ReText|TextEdit|^Pages$|Obsidian',
        'Work>Programming': programming + (edited ? '|Overleaf' : ''),
        'Work>Programming>ActivityWatch': 'ActivityWatch|aw-',
        'Work>Image': 'GIMP|Inkscape',
        'Media>Video': 'YouTube|Plex|VLC',
        'Comms>IM':
          'Messenger|Telegram|Signal|WhatsApp|Rambox|Slack|Riot|Element|Discord|Nheko|NeoChat|Mattermost|^Texts$',
      };
      const legacy = defaultCategories.map(c => {
        const regex = oldRules[c.name.join('>')];
        return regex !== undefined ? { ...c, rule: { ...c.rule, regex } } : c;
      });
      const expected = JSON.parse(JSON.stringify(legacy));
      const settingsStore = useSettingsStore();
      settingsStore.$patch({
        classes: legacy,
        category_sets: [],
        active_set_ids: ['default'],
        _storedKeys: ['classes', 'category_sets', 'active_set_ids'],
      });

      const { sets, activeIds } = loadCategories();
      expect(activeIds).toEqual(edited ? ['default'] : ['study']);
      if (edited) {
        // The edited rule is kept; the untouched `aw-` rule beside it is repaired.
        const cats = sets.find(s => s.id === 'default').categories;
        const loaded = Object.fromEntries(cats.map(c => [c.name.join('>'), c.rule.regex]));
        expect(loaded['Work>Programming']).toBe(programming + '|Overleaf');
        expect(loaded['Work>Programming>ActivityWatch']).toBe('ActivityWatch|\\baw-');
      }
      // Detection must not rewrite persisted rules, even when activating a preset.
      expect(settingsStore.classes).toEqual(expected);
    }
  );

  test('first run with no stored settings activates the presets', () => {
    setPresetGlobal([presetSet]);
    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['study']);
    expect(sets.map(s => s.id)).toEqual(['study']);
  });

  test('first run with multiple presets activates only the first (syncToPrimarySet invariant)', () => {
    const presetSet2: CategorySet = {
      id: 'work',
      categories: [{ name: ['Work'], rule: { type: 'regex', regex: '^Work$' } }],
    };
    setPresetGlobal([presetSet, presetSet2]);
    const { sets, activeIds } = loadCategories();
    // Only the first preset is active on first run — activating all would break
    // syncToPrimarySet, which skips sync when multiple sets are active, causing
    // category edits to be silently lost on reload.
    expect(activeIds).toEqual(['study']);
    // Both presets are available in the UI
    expect(sets.map(s => s.id)).toEqual(['study', 'work']);
  });

  test('first run without presets keeps the legacy default set', () => {
    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['default']);
    expect(sets).toHaveLength(1);
    expect(sets[0].categories).toEqual(defaultCategories);
  });

  test('a saved empty class list is kept instead of being replaced by the preset', () => {
    setPresetGlobal([presetSet]);
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: [],
      category_sets: [],
      active_set_ids: ['default'],
      _storedKeys: ['classes'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['default']);
    expect(sets.find(s => s.id === 'default').categories).toEqual([]);
    expect(sets.map(s => s.id)).toContain('study');
  });

  test('a user with stored classes keeps them; presets are available but inactive', () => {
    setPresetGlobal([presetSet]);
    const myClasses: Category[] = [{ name: ['Mine'], rule: { type: 'regex', regex: 'mine' } }];
    const settingsStore = useSettingsStore();
    settingsStore.$patch({ classes: myClasses, _storedKeys: ['classes'] });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['default']);
    expect(sets.find(s => s.id === 'default').categories).toEqual(myClasses);
    // still selectable by the user
    expect(sets.map(s => s.id)).toContain('study');
  });

  test('first-run settings.save of stock defaults does not let default beat the preset', () => {
    // ActivityWatch/activitywatch#1439: any settings.save() persists every key,
    // including classes=defaultCategories and active_set_ids=['default']. That
    // used to trip hasStoredCategories and wrap a competing `default` set.
    setPresetGlobal([presetSet]);
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: defaultCategories,
      category_sets: [],
      active_set_ids: ['default'],
      _storedKeys: ['classes', 'category_sets', 'active_set_ids'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['study']);
    expect(sets.map(s => s.id)).toEqual(['study']);
  });

  test('a recolored default category is kept as a custom taxonomy', () => {
    setPresetGlobal([presetSet]);
    const edited = defaultCategories.map(c =>
      c.name[0] === 'Work' && c.name.length === 1
        ? { ...c, data: { ...c.data, color: '#123456' } }
        : c
    );
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: edited,
      _storedKeys: ['classes'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['default']);
    expect(sets.find(s => s.id === 'default').categories).toEqual(edited);
  });

  test('a colorless copy of a colored preset is still an install default', () => {
    const coloredPreset: CategorySet = {
      id: 'study',
      categories: presetSet.categories.map(c => ({
        ...c,
        data: { color: '#ABCDEF' },
      })),
    };
    setPresetGlobal([coloredPreset]);
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: presetSet.categories, // no data.color
      _storedKeys: ['classes'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['study']);
    expect(sets.map(s => s.id)).toEqual(['study']);
  });

  test('editing the Uncategorized rule is kept as a custom taxonomy', () => {
    setPresetGlobal([presetSet]);
    const edited = defaultCategories.map(c =>
      c.name[0] === 'Uncategorized'
        ? { ...c, rule: { type: 'regex' as const, regex: 'SomeApp' } }
        : c
    );
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: edited,
      _storedKeys: ['classes'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['default']);
    expect(sets.find(s => s.id === 'default').categories).toEqual(edited);
  });

  test('edited default rules are kept even when category names still match', () => {
    // A user who only changed a regex must not be classified as unconfigured
    // and have that edit replaced by the shipped preset.
    setPresetGlobal([presetSet]);
    const edited = defaultCategories.map(c =>
      c.name[0] === 'Work' && c.name.length === 1
        ? { ...c, rule: { ...c.rule, regex: c.rule.regex + '|Overleaf' } }
        : c
    );
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: edited,
      category_sets: [],
      active_set_ids: ['default'],
      _storedKeys: ['classes', 'category_sets', 'active_set_ids'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['default']);
    expect(sets.find(s => s.id === 'default').categories).toEqual(edited);
    expect(sets.map(s => s.id)).toContain('study');
  });

  test('a score-only edit is kept as a custom taxonomy (greptile P1)', () => {
    // Users can persist a category's productivity score (data.score).
    // A taxonomy that differs from the install default only by score must be
    // treated as customized — not classified as unconfigured and replaced by
    // the shipped preset.
    setPresetGlobal([presetSet]);
    const edited = defaultCategories.map(c =>
      c.name[0] === 'Work' && c.name.length === 1
        ? { ...c, data: { ...(c.data ?? {}), score: 0.9 } }
        : c
    );
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: edited,
      category_sets: [],
      active_set_ids: ['default'],
      _storedKeys: ['classes', 'category_sets', 'active_set_ids'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['default']);
    expect(sets.find(s => s.id === 'default').categories).toEqual(edited);
    expect(sets.map(s => s.id)).toContain('study');
  });

  test('a cleared score (inherit parent) does not block preset activation (greptile P1 trade-off)', () => {
    // "Inherit parent score" stores an undefined score, which is indistinguishable
    // from a legacy entry persisted before scores existed.  We cannot tell
    // them apart in storage, so we treat both as install-default (not a user edit).
    // The preset activates; the cleared-score intent is acceptable collateral.
    setPresetGlobal([presetSet]);
    const edited = defaultCategories.map(c =>
      c.name[0] === 'Work' && c.name.length === 1
        ? { ...c, data: { ...(c.data ?? {}), score: undefined } }
        : c
    );
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: edited,
      category_sets: [],
      active_set_ids: ['default'],
      _storedKeys: ['classes', 'category_sets', 'active_set_ids'],
    });

    const { sets, activeIds } = loadCategories();
    // Cleared score ≡ legacy absent score → treated as install default → preset activates.
    expect(activeIds).toContain('study');
    expect(sets.map(s => s.id)).toContain('study');
  });

  test('a legacy taxonomy without scores does not suppress preset activation (greptile P1)', () => {
    // Categories persisted before scores were introduced have no score field.
    // The comparison must not treat their absent score as a user customization;
    // otherwise the preset is never activated for upgrading users.
    setPresetGlobal([presetSet]);
    // Strip the score field from all categories, simulating legacy persisted data.
    const legacy = defaultCategories.map(c => {
      const d = { ...(c.data ?? {}) };
      delete d.score;
      return { ...c, data: d };
    });
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: legacy,
      category_sets: [],
      active_set_ids: ['default'],
      _storedKeys: ['classes', 'category_sets', 'active_set_ids'],
    });

    const { sets, activeIds } = loadCategories();
    // Legacy data (no stored score) must be treated as install default → preset activates.
    expect(activeIds).toContain('study');
    expect(sets.map(s => s.id)).toContain('study');
  });

  test('a taxonomy with duplicate stored names is kept as a custom taxonomy (greptile P1)', () => {
    // A legacy taxonomy with a duplicate category name must not be misclassified
    // as an install default: duplicate stored names break the one-to-one name
    // match requirement and indicate user edits.
    setPresetGlobal([presetSet]);
    // Duplicate the first default category name in the stored list.
    const withDuplicate = [defaultCategories[0], ...defaultCategories];
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: withDuplicate,
      category_sets: [],
      active_set_ids: ['default'],
      _storedKeys: ['classes', 'category_sets', 'active_set_ids'],
    });

    const { sets, activeIds } = loadCategories();
    // The taxonomy has a duplicate name → it is not an install default → keep it.
    expect(activeIds).toEqual(['default']);
    expect(sets.find(s => s.id === 'default')).toBeTruthy();
  });

  test('first-run settings.save of the preset classes still activates the preset set', () => {
    // settings.classes defaults to getDefaultClasses(), which *is* the preset
    // on a research build. Persisting that copy must not create a `default`
    // set that wins over `research-study`.
    setPresetGlobal([presetSet]);
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: presetSet.categories,
      category_sets: [],
      active_set_ids: ['default'],
      _storedKeys: ['classes', 'category_sets', 'active_set_ids'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['study']);
    expect(sets.map(s => s.id)).toEqual(['study']);
  });

  test('stored sets take precedence over a preset with the same id', () => {
    setPresetGlobal([presetSet]);
    const edited: CategorySet = {
      id: 'study',
      categories: [{ name: ['Edited'], rule: { type: 'regex', regex: 'edited' } }],
    };
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      category_sets: [edited],
      active_set_ids: ['study'],
      _storedKeys: ['category_sets', 'active_set_ids'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['study']);
    expect(sets).toHaveLength(1);
    expect(sets[0].categories.map(c => c.name[0])).toEqual(['Edited']);
  });

  test('presets are appended to stored sets without changing the active selection', () => {
    setPresetGlobal([presetSet]);
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      category_sets: [{ id: 'mine', categories: defaultCategories }],
      active_set_ids: ['mine'],
      _storedKeys: ['category_sets'],
    });

    const { sets, activeIds } = loadCategories();
    expect(activeIds).toEqual(['mine']);
    expect(sets.map(s => s.id)).toEqual(['mine', 'study']);
  });

  test('drops active ids that no longer resolve to a set', () => {
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      category_sets: [{ id: 'mine', categories: defaultCategories }],
      active_set_ids: ['gone'],
      _storedKeys: ['category_sets'],
    });

    expect(loadCategories().activeIds).toEqual(['mine']);
  });
});

describe('categories store with presets', () => {
  test('loads preset categories on first run', () => {
    setPresetGlobal([presetSet]);
    const categoryStore = useCategoryStore();
    categoryStore.load();

    expect(categoryStore.active_set_ids).toEqual(['study']);
    expect(categoryStore.classes.map(c => c.name[0])).toEqual([
      'Music & Audio',
      'Video Streaming',
      'Excluded',
    ]);
    // ids are assigned so the editor can address them
    expect(categoryStore.classes.every(c => typeof c.id === 'number')).toBe(true);
    expect(categoryStore.classes_unsaved_changes).toBe(false);
  });

  test('rules match on app name, as written by the watcher', () => {
    setPresetGlobal([presetSet]);
    const categoryStore = useCategoryStore();
    categoryStore.load();

    const events = [
      { timestamp: new Date().toISOString(), duration: 0, data: { app: 'Video Streaming' } },
      { timestamp: new Date().toISOString(), duration: 0, data: { app: 'Something else' } },
    ];
    const classified = classifyEvents(events, categoryStore.classes);
    expect(classified[0].data.$category).toEqual(['Video Streaming']);
    expect(classified[1].data.$category).toEqual(['Uncategorized']);
  });

  test('field-scoped preset rules do not match other string fields', () => {
    setPresetGlobal([
      {
        id: 'study',
        categories: [
          {
            name: ['Docs'],
            rule: { type: 'regex', regex: 'Google Docs', select_keys: ['app'] },
          },
        ],
      },
    ]);
    const categoryStore = useCategoryStore();
    categoryStore.load();

    const events = [
      {
        timestamp: new Date().toISOString(),
        duration: 0,
        data: { app: 'Google Docs', title: 'Inbox' },
      },
      {
        timestamp: new Date().toISOString(),
        duration: 0,
        data: { app: 'Chrome', title: 'Google Docs' },
      },
    ];
    const classified = classifyEvents(events, categoryStore.classes);
    expect(classified[0].data.$category).toEqual(['Docs']);
    expect(classified[1].data.$category).toEqual(['Uncategorized']);
  });

  test('restore defaults restores the preset, not the built-in categories', () => {
    setPresetGlobal([presetSet]);
    const categoryStore = useCategoryStore();
    categoryStore.load();
    categoryStore.clearAll();
    categoryStore.restoreDefaultClasses();

    expect(categoryStore.classes.map(c => c.name[0])).toEqual([
      'Music & Audio',
      'Video Streaming',
      'Excluded',
    ]);
  });

  test('restore defaults + save keeps inactive presets out of the active set', () => {
    setPresetGlobal([presetSet, extraSet]);
    const categoryStore = useCategoryStore();
    categoryStore.load();
    categoryStore.restoreDefaultClasses();
    categoryStore.save();

    const activeSet = categoryStore.category_sets.find(s => s.id === 'study');
    expect(activeSet.categories.map(c => c.name[0])).not.toContain('Extra');
    expect(categoryStore.category_sets.find(s => s.id === 'extra').categories).toEqual(
      extraSet.categories
    );
  });

  test('restore defaults on a non-preset set does not overwrite it with a preset', () => {
    setPresetGlobal([presetSet, extraSet]);
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      category_sets: [{ id: 'mine', categories: [{ name: ['Mine'], rule: { type: 'none' } }] }],
      active_set_ids: ['mine'],
      _storedKeys: ['category_sets'],
    });
    const categoryStore = useCategoryStore();
    categoryStore.load();
    expect(categoryStore.active_set_ids).toEqual(['mine']);

    categoryStore.restoreDefaultClasses();
    categoryStore.save();

    const names = categoryStore.category_sets
      .find(s => s.id === 'mine')
      .categories.map(c => c.name[0]);
    expect(names).not.toContain('Music & Audio');
    expect(names).toContain('Work');
    // the preset sets themselves are untouched
    expect(categoryStore.category_sets.find(s => s.id === 'study').categories).toEqual(
      presetSet.categories
    );
  });

  test('restore defaults is unchanged on a stock build', () => {
    const categoryStore = useCategoryStore();
    categoryStore.restoreDefaultClasses();
    expect(categoryStore.get_category(['Work'])).toBeTruthy();
    expect(categoryStore.classes.length).toBeGreaterThan(defaultCategories.length - 1);
  });

  test('unchanged same-named inherited rules stay inherited across save and reload', async () => {
    // Two `Work` rules come from a secondary set. An unrelated save must not
    // copy the second one into the primary set, which would hide the first after reload.
    const shared: CategorySet = {
      id: 'shared',
      categories: [
        { name: ['Work'], rule: { type: 'regex', regex: 'aaa' } },
        { name: ['Work'], rule: { type: 'regex', regex: 'bbb' } },
      ],
    };
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      category_sets: [{ id: 'mine', categories: [] }, shared],
      active_set_ids: ['mine', 'shared'],
      _storedKeys: ['category_sets', 'active_set_ids'],
    });
    // Route the write into the settings store, so load() reads back what save() sent.
    jest.spyOn(settingsStore, 'update').mockImplementation(async patch => {
      settingsStore.$patch({
        ...patch,
        _storedKeys: ['category_sets', 'active_set_ids', 'classes'],
      });
    });
    const categoryStore = useCategoryStore();
    categoryStore.load();
    categoryStore.addClass({ name: ['Unrelated'], rule: { type: 'regex', regex: 'x' } });
    // saveCategories skips writes under NODE_ENV=test; lift that guard for this save only.
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      await categoryStore.save();
    } finally {
      process.env.NODE_ENV = env;
    }

    categoryStore.load();
    expect(categoryStore.active_set_ids).toEqual(['mine', 'shared']);
    expect(
      categoryStore.category_sets.find(s => s.id === 'mine').categories.map(c => c.name)
    ).toEqual([['Unrelated']]);
    expect(categoryStore.category_sets.find(s => s.id === 'shared').categories).toEqual(
      shared.categories
    );
    const work = categoryStore.classes.filter(c => c.name.length === 1 && c.name[0] === 'Work');
    expect(work.map(c => c.rule.regex)).toEqual(['aaa', 'bbb']);
  });
});

describe('default palette change (#1058)', () => {
  // The colors the stock categories had before the palette was softened.
  const OLD_COLORS: Record<string, string> = {
    Work: '#0F0',
    Media: '#F33',
    'Media>Games': '#F80',
    'Media>Video': '#F33',
    'Media>Social Media': '#FCC400',
    'Media>Music': '#A8FC00',
    Comms: '#9FF',
  };
  const withOldColors = (overrides: Record<string, string> = {}): Category[] =>
    defaultCategories.map(c => {
      const key = c.name.join('>');
      const color = overrides[key] ?? OLD_COLORS[key];
      return color ? { ...c, data: { ...c.data, color } } : c;
    });
  const colorOf = (cats: Category[], key: string) =>
    cats.find(c => c.name.join('>') === key).data?.color;

  test('the old stock defaults persisted by first-run save still let the preset win', () => {
    setPresetGlobal([presetSet]);
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      classes: withOldColors(),
      category_sets: [],
      active_set_ids: ['default'],
      _storedKeys: ['classes', 'category_sets', 'active_set_ids'],
    });

    const { activeIds } = loadCategories();
    expect(activeIds).toEqual(['study']);
  });

  test('stored old default colors are shown in the new palette', () => {
    const settingsStore = useSettingsStore();
    settingsStore.$patch({ classes: withOldColors(), _storedKeys: ['classes'] });

    const { sets } = loadCategories();
    const cats = sets.find(s => s.id === 'default').categories;
    for (const key of Object.keys(OLD_COLORS)) {
      expect(colorOf(cats, key)).toBe(colorOf(defaultCategories, key));
    }
  });

  test('category names that are Object.prototype keys load normally', () => {
    const settingsStore = useSettingsStore();
    const mine: Category[] = ['constructor', 'toString', '__proto__'].map(name => ({
      name: [name],
      rule: { type: 'regex', regex: name },
      data: { color: '#123456' },
    }));
    settingsStore.$patch({ classes: mine, _storedKeys: ['classes'] });

    const { sets } = loadCategories();
    expect(sets.find(s => s.id === 'default').categories).toEqual(mine);
  });

  test('a color the user picked is kept while untouched ones move to the new palette', () => {
    const settingsStore = useSettingsStore();
    settingsStore.$patch({
      category_sets: [{ id: 'default', categories: withOldColors({ Media: '#123456' }) }],
      active_set_ids: ['default'],
      _storedKeys: ['category_sets', 'active_set_ids'],
    });

    const { sets } = loadCategories();
    const cats = sets.find(s => s.id === 'default').categories;
    expect(colorOf(cats, 'Media')).toBe('#123456');
    expect(colorOf(cats, 'Work')).toBe(colorOf(defaultCategories, 'Work'));
  });
});

// Saving any category stores all of them, so the old `vim` and `aw-` rules live
// on in the settings of people who never touched them.
describe('stored copies of the old vim and aw- rules', () => {
  const PROGRAMMING = [
    'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|^kate$|Ghidra|Scite|iTerm|Visual Studio Code',
    'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|kate|Ghidra|Scite|iTerm|Visual Studio Code',
    'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|kate|Ghidra|Scite',
  ];
  const rule = (name: string[], regex: string, extra = {}): Category => ({
    name,
    rule: { type: 'regex', regex, ...extra },
  });
  const load = (categories: Category[], asSet: boolean) => {
    useSettingsStore().$patch(
      asSet
        ? {
            category_sets: [{ id: 'default', categories }],
            active_set_ids: ['default'],
            _storedKeys: ['category_sets', 'active_set_ids'],
          }
        : { classes: categories, _storedKeys: ['classes'] }
    );
    return loadCategories().sets.find(s => s.id === 'default').categories;
  };
  const nameOf = (title: string, cats: Category[]) => matchString(title, cats)?.name ?? null;

  test.each(PROGRAMMING.flatMap(r => [true, false].map((s): [string, boolean] => [r, s])))(
    'match whole words once loaded: %s (as a set: %s)',
    (programming, asSet) => {
      const reddit = rule(['Reddit'], 'reddit\\.com');
      const aw = rule(['Work', 'Programming', 'ActivityWatch'], 'ActivityWatch|aw-', {
        ignore_case: true,
      });
      const cats = load([rule(['Work', 'Programming'], programming), aw, reddit], asSet);

      expect(nameOf('https://vimeo.com/123', cats)).toBeNull();
      expect(nameOf('https://example.com/the-law-of-x', cats)).toBeNull();
      expect(nameOf('nvim', cats)).toEqual(['Work', 'Programming']);
      expect(nameOf('~/.vimrc', cats)).toEqual(['Work', 'Programming']);
      expect(nameOf('AW-server', cats)).toEqual(['Work', 'Programming', 'ActivityWatch']);
      expect(cats[2]).toEqual(reddit);
      // Only `vim` changes; the rest of the stored rule stays.
      expect(cats[0].rule.regex.replace('vim(rc|diff|tutor)?\\b', 'vim')).toBe(programming);
    }
  );

  test('a renamed category and its other rule settings are kept', () => {
    const stored = rule(['Coding'], PROGRAMMING[0], { priority: 5, select_keys: ['title'] });
    const [cat] = load([stored], true);
    expect(cat).toEqual({ ...stored, rule: { ...stored.rule, regex: cat.rule.regex } });
    expect(nameOf('vimeo.com', [cat])).toBeNull();
  });

  test('rules the user edited are left alone', () => {
    const mine = [
      rule(['Work', 'Programming'], PROGRAMMING[0] + '|PyCharm'),
      rule(['Editors'], 'vim'),
      rule(['ActivityWatch'], 'aw-'),
    ];
    expect(load(mine, true)).toEqual(mine);
  });

  test('colors in other views use the repaired rules too', () => {
    useSettingsStore().$patch({ classes: [rule(['Work', 'Programming'], PROGRAMMING[0])] });
    expect(nameOf('vimeo.com', loadClasses())).toBeNull();
  });
});

// Frozen pre-#495 regexes: comparing a fixture copied from the current defaults
// would miss upgrade regressions whenever an install default changes.
const preCommonAppRules = new Map<string, string>([
  ['Work', 'Google Docs|libreoffice|ReText'],
  ['Work>Programming', 'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|kate|Ghidra|Scite'],
  ['Work>Programming>ActivityWatch', 'ActivityWatch|aw-'],
  ['Work>Image', 'GIMP|Inkscape'],
  ['Media>Video', 'YouTube|Plex|VLC'],
  ['Media>Social Media', 'reddit|Facebook|Twitter|Instagram|devRant'],
  ['Media>Music', 'Spotify|Deezer'],
  [
    'Comms>IM',
    'Messenger|Telegram|Signal|WhatsApp|Rambox|Slack|Riot|Element|Discord|Nheko|NeoChat|Mattermost',
  ],
  ['Comms>Email', 'Gmail|Thunderbird|mutt|alpine'],
]);

function preCommonAppDefaults(): Category[] {
  return JSON.parse(JSON.stringify(defaultCategories)).map((cat: Category) => {
    const oldRegex = preCommonAppRules.get(cat.name.join('>'));
    if (oldRegex !== undefined) cat.rule.regex = oldRegex;
    return cat;
  });
}

describe('persisted defaults from before the common-app expansion', () => {
  test('still activate a shipped preset without rewriting the saved classes', () => {
    setPresetGlobal([presetSet]);
    const stored = preCommonAppDefaults();
    const settingsStore = useSettingsStore();
    settingsStore.$patch({ classes: stored, _storedKeys: ['classes'] });
    const before = JSON.stringify(settingsStore.classes);

    expect(loadCategories().activeIds).toEqual(['study']);
    expect(JSON.stringify(settingsStore.classes)).toBe(before);
  });

  test.each(['regex', 'color', 'priority', 'score'])(
    'keeps a legacy taxonomy with a %s edit',
    field => {
      setPresetGlobal([presetSet]);
      const stored = preCommonAppDefaults();
      const work = stored.find(cat => cat.name.join('>') === 'Work');
      if (field === 'regex') work.rule.regex += '|MyPrivateApp';
      if (field === 'color') work.data.color = '#123456';
      if (field === 'priority') work.rule.priority = 99;
      if (field === 'score') work.data.score = -7;
      const settingsStore = useSettingsStore();
      settingsStore.$patch({ classes: stored, _storedKeys: ['classes'] });

      const loaded = loadCategories();
      expect(loaded.activeIds).toEqual(['default']);
      // The edit is kept. Only the untouched `vim` and `aw-` rules get their word boundaries.
      const expected = JSON.parse(JSON.stringify(stored));
      const byName = (name: string) => expected.find(cat => cat.name.join('>') === name);
      byName('Work>Programming').rule.regex =
        'GitHub|Stack Overflow|BitBucket|Gitlab|vim(rc|diff|tutor)?\\b|Spyder|kate|Ghidra|Scite';
      byName('Work>Programming>ActivityWatch').rule.regex = 'ActivityWatch|\\baw-';
      expect(loaded.sets.find(set => set.id === 'default').categories).toEqual(expected);
      expect(settingsStore.classes).toEqual(stored);
    }
  );
});
