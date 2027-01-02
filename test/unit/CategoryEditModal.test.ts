import en from '~/i18n/locales/en';
import { createLocalVue, mount } from '@vue/test-utils';
import BootstrapVue, { BModal } from 'bootstrap-vue';
import { createPinia, PiniaVuePlugin, setActivePinia } from 'pinia';
import CategoryEditModalComponent from '~/components/CategoryEditModal.vue';
import CategoryEditTree from '~/components/CategoryEditTree.vue';
import { useCategoryStore } from '~/stores/categories';
import { splitRegexPipe } from '~/util/validate';

// Tests call Options API members directly, which the Vue constructor type doesn't expose.
const CategoryEditModal: any = CategoryEditModalComponent;

// Enter inside the category edit modal should submit it, same as pressing OK.
// See https://github.com/ActivityWatch/aw-webui/issues/232
describe('CategoryEditModal handleEnter', () => {
  function ctx({ tagName = 'INPUT', ruleType = 'regex', validPattern = true } = {}) {
    const event = { target: { tagName }, preventDefault: jest.fn() };
    const vm = {
      editing: { rule: { type: ruleType } },
      validPattern,
      canSubmit: ruleType !== 'regex' || validPattern,
      handleSubmit: jest.fn(() => true),
      $emit: jest.fn(),
    };
    return { vm, event };
  }

  const handleEnter = (vm, event) => CategoryEditModal.methods.handleEnter.call(vm, event);

  test('submits when Enter is pressed in a text input', () => {
    const { vm, event } = ctx();
    handleEnter(vm, event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(vm.handleSubmit).toHaveBeenCalled();
    expect(vm.$emit).toHaveBeenCalledWith('ok');
  });

  test.each(['TEXTAREA', 'BUTTON', 'A', 'SELECT'])(
    'leaves Enter alone on <%s>, which handles it itself',
    tagName => {
      const { vm, event } = ctx({ tagName });
      handleEnter(vm, event);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(vm.handleSubmit).not.toHaveBeenCalled();
    }
  );

  test('does not submit an invalid regex, mirroring the disabled OK button', () => {
    const { vm, event } = ctx({ validPattern: false });
    handleEnter(vm, event);
    expect(vm.handleSubmit).not.toHaveBeenCalled();
    expect(vm.$emit).not.toHaveBeenCalled();
  });

  test('submits a rule with no pattern to validate', () => {
    const { vm, event } = ctx({ ruleType: 'none', validPattern: false });
    handleEnter(vm, event);
    expect(vm.handleSubmit).toHaveBeenCalled();
  });

  test('does not emit ok when the submit rejected the edit', () => {
    // A rejected submit (e.g. an empty name) leaves the modal open; `ok` would
    // tell the category builder the draft was accepted and must not fire.
    const { vm, event } = ctx();
    vm.handleSubmit = jest.fn(() => false);
    handleEnter(vm, event);
    expect(vm.handleSubmit).toHaveBeenCalled();
    expect(vm.$emit).not.toHaveBeenCalled();
  });
});

describe('CategoryEditModal handleOk', () => {
  const handleOk = (vm, event) => CategoryEditModal.methods.handleOk.call(vm, event);

  function ctx(name) {
    const updateClass = jest.fn();
    const vm = {
      editing: {
        id: 1,
        name,
        parent: ['Work'],
        rule: { type: 'none' },
        match_fields: [],
        inherit_color: true,
        color: null,
        inherit_score: true,
        score: null,
        priority: null,
      },
      checkFormValidity: () => true,
      categoryStore: { updateClass },
      $nextTick: callback => callback(),
      $refs: { edit: { hide: jest.fn() } },
      $emit: jest.fn(),
      priorityFromInput: CategoryEditModal.methods.priorityFromInput,
      handleSubmit: CategoryEditModal.methods.handleSubmit,
    };
    return { vm, updateClass };
  }

  test('emits ok after the category is updated', () => {
    const { vm, updateClass } = ctx('Browser');
    handleOk(vm, { preventDefault: jest.fn() });
    expect(updateClass).toHaveBeenCalled();
    expect(vm.$emit).toHaveBeenCalledWith('ok');
  });

  test('a blank name updates nothing and emits no ok', () => {
    // `canSubmit` does not look at the name, so OK is enabled with an empty
    // name; the modal must then stay open and not report the draft accepted.
    const { vm, updateClass } = ctx('');
    handleOk(vm, { preventDefault: jest.fn() });
    expect(updateClass).not.toHaveBeenCalled();
    expect(vm.$emit).not.toHaveBeenCalled();
  });
});

describe('CategoryEditModal field-scoped rules', () => {
  const handleSubmit = vm => CategoryEditModal.methods.handleSubmit.call(vm);

  function ctx(match_fields) {
    const updateClass = jest.fn();
    const vm = {
      editing: {
        id: 1,
        name: 'Browser',
        parent: ['Work'],
        rule: { type: 'regex', regex: 'Firefox', select_keys: ['stale'] },
        match_fields,
        inherit_color: true,
        color: null,
        inherit_score: true,
        score: null,
        priority: null,
      },
      checkFormValidity: () => true,
      categoryStore: { updateClass },
      $nextTick: callback => callback(),
      $refs: { edit: { hide: jest.fn() } },
      priorityFromInput: CategoryEditModal.methods.priorityFromInput,
      storedRegex: CategoryEditModal.methods.storedRegex,
    };
    return {
      vm,
      updateClass,
    };
  }

  // activitywatch#1144: saving a rename/reparent re-renders the category tree, which can
  // destroy this modal before the deferred hide runs, leaving $refs.edit undefined.
  test('does not throw when the modal was destroyed before the deferred hide', () => {
    const { vm, updateClass } = ctx([]);
    vm.$refs = {} as any;
    expect(() => handleSubmit(vm)).not.toThrow();
    expect(updateClass).toHaveBeenCalled();
  });

  test('showModal is a no-op when the modal ref is gone', () => {
    const vm = { categoryId: 1, categoryStore: { classes: [{ id: 1 }] }, $refs: {} as any };
    expect(() => CategoryEditModal.methods.showModal.call(vm)).not.toThrow();
    // The same vm does open the modal once the ref exists.
    vm.$refs = { edit: { show: jest.fn() } };
    CategoryEditModal.methods.showModal.call(vm);
    expect(vm.$refs.edit.show).toHaveBeenCalledTimes(1);
  });

  test('blank field selection keeps the legacy unrestricted rule', () => {
    const { vm, updateClass } = ctx([]);
    handleSubmit(vm);
    expect(updateClass.mock.calls[0][0].rule.select_keys).toBeUndefined();
  });

  test('explicit field selection is preserved even when all offered fields are selected', () => {
    const { vm, updateClass } = ctx(['app', 'title']);
    handleSubmit(vm);
    expect(updateClass.mock.calls[0][0].rule.select_keys).toEqual(['app', 'title']);
  });

  test('only fields categorized by canonicalEvents are offered by default', () => {
    const fieldOptions = CategoryEditModal.computed.fieldOptions.call({
      editing: { match_fields: [] },
    });
    expect(fieldOptions).toEqual(['app', 'title']);
  });
});

describe('CategoryEditModal rule priority', () => {
  const handleSubmit = vm => CategoryEditModal.methods.handleSubmit.call(vm);

  function ctx({
    rule = { type: 'regex', regex: 'Firefox', weight: 7 } as Record<string, any>,
    priority = null,
  } = {}) {
    const updateClass = jest.fn();
    const vm: any = {
      editing: {
        id: 1,
        name: 'Browser',
        parent: ['Work'],
        rule,
        match_fields: [],
        inherit_color: true,
        color: null,
        inherit_score: true,
        score: null,
        priority,
      },
      checkFormValidity: () => true,
      categoryStore: { updateClass } as Record<string, any>,
      $nextTick: callback => callback(),
      $refs: { edit: { hide: jest.fn() } },
      priorityFromInput: CategoryEditModal.methods.priorityFromInput,
      priorityFromRule: CategoryEditModal.methods.priorityFromRule,
      storedRegex: CategoryEditModal.methods.storedRegex,
      categoryId: null as number | null,
    };
    return { vm, updateClass };
  }

  test('saves an integer priority on regex rules', () => {
    const { vm, updateClass } = ctx({ priority: '25' });
    handleSubmit(vm);
    expect(updateClass.mock.calls[0][0].rule.priority).toBe(25);
    expect(updateClass.mock.calls[0][0].rule.weight).toBeUndefined();
  });

  test('blank priority removes existing priority aliases', () => {
    const { vm, updateClass } = ctx({
      rule: { type: 'regex', regex: 'Firefox', priority: 3, weight: 7 },
      priority: '',
    });
    handleSubmit(vm);
    expect(updateClass.mock.calls[0][0].rule.priority).toBeUndefined();
    expect(updateClass.mock.calls[0][0].rule.weight).toBeUndefined();
  });

  test('resetModal shows the weight alias as priority', () => {
    const { vm } = ctx();
    vm.categoryId = 1;
    vm.categoryStore.get_category_by_id = () => ({
      id: 1,
      subname: 'Browser',
      parent: ['Work'],
      rule: { type: 'regex', regex: 'Firefox', weight: 7 },
      data: {},
    });

    CategoryEditModal.methods.resetModal.call(vm);

    expect(vm.editing.priority).toBe(7);
  });

  test.each([
    ['', null],
    ['0', 0],
    ['3', 3],
    ['-1', undefined],
    ['1.5', undefined],
  ])('parses priority %j as %j', (input, expected) => {
    expect(CategoryEditModal.methods.priorityFromInput(input)).toBe(expected);
  });

  test('negative priorities disable submission and cannot be saved', () => {
    const { vm, updateClass } = ctx({ priority: '-1' });
    vm.validPattern = true;
    vm.validScore = true;
    vm.validPriority = CategoryEditModal.computed.validPriority.call(vm);
    vm.canSubmit = CategoryEditModal.computed.canSubmit.call(vm);
    vm.checkFormValidity = () => CategoryEditModal.methods.checkFormValidity.call(vm);

    expect(vm.validPriority).toBe(false);
    expect(CategoryEditModal.computed.priorityState.call(vm)).toBe(false);
    expect(vm.canSubmit).toBe(false);
    handleSubmit(vm);
    expect(updateClass).not.toHaveBeenCalled();

    vm.handleSubmit = jest.fn();
    vm.$emit = jest.fn();
    const event = { target: { tagName: 'INPUT' }, preventDefault: jest.fn() };
    CategoryEditModal.methods.handleEnter.call(vm, event);
    expect(vm.handleSubmit).not.toHaveBeenCalled();
    expect(vm.$emit).not.toHaveBeenCalled();
  });

  test('decimal priorities are invalid', () => {
    const vm = {
      editing: { rule: { type: 'regex' }, priority: '1.5' },
      priorityFromInput: CategoryEditModal.methods.priorityFromInput,
    };

    expect(CategoryEditModal.computed.validPriority.call(vm)).toBe(false);
  });
});

describe('CategoryEditModal removeClass', () => {
  // Mimic vue-i18n's two-form choice ("singular | plural") with the real en message.
  const $tc = (key: string, count: number, params: Record<string, unknown>) => {
    expect(key).toBe('ui.categoryEditor.removeWithSubcategories');
    const forms = en.ui.categoryEditor.removeWithSubcategories.split(' | ');
    return forms[count === 1 ? 0 : 1].replace(/\{(\w+)\}/g, (_m, k) =>
      String({ count, ...params }[k])
    );
  };
  const $t = (key: string) => key;

  function setup() {
    setActivePinia(createPinia());
    const store = useCategoryStore();
    store.load([
      { name: ['Work'], rule: { type: 'none' } },
      { name: ['Work', 'Programming'], rule: { type: 'none' } },
      { name: ['Media'], rule: { type: 'none' } },
    ]);
    return store;
  }

  function vmFor(store, categoryId, answer?: boolean) {
    return {
      categoryStore: store,
      categoryId,
      $tc,
      $t,
      $bvModal: { msgBoxConfirm: jest.fn(async () => answer) },
      $refs: { edit: { hide: jest.fn() } },
      removeClass: CategoryEditModal.methods.removeClass,
    };
  }

  test('asks before removing a parent and keeps the tree if cancelled', async () => {
    const store = setup();
    const vm = vmFor(store, store.get_category(['Work']).id, false);
    expect(await CategoryEditModal.methods.removeClass.call(vm)).toBe(false);
    expect(vm.$bvModal.msgBoxConfirm).toHaveBeenCalledWith(
      'Remove "Work" and its subcategory?',
      expect.objectContaining({ okVariant: 'danger' })
    );
    expect(store.classes.map(c => c.name)).toEqual([['Work'], ['Work', 'Programming'], ['Media']]);
  });

  test('a dismissed question (null) also keeps the tree', async () => {
    const store = setup();
    const vm = vmFor(store, store.get_category(['Work']).id, null);
    expect(await CategoryEditModal.methods.removeClass.call(vm)).toBe(false);
    expect(store.classes).toHaveLength(3);
  });

  test('removes the subtree after a yes', async () => {
    const store = setup();
    const vm = vmFor(store, store.get_category(['Work']).id, true);
    expect(await CategoryEditModal.methods.removeClass.call(vm)).toBe(true);
    expect(store.classes.map(c => c.name)).toEqual([['Media']]);
  });

  test('closes the editor only after a yes', async () => {
    const store = setup();
    const no = vmFor(store, store.get_category(['Work']).id, false);
    await CategoryEditModal.methods.removeAndClose.call(no);
    expect(no.$refs.edit.hide).not.toHaveBeenCalled();

    const yes = vmFor(store, store.get_category(['Work']).id, true);
    await CategoryEditModal.methods.removeAndClose.call(yes);
    expect(yes.$refs.edit.hide).toHaveBeenCalled();
    expect(store.classes.map(c => c.name)).toEqual([['Media']]);
  });

  test('is fine when removing the category destroyed the editor', async () => {
    const store = setup();
    const vm = vmFor(store, store.get_category(['Media']).id);
    vm.$refs = {} as any;
    await CategoryEditModal.methods.removeAndClose.call(vm);
    expect(store.classes.map(c => c.name)).toEqual([['Work'], ['Work', 'Programming']]);
  });

  test('does not warn about subcategories while a same-named entry remains', async () => {
    const store = setup();
    const draftId = store.addClass({ name: ['Work'], rule: { type: 'none' } });
    const vm = vmFor(store, draftId);
    expect(await CategoryEditModal.methods.removeClass.call(vm)).toBe(true);
    expect(vm.$bvModal.msgBoxConfirm).not.toHaveBeenCalled();
    expect(store.classes.map(c => c.name)).toEqual([['Work'], ['Work', 'Programming'], ['Media']]);
  });

  test('removing a draft leaves real categories under its name alone', async () => {
    const store = setup();
    // 'Work' itself is gone, so nothing but the draft carries its name (#1487).
    store.removeClass(store.get_category(['Work']).id, false);
    const draftId = store.addClass({ name: ['Work'], rule: { type: 'none' } });
    const vm = { ...vmFor(store, draftId), isDraft: true };
    expect(await CategoryEditModal.methods.removeClass.call(vm)).toBe(true);
    expect(vm.$bvModal.msgBoxConfirm).not.toHaveBeenCalled();
    expect(store.classes.map(c => c.name)).toEqual([['Work', 'Programming'], ['Media']]);
  });

  test('removes a leaf without a question', async () => {
    const store = setup();
    const vm = vmFor(store, store.get_category(['Work', 'Programming']).id);
    expect(await CategoryEditModal.methods.removeClass.call(vm)).toBe(true);
    expect(vm.$bvModal.msgBoxConfirm).not.toHaveBeenCalled();
    expect(store.classes.map(c => c.name)).toEqual([['Work'], ['Media']]);
  });
});

describe('CategoryEditModal score round trip', () => {
  test.each([0, 0.5, -0.5, 1000, null, undefined])('reopens and saves score %s', score => {
    const updateClass = jest.fn();
    const category = {
      id: 2,
      subname: 'Child',
      parent: ['Parent'],
      rule: { type: 'none' },
      data: { score, color: '#123456' },
    };
    const vm: any = {
      categoryId: 2,
      categoryStore: { get_category_by_id: () => category, updateClass },
      priorityFromRule: CategoryEditModal.methods.priorityFromRule,
      checkFormValidity: () => true,
      $nextTick: callback => callback(),
      $refs: { edit: { hide: jest.fn() } },
    };

    CategoryEditModal.methods.resetModal.call(vm);
    expect(vm.editing.inherit_score).toBe(score === null || score === undefined);
    CategoryEditModal.methods.handleSubmit.call(vm);

    expect(updateClass).toHaveBeenCalledWith({
      id: 2,
      name: ['Parent', 'Child'],
      rule: { type: 'none' },
      data: { score: score ?? undefined, color: '#123456' },
    });
  });
});

describe('CategoryEditModal typed score', () => {
  // ActivityWatch/aw-webui#1317: a typed score reached the store as a string.
  test.each([
    ['5', 5],
    ['-1.5', -1.5],
    ['0', 0],
    [' 2 ', 2],
    // Phone decimal keypads in comma locales type "1,5".
    ['1,5', 1.5],
    ['-1,5', -1.5],
    ['-0,25', -0.25],
    ['0,125', 0.125],
    ['-0,125', -0.125],
  ])('saves typed score %j as %s', (typed, expected) => {
    const updateClass = jest.fn();
    const vm: any = {
      editing: {
        id: 2,
        name: 'Child',
        parent: ['Parent'],
        rule: { type: 'none' },
        color: '#123456',
        inherit_color: false,
        score: typed,
        inherit_score: false,
      },
      categoryStore: { updateClass },
      priorityFromRule: CategoryEditModal.methods.priorityFromRule,
      checkFormValidity: () => true,
      $nextTick: callback => callback(),
      $refs: { edit: { hide: jest.fn() } },
    };

    CategoryEditModal.methods.handleSubmit.call(vm);

    expect(updateClass.mock.calls[0][0].data.score).toBe(expected);
  });
});

describe('CategoryEditModal invalid legacy scores', () => {
  const invalidScores = ['abc', '5%', 'Infinity', '', '1,000', '-12,345', ' 123,456 ', '1,000e2'];
  test.each(invalidScores)('requires correction of stored score %j', stored => {
    const updateClass = jest.fn();
    const vm: any = {
      categoryId: 2,
      categoryStore: {
        get_category_by_id: () => ({
          id: 2,
          subname: 'Child',
          parent: ['Parent'],
          rule: { type: 'none' },
          data: { score: stored },
        }),
        updateClass,
      },
      priorityFromRule: CategoryEditModal.methods.priorityFromRule,
      checkFormValidity: () => CategoryEditModal.methods.checkFormValidity.call(vm),
      $nextTick: callback => callback(),
      $refs: { edit: { hide: jest.fn() } },
    };
    Object.defineProperty(vm, 'validScore', {
      get: () => CategoryEditModal.computed.validScore.call(vm),
    });

    CategoryEditModal.methods.resetModal.call(vm);
    expect(vm.editing.inherit_score).toBe(false);
    expect(vm.editing.score).toBe(stored);
    expect(CategoryEditModal.computed.canSubmit.call(vm)).toBe(false);
    CategoryEditModal.methods.handleSubmit.call(vm);
    expect(updateClass).not.toHaveBeenCalled();

    vm.editing.score = '2.5';
    expect(CategoryEditModal.computed.canSubmit.call(vm)).toBe(true);
    CategoryEditModal.methods.handleSubmit.call(vm);
    expect(updateClass.mock.calls[0][0].data.score).toBe(2.5);

    vm.editing.score = stored;
    vm.editing.inherit_score = true;
    expect(CategoryEditModal.computed.canSubmit.call(vm)).toBe(true);
    CategoryEditModal.methods.handleSubmit.call(vm);
    expect(updateClass.mock.calls[1][0].data.score).toBeUndefined();
  });
});

describe('CategoryEditModal regex round trip', () => {
  const handleSubmit = vm => CategoryEditModal.methods.handleSubmit.call(vm);

  function ctx(regex: string, rulePatterns?: string[]) {
    const updateClass = jest.fn();
    const vm: any = {
      editing: {
        id: 1,
        name: 'Browser',
        parent: ['Work'],
        rule: { type: 'regex', regex },
        rulePatterns: rulePatterns ?? splitRegexPipe(regex),
        savedEmptyRows: splitRegexPipe(regex).map(pattern => pattern === ''),
        originalRegex: regex,
        match_fields: [],
        inherit_color: true,
        color: null,
        inherit_score: true,
        score: null,
        priority: null,
      },
      storedRegex: CategoryEditModal.methods.storedRegex,
      checkFormValidity: () => true,
      categoryStore: { updateClass },
      $nextTick: callback => callback(),
      $refs: { edit: { hide: jest.fn() } },
      priorityFromInput: CategoryEditModal.methods.priorityFromInput,
    };
    return { vm, updateClass };
  }

  test('unedited save writes the original regex, including empty alternatives', () => {
    const original = 'a||b';
    const { vm, updateClass } = ctx(original);
    handleSubmit(vm);
    expect(updateClass.mock.calls[0][0].rule.regex).toBe(original);
  });

  test('unedited save keeps surrounding spaces in alternatives', () => {
    const original = 'Google Chrome| - YouTube';
    const { vm, updateClass } = ctx(original);
    handleSubmit(vm);
    expect(updateClass.mock.calls[0][0].rule.regex).toBe(original);
  });

  test('edited patterns are joined without trimming', () => {
    const { vm, updateClass } = ctx('foo|bar', ['Google Chrome', ' - YouTube']);
    handleSubmit(vm);
    expect(updateClass.mock.calls[0][0].rule.regex).toBe('Google Chrome| - YouTube');
  });
});

describe('CategoryEditModal mounted score round trip', () => {
  test.each([
    [0, 0, false],
    [' 2 ', 2, false],
    [' -1.5 ', -1.5, false],
    [' 0 ', 0, false],
    ['abc', 2.5, true],
    ['5%', 2.5, true],
    ['1,000', 1000, true],
    ['1,125', 1.125, true],
    ['1,125', 1125, true],
    ['', 2.5, true],
  ])('displays and saves stored score %j as %s', async (stored, expected, invalid) => {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    localVue.use(PiniaVuePlugin);
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useCategoryStore();
    store.load([
      { name: ['Parent'], rule: { type: 'none' }, data: { score: 1 } },
      { name: ['Parent', 'Child'], rule: { type: 'none' }, data: { score: stored as any } },
    ]);
    const categoryId = store.get_category(['Parent', 'Child']).id;
    const openModal = async () => {
      const wrapper = mount(CategoryEditModal, {
        localVue,
        pinia,
        propsData: { categoryId },
        mocks: {
          $t: key =>
            key === 'ui.categoryEditor.invalidScore' ? en.ui.categoryEditor.invalidScore : key,
        },
        stubs: {
          'color-picker': true,
          icon: true,
          'b-modal': { extends: BModal, props: { static: { default: true } } },
        },
      });
      await localVue.nextTick();
      await new Promise(resolve => setTimeout(resolve, 0));
      return wrapper;
    };

    let wrapper = await openModal();
    try {
      const scoreCheckbox = wrapper
        .findAllComponents({ name: 'BFormCheckbox' })
        .wrappers.find(checkbox => checkbox.text().includes('ui.categoryEditor.inheritScore'));
      expect((scoreCheckbox.find('input').element as HTMLInputElement).checked).toBe(false);
      const scoreInput = wrapper
        .findAllComponents({ name: 'BInputGroup' })
        .wrappers.find(group => group.text().includes('ui.categoryEditor.score'))
        .find('input');
      expect((scoreInput.element as HTMLInputElement).value).toBe(
        String(invalid ? stored : expected)
      );
      if (invalid) {
        expect(wrapper.text()).toContain(en.ui.categoryEditor.invalidScore);
        expect(wrapper.text()).toContain('1.125');
        expect(wrapper.text()).toContain('1125');
        expect(wrapper.text()).toContain('1,125');
        expect((wrapper.vm as any).canSubmit).toBe(false);
        (wrapper.vm.$refs.edit as any).$emit('ok', { preventDefault: jest.fn() });
        await localVue.nextTick();
        expect(store.get_category(['Parent', 'Child']).data.score).toBe(stored);
        await scoreInput.setValue(String(expected));
        expect((wrapper.vm as any).canSubmit).toBe(true);
      }
      (wrapper.vm.$refs.edit as any).$emit('ok', { preventDefault: jest.fn() });
      await localVue.nextTick();
      expect(store.get_category(['Parent', 'Child']).data.score).toBe(expected);
      expect(store.get_category_score(['Parent', 'Child'])).toBe(expected);

      wrapper.destroy();
      wrapper = await openModal();
      expect((wrapper.vm as any).editing.inherit_score).toBe(false);
      expect((wrapper.vm as any).editing.score).toBe(expected);
    } finally {
      wrapper.destroy();
    }
  });
});

// The score only shows up in the Score visualization, which is not part of the
// default views, so the editor says where to find it.
// See https://github.com/ActivityWatch/aw-webui/issues/1364
describe('CategoryEditModal score hint', () => {
  // Resolves keys against a locale and fills {named} placeholders, like vue-i18n.
  function translator(messages) {
    return (key: string, params: Record<string, string> = {}) => {
      const message = key.split('.').reduce((node, part) => node && node[part], messages);
      if (typeof message !== 'string') return key;
      return message.replace(/\{(\w+)\}/g, (match, name) => params[name] ?? match);
    };
  }

  async function openModal({ score = undefined as any, messages = en as any } = {}) {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    localVue.use(PiniaVuePlugin);
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useCategoryStore();
    store.load([{ name: ['Work'], rule: { type: 'none' }, data: { score } }]);
    const categoryId = store.get_category(['Work']).id;
    const wrapper = mount(CategoryEditModal, {
      localVue,
      pinia,
      propsData: { categoryId },
      mocks: { $t: translator(messages) },
      stubs: {
        'color-picker': true,
        icon: true,
        'b-modal': { extends: BModal, props: { static: { default: true } } },
      },
    });
    await localVue.nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    return { wrapper, categoryId };
  }

  const hintOf = (wrapper, categoryId) => wrapper.find(`#category-score-hint-${categoryId}`);

  test('names the Score visualization and the buttons that add it', async () => {
    const { wrapper, categoryId } = await openModal();
    try {
      expect(hintOf(wrapper, categoryId).text()).toBe(
        'Scores add up in the Score visualization. To show it on the Activity page, ' +
          'click Edit view, then Add visualization, and choose Score from the new ' +
          'panel’s settings menu. Click Save to keep it.'
      );
    } finally {
      wrapper.destroy();
    }
  });

  test('is shown while the score is inherited, when there is no score input', async () => {
    const { wrapper, categoryId } = await openModal();
    try {
      expect((wrapper.vm as any).editing.inherit_score).toBe(true);
      expect(hintOf(wrapper, categoryId).exists()).toBe(true);
    } finally {
      wrapper.destroy();
    }
  });

  test('describes the score input, next to the error when the score is invalid', async () => {
    const { wrapper, categoryId } = await openModal({ score: 3 });
    try {
      const input = () => wrapper.find('input[aria-describedby]');
      expect(input().attributes('aria-describedby')).toBe(`category-score-hint-${categoryId}`);

      await input().setValue('abc');
      expect(input().attributes('aria-describedby')).toBe(
        `category-score-error-${categoryId} category-score-hint-${categoryId}`
      );
      expect(wrapper.find(`#category-score-error-${categoryId}`).exists()).toBe(true);
    } finally {
      wrapper.destroy();
    }
  });

  test('uses the translated button labels of the current locale', async () => {
    const de = (await import('~/i18n/locales/de')).default as any;
    const { wrapper, categoryId } = await openModal({ messages: de });
    try {
      const hint = hintOf(wrapper, categoryId).text();
      for (const label of [
        de.visualizations.score,
        de.nav.activity,
        de.activityView.editView,
        de.activityView.addVisualization,
        de.activityView.save,
      ]) {
        expect(hint).toContain(`„${label}“`);
      }
      expect(hint).not.toMatch(/\{\w+\}/);
    } finally {
      wrapper.destroy();
    }
  });
});

describe('CategoryEditModal parent picker', () => {
  const parentChoices = (editing: string[]) => {
    setActivePinia(createPinia());
    const store = useCategoryStore();
    store.load([
      { name: ['Work'], rule: { type: 'none' } },
      { name: ['Work', 'Programming'], rule: { type: 'none' } },
      { name: ['Work', 'Programming', 'Python'], rule: { type: 'none' } },
      { name: ['Workshop'], rule: { type: 'none' } },
      { name: ['Media'], rule: { type: 'none' } },
    ]);
    const vm = { categoryStore: store, categoryId: store.get_category(editing).id, $t: k => k };
    return CategoryEditModal.computed.allCategories.call(vm).map(o => o.value.join('>'));
  };

  test('does not offer the category itself or any of its descendants as a parent', () => {
    expect(parentChoices(['Work'])).toEqual(['', 'Media', 'Workshop']);
  });

  test('offers ancestors, siblings and a name that only shares a prefix', () => {
    expect(parentChoices(['Work', 'Programming'])).toEqual(['', 'Media', 'Work', 'Workshop']);
  });

  test('still renders parent choices after Remove deletes the edited category', () => {
    setActivePinia(createPinia());
    const store = useCategoryStore();
    store.load([
      { name: ['Work'], rule: { type: 'none' } },
      { name: ['Media'], rule: { type: 'none' } },
    ]);
    const categoryId = store.get_category(['Work']).id;
    store.removeClass(categoryId);
    const vm = { categoryStore: store, categoryId, $t: k => k };
    expect(CategoryEditModal.computed.allCategories.call(vm).map(o => o.value)).toEqual([
      [],
      ['Media'],
    ]);
  });
});

describe('CategoryEditModal mounted regex rows', () => {
  async function openModal(regex: any) {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    localVue.use(PiniaVuePlugin);
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useCategoryStore();
    store.load([{ name: ['Browser'], rule: { type: 'regex', regex } }]);
    const wrapper = mount(CategoryEditModal, {
      localVue,
      pinia,
      propsData: { categoryId: store.get_category(['Browser']).id },
      stubs: {
        'color-picker': true,
        icon: true,
        'b-modal': { extends: BModal, props: { static: { default: true } } },
      },
    });
    await localVue.nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    const rows = () => wrapper.findAll('input[aria-label^="Pattern "]');
    const save = async () => {
      wrapper.findComponent(BModal).vm.$emit('ok', { preventDefault: jest.fn() });
      await localVue.nextTick();
      return store.get_category(['Browser']).rule.regex;
    };
    return { wrapper, rows, save };
  }

  test('editing another row and adding an unused row keep existing empty alternatives', async () => {
    const { wrapper, rows, save } = await openModal('Slack||Discord|');
    try {
      expect(rows().length).toBe(4);
      await rows().at(2).setValue('Discord Canary');
      await wrapper.find('button[aria-label="Add pattern"]').trigger('click');
      expect(rows().length).toBe(5);
      expect(await save()).toBe('Slack||Discord Canary|');
    } finally {
      wrapper.destroy();
    }
  });

  test('add, type, remove an earlier row, and save use the rendered controls', async () => {
    const { wrapper, rows, save } = await openModal('Slack||Discord');
    try {
      await wrapper.find('button[aria-label="Add pattern"]').trigger('click');
      await rows().at(3).setValue(' - YouTube');
      await wrapper.find('button[aria-label="Remove pattern 1"]').trigger('click');
      expect(rows().length).toBe(3);
      expect(await save()).toBe('|Discord| - YouTube');
    } finally {
      wrapper.destroy();
    }
  });

  test.each(['', 'Chrome|Firefox'])(
    'clearing a non-empty row does not create an empty alternative: %s',
    async regex => {
      const { wrapper, rows, save } = await openModal(regex);
      try {
        if (!regex) {
          await wrapper.find('button[aria-label="Add pattern"]').trigger('click');
          await rows().at(1).setValue('Firefox');
        } else {
          await rows().at(0).setValue('');
        }
        expect(await save()).toBe('Firefox');
      } finally {
        wrapper.destroy();
      }
    }
  );

  test('removing a saved empty alternative then adding a placeholder does not resurrect it', async () => {
    const { wrapper, save } = await openModal('Firefox|');
    try {
      await wrapper.find('button[aria-label="Remove pattern 2"]').trigger('click');
      await wrapper.find('button[aria-label="Add pattern"]').trigger('click');
      expect(await save()).toBe('Firefox');
    } finally {
      wrapper.destroy();
    }
  });

  test.each([
    ['Chrome\\', 'Firefox'],
    ['(Chrome', 'Firefox)'],
    ['[Chrome', 'Firefox]'],
  ])('rejects incomplete rows %j and %j even when their join compiles', async (first, second) => {
    const { wrapper, rows, save } = await openModal('Chrome|Firefox');
    try {
      await rows().at(0).setValue(first);
      await rows().at(1).setValue(second);
      expect((wrapper.vm as any).validPattern).toBe(false);
      expect((wrapper.vm as any).canSubmit).toBe(false);
      expect(await save()).toBe('Chrome|Firefox');
      await rows().at(0).setValue('Chromium');
      await rows().at(1).setValue('Firefox');
      expect((wrapper.vm as any).canSubmit).toBe(true);
      expect(await save()).toBe('Chromium|Firefox');
    } finally {
      wrapper.destroy();
    }
  });

  test.each(['Chrome|', '|Chrome', 'Chrome||Edge', '|'])(
    'rejects row %j, whose empty alternative would match every event',
    async row => {
      const { wrapper, rows, save } = await openModal('Chrome');
      try {
        await rows().at(0).setValue(row);
        await wrapper.find('button[aria-label="Add pattern"]').trigger('click');
        await rows().at(1).setValue('Firefox');
        expect((wrapper.vm as any).canSubmit).toBe(false);
        expect(await save()).toBe('Chrome');
      } finally {
        wrapper.destroy();
      }
    }
  );

  test('allows pasting top-level alternatives into a row', async () => {
    const { wrapper, rows, save } = await openModal('Chrome');
    try {
      await rows().at(0).setValue('Chrome|Firefox');
      expect((wrapper.vm as any).canSubmit).toBe(true);
      expect(await save()).toBe('Chrome|Firefox');
    } finally {
      wrapper.destroy();
    }
  });

  test.each([42, true, {}, ['Chrome'], null, undefined])(
    'opens a non-string saved regex %j as an invalid blank row that can be repaired',
    async regex => {
      const { wrapper, rows, save } = await openModal(regex);
      try {
        expect(rows().length).toBe(1);
        expect((rows().at(0).element as HTMLInputElement).value).toBe('');
        expect((wrapper.vm as any).canSubmit).toBe(false);
        await save();
        expect(wrapper.emitted('ok')).toBeUndefined();
        await rows().at(0).setValue('Firefox');
        expect((wrapper.vm as any).canSubmit).toBe(true);
        expect(await save()).toBe('Firefox');
      } finally {
        wrapper.destroy();
      }
    }
  );

  test.each(['Chrome\\|Firefox', '(Chrome|Firefox)', '[]|a]|Firefox', 'Chrome||Firefox|'])(
    'preserves untouched saved regex %s byte-for-byte',
    async regex => {
      const { wrapper, save } = await openModal(regex);
      try {
        expect((wrapper.vm as any).canSubmit).toBe(true);
        expect(await save()).toBe(regex);
      } finally {
        wrapper.destroy();
      }
    }
  );

  test('cannot remove the last row', async () => {
    const { wrapper, rows } = await openModal('Firefox');
    try {
      const remove = wrapper.find('button[aria-label="Remove pattern 1"]');
      expect(remove.attributes('disabled')).toBeDefined();
      await remove.trigger('click');
      expect(rows().length).toBe(1);
    } finally {
      wrapper.destroy();
    }
  });
});

// One pattern per field, all of which have to match (ActivityWatch/aw-webui 939).
describe('CategoryEditModal a pattern for each field', () => {
  async function openModal(rule: any) {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    localVue.use(PiniaVuePlugin);
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useCategoryStore();
    store.load([{ name: ['Remote'], rule }]);
    const wrapper = mount(CategoryEditModal, {
      localVue,
      pinia,
      propsData: { categoryId: store.get_category(['Remote']).id },
      stubs: {
        'color-picker': true,
        icon: true,
        'b-modal': { extends: BModal, props: { static: { default: true } } },
      },
    });
    await localVue.nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    const toggle = () =>
      wrapper
        .findAll('.custom-switch')
        .filter(w => w.text() === en.ui.categoryEditor.byField)
        .at(0)
        .find('input');
    const field = (name: string) => wrapper.find(`input[aria-label="Pattern ${name}"]`);
    const canSubmit = () => (wrapper.vm as any).canSubmit;
    const save = async () => {
      wrapper.findComponent(BModal).vm.$emit('ok', { preventDefault: jest.fn() });
      await localVue.nextTick();
      return store.get_category(['Remote']).rule;
    };
    return { wrapper, toggle, field, canSubmit, save };
  }

  test('turns a pattern into one for each field, and leaves out blank fields', async () => {
    const { wrapper, toggle, field, canSubmit, save } = await openModal({
      type: 'regex',
      regex: 'office',
      select_keys: ['title'],
      ignore_case: true,
      priority: 7,
    });
    try {
      expect(field('app').exists()).toBe(false);
      await toggle().setChecked(true);
      expect(field('1').exists()).toBe(false);
      expect(canSubmit()).toBe(false); // nothing filled in yet
      await field('app').setValue('(');
      expect(canSubmit()).toBe(false);
      await field('app').setValue('mstsc\\.exe');
      expect(canSubmit()).toBe(true);
      expect(await save()).toEqual({
        type: 'regex',
        regex: '', // for servers that don't know `fields`
        fields: { app: 'mstsc\\.exe' },
        ignore_case: true,
        priority: 7,
      });
    } finally {
      wrapper.destroy();
    }
  });

  test('switching there and back keeps the pattern that was typed', async () => {
    const rule = { type: 'regex', regex: 'office|home', select_keys: ['title'] };
    const { wrapper, toggle, save } = await openModal(rule);
    try {
      await toggle().setChecked(true);
      await toggle().setChecked(false);
      expect(await save()).toEqual(rule);
    } finally {
      wrapper.destroy();
    }
  });

  test('a saved rule opens with its fields, also ones the editor does not offer', async () => {
    const rule = { type: 'regex', regex: '', fields: { app: 'firefox', url: 'example' } };
    const { wrapper, toggle, field, save } = await openModal(rule);
    try {
      expect((toggle().element as HTMLInputElement).checked).toBe(true);
      expect((field('url').element as HTMLInputElement).value).toBe('example');
      expect(await save()).toEqual(rule);
    } finally {
      wrapper.destroy();
    }
  });

  test('switching a saved rule back to one pattern drops the fields', async () => {
    const { wrapper, toggle, field, canSubmit, save } = await openModal({
      type: 'regex',
      fields: { app: 'mstsc', title: 'office' },
    });
    try {
      await toggle().setChecked(false);
      expect(canSubmit()).toBe(false);
      await field('1').setValue('office');
      expect(await save()).toEqual({ type: 'regex', regex: 'office' });
    } finally {
      wrapper.destroy();
    }
  });

  test('warns about a broad rule only when every field is broad', async () => {
    const { wrapper, field } = await openModal({
      type: 'regex',
      fields: { app: '.*', title: 'office' },
    });
    try {
      expect((wrapper.vm as any).broad_pattern).toBe(false);
      await field('title').setValue('.*');
      expect((wrapper.vm as any).broad_pattern).toBe(true);
    } finally {
      wrapper.destroy();
    }
  });
});

describe('CategoryEditModal name uniqueness', () => {
  function setup(editingPath: string[], name: string, parent: string[] = []) {
    setActivePinia(createPinia());
    const store = useCategoryStore();
    store.load([
      { name: ['Work'], rule: { type: 'none' } },
      { name: ['Work', 'Programming'], rule: { type: 'none' } },
      { name: ['Media'], rule: { type: 'none' } },
    ]);
    const id = store.get_category(editingPath).id;
    const vm: any = {
      categoryStore: store,
      editing: { id, name, parent, rule: { type: 'none' }, inherit_score: true },
      validScore: true,
      $nextTick: jest.fn(),
      $refs: {},
    };
    Object.defineProperty(vm, 'nameCollision', {
      get: () => CategoryEditModal.computed.nameCollision.call(vm),
    });
    vm.nameTaken = CategoryEditModal.computed.nameTaken.call(vm);
    vm.checkFormValidity = () => CategoryEditModal.methods.checkFormValidity.call(vm);
    return { vm, store };
  }

  test('renaming onto another category is refused and nothing is saved', () => {
    const { vm, store } = setup(['Media'], 'Work');
    expect(vm.nameTaken).toBe(true);
    expect(CategoryEditModal.computed.canSubmit.call(vm)).toBe(false);
    const updateClass = jest.spyOn(store, 'updateClass');
    expect(CategoryEditModal.methods.handleSubmit.call(vm)).toBe(false);
    expect(updateClass).not.toHaveBeenCalled();
    expect(store.classes.map(c => c.name.join('>'))).toEqual(['Work', 'Work>Programming', 'Media']);
  });

  test.each([
    { name: 'Hobby', parent: [], destination: ['Hobby'] },
    { name: 'Work', parent: ['Media'], destination: ['Media', 'Work'] },
  ])('refuses a subtree collision at $destination', ({ name, parent, destination }) => {
    const { vm, store } = setup(['Work'], name, parent);
    store.load([
      { name: ['Work'], rule: { type: 'none' } },
      { name: ['Work', 'Programming'], rule: { type: 'none' } },
      { name: destination.concat('Programming'), rule: { type: 'none' } },
    ]);
    // Keep the generated parent from load: it must not hide a child collision.
    expect(store.get_category(destination).rule.type).toBeNull();
    vm.editing.id = store.get_category(['Work']).id;
    vm.nameTaken = CategoryEditModal.computed.nameTaken.call(vm);
    expect(vm.nameTaken).toBe(true);
    const updateClass = jest.spyOn(store, 'updateClass');
    expect(CategoryEditModal.methods.handleSubmit.call(vm)).toBe(false);
    expect(updateClass).not.toHaveBeenCalled();
  });

  test('renaming onto a generated implicit parent is allowed', () => {
    const { vm, store } = setup(['Media'], 'Hobby');
    store.load([
      { name: ['Media'], rule: { type: 'none' } },
      { name: ['Hobby', 'Programming'], rule: { type: 'none' } },
    ]);
    expect(store.get_category(['Hobby']).rule.type).toBeNull();
    vm.editing.id = store.get_category(['Media']).id;
    vm.nameTaken = CategoryEditModal.computed.nameTaken.call(vm);
    expect(vm.nameTaken).toBe(false);
    expect(CategoryEditModal.computed.canSubmit.call(vm)).toBe(true);
    expect(CategoryEditModal.methods.handleSubmit.call(vm)).toBe(true);
    expect(store.classes.map(c => c.name)).toEqual([['Hobby'], ['Hobby', 'Programming']]);
  });

  test.each([
    { data: { score: 0 }, descendant: false },
    { data: { color: '#123456' }, descendant: false },
    { data: { score: 0 }, descendant: true },
    { data: { color: '#123456' }, descendant: true },
  ])('refuses to overwrite a rule-less parent with metadata: %j', ({ data, descendant }) => {
    const { vm, store } = setup(['Work'], 'Hobby');
    const destination = descendant ? ['Hobby', 'Programming'] : ['Hobby'];
    store.load([
      { name: ['Work'], rule: { type: 'none' } },
      { name: ['Work', 'Programming'], rule: { type: 'none' } },
      { name: destination.concat('Other'), rule: { type: 'none' } },
    ]);
    // Edit the generated parent through the modal, just as a user would.
    vm.priorityFromRule = CategoryEditModal.methods.priorityFromRule;
    vm.categoryId = store.get_category(destination).id;
    CategoryEditModal.methods.resetModal.call(vm);
    vm.editing.inherit_score = data.score === undefined;
    vm.editing.score = data.score;
    vm.editing.inherit_color = data.color === undefined;
    vm.editing.color = data.color;
    vm.priorityFromInput = CategoryEditModal.methods.priorityFromInput;
    vm.nameTaken = CategoryEditModal.computed.nameTaken.call(vm);
    expect(CategoryEditModal.methods.handleSubmit.call(vm)).toBe(true);
    expect(store.get_category(destination).rule.type).toBeNull();
    expect(store.get_category(destination).data).toEqual(data);

    vm.categoryId = store.get_category(['Work']).id;
    CategoryEditModal.methods.resetModal.call(vm);
    vm.editing.name = 'Hobby';
    vm.nameTaken = CategoryEditModal.computed.nameTaken.call(vm);
    expect(vm.nameTaken).toBe(true);
    expect(CategoryEditModal.computed.canSubmit.call(vm)).toBe(false);
    const updateClass = jest.spyOn(store, 'updateClass');
    expect(CategoryEditModal.methods.handleSubmit.call(vm)).toBe(false);
    expect(updateClass).not.toHaveBeenCalled();
    expect(store.get_category(destination).data).toEqual(data);
    expect(store.get_category(['Work']).name).toEqual(['Work']);
  });

  test.each([
    { name: 'Hobby', parent: [], destination: ['Hobby'] },
    { name: 'Work', parent: ['Media'], destination: ['Media', 'Work'] },
  ])(
    'merges implicit destinations throughout a moved subtree at $destination',
    ({ name, parent, destination }) => {
      const { vm, store } = setup(['Work'], name, parent);
      store.load([
        { name: ['Work'], rule: { type: 'none' }, data: { score: 2 } },
        { name: ['Work', 'Programming'], rule: { type: 'regex', regex: 'editor' } },
        { name: destination.concat('Other'), rule: { type: 'none' } },
        { name: destination.concat('Programming', 'Python'), rule: { type: 'none' } },
      ]);
      const sourceId = store.get_category(['Work']).id;
      const childId = store.get_category(['Work', 'Programming']).id;
      const unrelatedId = store.get_category(destination.concat('Other')).id;
      vm.editing.id = sourceId;
      vm.nameTaken = CategoryEditModal.computed.nameTaken.call(vm);
      expect(vm.nameTaken).toBe(false);
      expect(CategoryEditModal.methods.handleSubmit.call(vm)).toBe(true);
      const names = store.classes.map(c => JSON.stringify(c.name));
      expect(new Set(names).size).toBe(names.length);
      expect(store.get_category(destination).id).toBe(sourceId);
      expect(store.get_category(destination.concat('Programming')).id).toBe(childId);
      expect(store.get_category(destination.concat('Programming')).rule).toEqual({
        type: 'regex',
        regex: 'editor',
      });
      expect(store.get_category(destination.concat('Other')).id).toBe(unrelatedId);
      expect(store.get_category(destination.concat('Programming', 'Python')).rule.type).toBe(
        'none'
      );
    }
  );

  test('the same name under a different parent is allowed', () => {
    const { vm } = setup(['Work', 'Programming'], 'Work', ['Media']);
    expect(vm.nameTaken).toBe(false);
  });

  test('saving a category under its own unchanged name is allowed', () => {
    const { vm } = setup(['Work', 'Programming'], 'Programming', ['Work']);
    expect(vm.nameTaken).toBe(false);
  });

  test('an empty name is not reported as taken', () => {
    const { vm } = setup(['Media'], '');
    expect(vm.nameTaken).toBe(false);
  });
});

describe('CategoryEditModal collision feedback', () => {
  test.each([null, { path: ['Work'], descendant: false }])(
    'the submit gate reuses the computed collision %j',
    nameCollision => {
      expect(CategoryEditModal.computed.nameTaken.call({ nameCollision })).toBe(
        nameCollision !== null
      );
    }
  );

  function collision(editingPath: string[], name: string, parent: string[], categories: any[]) {
    setActivePinia(createPinia());
    const store = useCategoryStore();
    store.load(categories);
    const vm: any = {
      categoryStore: store,
      editing: { id: store.get_category(editingPath).id, name, parent, rule: { type: 'none' } },
    };
    return CategoryEditModal.computed.nameCollision.call(vm);
  }

  test.each([
    { name: 'Hobby', parent: [], destination: ['Hobby'] },
    { name: 'Work', parent: ['Media'], destination: ['Media', 'Work'] },
  ])(
    'names the moved descendant that collides at $destination',
    ({ name, parent, destination }) => {
      const result = collision(['Work'], name, parent, [
        { name: ['Work'], rule: { type: 'none' } },
        { name: ['Work', 'Programming'], rule: { type: 'none' } },
        { name: ['Media'], rule: { type: 'none' } },
        { name: destination.concat('Programming'), rule: { type: 'none' } },
      ]);
      expect(result).toEqual({ path: destination.concat('Programming'), descendant: true });
    }
  );

  test('an edited-root collision is reported as the root, not a descendant', () => {
    const result = collision(
      ['Media'],
      'Work',
      [],
      [
        { name: ['Work'], rule: { type: 'none' } },
        { name: ['Media'], rule: { type: 'none' } },
        { name: ['Media', 'Movies'], rule: { type: 'none' } },
        { name: ['Work', 'Movies'], rule: { type: 'none' } },
      ]
    );
    expect(result).toEqual({ path: ['Work'], descendant: false });
  });

  test('no collision is null', () => {
    expect(
      collision(
        ['Media'],
        'Hobby',
        [],
        [
          { name: ['Work'], rule: { type: 'none' } },
          { name: ['Media'], rule: { type: 'none' } },
        ]
      )
    ).toBeNull();
  });

  test('the descendant message names the conflicting path', () => {
    expect(en.ui.categoryEditor.descendantTaken).toContain('{path}');
  });
});

describe('CategoryEditModal default priority placeholder', () => {
  const placeholder = parent =>
    CategoryEditModal.computed.priorityPlaceholder.call({
      editing: { parent },
      $t: key => (key === 'settings.categorization.priorityDefault' ? 'Default' : key),
    });

  test.each([
    [[], 'Default (10)'],
    [['Work'], 'Default (20)'],
    [['Work', 'Programming'], 'Default (30)'],
    [[null], 'Default (10)'],
    [null, 'Default (10)'],
  ])('with parent %j shows %s', (parent, expected) => {
    expect(placeholder(parent)).toBe(expected);
  });

  test('follows the parent picker in the mounted modal', async () => {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    localVue.use(PiniaVuePlugin);
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useCategoryStore();
    store.load([
      { name: ['Work'], rule: { type: 'none' } },
      { name: ['Work', 'Programming'], rule: { type: 'regex', regex: 'vim' } },
    ]);
    const categoryId = store.get_category(['Work', 'Programming']).id;
    const wrapper = mount(CategoryEditModal, {
      localVue,
      pinia,
      propsData: { categoryId },
      mocks: {
        $t: key =>
          key === 'settings.categorization.priorityDefault'
            ? en.settings.categorization.priorityDefault
            : key,
      },
      stubs: {
        'color-picker': true,
        icon: true,
        'b-modal': { extends: BModal, props: { static: { default: true } } },
      },
    });
    try {
      await localVue.nextTick();
      await new Promise(resolve => setTimeout(resolve, 0));
      const priorityInput = () =>
        wrapper
          .findAllComponents({ name: 'BInputGroup' })
          .wrappers.find(group => group.text().includes('settings.categorization.priority'))
          .find('input').element as HTMLInputElement;
      expect(priorityInput().placeholder).toBe('Default (20)');
      expect(priorityInput().value).toBe('');

      (wrapper.vm as any).editing.parent = [];
      await localVue.nextTick();
      expect(priorityInput().placeholder).toBe('Default (10)');
    } finally {
      wrapper.destroy();
    }
  });
});

describe('CategoryEditModal implicit / missing categoryId guard (#1486)', () => {
  test.each([undefined, 999])(
    'refuses to open when categoryId=%s is not a stored category',
    async missingId => {
      const localVue = createLocalVue();
      localVue.use(BootstrapVue);
      localVue.use(PiniaVuePlugin);
      const pinia = createPinia();
      setActivePinia(pinia);
      const store = useCategoryStore();
      store.load([]);
      store.addClass({ name: ['Work', 'Programming'], rule: { type: 'regex', regex: 'vim' } });

      const showSpy = jest.fn();
      const wrapper = mount(CategoryEditModal, {
        localVue,
        pinia,
        propsData: { categoryId: missingId as any },
        stubs: {
          'color-picker': true,
          icon: true,
          'b-modal': {
            template: '<div />',
            methods: { show: showSpy, hide: jest.fn() },
          },
        },
      });
      try {
        await localVue.nextTick();
        expect(showSpy).not.toHaveBeenCalled();
        (wrapper.vm as any).showModal();
        expect(showSpy).not.toHaveBeenCalled();
      } finally {
        wrapper.destroy();
      }
    }
  );

  test('CategoryEditTree disables Edit and does not open modal for an implicit parent node', async () => {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    localVue.use(PiniaVuePlugin);
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useCategoryStore();
    store.load([]);
    store.addClass({ name: ['Work', 'Programming'], rule: { type: 'regex', regex: 'vim' } });

    const implicitRoot = store.classes_hierarchy.find(c => c.name[0] === 'Work');
    expect(implicitRoot).toBeDefined();
    expect(implicitRoot.id).toBeUndefined();

    const wrapper = mount(CategoryEditTree, {
      localVue,
      pinia,
      propsData: { _class: implicitRoot, depth: 0 },
      mocks: { $t: key => key },
      stubs: {
        icon: true,
        CategoryEditModal: true,
      },
    });
    try {
      const editBtn = wrapper.findAll('button').at(0);
      expect(editBtn.attributes('disabled')).toBeDefined();
      (wrapper.vm as any).showEditModal();
      await localVue.nextTick();
      expect((wrapper.vm as any).editingId).toBeNull();
      expect(wrapper.findComponent({ name: 'CategoryEditModal' }).exists()).toBe(false);
    } finally {
      wrapper.destroy();
    }
  });
});

describe('CategoryEditModal pattern that matches everything', () => {
  const blankAlternative = editing =>
    CategoryEditModal.computed.blankAlternative.call({
      editing: { rule: { type: 'regex' }, rulePatterns: [], savedEmptyRows: [], ...editing },
    });

  test('is called out for a saved empty row and for an extra | while it is typed', () => {
    const saved = { rulePatterns: ['VLC', 'mpv', ''], savedEmptyRows: [false, false, true] };
    expect(blankAlternative(saved)).toBe(true);
    expect(blankAlternative({ ...saved, rule: { type: 'none' } })).toBe(false);
    expect(blankAlternative({ rulePatterns: ['VLC|mpv|'], savedEmptyRows: [false] })).toBe(true);
  });

  test('is not called out for a new row that is still empty', () => {
    const added = { rulePatterns: ['VLC', ''], savedEmptyRows: [false, false] };
    expect(blankAlternative(added)).toBe(false);
  });

  test('is called out with a pattern for each field', () => {
    const fields = field_patterns => blankAlternative({ by_field: true, field_patterns });
    expect(fields({ app: 'VLC|', title: '' })).toBe(true);
    expect(fields({ app: 'VLC|', title: 'film' })).toBe(false);
  });

  test('is not called out for the old pattern before a field is filled in', () => {
    const rule = { type: 'regex', regex: 'VLC|mpv|' };
    const field_patterns = { app: '', title: '' };
    expect(blankAlternative({ rule, by_field: true, field_patterns })).toBe(false);
  });
});
