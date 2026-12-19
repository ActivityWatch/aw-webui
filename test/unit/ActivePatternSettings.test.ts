import { shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import ActivePatternSettings from '~/views/settings/ActivePatternSettings.vue';
import { useSettingsStore } from '~/stores/settings';

const SAVED = 'Zoom Meeting|Google Meet';

function mountSettings() {
  const store = useSettingsStore();
  const update = jest.spyOn(store, 'update').mockResolvedValue(undefined);
  const wrapper = shallowMount(ActivePatternSettings, {
    mocks: { $t: (key: string) => key },
    stubs: { 'b-form-input': true },
  });
  return { store, update, wrapper, vm: wrapper.vm as any };
}

beforeEach(() => setActivePinia(createPinia()));
afterEach(() => jest.restoreAllMocks());

test('shows a pattern that finishes loading after mount, without saving it again', async () => {
  const { store, update, wrapper, vm } = mountSettings();
  expect(wrapper.text()).toContain('common.disabled');
  store.$patch({ always_active_pattern: SAVED });
  await vm.$nextTick();
  expect(vm.always_active_pattern_editing).toBe(SAVED);
  expect(wrapper.text()).toContain('common.enabled');
  expect(update).not.toHaveBeenCalled();
});

test.each(['Teams', '('])('a late load keeps the edit %p in progress', async edit => {
  const { store, vm } = mountSettings();
  await vm.$nextTick();
  vm.always_active_pattern_editing = edit;
  await vm.$nextTick();
  store.$patch({ always_active_pattern: SAVED });
  await vm.$nextTick();
  expect(vm.always_active_pattern_editing).toBe(edit);
});
