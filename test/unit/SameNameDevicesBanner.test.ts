import { shallowMount } from '@vue/test-utils';
import { createTestingPinia } from '@pinia/testing';
import SameNameDevicesBanner from '~/components/SameNameDevicesBanner.vue';
import { useBucketsStore } from '~/stores/buckets';
import { bucketOrigin, hostsWithSameNameDevices } from '~/util/sameNameDevices';
import { i18n } from '~/i18n';

const bucket = (id, type = 'currentwindow', hostname = 'fedora') => ({ id, type, hostname });

describe('same-name devices', () => {
  test('tells where a bucket was recorded', () => {
    expect(bucketOrigin('aw-watcher-window_fedora')).toBe('');
    expect(bucketOrigin('aw-watcher-window_fedora-synced-from-fedora')).toBe('fedora');
    expect(bucketOrigin('aw-watcher-window_my_pc-synced-from-my_pc')).toBe('my_pc');
  });

  test('flags a host with local and synced window buckets, not a plain sync', () => {
    const windows = {
      fedora: ['aw-watcher-window_fedora', 'aw-watcher-window_fedora-synced-from-fedora'],
      laptop: ['aw-watcher-window_laptop-synced-from-laptop'],
      desktop: ['aw-watcher-window_desktop'],
    };
    expect(hostsWithSameNameDevices(Object.keys(windows), h => windows[h])).toEqual(['fedora']);
  });

  describe('banner', () => {
    let store;
    beforeEach(() => {
      createTestingPinia({ stubActions: false });
      store = useBucketsStore();
    });
    const mount = hosts =>
      shallowMount(SameNameDevicesBanner, { propsData: { hosts }, stubs: ['b-alert'], i18n });

    test('names the host when two computers share it', () => {
      store.buckets = [
        bucket('aw-watcher-window_fedora'),
        bucket('aw-watcher-window_fedora-synced-from-fedora'),
        bucket('aw-watcher-afk_fedora', 'afkstatus'),
      ];
      const wrapper = mount(['fedora']);
      expect(wrapper.vm.collisions).toEqual(['fedora']);
      expect(wrapper.text()).toContain('fedora');
    });

    test('is silent for one computer, and for a laptop synced in under its own name', () => {
      // Two window buckets per host, one origin each: counting bucket ids
      // instead of origins would flag both.
      store.buckets = [
        bucket('aw-watcher-window_desktop', 'currentwindow', 'desktop'),
        bucket('aw-watcher-window-wayland_desktop', 'currentwindow', 'desktop'),
        bucket('aw-watcher-window_laptop-synced-from-laptop', 'currentwindow', 'laptop'),
        bucket('aw-watcher-window-wayland_laptop-synced-from-laptop', 'currentwindow', 'laptop'),
      ];
      expect(store.bucketsWindow('desktop')).toHaveLength(2);
      expect(store.bucketsWindow('laptop')).toHaveLength(2);
      expect(mount(['desktop', 'laptop']).vm.collisions).toEqual([]);
    });

    test('stays closed for the same collisions, and comes back for a new one', async () => {
      store.buckets = [
        bucket('aw-watcher-window_fedora'),
        bucket('aw-watcher-window_fedora-synced-from-fedora'),
        bucket('aw-watcher-window_laptop-synced-from-laptop', 'currentwindow', 'laptop'),
      ];
      const wrapper = mount(['fedora', 'laptop']);
      wrapper.vm.dismissedFor = wrapper.vm.collisionKey;
      await wrapper.setProps({ hosts: ['fedora', 'laptop'] });
      expect(wrapper.vm.dismissed).toBe(true);
      // A reload adds a local bucket on laptop: same hosts, a new collision.
      store.buckets = [
        ...store.buckets,
        bucket('aw-watcher-window_laptop', 'currentwindow', 'laptop'),
      ];
      await wrapper.vm.$nextTick();
      expect(wrapper.vm.collisions).toEqual(['fedora', 'laptop']);
      expect(wrapper.vm.dismissed).toBe(false);
    });
  });
});
