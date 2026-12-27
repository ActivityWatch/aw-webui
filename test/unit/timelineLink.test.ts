import { mount, RouterLinkStub } from '@vue/test-utils';
import { timelineLink } from '~/util/timelineLink';
import EventList from '~/visualizations/EventList.vue';
import SearchComponent from '~/views/Search.vue';

const Search: any = SearchComponent;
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
