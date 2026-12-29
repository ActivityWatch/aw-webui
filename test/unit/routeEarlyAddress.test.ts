import { createApp } from 'vue';

import router from '~/route';

test('follows an address that is set while the first page is still loading', async () => {
  window.location.hash = '#/home';
  const app = createApp({ template: '<div />' });
  app.use(router);

  // As a link opened by the desktop or phone app would, before the router is ready.
  window.location.hash = '#/buckets';
  await router.isReady();
  await new Promise(resolve => setTimeout(resolve, 200));

  expect(router.currentRoute.value.path).toBe('/buckets');
  expect(window.location.hash).toBe('#/buckets');
});
