import ActivityComponent from '~/views/activity/Activity.vue';
import { createPinia, setActivePinia } from 'pinia';
import { useViewsStore } from '~/stores/views';
import { useSettingsStore } from '~/stores/settings';

const Activity: any = ActivityComponent;
const copy = value => JSON.parse(JSON.stringify(value));
const initial = [{ id: 'summary', name: 'Summary', elements: [{ type: 'top_apps' }] }];

function form() {
  const vm: any = {
    viewsStore: useViewsStore(),
    new_view: { id: 'custom', name: 'Custom' },
    newViewSaving: false,
    newViewError: '',
    checkFormValidity: jest.fn(() => true),
    $refs: { new_view: { hide: jest.fn() } },
    $nextTick: fn => Promise.resolve().then(fn),
  };
  Object.defineProperty(vm, 'viewSavePending', {
    get: () => Activity.computed.viewSavePending.call(vm),
  });
  return vm;
}

beforeEach(() => {
  setActivePinia(createPinia());
  useViewsStore().loadViews(copy(initial));
  const settings = useSettingsStore();
  settings.$patch({ views: copy(initial) });
  jest.spyOn(settings, 'ensureLoaded').mockResolvedValue(undefined);
  jest.spyOn(settings, 'load').mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

test('New view does not mutate a draft while another layout save is pending', async () => {
  const views = useViewsStore();
  views.saving = true;
  const saveNewView = jest.spyOn(views, 'saveNewView');
  const vm = form();
  await Activity.methods.handleSubmit.call(vm);
  expect(views.views).toEqual(initial);
  expect(saveNewView).not.toHaveBeenCalled();
  expect(vm.$refs.new_view.hide).not.toHaveBeenCalled();
  expect(vm.new_view.name).toBe('Custom');
});

test('New view waits for persistence, blocks duplicates, and closes only on success', async () => {
  let resolve!: () => void;
  jest.spyOn(useSettingsStore(), 'update').mockImplementation(async ({ views }) => {
    await new Promise<void>(done => {
      resolve = done;
    });
    useSettingsStore().$patch({ views: copy(views) });
  });
  const vm = form();
  const submission = Activity.methods.handleSubmit.call(vm);
  expect(vm.newViewSaving).toBe(true);
  expect(vm.$refs.new_view.hide).not.toHaveBeenCalled();
  await Activity.methods.handleSubmit.call(vm);
  expect(useViewsStore().views.filter(v => v.id === 'custom')).toHaveLength(1);
  resolve();
  await submission;
  expect(useSettingsStore().views.map(v => v.id)).toEqual(['summary', 'custom']);
  expect(vm.$refs.new_view.hide).toHaveBeenCalledTimes(1);
  expect(vm.newViewSaving).toBe(false);
});

test('failed creation preserves the form, removes the unconfirmed insertion and permits retry', async () => {
  jest
    .spyOn(useSettingsStore(), 'update')
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(async ({ views }) => {
      useSettingsStore().$patch({ views: copy(views) });
    });
  useViewsStore().views[0].name = 'Existing unsaved layout';
  const draft = copy(useViewsStore().views);
  const vm = form();
  await Activity.methods.handleSubmit.call(vm);
  expect(vm.$refs.new_view.hide).not.toHaveBeenCalled();
  expect(vm.newViewError).toBe('offline');
  expect(vm.new_view).toEqual({ id: 'custom', name: 'Custom' });
  expect(useViewsStore().views).toEqual(draft);
  expect(vm.newViewSaving).toBe(false);
  await Activity.methods.handleSubmit.call(vm);
  expect(vm.$refs.new_view.hide).toHaveBeenCalledTimes(1);
  expect(vm.newViewError).toBe('');
  expect(useSettingsStore().views.map(v => v.id)).toEqual(['summary', 'custom']);
});

test('navigation during creation does not undo a confirmed view when the modal unmounts', async () => {
  let resolve!: () => void;
  jest.spyOn(useSettingsStore(), 'update').mockImplementation(async ({ views }) => {
    await new Promise<void>(done => {
      resolve = done;
    });
    useSettingsStore().$patch({ views: copy(views) });
  });
  const vm = form();
  const submission = Activity.methods.handleSubmit.call(vm);
  vm.$refs = {};
  // The write starts once the stored views have been read.
  await new Promise(done => setTimeout(done, 0));
  resolve();
  await submission;
  expect(useViewsStore().views.map(v => v.id)).toEqual(['summary', 'custom']);
  expect(vm.newViewError).toBe('');
});

test('New view persists the stored layout, not unsaved ActivityView edits, and keeps the draft', async () => {
  const update = jest.spyOn(useSettingsStore(), 'update').mockImplementation(async ({ views }) => {
    useSettingsStore().$patch({ views: copy(views) });
  });
  useViewsStore().views[0].name = 'Unsaved edit';
  const vm = form();
  await Activity.methods.handleSubmit.call(vm);
  const persisted = update.mock.calls[0][0].views;
  expect(persisted.map(v => v.name)).toEqual(['Summary', 'Custom']);
  expect(useSettingsStore().views[0].name).toBe('Summary');
  expect(useViewsStore().views.map(v => v.name)).toEqual(['Unsaved edit', 'Custom']);
});

test('a view added in another tab is kept, and shown here too', async () => {
  const settings = useSettingsStore();
  const other = { id: 'other', name: 'Other', elements: [{ type: 'top_titles' }] };
  jest.spyOn(settings, 'load').mockImplementationOnce(async () => {
    settings.$patch({ views: [...copy(initial), other] });
  });
  jest.spyOn(settings, 'update').mockImplementation(async ({ views }) => {
    settings.$patch({ views: copy(views) });
  });
  await useViewsStore().saveNewView({ id: 'custom', name: 'Custom', elements: [] });

  expect(settings.views.map(v => v.id)).toEqual(['summary', 'other', 'custom']);
  // Otherwise the next layout save from this tab would drop it.
  expect(useViewsStore().views).toEqual(settings.views);
});

test('a view that an earlier settings reload brought in is shown too', async () => {
  const settings = useSettingsStore();
  const other = { id: 'other', name: 'Other', elements: [] };
  // Saving any other setting reloads all of them, but not the list of views.
  settings.$patch({ views: [...copy(initial), other] });
  jest.spyOn(settings, 'update').mockImplementation(async ({ views }) => {
    settings.$patch({ views: copy(views) });
  });
  await useViewsStore().saveNewView({ id: 'custom', name: 'Custom', elements: [] });
  expect(useViewsStore().views.map(v => v.id)).toEqual(['summary', 'other', 'custom']);

  // A view removed here is not brought back by adding another one.
  useViewsStore().removeView({ view_id: 'other' });
  await useViewsStore().saveNewView({ id: 'second', name: 'Second', elements: [] });
  expect(useViewsStore().views.map(v => v.id)).toEqual(['summary', 'custom', 'second']);
});

test('an id kept only in saved settings (after Restore defaults) cannot be reused', async () => {
  const saved = [...copy(initial), { id: 'custom', name: 'Older custom', elements: [] }];
  useSettingsStore().$patch({ views: copy(saved) });
  const update = jest.spyOn(useSettingsStore(), 'update');
  const views = useViewsStore();
  views.restoreDefaults(); // unsaved: the draft no longer lists 'custom'
  expect(views.views.some(v => v.id === 'custom')).toBe(false);

  expect(views.isViewIdTaken('custom')).toBe(true);
  const vm: any = { viewsStore: views, new_view: { id: 'custom', name: 'Custom' }, $t: k => k };
  const alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => undefined);
  expect(Activity.methods.checkFormValidity.call(vm)).toBe(false);
  expect(alertSpy).toHaveBeenCalledTimes(1);

  await expect(views.saveNewView({ id: 'custom', name: 'Custom', elements: [] })).rejects.toThrow(
    'already uses'
  );
  expect(update).not.toHaveBeenCalled();
  expect(useSettingsStore().views).toEqual(saved);
  expect(views.views.some(v => v.id === 'custom')).toBe(false);
});

// Return the listed errors, not the wrapper message, to show which rule failed.
const translate = (key: string, params?: { errors: string }) =>
  key === 'activity.invalidForm' ? params?.errors : key;

function validate(id: string) {
  const alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => undefined);
  const vm: any = { viewsStore: useViewsStore(), new_view: { id, name: 'Custom' }, $t: translate };
  return { valid: Activity.methods.checkFormValidity.call(vm), alertSpy };
}

test('the reserved id "default" is rejected with its own error', () => {
  const { valid, alertSpy } = validate('default');
  expect(valid).toBe(false);
  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(alertSpy).toHaveBeenCalledWith('activity.errIdReserved');
});

test('an ordinary custom id is accepted', () => {
  const { valid, alertSpy } = validate('custom');
  expect(valid).toBe(true);
  expect(alertSpy).not.toHaveBeenCalled();
});
