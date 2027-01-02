import { createLocalVue, mount } from '@vue/test-utils';
import BootstrapVue from 'bootstrap-vue';
import { createPinia, PiniaVuePlugin, setActivePinia } from 'pinia';
import CategorizationSettings from '~/views/settings/CategorizationSettings.vue';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { blankAlternatives } from '~/util/classes';

// One pattern that ends in "|" matches everything, and the deepest category
// wins, so all other categories vanish from the charts. The page must say which
// category it is: its row is folded away when it is a grandchild.
// https://forum.activitywatch.net/t/4342
describe('CategorizationSettings with a category that matches everything', () => {
  const regex = (name: string[], re: string) => ({ name, rule: { type: 'regex', regex: re } });

  async function mountWith(categories) {
    const localVue = createLocalVue();
    localVue.use(BootstrapVue);
    localVue.use(PiniaVuePlugin);
    const pinia = createPinia();
    setActivePinia(pinia);
    useSettingsStore().$patch({
      category_sets: [{ id: 'default', categories }],
      active_set_ids: ['default'],
    });
    const wrapper = mount(CategorizationSettings, {
      localVue,
      pinia,
      mocks: {
        $t: (key, args) => (args && args.category ? `${key} ${args.category}` : key),
        $route: { query: {} },
      },
      stubs: { icon: true, CategoryBuilder: true, CategoryEditModal: true },
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    return wrapper;
  }

  test('names it and opens it for editing', async () => {
    const wrapper = await mountWith([
      regex(['Work'], 'Code'),
      regex(['Media', 'Video', 'Movies'], 'VLC|mpv|'),
    ]);
    const alerts = wrapper.findAll('.alert-warning');
    expect(alerts.length).toBe(1);
    expect(alerts.at(0).text()).toContain('Media > Video > Movies');
    expect(alerts.at(0).text()).toContain('VLC|mpv|');

    await alerts.at(0).find('button').trigger('click');
    const movies = useCategoryStore().classes.find(c => c.name[2] === 'Movies');
    expect((wrapper.vm as any).editingId).toBe(movies.id);
    wrapper.destroy();
  });

  test('names one with a pattern for each field, unless a field is narrow', async () => {
    const byField = (name: string, fields) => ({
      name: [name],
      rule: { type: 'regex', regex: '', fields },
    });
    const wrapper = await mountWith([
      byField('Video', { app: 'VLC|' }),
      byField('Film', { app: 'VLC|', title: 'film' }),
      byField('Short', { app: 'VLC|', title: 'ab' }),
      byField('Broken', { app: 'VLC|', title: '(' }),
    ]);
    const alerts = wrapper.findAll('.alert-warning');
    expect(alerts.length).toBe(1);
    expect(alerts.at(0).text()).toContain('Video');
    expect(alerts.at(0).text()).toContain('VLC|');
    wrapper.destroy();
  });

  test('a category without a rule does not break the page', () => {
    expect(blankAlternatives(undefined)).toEqual([]);
  });

  test('says nothing about ordinary rules and a deliberate catch-all', async () => {
    const wrapper = await mountWith([regex(['Work'], 'Code|vim'), regex(['Other'], '.*')]);
    expect(wrapper.find('.alert-warning').exists()).toBe(false);
    wrapper.destroy();
  });
});
