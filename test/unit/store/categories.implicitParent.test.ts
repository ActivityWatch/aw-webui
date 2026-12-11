import { createPinia, setActivePinia } from 'pinia';

import CategoryEditModal from '~/components/CategoryEditModal.vue';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { isEmptyCategoryParent } from '~/util/classes';

const mockGetSettings = jest.fn();
const mockPost = jest.fn();

jest.mock('~/util/presetCategories', () => ({
  ...jest.requireActual('~/util/presetCategories'),
  getPresetCategorySets: () => [],
}));

jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    get_settings: mockGetSettings,
    req: { post: mockPost, defaults: { timeout: 0 } },
  }),
}));

const jsonCopy = value => JSON.parse(JSON.stringify(value));

function modalForRename(store, sourcePath: string[], newName: string, newParent: string[] = []) {
  const source = store.get_category(sourcePath);
  const vm: any = {
    categoryId: source.id,
    categoryStore: store,
    editing: {
      id: source.id,
      name: newName,
      parent: newParent,
      rule: { ...source.rule },
      inherit_color: !source.data?.color,
      color: source.data?.color,
      inherit_score: source.data?.score == null,
      score: source.data?.score,
      priority: '',
      match_fields: [],
    },
    validPattern: true,
    validScore: true,
    validPriority: true,
    priorityFromInput: CategoryEditModal.methods.priorityFromInput,
    checkFormValidity() {
      return CategoryEditModal.methods.checkFormValidity.call(this);
    },
    $nextTick: cb => cb(),
    $refs: { edit: { hide: jest.fn() } },
  };
  vm.nameTaken = CategoryEditModal.computed.nameTaken.call(vm);
  return vm;
}

describe('implicit category parent identity across save and reload (#1430)', () => {
  let server: Record<string, any>;
  const env = process.env.NODE_ENV;

  beforeEach(() => {
    server = {
      category_sets: [
        {
          id: 'default',
          categories: [
            { name: ['Media'], rule: { type: 'regex', regex: 'YouTube' } },
            { name: ['Hobby', 'Programming'], rule: { type: 'regex', regex: 'vim' } },
          ],
        },
      ],
      active_set_ids: ['default'],
      classes: [],
    };
    mockGetSettings.mockReset().mockImplementation(async () => jsonCopy(server));
    mockPost.mockReset().mockImplementation(async (url, value) => {
      server[url.replace('/0/settings/', '')] = jsonCopy(value);
      return {};
    });
    localStorage.clear();
    // saveCategories skips persistence under NODE_ENV=test.
    process.env.NODE_ENV = 'development';
  });

  afterEach(() => {
    process.env.NODE_ENV = env;
  });

  async function loadFreshStore() {
    setActivePinia(createPinia());
    await useSettingsStore().load();
    const store = useCategoryStore();
    store.load();
    return store;
  }

  test('renaming onto an untouched generated parent remains legal after save and reload', async () => {
    const store = await loadFreshStore();

    expect(isEmptyCategoryParent(store.get_category(['Hobby']))).toBe(true);
    expect(modalForRename(store, ['Media'], 'Hobby').nameTaken).toBe(false);

    await store.save();
    expect(server.category_sets[0].categories.map(c => c.name)).toEqual([
      ['Media'],
      ['Hobby', 'Programming'],
    ]);

    const reloaded = await loadFreshStore();
    expect(isEmptyCategoryParent(reloaded.get_category(['Hobby']))).toBe(true);
    const vm = modalForRename(reloaded, ['Media'], 'Hobby');
    expect(vm.nameTaken).toBe(false);
    expect(CategoryEditModal.methods.handleSubmit.call(vm)).toBe(true);
    expect(reloaded.get_category(['Hobby']).rule).toEqual({ type: 'regex', regex: 'YouTube' });
  });

  test('renamed implicit parents stay implicit across saves and reload', async () => {
    const store = await loadFreshStore();
    const hobby = store.get_category(['Hobby']);
    store.updateClass({ ...hobby, name: ['Leisure'] });

    expect(modalForRename(store, ['Media'], 'Leisure').nameTaken).toBe(false);
    for (let i = 0; i < 2; i++) {
      await store.save();
      expect(server.category_sets[0].categories.map(c => c.name)).toEqual([
        ['Media'],
        ['Leisure', 'Programming'],
      ]);
    }

    const reloaded = await loadFreshStore();
    expect(isEmptyCategoryParent(reloaded.get_category(['Leisure']))).toBe(true);
    const vm = modalForRename(reloaded, ['Media'], 'Leisure');
    expect(vm.nameTaken).toBe(false);
    expect(CategoryEditModal.methods.handleSubmit.call(vm)).toBe(true);
    expect(reloaded.get_category(['Leisure']).rule).toEqual({ type: 'regex', regex: 'YouTube' });
  });

  test('a renamed implicit parent is removed when its last child is deleted before saving', async () => {
    const store = await loadFreshStore();
    const hobby = store.get_category(['Hobby']);
    store.updateClass({ ...hobby, name: ['Leisure'] });
    store.removeClass(store.get_category(['Leisure', 'Programming']).id);

    for (let i = 0; i < 2; i++) {
      await store.save();
      expect(server.category_sets[0].categories.map(c => c.name)).toEqual([['Media']]);
    }
    const reloaded = await loadFreshStore();
    expect(reloaded.classes.map(c => c.name)).toEqual([['Media']]);
  });

  test('a renamed parent remains explicit after saved metadata is cleared', async () => {
    const store = await loadFreshStore();
    const hobby = store.get_category(['Hobby']);
    store.updateClass({ ...hobby, name: ['Leisure'], data: { score: 0 } });
    await store.save();
    store.updateClass({ ...store.get_category(['Leisure']), data: {} });
    await store.save();

    expect(server.category_sets[0].categories.map(c => c.name)).toContainEqual(['Leisure']);
    const reloaded = await loadFreshStore();
    expect(isEmptyCategoryParent(reloaded.get_category(['Leisure']))).toBe(false);
    expect(modalForRename(reloaded, ['Media'], 'Leisure').nameTaken).toBe(true);
  });

  test.each([false, true])(
    'a saved explicit parent survives another rename (remove last child: %s)',
    async removeLastChild => {
      const store = await loadFreshStore();
      store.updateClass({
        ...store.get_category(['Hobby']),
        name: ['Leisure'],
        data: { score: 0 },
      });
      await store.save();
      store.updateClass({ ...store.get_category(['Leisure']), data: {} });
      await store.save();

      // Do not reload: the live parent must have the same explicit identity.
      expect(modalForRename(store, ['Media'], 'Leisure').nameTaken).toBe(true);
      store.updateClass({ ...store.get_category(['Leisure']), name: ['Pastimes'] });
      if (removeLastChild) {
        store.removeClass(store.get_category(['Pastimes', 'Programming']).id);
      }
      for (let i = 0; i < 2; i++) {
        await store.save();
        expect(server.category_sets[0].categories).toContainEqual(
          expect.objectContaining({ name: ['Pastimes'], rule: { type: 'none' } })
        );
      }
      const reloaded = await loadFreshStore();
      expect(isEmptyCategoryParent(reloaded.get_category(['Pastimes']))).toBe(false);
      expect(modalForRename(reloaded, ['Media'], 'Pastimes').nameTaken).toBe(true);
    }
  );

  test('an orphaned implicit parent stays implicit across repeated saves', async () => {
    const store = await loadFreshStore();
    store.removeClass(store.get_category(['Hobby', 'Programming']).id);

    await store.save();
    expect(server.category_sets[0].categories.map(c => c.name)).toEqual([['Media']]);
    await store.save();
    expect(server.category_sets[0].categories.map(c => c.name)).toEqual([['Media']]);

    const reloaded = await loadFreshStore();
    expect(reloaded.classes.map(c => c.name)).toEqual([['Media']]);
  });

  test('imports distinguish generated parents from explicit legacy null categories on repeated saves', async () => {
    // An explicit old parent must not make the imported placeholder explicit.
    server.category_sets[0].categories.push({ name: ['Hobby'], rule: { type: 'none' } });
    const store = await loadFreshStore();
    store.import([
      { name: ['Hobby', 'Programming'], rule: { type: 'regex', regex: 'vim' } },
      { name: ['Explicit'], rule: { type: null } },
    ]);

    expect(isEmptyCategoryParent(store.get_category(['Hobby']))).toBe(true);
    expect(isEmptyCategoryParent(store.get_category(['Explicit']))).toBe(false);
    for (let i = 0; i < 2; i++) {
      await store.save();
      expect(server.category_sets[0].categories.map(c => c.name)).toEqual([
        ['Hobby', 'Programming'],
        ['Explicit'],
      ]);
    }

    const reloaded = await loadFreshStore();
    expect(isEmptyCategoryParent(reloaded.get_category(['Hobby']))).toBe(true);
    expect(reloaded.get_category(['Explicit']).rule).toEqual({ type: 'none' });
  });

  test('user-edited parent metadata (including score 0) is persisted and protected after reload', async () => {
    const store = await loadFreshStore();
    const hobby = store.get_category(['Hobby']);
    store.updateClass({
      id: hobby.id,
      name: ['Hobby'],
      rule: { type: null },
      data: { score: 0 },
    });

    await store.save();

    const reloaded = await loadFreshStore();
    expect(isEmptyCategoryParent(reloaded.get_category(['Hobby']))).toBe(false);
    expect(reloaded.get_category(['Hobby']).data).toEqual({ score: 0 });
    expect(modalForRename(reloaded, ['Media'], 'Hobby').nameTaken).toBe(true);
  });

  test('explicit rule-less categories remain protected after save and reload', async () => {
    server.category_sets[0].categories.push({ name: ['Hobby'], rule: { type: 'none' } });
    const store = await loadFreshStore();

    expect(isEmptyCategoryParent(store.get_category(['Hobby']))).toBe(false);
    expect(modalForRename(store, ['Media'], 'Hobby').nameTaken).toBe(true);

    await store.save();

    const reloaded = await loadFreshStore();
    expect(isEmptyCategoryParent(reloaded.get_category(['Hobby']))).toBe(false);
    expect(modalForRename(reloaded, ['Media'], 'Hobby').nameTaken).toBe(true);
  });

  test('explicit descendant collisions remain protected after save and reload', async () => {
    server.category_sets[0].categories = [
      { name: ['Work'], rule: { type: 'none' } },
      { name: ['Work', 'Programming'], rule: { type: 'regex', regex: 'code' } },
      { name: ['Hobby', 'Programming'], rule: { type: 'regex', regex: 'vim' } },
    ];
    const store = await loadFreshStore();

    expect(modalForRename(store, ['Work'], 'Hobby').nameTaken).toBe(true);

    await store.save();

    const reloaded = await loadFreshStore();
    expect(modalForRename(reloaded, ['Work'], 'Hobby').nameTaken).toBe(true);
  });
});
