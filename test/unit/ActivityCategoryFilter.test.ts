import { shallowMount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import ActivityComponent from '~/views/activity/Activity.vue';
import SelectableVisualization from '~/components/SelectableVisualization.vue';
import UncategorizedNotification from '~/components/UncategorizedNotification.vue';
import { useActivityStore } from '~/stores/activity';

const Activity: any = ActivityComponent;
const NoticeComponent: any = UncategorizedNotification;
const activityPath = '/activity/all/day/2026-12-27/view/summary';
const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }],
});
const filter = Activity.computed.filter_category;

function roundTrip(path: string[]) {
  const initial = router.resolve({
    path: activityPath,
    query: { category: 'Old>Path', other: 'value' },
  });
  const push = jest.fn();
  filter.set.call({ $route: initial, $router: { push } }, path);
  const resolvedRoute = router.resolve({ path: activityPath, ...push.mock.calls[0][0] });
  return router.resolve(resolvedRoute.fullPath);
}

test.each([[['R>D']], [['Work', 'R>D']], [['R>D', 'Child']], [['Sales%20Q4', 'A & B+?']]])(
  'round-trips the category path %p in a shared URL',
  path => {
    const route = roundTrip(path);
    expect(filter.get.call({ $route: route })).toEqual(path);
    expect(route.query.other).toBe('value');
    expect(route.query.category).toBeUndefined();
  }
);

test('includes genuine descendants of a selected category, not split labels', () => {
  const route = roundTrip(['R>D']);
  const selected = filter.get.call({ $route: route });
  const categories = [['R>D'], ['R>D', 'Child'], ['R', 'D']];
  const actual = Activity.computed.filter_categories.call({
    filter_category: selected,
    categoryStore: { all_categories: categories },
  });
  expect(actual).toEqual([['R>D'], ['R>D', 'Child']]);
});

test('reads legacy bookmarks and clearing keeps unrelated filters', () => {
  const route = router.resolve(activityPath + '?category=Work%3EWriting&other=value');
  expect(filter.get.call({ $route: route })).toEqual(['Work', 'Writing']);
  const push = jest.fn();
  filter.set.call({ $route: route, $router: { push } }, null);
  expect(push).toHaveBeenCalledWith({ query: { other: 'value' } });
  push.mockClear();
  filter.set.call({ $route: roundTrip(['R>D']), $router: { push } }, null);
  expect(push).toHaveBeenCalledWith({ query: { other: 'value' } });
});

test('top category links round-trip through the Activity filter', () => {
  setActivePinia(createPinia());
  const store = useActivityStore();
  store.$patch({
    buckets: { loaded: true },
    category: { available: true, top: [{ data: { $category: ['R>D'] }, duration: 20 }] },
    query_options: { timeperiod: { start: '2026-12-27T00:00:00Z', length: [1, 'day'] } },
  } as any);
  const wrapper = shallowMount(SelectableVisualization, {
    props: { type: 'top_categories', editable: false },
    global: {
      mocks: { $route: { path: activityPath }, $router: router, $t: key => key },
      stubs: {
        'aw-summary': { name: 'SummaryStub', props: ['linkfunc'], template: '<div />' },
        'b-alert': true,
        icon: true,
      },
    },
  });
  const link = wrapper.findComponent({ name: 'SummaryStub' }).props('linkfunc')({
    data: { $category: ['R>D'] },
  });
  const route = router.resolve(link.replace(/^#/, ''));
  expect(filter.get.call({ $route: route })).toEqual(['R>D']);
  wrapper.unmount();
});

test('does not show an uncategorized notice while a literal category is selected', () => {
  const route = roundTrip(['R>D']);
  expect(
    NoticeComponent.computed.isVisible.call({
      $route: route,
      total: 7200,
      ratio: 0.8,
      uncategorizedNotificationData: {},
    })
  ).toBe(false);
});
