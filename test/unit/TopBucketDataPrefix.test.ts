import { createLocalVue, mount } from '@vue/test-utils';
import BootstrapVue from 'bootstrap-vue';
import Component from '~/visualizations/TopBucketData.vue';

const TopBucketData: any = Component;
const buckets = [
  { id: 'aw-watcher-media-player_new', hostname: 'new', type: 'media' },
  { id: 'aw-watcher-media-player_old', hostname: 'old', type: 'media' },
];
jest.mock('~/stores/activity', () => ({ useActivityStore: () => ({ query_options: {} }) }));
jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => ({ buckets, ensureLoaded: jest.fn().mockResolvedValue(undefined) }),
}));

test('a saved prefix is shown selected in its own group', async () => {
  const localVue = createLocalVue();
  localVue.use(BootstrapVue);
  const wrapper = mount(TopBucketData, {
    localVue,
    propsData: { initialBucketId: 'aw-watcher-media-player_', initialField: 'title' },
    methods: { loadEvents: jest.fn() },
    mocks: { $t: (key: string) => key },
    stubs: { 'aw-summary': true },
  });
  try {
    await wrapper.vm.$nextTick();
    const select = wrapper.find('select').element as HTMLSelectElement;
    const group = select.querySelector('optgroup');
    expect(group.getAttribute('label')).toBe('ui.topBucket.pageDevices');
    expect(Array.from(group.querySelectorAll('option')).map(o => o.textContent.trim())).toEqual([
      'aw-watcher-media-player_* (2)',
    ]);
    expect(select.value).toBe('aw-watcher-media-player_');
    expect(Array.from(select.options).map(o => o.value)).toEqual([
      'aw-watcher-media-player_',
      'aw-watcher-media-player_new',
      'aw-watcher-media-player_old',
    ]);
  } finally {
    wrapper.destroy();
  }
});
