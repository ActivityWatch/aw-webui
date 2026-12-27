import { createLocalVue, mount } from '@vue/test-utils';
import BootstrapVue from 'bootstrap-vue';
import { createPinia, PiniaVuePlugin, setActivePinia } from 'pinia';
import CategorizationSettings from '~/views/settings/CategorizationSettings.vue';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { Category, saveCategories } from '~/util/classes';

jest.mock('~/util/classes', () => ({
  ...jest.requireActual('~/util/classes'),
  saveCategories: jest.fn().mockResolvedValue(undefined),
}));

const mockSaveCategories = saveCategories as jest.MockedFunction<typeof saveCategories>;
const localVue = createLocalVue();
localVue.use(PiniaVuePlugin);
localVue.use(BootstrapVue);

const category = (name: string): Category => ({
  name: [name],
  rule: { type: 'regex', regex: name.toLowerCase() },
});

let wrapper: ReturnType<typeof mount>;
let store: ReturnType<typeof useCategoryStore>;
let confirmSpy: jest.SpyInstance;
let alertSpy: jest.SpyInstance;

async function flushUi() {
  await new Promise(resolve => setTimeout(resolve, 0));
  await localVue.nextTick();
}

async function mountSettings() {
  const pinia = createPinia();
  setActivePinia(pinia);
  useSettingsStore().$patch({
    category_sets: [
      { id: 'mine', categories: [category('Work')] },
      { id: 'b', categories: [category('B')] },
    ],
    active_set_ids: ['mine'],
  });
  store = useCategoryStore();
  alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockSaveCategories.mockReset().mockResolvedValue(undefined);
  wrapper = mount(CategorizationSettings, {
    localVue,
    pinia,
    mocks: { $t: key => key, $route: { query: {} } },
    stubs: {
      CategoryEditTree: true,
      CategoryEditModal: true,
      CategoryBuilder: true,
      icon: true,
      'b-modal': {
        props: ['value'],
        template: '<section v-if="value"><slot /></section>',
      },
    },
  });
  await flushUi();
  confirmSpy = jest.spyOn((wrapper.vm as any).$bvModal, 'msgBoxConfirm');
}

async function renameWork() {
  store.updateClass({ ...store.get_category(['Work']), name: ['Job'] });
  await localVue.nextTick();
  expect(store.classes_unsaved_changes).toBe(true);
  expect(store.get_category(['Job']).name).toEqual(['Job']);
}

async function createSynchronizedEdit(path: 'also apply' | 'failed save') {
  await renameWork();
  if (path === 'also apply') {
    const checkbox = wrapper
      .findAll('input[type="checkbox"]')
      .wrappers.find(input => input.element.parentElement?.textContent?.includes('b'));
    if (!checkbox) throw new Error('Missing Also apply checkbox for set b');
    await checkbox.setChecked(true);
  } else {
    mockSaveCategories.mockRejectedValueOnce(new Error('offline'));
    const save = wrapper
      .findAll('button')
      .wrappers.filter(button => button.text().trim() === 'common.save')
      .slice(-1)[0];
    await save.trigger('click');
    await flushUi();
    expect(mockSaveCategories).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(store.category_sets.find(set => set.id === 'mine')?.categories[0].name).toEqual(['Job']);
  }
  await flushUi();
  expect(store.category_sets.find(set => set.id === 'mine')?.categories[0].name).toEqual(['Job']);
}

async function chooseSetB(confirmed: boolean) {
  confirmSpy.mockResolvedValue(confirmed);
  await wrapper.find('select').setValue('b');
  await flushUi();
  expect(confirmSpy).toHaveBeenCalledTimes(1);
}

async function clickSave() {
  const save = wrapper
    .findAll('button')
    .wrappers.filter(button => button.text().trim() === 'common.save')
    .slice(-1)[0];
  await save.trigger('click');
  await flushUi();
}

afterEach(() => {
  wrapper?.destroy();
  jest.restoreAllMocks();
});

describe.each(['also apply', 'failed save'] as const)('%s synchronized edits', path => {
  test('confirmed set switch reloads the persistent primary set before saving', async () => {
    await mountSettings();
    await createSynchronizedEdit(path);
    await chooseSetB(true);

    await clickSave();

    const [sets, activeIds, renames] =
      mockSaveCategories.mock.calls[mockSaveCategories.mock.calls.length - 1];
    expect(sets.find(set => set.id === 'mine')?.categories[0].name).toEqual(['Work']);
    expect(sets.find(set => set.id === 'b')?.categories[0].name).toEqual(['B']);
    expect(activeIds).toEqual(['b']);
    expect(renames).toEqual([]);
    expect(store.category_sets.find(set => set.id === 'mine')?.categories[0].name).toEqual([
      'Work',
    ]);
  });

  test('cancelled set switch keeps the edit dirty and does not save again', async () => {
    await mountSettings();
    await createSynchronizedEdit(path);
    const callsBefore = mockSaveCategories.mock.calls.length;
    await chooseSetB(false);

    expect((wrapper.vm as any).activeSetId).toBe('mine');
    expect(store.active_set_ids[0]).toBe('mine');
    expect(store.get_category(['Job']).name).toEqual(['Job']);
    expect(store.classes_unsaved_changes).toBe(true);
    expect(mockSaveCategories).toHaveBeenCalledTimes(callsBefore);
  });
});

describe('switching to a set that was never saved', () => {
  async function chooseSet(id: string) {
    confirmSpy.mockResolvedValue(true);
    await wrapper.find('select').setValue(id);
    await flushUi();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
  }

  test('an imported set is selected after the confirmed discard', async () => {
    await mountSettings();
    store.importSetOnTop('imported', [category('Imp')]);
    await localVue.nextTick();
    await renameWork();
    await chooseSet('imported');

    expect(store.active_set_ids).toEqual(['imported']);
    expect(store.get_category(['Imp']).name).toEqual(['Imp']);
    // The discard still drops the rename from the persisted set.
    expect(store.category_sets.find(set => set.id === 'mine')?.categories[0].name).toEqual([
      'Work',
    ]);
    await clickSave();
    const [sets, activeIds] =
      mockSaveCategories.mock.calls[mockSaveCategories.mock.calls.length - 1];
    expect(activeIds).toEqual(['imported']);
    expect(sets.map(set => set.id).sort()).toEqual(['b', 'imported', 'mine']);
  });

  test('a created set is selected after a later set was created', async () => {
    await mountSettings();
    (wrapper.vm as any).newSetName = 'x';
    (wrapper.vm as any).onCreateSetConfirm({ preventDefault: jest.fn() });
    (wrapper.vm as any).newSetName = 'y';
    (wrapper.vm as any).onCreateSetConfirm({ preventDefault: jest.fn() });
    await flushUi();
    expect(store.active_set_ids).toEqual(['y']);
    await chooseSet('x');

    expect(store.active_set_ids).toEqual(['x']);
    expect((wrapper.vm as any).activeSetId).toBe('x');
    expect(store.category_sets.map(set => set.id)).toEqual(['mine', 'b', 'x']);
  });
});
