import { createLocalVue, mount } from '@vue/test-utils';
import BootstrapVue, { BModal } from 'bootstrap-vue';
import { createPinia, PiniaVuePlugin, setActivePinia } from 'pinia';
import CategorizationSettings from '~/views/settings/CategorizationSettings.vue';
import CategoryEditModal from '~/components/CategoryEditModal.vue';
import CategoryEditTree from '~/components/CategoryEditTree.vue';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { saveCategories } from '~/util/classes';

jest.mock('~/util/classes', () => ({
  ...jest.requireActual('~/util/classes'),
  saveCategories: jest.fn(),
}));

const mockSaveCategories = saveCategories as jest.MockedFunction<typeof saveCategories>;

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Drain async event handlers, Pinia's save queue, and BootstrapVue modal ticks.
async function flushUi() {
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('CategorizationSettings save completion', () => {
  let wrapper: ReturnType<typeof mount>;
  let store: ReturnType<typeof useCategoryStore>;
  let requests: ReturnType<typeof deferred>[];

  const buttonsNamed = (name: string) =>
    wrapper.findAll('button').wrappers.filter(button => button.text().trim() === name);
  // The permanent Save is last; the warning also contains a Save while dirty.
  const saveButton = () => buttonsNamed('common.save').slice(-1)[0];
  const warning = () => wrapper.find('.alert-warning');
  const expectDirtyUi = () => {
    expect((saveButton().element as HTMLButtonElement).disabled).toBe(false);
    expect(warning().exists()).toBe(true);
    expect(warning().isVisible()).toBe(true);
    expect(warning().text()).toContain('settings.categorization.unsavedChanges');
  };
  const expectSavedUi = () => {
    expect((saveButton().element as HTMLButtonElement).disabled).toBe(true);
    expect(warning().exists()).toBe(false);
  };

  beforeEach(async () => {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    localVue.use(PiniaVuePlugin);
    const pinia = createPinia();
    setActivePinia(pinia);
    // mounted() loads through the real loadCategories helper, without a server.
    useSettingsStore().$patch({
      category_sets: [{ id: 'default', categories: [{ name: ['Work'], rule: { type: 'none' } }] }],
      active_set_ids: ['default'],
    });
    store = useCategoryStore();
    requests = [];
    mockSaveCategories.mockReset();
    mockSaveCategories.mockImplementation(() => {
      const request = deferred();
      requests.push(request);
      return request.promise;
    });
    wrapper = mount(CategorizationSettings, {
      localVue,
      pinia,
      mocks: { $t: key => key, $route: { query: {} } },
      stubs: {
        icon: { props: ['name'], template: '<span :data-icon="name" />' },
        'color-picker': true,
        CategoryBuilder: true,
        // Keep the real modal and its OK handler, but render inside the wrapper
        // rather than portalling to document.body and disable CSS transitions.
        'b-modal': {
          extends: BModal,
          props: { static: { default: true }, noFade: { default: true } },
        },
      },
    });
    await flushUi();
    expectSavedUi();
  });

  afterEach(() => {
    wrapper?.destroy();
    jest.restoreAllMocks();
  });

  async function addCategory() {
    await buttonsNamed('settings.categorization.addCategory')[0].trigger('click');
    await flushUi();
    expect(store.classes.map(category => category.name)).toContainEqual(['New class']);
    expectDirtyUi();
  }

  async function clickSave() {
    const callsBefore = mockSaveCategories.mock.calls.length;
    await saveButton().trigger('click');
    await flushUi();
    expect(mockSaveCategories).toHaveBeenCalledTimes(callsBefore + 1);
    return requests[requests.length - 1];
  }

  test('cancelling "Add category" leaves nothing behind and keeps other unsaved edits', async () => {
    const names = () => store.classes.map(category => category.name);
    const closeEditor = async (accept: boolean) => {
      const editor: any = wrapper.findComponent(CategoryEditModal).vm;
      if (accept) editor.handleOk(new Event('ok'));
      editor.hidden(); // BootstrapVue reports this for OK and Cancel alike
      await flushUi();
    };

    await addCategory();
    await closeEditor(false);
    expect(names()).toEqual([['Work']]);
    expectSavedUi();

    // The "+" of a category, with an earlier edit that is still unsaved
    await addCategory();
    await closeEditor(true);
    expect(names()).toEqual([['Work'], ['New class']]);
    await wrapper.findComponent(CategoryEditTree).find('.btn-outline-success').trigger('click');
    await flushUi();
    expect(names()).toHaveLength(3);
    await closeEditor(false);
    expect(names()).toEqual([['Work'], ['New class']]);
    expectDirtyUi();
  });

  test('Discard stays disabled until the category save settles', async () => {
    await addCategory();
    const request = await clickSave();
    const discard = buttonsNamed('settings.categorization.discard')[0];
    expect((discard.element as HTMLButtonElement).disabled).toBe(true);
    request.resolve();
    await flushUi();
    expect(store.saves_pending).toBe(0);
    expectSavedUi();
  });

  test('says which rules are invalid, also below a folded category', async () => {
    const rule = (regex: string) => ({ type: 'regex' as const, regex });
    store.classes = [
      { id: 0, name: ['Work'], rule: rule('Docs|(saf') },
      { id: 1, name: ['Work', 'Slides'], rule: rule('(?i)slides') },
      { id: 2, name: ['Work', 'Slides', 'Old'], rule: rule('Docs|*.ppt') },
      { id: 3, name: ['Work', 'Mail'], rule: { type: 'regex', fields: { app: 'a', title: '[' } } },
      { id: 4, name: ['Media'], rule: rule('YouTube') },
    ];
    await flushUi();
    const marks = () =>
      wrapper
        .findAll('[data-testid="invalid-rule"]')
        .wrappers.filter(mark => mark.isVisible())
        .map(mark => mark.text());
    const invalid = 'settings.activePattern.invalid';
    // "Slides" is folded at first, so its row speaks for "Old".
    expect(marks()).toEqual([invalid, `${invalid}: Old`, invalid]);

    store.updateClass({ ...store.classes[0], rule: rule('Docs|safe') });
    await flushUi();
    expect(marks()).toEqual([`${invalid}: Old`, invalid]);
  });

  test('ordinary save stays dirty until persistence finishes, then disables Save', async () => {
    await addCategory();
    const request = await clickSave();
    expectDirtyUi();

    request.resolve();
    await flushUi();
    expectSavedUi();
    expect(mockSaveCategories).toHaveBeenCalledTimes(1);
  });

  test('adding a category during persistence keeps Save and warning after the earlier save resolves', async () => {
    // Restore defaults is a real UI edit that makes the first save necessary.
    await buttonsNamed('settings.categorization.restoreDefaults')[0].trigger('click');
    const first = await clickSave();
    await addCategory();

    first.resolve();
    await flushUi();
    expectDirtyUi();
    expect(store.classes.map(category => category.name)).toContainEqual(['New class']);

    const second = await clickSave();
    expect(mockSaveCategories.mock.calls[1][0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          categories: expect.arrayContaining([expect.objectContaining({ name: ['New class'] })]),
        }),
      ])
    );
    second.resolve();
    await flushUi();
    expectSavedUi();
  });

  test('editing a category during persistence keeps Save and warning after the earlier save resolves', async () => {
    await addCategory();
    const first = await clickSave();
    // Edit the existing Work category through its tree button and real modal.
    const tree = wrapper
      .findAllComponents(CategoryEditTree)
      .wrappers.find(component => component.text().includes('Work'));
    const edit = tree
      .findAll('button')
      .wrappers.find(button => button.find('[data-icon="edit"]').exists());
    await edit.trigger('click');
    await flushUi();
    const modal = tree.findComponent(CategoryEditModal);
    const nameGroup = modal
      .findAllComponents({ name: 'BInputGroup' })
      .wrappers.find(group => group.text().includes('ui.categoryEditor.name'));
    await nameGroup.find('input').setValue('Focused work');
    const ok = modal.findAll('button').wrappers.find(button => button.text().trim() === 'OK');
    expect((ok.element as HTMLButtonElement).disabled).toBe(false);
    await ok.trigger('click');
    await flushUi();
    expect(store.classes.map(category => category.name)).toContainEqual(['Focused work']);

    first.resolve();
    await flushUi();
    expectDirtyUi();
    expect(store.classes.map(category => category.name)).toContainEqual(['Focused work']);

    const second = await clickSave();
    expect(mockSaveCategories.mock.calls[1][0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          categories: expect.arrayContaining([expect.objectContaining({ name: ['Focused work'] })]),
        }),
      ])
    );
    second.resolve();
    await flushUi();
    expectSavedUi();
  });

  test.each([
    [
      {
        message:
          'Unable to save settings to C:\\Users\\test\\settings.json: Settings file is read-only',
      },
      'Unable to save settings to C:\\Users\\test\\settings.json: Settings file is read-only',
    ],
    [undefined, 'Request failed with status code 500'],
    ['<html>Internal Server Error</html>', 'Request failed with status code 500'],
    [{}, 'Request failed with status code 500'],
    [{ message: '' }, 'Request failed with status code 500'],
    [{ message: '   ' }, 'Request failed with status code 500'],
    [{ message: { reason: 'denied' } }, 'Request failed with status code 500'],
  ])('save failure displays a server message or falls back safely (%j)', async (data, detail) => {
    const alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await addCategory();
    const request = await clickSave();
    request.reject(
      Object.assign(new Error('Request failed with status code 500'), {
        response: { status: 500, data },
      })
    );
    await flushUi();

    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith(`Failed to save categories (HTTP 500): ${detail}`);
    expectDirtyUi();
  });

  test('failed persistence leaves Save and warning available and a button retry can succeed', async () => {
    const alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await addCategory();
    const first = await clickSave();
    first.reject(new Error('offline'));
    await flushUi();
    expectDirtyUi();
    expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('offline'));

    const retry = await clickSave();
    expectDirtyUi();
    retry.resolve();
    await flushUi();
    expectSavedUi();
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  test('a failed save after deleting a set says why', async () => {
    const alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const vm = wrapper.vm as any;
    jest.spyOn(vm.$bvModal, 'msgBoxConfirm').mockResolvedValue(true);
    store.createSet('side');
    store.switchToSet('side');

    const deleting = vm.deleteActiveSet();
    await flushUi();
    requests[requests.length - 1].reject(new Error('changed in another window'));
    await deleting;

    expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('changed in another window'));
    expectDirtyUi();
  });
});
