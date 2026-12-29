import { mount } from '@vue/test-utils';
import { createRouter, createWebHashHistory } from 'vue-router';
import bootstrapComponents from '~/plugins/bootstrap';

const page = { template: '<div />' };
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: page },
    { path: '/settings', component: page },
  ],
});

test.each(['b-nav-item', 'b-dropdown-item', 'b-button', 'b-link'])(
  'a %s to a page has the address of our routes, with the #',
  async tag => {
    const wrapper = mount(
      { template: `<${tag} to="/settings">Settings</${tag}>` },
      { global: { plugins: [router, bootstrapComponents] } }
    );
    const link = wrapper.find('a');
    expect(link.attributes('href')).toBe('#/settings');
    await link.trigger('click');
    await new Promise(resolve => setTimeout(resolve));
    expect(router.currentRoute.value.path).toBe('/settings');
    await router.push('/');
    wrapper.unmount();
  }
);
