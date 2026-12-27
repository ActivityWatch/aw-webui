import Vue from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { mount, RouterLinkStub } from '@vue/test-utils';
import { timelineLink } from '~/util/timelineLink';
import EventList from '~/visualizations/EventList.vue';
import QueryOptions from '~/components/QueryOptions.vue';
import VisTimelineComponent from '~/visualizations/VisTimeline.vue';
import SearchComponent from '~/views/Search.vue';

jest.mock('vis-timeline/esnext', () => ({ Timeline: jest.fn() }));
jest.mock('vis-timeline/styles/vis-timeline-graph2d.css', () => ({}));
jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => ({
    ensureLoaded: jest.fn().mockResolvedValue(undefined),
    hosts: ['laptop'],
  }),
}));

const Search: any = SearchComponent;
const VisTimeline: any = VisTimelineComponent;
const event = {
  timestamp: '2026-10-16T12:00:00Z',
  duration: 90,
  data: { app: 'Firefox', title: 'Example' },
};
const link = {
  path: '/timeline',
  query: { start: '2026-10-16T11:55:00.000Z', end: '2026-10-16T12:06:30.000Z' },
};

test('the range has room on both sides, also around an event without a duration', () => {
  expect(timelineLink(event)).toEqual(link);
  expect(timelineLink({ ...event, duration: 0 }).query.end).toBe('2026-10-16T12:05:00.000Z');
});

test.each([
  ['a short event', 1],
  ['an event without a duration', 0],
])('the link to %s asks the Timeline to keep short events', (_case, duration) => {
  expect(timelineLink({ ...event, duration }).query).toMatchObject({ keepShort: '1' });
});

test('the link to a longer event leaves the Timeline as it is', () => {
  expect(timelineLink({ ...event, duration: 1.5 }).query).not.toHaveProperty('keepShort');
});

describe('the Timeline when a link asks for short events', () => {
  const short = { id: 1, timestamp: '2026-10-16T12:00:00Z', duration: 0.4, data: { app: 'x' } };
  const eventsShown = keepShortEvents => {
    setActivePinia(createPinia());
    const vm: any = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      keepShortEvents,
      groupGranularity: 0,
      $t: Vue.prototype.$t,
      bucketsFromEither: [{ id: 'aw-watcher-window_test', type: 'currentwindow', events: [short] }],
      categorizedEvents: [],
    };
    VisTimeline.created.call(vm);
    return VisTimeline.computed.eventIndex.call(vm).entries.length;
  };

  test('it keeps them', () => expect(eventsShown(true)).toBe(1));
  test('it drops them otherwise', () => expect(eventsShown(false)).toBe(0));
});

test('going back to a search keeps the options it was left with', async () => {
  const left = { hostname: 'desktop', start: '2026-10-01', stop: '2026-10-02', filter_afk: false };
  const wrapper = mount(Search, {
    data: () => ({ queryOptions: left }),
    stubs: {
      'aw-query-options': QueryOptions as any,
      'b-input': true,
      'b-input-group': true,
      'b-input-group-append': true,
      'b-button': true,
      'b-form-group': { template: '<div><slot /></div>' },
      'b-form-select': true,
      'b-form-checkbox': true,
      'aw-selectable-eventview': true,
      icon: true,
    },
    mocks: { $t: key => key },
  });
  try {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    await Vue.nextTick();
    expect(wrapper.vm.$data.queryOptions).toMatchObject(left);
  } finally {
    wrapper.destroy();
  }
});

test.each([
  [true, [link]],
  [false, []],
])('the event list links to the Timeline only when asked to (%s)', (timelineLinks, expected) => {
  const wrapper = mount(EventList as any, {
    propsData: { events: [event], timelineLinks },
    stubs: {
      'event-editor': true,
      'b-card': { template: '<div><slot name="header" /><slot /></div>' },
      'b-button': true,
      icon: true,
      RouterLink: RouterLinkStub,
    },
    filters: { friendlytime: String, friendlyduration: String },
  });
  const links = wrapper.findAllComponents(RouterLinkStub).wrappers;
  expect(links.map(l => l.props('to'))).toEqual(expected);
  wrapper.destroy();
});

describe('going back to a search', () => {
  const found = { ...Search.data(), pattern: 'example', events: [event] };
  const leave = (to, searchStatus = null) =>
    Search.beforeRouteLeave.call({ ...found, status: searchStatus }, to, {}, jest.fn());
  const enter = fullPath =>
    Search.beforeRouteEnter({}, { fullPath, path: fullPath.split('?')[0] }, jest.fn());
  const linked = { ...link, fullPath: '/timeline?start=a&end=b' };

  test('shows its results again after a link to the Timeline', () => {
    leave(linked);
    enter(linked.fullPath);
    expect(Search.data()).toMatchObject({ pattern: 'example', events: [event], status: null });
  });

  test.each([
    ['another page came in between', linked, '/home'],
    ['the Timeline was opened again from the menu', linked, '/timeline'],
    ['a new search was still running', linked, linked.fullPath, 'searching'],
    ['it was left for another page', { path: '/home', query: {}, fullPath: '/home' }, '/timeline'],
  ])('starts empty when %s', (_case, to, from, searchStatus = null) => {
    leave(to, searchStatus);
    enter(from);
    expect(Search.data()).toMatchObject({ pattern: '', events: null });
  });
});
