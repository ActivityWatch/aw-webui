import { mount } from '@vue/test-utils';
import { createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from '~/plugins/bootstrap';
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

test('a saved prefix is shown selected under All devices', async () => {
  const wrapper = mount(TopBucketData, {
    props: { initialBucketId: 'aw-watcher-media-player_', initialField: 'title' },
    methods: { loadEvents: jest.fn() },
    global: {
      plugins: [createBootstrap(), bootstrapComponents],
      mocks: { $t: (key: string) => key },
      stubs: { 'aw-summary': true },
    },
  });
  try {
    await wrapper.vm.$nextTick();
    const select = wrapper.find('select').element as HTMLSelectElement;
    const group = select.querySelector('optgroup');
    expect(group.getAttribute('label')).toBe('activity.allDevices');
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
    wrapper.unmount();
  }
});
