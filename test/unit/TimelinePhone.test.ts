import { shallowMount } from '@vue/test-utils';
import TimelineView from '~/views/Timeline.vue';

const mockSettings = { durationDefault: 0, timelineGroupGranularity: 0, always_active_pattern: '' };
jest.mock('~/util/awclient', () => ({
  getClient: () => ({ query: jest.fn().mockResolvedValue([[]]) }),
}));
jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => ({
    getBucketsWithEvents: jest.fn().mockResolvedValue([]),
    buckets: [],
    loadBuckets: jest.fn().mockResolvedValue(undefined),
    bucketsAFK: () => [],
  }),
}));
jest.mock('~/stores/categories', () => ({
  useCategoryStore: () => ({
    classes: [],
    classes_for_query: [],
    allCategoriesSelect: [],
    load: jest.fn(),
  }),
}));
jest.mock('~/stores/settings', () => ({ useSettingsStore: () => mockSettings }));

const HOUR = 60 * 60;
const originalMatchMedia = window.matchMedia;

// Width and pointer type are mocked separately, so a tablet (wide, touch) and a narrow
// desktop window (narrow, mouse) can be told apart from a phone (narrow, touch).
const DEVICES = {
  phone: { narrow: true, touch: true },
  tablet: { narrow: false, touch: true },
  'narrow window': { narrow: true, touch: false },
  desktop: { narrow: false, touch: false },
};

function mountOn(device: keyof typeof DEVICES, durationDefault: number | string) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: query.includes('max-width') ? DEVICES[device].narrow : DEVICES[device].touch,
  }));
  mockSettings.durationDefault = durationDefault as number;
  return shallowMount(TimelineView, {
    stubs: { 'vis-timeline': true, 'input-timeinterval': true },
  });
}

// ActivityWatch/activitywatch#1303
describe('Timeline on a phone', () => {
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  test.each([
    ['phone', 4 * HOUR, HOUR],
    ['phone', String(4 * HOUR), HOUR],
    ['phone', 12 * HOUR, 12 * HOUR],
    ['phone', HOUR / 2, HOUR / 2],
    ['desktop', 4 * HOUR, 4 * HOUR],
    ['tablet', 4 * HOUR, 4 * HOUR],
    ['narrow window', 4 * HOUR, HOUR],
  ] as const)('on a %s with %s s in settings, opens %s s', (device, setting, opened) => {
    expect((mountOn(device, setting).vm as any).timeintervalDefaultDuration).toBe(opened);
  });

  test('explains touch gestures on a touch screen and the mouse wheel elsewhere', () => {
    expect(mountOn('phone', HOUR).text()).toContain('Pinch to zoom');
    expect(mountOn('tablet', HOUR).text()).toContain('Pinch to zoom');
    expect(mountOn('narrow window', HOUR).text()).toContain('Scroll to zoom');
    expect(mountOn('desktop', HOUR).text()).toContain('Scroll to zoom');
  });

  test('works in a browser without matchMedia', () => {
    window.matchMedia = undefined as any;
    mockSettings.durationDefault = 4 * HOUR;
    const wrapper = shallowMount(TimelineView, { stubs: { 'vis-timeline': true } });
    expect((wrapper.vm as any).timeintervalDefaultDuration).toBe(4 * HOUR);
  });
});
