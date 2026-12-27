import { shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import moment from 'moment';
import TimelineView from '~/views/Timeline.vue';
import VisTimeline from '~/visualizations/VisTimeline.vue';

const mockQuery = jest.fn();
const mockGetEvents = jest.fn();
jest.mock('vis-timeline/esnext', () => ({ Timeline: jest.fn() }));
jest.mock('vis-timeline/styles/vis-timeline-graph2d.css', () => ({}));
jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    getBuckets: jest.fn().mockResolvedValue([
      {
        id: 'aw-watcher-window_laptop',
        type: 'currentwindow',
        hostname: 'laptop',
        client: 'window',
        data: {},
      },
    ]),
    getEvents: mockGetEvents,
    query: mockQuery,
  }),
}));

const event = (id: number, time: string) => ({
  id,
  timestamp: `2026-10-19T${time}Z`,
  duration: 600,
  data: { app: 'Firefox', title: `page ${id}`, $category: ['Work'] },
});
const day = (date: string) => [moment.utc(date), moment.utc(date).add(1, 'day')];
const zoomed = [+moment.utc('2026-10-19T09:00:00Z'), +moment.utc('2026-10-19T09:05:00Z')];

async function flush() {
  for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0));
}

// The page with the real timeline logic; only the vis-timeline drawing is replaced.
function mountPage() {
  let view = [0, 0];
  const drawing = {
    setOptions: jest.fn(),
    redraw: jest.fn(),
    destroy: jest.fn(),
    getWindow: () => ({ start: new Date(view[0]), end: new Date(view[1]) }),
    setWindow: (start, end) => (view = [+start, +end]),
  };
  const page = shallowMount(TimelineView, {
    stubs: {
      'aw-devonly': true,
      'vis-timeline': {
        ...(VisTimeline as any),
        render: h => h('div'),
        mounted() {
          this.timeline = drawing;
          this.update();
        },
      },
    },
  });
  return { page, view: () => view, zoom: () => (view = [...zoomed]) };
}

// ActivityWatch/aw-webui#1542
describe('the Timeline page keeps the zoom', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    // Vue warns about each globally registered component that is not loaded here.
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockQuery.mockReset();
    mockGetEvents.mockReset().mockResolvedValue([event(1, '09:00:00'), event(2, '11:00:00')]);
  });

  afterEach(() => jest.restoreAllMocks());

  test('when the Categorized row arrives, and moves when another day is chosen', async () => {
    let answer;
    mockQuery.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    const { page, view, zoom } = mountPage();
    page.setData({ daterange: day('2026-10-19') });
    await flush();
    expect(view()).toEqual(day('2026-10-19').map(Number));

    zoom();
    answer([[event(3, '09:00:00')]]);
    await flush();
    expect((page.vm as any).categorizedEvents).toHaveLength(1);
    expect(view()).toEqual(zoomed);

    mockQuery.mockResolvedValue([[]]);
    page.setData({ daterange: day('2026-10-20') });
    await flush();
    expect(view()).toEqual(day('2026-10-20').map(Number));
    page.destroy();
  });

  test.each(['event-saved', 'event-deleted'])('when %s makes it fetch again', async change => {
    mockQuery.mockResolvedValue([[]]);
    const { page, view, zoom } = mountPage();
    page.setData({ daterange: day('2026-10-19') });
    await flush();

    zoom();
    mockGetEvents.mockResolvedValue([event(2, '11:00:00')]);
    page.vm.$children.forEach(child => child.$emit(change, event(1, '09:00:00')));
    await flush();
    expect(mockGetEvents).toHaveBeenCalledTimes(2);
    expect(view()).toEqual(zoomed);
    page.destroy();
  });
});
