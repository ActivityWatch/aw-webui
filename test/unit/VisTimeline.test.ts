/**
 * Regression tests for aw-webui#847 — timeline zoom should stay anchored
 * to the cursor position, not drift on each wheel event.
 *
 * Fix landed in PR #860 via two changes:
 *   1. `preferZoom: true` in the vis-timeline options (prevents the pan that
 *      follows a vertical zoom step when horizontalScroll is also enabled).
 *   2. A custom `onHorizontalWheel` handler that intercepts dominant-horizontal
 *      wheel events and manually pans the window without involving vis-timeline's
 *      built-in horizontal-scroll path.
 */

import VisTimelineComponent from '~/visualizations/VisTimeline.vue';
import EventEditorComponent from '~/components/EventEditor.vue';
import StopwatchEntryComponent from '~/components/StopwatchEntry.vue';
import moment from 'moment';
import { createPinia, setActivePinia } from 'pinia';
import { useCategoryStore } from '~/stores/categories';
import { DARK_THEME_HREF } from '~/util/theme';
import { setAppLocale } from '~/i18n';
import { DataSet } from 'vis-data';
import { FilterXSS } from 'xss';

const DataSetUpdate = DataSet.prototype.update;

// Tests call Options API members directly, which the Vue constructor type doesn't expose.
const VisTimeline: any = VisTimelineComponent;
const EventEditor: any = EventEditorComponent;
const StopwatchEntry: any = StopwatchEntryComponent;

// vis-timeline creates a real DOM timeline; mock the entire import so unit
// tests run in jsdom without a full browser canvas/resize-observer stack.
jest.mock('vis-timeline/esnext', () => ({
  Timeline: jest.fn().mockImplementation(() => ({
    on: jest.fn(),
    off: jest.fn(),
    setWindow: jest.fn(),
    getWindow: jest.fn(),
    destroy: jest.fn(),
  })),
}));
jest.mock('vis-timeline/styles/vis-timeline-graph2d.css', () => ({}));

describe('timeline event editing (#984)', () => {
  const editorVm = overrides => ({
    ...EventEditor.data(),
    ...EventEditor.methods,
    // These method-level fixtures represent an already-loaded draft. Keep the
    // computed ownership live when the selection changes during a request.
    draftReady: true,
    get selectionIdentity() {
      return EventEditor.computed.selectionIdentity.call(this);
    },
    event: { id: 7 },
    $refs: {},
    ...overrides,
  });

  test('EventEditor reports a saved event only after the server accepts it', async () => {
    const editedEvent = { id: 7, data: { title: 'updated' } };
    const replaceEvent = jest.fn().mockResolvedValue(undefined);
    const emit = jest.fn();

    await EventEditor.methods.save.call(
      editorVm({
        bucket_id: 'aw-watcher-window_test',
        editedEvent,
        $aw: { replaceEvent },
        $emit: emit,
      })
    );

    expect(replaceEvent).toHaveBeenCalledWith('aw-watcher-window_test', editedEvent);
    expect(emit).toHaveBeenNthCalledWith(1, 'save', editedEvent);
    expect(emit).toHaveBeenNthCalledWith(2, 'saved', editedEvent, 'aw-watcher-window_test');
  });

  test.each([
    ['Date', new Date('2026-10-16T10:00:00Z')],
    ['Moment', moment('2026-10-16T10:00:00Z')],
  ])('preserves a %s timestamp and isolates the in-flight save snapshot', async (_, timestamp) => {
    const editedEvent = {
      id: 7,
      timestamp,
      duration: 60,
      data: { running: true, label: 'original', nested: { value: 'original' } },
    };
    let finishWrite;
    const replaceEvent = jest.fn(
      (_bucketId: string, _event: any) =>
        new Promise(resolve => {
          finishWrite = resolve;
        })
    );
    const emit = jest.fn();
    const vm: any = editorVm({
      bucket_id: 'aw-stopwatch_test',
      editedEvent,
      $aw: { replaceEvent },
      $emit: emit,
    });
    const saving = EventEditor.methods.save.call(vm);
    const snapshot = replaceEvent.mock.calls[0][1];

    expect(emit).not.toHaveBeenCalled();
    const stopwatchEmit = jest.fn();
    StopwatchEntry.methods.save.call({ $emit: stopwatchEmit }, snapshot);
    const updatedEvent = stopwatchEmit.mock.calls[0][1];
    // Match the running-counter arithmetic in the StopwatchEntry template.
    expect(moment('2026-10-16T10:01:00Z').diff(updatedEvent.timestamp) / 1000).toBe(60);
    expect(snapshot.timestamp).toBeInstanceOf(timestamp.constructor);
    expect(snapshot.timestamp).not.toBe(timestamp);

    editedEvent.data.nested.value = 'changed';
    if (timestamp instanceof Date) {
      timestamp.setTime(0);
    } else {
      timestamp.add(1, 'hour');
    }
    vm.editedEvent = { id: 8, data: { label: 'another event' } };
    vm.bucket_id = 'aw-stopwatch_other';
    finishWrite();
    await saving;

    expect(snapshot.timestamp.valueOf()).toBe(Date.parse('2026-10-16T10:00:00Z'));
    expect(snapshot.data.nested.value).toBe('original');
    expect(emit.mock.calls).toEqual([['saved', snapshot, 'aw-stopwatch_test']]);
  });

  test('does not report a saved event when the server rejects the update', async () => {
    const editedEvent = { id: 7, data: { title: 'updated' } };
    const emit = jest.fn();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const vm = editorVm({
      bucket_id: 'aw-watcher-window_test',
      editedEvent,
      $aw: { replaceEvent: jest.fn().mockRejectedValue(new Error('offline')) },
      $emit: emit,
    });

    await EventEditor.methods.save.call(vm);

    expect(emit).not.toHaveBeenCalled();
    expect(vm.error).toBe('offline');
    jest.restoreAllMocks();
  });

  test('uses a successfully saved event when rebuilding the timeline', () => {
    const original = {
      id: 7,
      timestamp: new Date('2026-09-17T10:00:00Z'),
      duration: 60,
      data: { title: 'before' },
    };
    const saved = { ...original, data: { title: 'after' } };
    const vm = {
      eventOverrides: { ['aw-watcher-window_test\0' + original.id]: saved },
    };

    expect(VisTimeline.methods.displayEvent.call(vm, 'aw-watcher-window_test', original)).toBe(
      saved
    );
    expect(VisTimeline.methods.displayEvent.call(vm, 'other-bucket', original)).toBe(original);
  });

  test('stores the saved event and immediately rebuilds the timeline', () => {
    const saved = { id: 7, data: { title: 'after' } };
    const emit = jest.fn();
    const vm = {
      ...VisTimeline.methods,
      editingEventBucket: 'aw-watcher-window_test',
      editingEvent: null,
      eventOverrides: {},
      pendingWindowRestore: null,
      timeline: null,
      $set: jest.fn((target, key, value) => {
        target[key] = value;
      }),
      $emit: emit,
      update: jest.fn(),
    };

    VisTimeline.methods.onEventSaved.call(vm, saved);

    expect(vm.eventOverrides['aw-watcher-window_test\0' + saved.id]).toBe(saved);
    expect(vm.editingEvent).toBe(saved);
    expect(vm.update).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('event-saved', saved);
  });
});

// ─── helpers ──────────────────────────────────────────────────────────────────

function makeTimeline() {
  const start = new Date(1_000_000);
  const end = new Date(1_000_000 + 3_600_000); // 1-hour window
  return {
    getWindow: jest.fn(() => ({
      start,
      end,
    })),
    setWindow: jest.fn(),
  };
}

function makeWheelEvent(overrides = {}) {
  return {
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0, // DOM_DELTA_PIXEL
    preventDefault: jest.fn(),
    stopImmediatePropagation: jest.fn(),
    ...overrides,
  };
}

// ─── tests ────────────────────────────────────────────────────────────────────

describe('VisTimeline zoom-anchor regression (#847)', () => {
  describe('preferZoom option', () => {
    test('is set to true so vis-timeline does not pan after a vertical zoom step', () => {
      // Calling data() without a full Vue instance is safe here because the
      // options object is a plain literal that does not access `this`.
      const data = VisTimeline.data.call({});
      expect(data.options.preferZoom).toBe(true);
    });
  });

  describe('onHorizontalWheel', () => {
    const { onHorizontalWheel } = VisTimeline.methods;

    test('returns early (no pan) when timeline is not yet initialised', () => {
      const vm = { timeline: null };
      const event = makeWheelEvent({ deltaX: 100, deltaY: 0 });

      onHorizontalWheel.call(vm, event);

      // Cannot assert setWindow here because vm.timeline is intentionally null.
      expect(event.preventDefault).not.toHaveBeenCalled();
    });

    test('returns early when vertical component dominates (deltaY > deltaX)', () => {
      const vm = { timeline: makeTimeline() };
      const event = makeWheelEvent({ deltaX: 10, deltaY: 50 });

      onHorizontalWheel.call(vm, event);

      expect(vm.timeline.setWindow).not.toHaveBeenCalled();
      expect(event.preventDefault).not.toHaveBeenCalled();
    });

    test('returns early when both components are equal (deltaY == deltaX)', () => {
      const vm = { timeline: makeTimeline() };
      const event = makeWheelEvent({ deltaX: 30, deltaY: 30 });

      onHorizontalWheel.call(vm, event);

      expect(vm.timeline.setWindow).not.toHaveBeenCalled();
    });

    test('pans the window when horizontal component dominates (deltaX > deltaY)', () => {
      const startMs = 1_000_000;
      const windowMs = 3_600_000;
      const vm = { timeline: makeTimeline() };
      const event = makeWheelEvent({ deltaX: 120, deltaY: 0 });

      onHorizontalWheel.call(vm, event);

      expect(vm.timeline.setWindow).toHaveBeenCalledTimes(1);
      const [newStart, newEnd, opts] = vm.timeline.setWindow.mock.calls[0];
      // diff = (120 / 120) * (3600000 / 20) = 180000 ms
      const expectedDiff = (120 / 120) * (windowMs / 20);
      expect(newStart.getTime()).toBeCloseTo(startMs + expectedDiff, -2);
      expect(newEnd.getTime()).toBeCloseTo(startMs + windowMs + expectedDiff, -2);
      expect(opts).toEqual({ animation: false });
    });

    test('calls preventDefault and stopImmediatePropagation on a handled event', () => {
      const vm = { timeline: makeTimeline() };
      const event = makeWheelEvent({ deltaX: 120, deltaY: 0 });

      onHorizontalWheel.call(vm, event);

      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(event.stopImmediatePropagation).toHaveBeenCalledTimes(1);
    });

    test('scales deltaX by 40 px/line in DOM_DELTA_LINE mode', () => {
      const startMs = 1_000_000;
      const windowMs = 3_600_000;
      const vm = { timeline: makeTimeline() };
      // deltaMode 1 = DOM_DELTA_LINE; 3 lines * 40 px/line = 120 px effective
      const event = makeWheelEvent({ deltaX: 3, deltaY: 0, deltaMode: 1 });

      onHorizontalWheel.call(vm, event);

      const [newStart] = vm.timeline.setWindow.mock.calls[0];
      const expectedDiff = ((3 * 40) / 120) * (windowMs / 20);
      expect(newStart.getTime()).toBeCloseTo(startMs + expectedDiff, -2);
    });

    test('scales deltaX by 800 px/page in DOM_DELTA_PAGE mode', () => {
      const startMs = 1_000_000;
      const windowMs = 3_600_000;
      const vm = { timeline: makeTimeline() };
      // deltaMode 2 = DOM_DELTA_PAGE; 1 page * 800 px/page = 800 px effective
      const event = makeWheelEvent({ deltaX: 1, deltaY: 0, deltaMode: 2 });

      onHorizontalWheel.call(vm, event);

      const [newStart] = vm.timeline.setWindow.mock.calls[0];
      const expectedDiff = ((1 * 800) / 120) * (windowMs / 20);
      expect(newStart.getTime()).toBeCloseTo(startMs + expectedDiff, -2);
    });
  });
});

describe('timeline teardown', () => {
  test('destroys the library instance and releases the wheel listener', () => {
    const el = { removeEventListener: jest.fn() };
    const destroy = jest.fn();
    const vm = {
      $el: { querySelector: () => el },
      timeline: { destroy },
      onHorizontalWheel: jest.fn(),
    };
    VisTimeline.beforeDestroy.call(vm);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(vm.timeline).toBeNull();
    expect(el.removeEventListener).toHaveBeenCalledWith('wheel', vm.onHorizontalWheel, {
      capture: true,
    });
    VisTimeline.beforeDestroy.call(vm);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  test('does not create an instance after destruction while nextTick is pending', () => {
    let mount;
    const vm = {
      $nextTick: callback => {
        mount = callback;
      },
      _isDestroyed: false,
    };
    VisTimeline.mounted.call(vm);
    vm._isDestroyed = true;
    expect(() => mount()).not.toThrow();
  });
});

// Exercise the viewport/DataSet integration without constructing browser layout.
test('panning preserves item IDs and editing uses the original bucket and event', async () => {
  const vm = { ...VisTimeline.data(), ...VisTimeline.methods };
  VisTimeline.created.call(vm);
  const event = {
    id: 42,
    timestamp: '2020-01-01T00:00:00Z',
    duration: 20,
    data: { status: 'not-afk' },
  };
  vm.bucketsFromEither = [{ id: 'afk-host', type: 'afkstatus', events: [event] }];
  vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
  const start = new Date(event.timestamp).getTime();
  vm.timeline = {
    getWindow: () => ({ start: new Date(start), end: new Date(start + 10000) }),
    setOptions: jest.fn(),
    setWindow: jest.fn(),
  };
  vm.update();
  const ids = vm.itemData.getIds();
  expect(ids).toHaveLength(1);
  expect(vm.itemData.get(ids[0]).content).toBe('Active');
  expect(vm.itemData.get(ids[0]).style).toContain('#7F6');
  expect(event.data.status).toBe('not-afk');
  const update = jest.spyOn(vm.itemData, 'update');
  vm.update(false);
  expect(update).not.toHaveBeenCalled();
  expect(vm.itemData.get(ids[0]).title).toBeUndefined();
  expect(vm.tooltipForItem(ids[0])).toContain('Duration');
  vm.$aw = { getEvent: jest.fn().mockResolvedValue(event) };
  vm.$nextTick = jest.fn();
  vm.editRefreshHintDismissed = () => true;
  await vm.onSelect({ items: ids });
  expect(vm.$aw.getEvent).toHaveBeenCalledWith('afk-host', 42);
  vm.timeline.getWindow = () => ({
    start: new Date(start + 100000),
    end: new Date(start + 110000),
  });
  vm.update(false);
  expect(vm.itemData.getIds()).toEqual([]);
  // The group remains present while passing through a gap.
  expect(vm.groupData.getIds()).toEqual(['afk-host']);
});

test('zooming reuses the loaded items until the window leaves them or is half as wide', () => {
  const vm = { ...VisTimeline.data(), ...VisTimeline.methods };
  VisTimeline.created.call(vm);
  const base = new Date('2020-01-01T00:00:00Z').getTime();
  // One event of 5 s every 10 s, for 1000 s.
  const events = Array.from({ length: 100 }, (_, i) => ({
    id: i + 1,
    timestamp: new Date(base + i * 10000).toISOString(),
    duration: 5,
    data: { status: 'not-afk' },
  }));
  vm.bucketsFromEither = [{ id: 'afk-host', type: 'afkstatus', events }];
  vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
  let view = [0, 0];
  const zoomTo = (from: number, to: number) => {
    view = [base + from * 1000, base + to * 1000];
    vm.update(false);
  };
  vm.timeline = {
    getWindow: () => ({ start: new Date(view[0]), end: new Date(view[1]) }),
    setOptions: jest.fn(),
    setWindow: jest.fn(),
  };
  const loadedInWindow = () => {
    const starts = vm.itemData.get().map(item => item.start);
    return events
      .map(e => new Date(e.timestamp).getTime())
      .filter(start => start >= view[0] && start < view[1])
      .every(start => starts.includes(start));
  };

  zoomTo(400, 600);
  expect(vm.itemData.length).toBeLessThan(events.length);
  const changed = jest.fn();
  vm.itemData.on('*', changed);
  zoomTo(420, 580);
  zoomTo(360, 640);
  expect(changed).not.toHaveBeenCalled();
  expect(loadedInWindow()).toBe(true);

  // Out of the loaded range: load more.
  zoomTo(300, 700);
  expect(changed).toHaveBeenCalled();
  expect(loadedInWindow()).toBe(true);

  // Far in: let go of the rest.
  const before = vm.itemData.length;
  zoomTo(480, 520);
  expect(vm.itemData.length).toBeLessThan(before);
  expect(loadedInWindow()).toBe(true);
});

describe('VisTimeline scroll bounds (#996)', () => {
  const dayStart = moment('2026-09-24T00:00:00Z');
  const dayEnd = moment(dayStart).add(1, 'day');

  function makeVm(overrides = {}) {
    const vm: any = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: false,
      queriedInterval: [dayStart, dayEnd],
      updateTimelineWindow: undefined,
      ...overrides,
    };
    VisTimeline.created.call(vm);
    vm.bucketsFromEither = [
      {
        id: 'aw-watcher-afk_host',
        type: 'afkstatus',
        events: [
          {
            id: 1,
            timestamp: '2026-09-24T10:00:00Z',
            duration: 3600,
            data: { status: 'not-afk' },
          },
        ],
      },
    ];
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({ start: dayStart.toDate(), end: dayEnd.toDate() }),
    };
    return vm;
  }

  test('a queried interval of more than three months can be shown whole', () => {
    const vm = makeVm();
    vm.update();
    const defaultZoomMax = vm.options.zoomMax;
    expect(defaultZoomMax).toBeGreaterThan(dayEnd.valueOf() - dayStart.valueOf());

    const yearEarlier = dayEnd.clone().subtract(1, 'year');
    vm.queriedInterval = [yearEarlier, dayEnd];
    vm.update();
    expect(vm.options.zoomMax).toBe(dayEnd.valueOf() - yearEarlier.valueOf());

    vm.queriedInterval = [dayStart, dayEnd];
    vm.update();
    expect(vm.options.zoomMax).toBe(defaultZoomMax);
  });

  test('bounds scrolling to the queried interval without updateTimelineWindow', () => {
    const vm = makeVm();

    vm.update();

    expect(vm.options.min).toBe(dayStart.valueOf());
    expect(vm.options.max).toBe(dayEnd.valueOf());
    expect(vm.timeline.setOptions).toHaveBeenCalledWith(vm.options);
    // First bounds: show the whole queried day
    expect(vm.timeline.setWindow).toHaveBeenCalledWith(
      dayStart.valueOf(),
      dayEnd.valueOf(),
      expect.anything()
    );
  });

  test('keeps the zoomed window when the same interval is re-rendered', () => {
    const vm = makeVm();
    vm.update();
    vm.timeline.setWindow.mockClear();

    // e.g. a data refresh for the same day, with fresh moment instances
    vm.queriedInterval = [moment(dayStart), moment(dayEnd)];
    vm.update();

    expect(vm.timeline.setWindow).not.toHaveBeenCalled();
  });

  test('moves a zoomed window to the new day when the queried day changes', () => {
    const vm = makeVm();
    vm.update();
    vm.timeline.setWindow.mockClear();

    const nextStart = moment(dayStart).add(1, 'day');
    const nextEnd = moment(dayEnd).add(1, 'day');
    vm.queriedInterval = [nextStart, nextEnd];
    vm.update();

    expect(vm.options.min).toBe(nextStart.valueOf());
    expect(vm.options.max).toBe(nextEnd.valueOf());
    // vis-timeline doesn't re-clamp the window on setOptions, so without this
    // the view would stay on the previous day
    expect(vm.timeline.setWindow).toHaveBeenCalledWith(
      nextStart.valueOf(),
      nextEnd.valueOf(),
      expect.anything()
    );
  });

  test('also resets the visible window when updateTimelineWindow is set', () => {
    const vm = makeVm({ updateTimelineWindow: true });

    vm.update();

    expect(vm.options.min).toBe(dayStart.valueOf());
    expect(vm.options.max).toBe(dayEnd.valueOf());
    expect(vm.timeline.setWindow).toHaveBeenCalledWith(
      dayStart.valueOf(),
      dayEnd.valueOf(),
      expect.anything()
    );
  });

  test('leaves bounds unset when there is no queried interval', () => {
    const vm = makeVm({ queriedInterval: undefined });

    vm.update();

    expect(vm.options.min).toBeUndefined();
    expect(vm.options.max).toBeUndefined();
    expect(vm.timeline.setOptions).not.toHaveBeenCalled();
  });
});

describe('derived category row (#700)', () => {
  beforeEach(() => setActivePinia(createPinia()));

  function makeVm(categorizedEvents) {
    const vm = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: true,
      bucketsFromEither: [],
      categorizedEvents,
      $aw: { getEvent: jest.fn() },
    };
    VisTimeline.created.call(vm);
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({
        start: new Date('2026-10-18T09:00:00Z'),
        end: new Date('2026-10-18T11:00:00Z'),
      }),
    };
    return vm;
  }

  // ActivityWatch/aw-webui#1328 item 6
  test('renders a category name as text, not HTML', () => {
    const link = '<a href="https://evil.example/">Session expired</a>';
    const vm = makeVm([
      { timestamp: '2026-10-18T10:00:00Z', duration: 60, data: { $category: [link] } },
    ]);
    vm.update();
    const [item] = vm.itemData.get();
    // Render it as vis-timeline does: through its xss filter, then as HTML.
    const rendered = document.createElement('div');
    rendered.innerHTML = new FilterXSS().process(item.content);
    expect(rendered.querySelector('a')).toBeNull();
    expect(rendered.textContent).toBe(link);
  });

  test('uses the assigned category color and keeps subsecond intervals in a single row', () => {
    const vm = makeVm([
      { timestamp: '2026-10-18T10:00:00Z', duration: 0.5, data: { $category: ['Uncategorized'] } },
    ]);
    vm.update();
    const items = vm.itemData.get();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ group: '__categorized__', content: 'Uncategorized' });
    expect(items[0].style).toContain('#CCC');
    expect(items[0].subgroup).toBeUndefined();
    expect(items[0].end - items[0].start).toBe(500);
  });

  // ActivityWatch/activitywatch#827: near-black text on a dark category color.
  test.each([
    ['#0B3D91', '#fff'],
    ['#7CFC00', '#1A1A1A'],
  ])('text on a %s category is %s', (background, expected) => {
    useCategoryStore().classes = [
      { id: 0, name: ['Web'], rule: { type: 'none' }, data: { color: background } },
    ];
    const vm = makeVm([
      { timestamp: '2026-10-18T10:00:00Z', duration: 60, data: { $category: ['Web'] } },
    ]);
    vm.update();
    const [item] = vm.itemData.get();
    expect(item.style).toContain(`background-color: ${background};`);
    expect(item.style).toMatch(new RegExp(`; color: ${expected}$`));
  });

  test.each([
    ['light', 'rgba(0, 0, 0, 0.1)', '#1A1A1A'],
    ['dark', 'rgba(255, 255, 255, 0.1)', '#fff'],
  ])('in the %s theme, text on see-through %s is %s', (theme, background, expected) => {
    const link = document.createElement('link');
    link.setAttribute('href', DARK_THEME_HREF);
    if (theme === 'dark') document.head.appendChild(link);
    try {
      useCategoryStore().classes = [
        { id: 0, name: ['Web'], rule: { type: 'none' }, data: { color: background } },
      ];
      const vm = makeVm([
        { timestamp: '2026-10-18T10:00:00Z', duration: 60, data: { $category: ['Web'] } },
      ]);
      vm.update();
      expect(vm.itemData.get()[0].style).toMatch(new RegExp(`; color: ${expected}$`));
    } finally {
      link.remove();
    }
  });

  // The categories and the buckets are fetched separately, in no fixed order.
  test.each([
    ['one device', ['desk', 'desk']],
    ['two devices', ['desk', 'phone']],
  ])('is the first row when the categories arrive last, %s', (_, [first, second]) => {
    const event = { id: 1, timestamp: '2026-10-18T10:00:00Z', duration: 60 };
    const vm: any = makeVm([]);
    vm.bucketsFromEither = [
      { id: 'window', type: 'currentwindow', hostname: first, events: [{ ...event, data: {} }] },
      { id: 'afk', type: 'afkstatus', hostname: second, events: [{ ...event, data: {} }] },
    ];
    const rows = () => vm.groupData.getIds({ order: 'order' });
    const update = () => {
      vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
      vm.update();
    };
    update();
    const before = rows();
    expect(before).not.toContain('__categorized__');

    vm.categorizedEvents = [{ ...event, data: { $category: ['Work'] } }];
    update();
    expect(rows()).toEqual(['__categorized__', ...before]);
  });

  test('creates a top-level category group without giving derived events an editor', async () => {
    const vm = makeVm([
      { timestamp: '2026-10-18T10:00:00Z', duration: 60, data: { $category: ['Work'] } },
    ]);
    vm.update();
    expect(vm.groups[0]).toMatchObject({ id: '__categorized__', content: 'Categorized' });
    // The label follows the app locale, so it must not fall back to the en key.
    await setAppLocale('de');
    try {
      vm.update();
      expect(vm.groups[0]).toMatchObject({ id: '__categorized__', content: 'Kategorisiert' });
      await setAppLocale('zh-TW');
      vm.update();
      expect(vm.groups[0]).toMatchObject({ id: '__categorized__', content: '已分類' });
    } finally {
      await setAppLocale('en');
    }
    await vm.onSelect({ items: vm.itemData.getIds() });
    expect(vm.$aw.getEvent).not.toHaveBeenCalled();
  });
});

describe('VisTimeline rendering cost', () => {
  const dayStart = moment('2026-09-24T00:00:00Z');
  const dayEnd = moment(dayStart).add(1, 'day');

  function makeVm(overrides = {}) {
    const vm = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: false,
      queriedInterval: [dayStart, dayEnd],
      ...overrides,
    };
    VisTimeline.created.call(vm);
    vm.bucketsFromEither = [
      {
        id: 'aw-watcher-afk_host',
        type: 'afkstatus',
        events: [
          { id: 1, timestamp: '2026-09-24T10:00:00Z', duration: 60, data: { status: 'afk' } },
        ],
      },
    ];
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      // Still on the previous day: the items must come from the new window
      getWindow: () => ({
        start: moment(dayStart).subtract(1, 'day').toDate(),
        end: dayStart.toDate(),
      }),
    };
    return vm;
  }

  test('syncs the items for the new window before moving the window', () => {
    const vm = makeVm();
    const calls = [];
    jest.spyOn(vm.itemData, 'update').mockImplementation((items: any) => {
      calls.push(['items', items.length]);
      return DataSetUpdate.call(vm.itemData, items);
    });
    vm.timeline.setWindow.mockImplementation(() => calls.push(['window']));

    vm.update();

    expect(calls).toEqual([['items', 1], ['window']]);
  });

  // vis-timeline forces a reflow for every item added inside the visible window.
  test.each([
    ['the first load', undefined],
    ['a new range', dayStart.valueOf()],
  ])('moves the window off the data while adding many items on %s', (_name, max) => {
    const vm = makeVm();
    const start = dayStart.valueOf();
    vm.bucketsFromEither[0].events = Array.from({ length: 500 }, (_, i) => ({
      id: i,
      timestamp: new Date(start + i * 60_000).toISOString(),
      duration: 50,
      data: { status: 'afk' },
    }));
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    if (max !== undefined) Object.assign(vm.options, { min: max - 86400_000, max });
    // Like vis-timeline: a window past the upper bound is moved back inside it.
    let view = [start - 3 * 86400_000, start + 4 * 86400_000];
    let limit = max ?? Infinity;
    vm.timeline.getWindow = () => ({ start: new Date(view[0]), end: new Date(view[1]) });
    vm.timeline.setOptions.mockImplementation(o => (limit = o.max ?? limit));
    vm.timeline.setWindow.mockImplementation((from, to) => {
      const over = Math.max(0, to - limit);
      view = [from - over, to - over];
    });
    let addedInView = -1;
    vm.itemData.on('add', (_event, { items }) => {
      addedInView = vm.itemData
        .get(items)
        .filter(item => item.start <= view[1] && item.end >= view[0]).length;
    });

    vm.update();

    expect(vm.itemData.length).toBe(500);
    expect(addedInView).toBe(0);
    expect(view).toEqual([vm.queriedInterval[0].valueOf(), vm.queriedInterval[1].valueOf()]);
    expect(limit).toBe(vm.queriedInterval[1].valueOf());
  });

  test('keeps the window and bounds when many items return in the same range', () => {
    const vm = makeVm();
    const start = dayStart.valueOf();
    const events = Array.from({ length: 500 }, (_, i) => ({
      id: i,
      timestamp: new Date(start + i * 60_000).toISOString(),
      duration: 50,
      data: { status: 'afk' },
    }));
    vm.update();
    const zoomed = { start: new Date(start), end: new Date(start + 6 * 3600_000) };
    vm.timeline.getWindow = () => zoomed;
    vm.bucketsFromEither[0].events = events;
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);

    vm.update();

    expect(vm.timeline.setWindow).toHaveBeenLastCalledWith(
      zoomed.start.valueOf(),
      zoomed.end.valueOf(),
      { animation: false }
    );
    expect(vm.timeline.setOptions).toHaveBeenLastCalledWith(vm.options);
    expect(vm.options.max).toBe(vm.queriedInterval[1].valueOf());
  });

  test('only sets subgroups when grouping into swimlanes', () => {
    const vm = makeVm();
    vm.update();
    expect(vm.itemData.get()[0].subgroup).toBeUndefined();

    vm.swimlane = 'bucketType';
    vm.update();
    expect(vm.itemData.get()[0].subgroup).toBe('unknown');
  });
});

describe('panning within the rendered buffer', () => {
  function makeVm() {
    const vm = { ...VisTimeline.data(), ...VisTimeline.methods };
    VisTimeline.created.call(vm);
    vm.bucketsFromEither = [
      {
        id: 'afk',
        type: 'afkstatus',
        events: Array.from({ length: 40 }, (_, i) => ({
          id: i,
          timestamp: new Date(i * 1000).toISOString(),
          duration: 2,
          data: { status: 'afk' },
        })),
      },
    ];
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    vm.hasInitialRange = true;
    vm.timeline = {
      getWindow: () => ({ start: new Date(10000), end: new Date(20000) }),
      setWindow: jest.fn(),
    };
    vm.update();
    return vm;
  }

  function move(vm, start, end = start + 10000) {
    vm.timeline.getWindow = () => ({ start: new Date(start), end: new Date(end) });
    vm.update(false);
    // Every event intersecting the actual viewport must remain available.
    for (const item of vm.eventIndex.entries) {
      if (item.start <= end && item.end >= start) {
        expect(vm.itemData.get(item.id)).not.toBeNull();
        expect(vm.itemEvents.get(item.id)).toBe(item);
      }
    }
  }

  test.each([1, -1])(
    'reuses the buffer then refills it when panning in direction %s',
    direction => {
      const vm = makeVm();
      const originalItems = vm.items;
      const originalEvents = vm.itemEvents;
      move(vm, 10000 + direction * 3000);
      expect(vm.items).toBe(originalItems);
      expect(vm.itemEvents).toBe(originalEvents);
      move(vm, 10000 + direction * 4100);
      expect(vm.items).not.toBe(originalItems);
      expect(vm.groupData.getIds()).toEqual(['afk']);
    }
  );

  test('reuses the buffer for zooms inside it, and refills once the window is half as wide', () => {
    const vm = makeVm();
    const originalItems = vm.items;
    move(vm, 11000, 19000);
    move(vm, 10000, 20000);
    expect(vm.items).toBe(originalItems);
    move(vm, 13000, 17000);
    expect(vm.items).not.toBe(originalItems);
  });

  test('data and swimlane refreshes bypass buffer reuse', () => {
    const vm = makeVm();
    vm.bucketsFromEither[0].events = [
      { id: 99, timestamp: new Date(12000).toISOString(), duration: 3, data: { status: 'afk' } },
    ];
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    vm.update();
    expect(vm.itemData.get()).toHaveLength(1);
    expect(vm.itemEvents.values().next().value.event.id).toBe(99);
    vm.swimlane = 'bucketType';
    vm.update();
    expect(vm.itemData.get()[0].subgroup).toBe('unknown');
  });
});

test('a saved edit replaces the rendered event and keeps the window in place', () => {
  const vm = { ...VisTimeline.data(), ...VisTimeline.methods };
  VisTimeline.created.call(vm);
  const bucketId = 'aw-watcher-window_test';
  const event = {
    id: 7,
    timestamp: '2026-09-17T10:00:00Z',
    duration: 60,
    data: { app: 'Code', title: 'before' },
  };
  vm.bucketsFromEither = [{ id: bucketId, type: 'currentwindow', events: [event] }];
  const start = Date.parse(event.timestamp);
  const view = { start: new Date(start - 1000), end: new Date(start + 120000) };
  vm.timeline = { getWindow: () => view, setOptions: jest.fn(), setWindow: jest.fn() };
  vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
  vm.update();
  vm.timeline.setWindow.mockClear();

  vm.eventOverrides[`${bucketId}\0${event.id}`] = {
    ...event,
    data: { app: 'Code', title: 'after' },
  };
  vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
  vm.pendingWindowRestore = view;
  vm.update();

  const [id] = vm.itemData.getIds();
  expect(vm.itemEvents.get(id).event.data.title).toBe('after');
  expect(vm.timeline.setWindow).toHaveBeenCalledWith(view.start.valueOf(), view.end.valueOf(), {
    animation: false,
  });
  expect(vm.pendingWindowRestore).toBeNull();
});

test('a deleted event disappears at once and the parent is told to refetch', () => {
  const vm = { ...VisTimeline.data(), ...VisTimeline.methods, $emit: jest.fn() };
  vm.$set = (target, key, value) => (target[key] = value);
  VisTimeline.created.call(vm);
  const bucketId = 'aw-watcher-window_test';
  const event = id => ({
    id,
    timestamp: `2026-09-17T10:0${id}:00Z`,
    duration: 50,
    data: { app: 'Code', title: `event ${id}` },
  });
  vm.bucketsFromEither = [{ id: bucketId, type: 'currentwindow', events: [event(1), event(2)] }];
  Object.defineProperty(vm, 'eventIndex', {
    get: () => VisTimeline.computed.eventIndex.call(vm),
  });
  const view = { start: new Date('2026-09-17T10:00:00Z'), end: new Date('2026-09-17T10:05:00Z') };
  vm.timeline = { getWindow: () => view, setOptions: jest.fn(), setWindow: jest.fn() };
  vm.update();
  const shown = () => [...vm.itemEvents.values()].map(item => item.event.id);
  expect(shown()).toEqual([1, 2]);

  vm.onEventDeleted(event(1), bucketId);

  expect(shown()).toEqual([2]);
  expect(vm.itemData.getIds()).toHaveLength(1);
  expect(vm.timeline.setWindow).toHaveBeenLastCalledWith(+view.start, +view.end, {
    animation: false,
  });
  expect(vm.$emit).toHaveBeenCalledWith('event-deleted', event(1));
});

describe('host row labels', () => {
  beforeEach(() => setActivePinia(createPinia()));

  function groupsFor(buckets) {
    const vm = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: true,
      bucketsFromEither: buckets,
      $aw: { getEvent: jest.fn() },
    };
    VisTimeline.created.call(vm);
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({
        start: new Date('2026-10-18T09:00:00Z'),
        end: new Date('2026-10-18T11:00:00Z'),
      }),
    };
    vm.update();
    // The visible text only: the title attribute always carries the full id.
    const visibleText = (html: string) => {
      const el = document.createElement('div');
      el.innerHTML = html;
      return el.textContent;
    };
    return Object.fromEntries(vm.groups.map(g => [g.id, visibleText(g.content)]));
  }

  const bucket = (id, hostname) => ({
    id,
    type: 'currentwindow',
    hostname,
    events: [{ id: 1, timestamp: '2026-10-18T10:00:00Z', duration: 60, data: { app: 'x' } }],
  });

  test('a single synced host keeps its host name, as there is no host row', () => {
    const labels = groupsFor([bucket('aw-watcher-window_desk-synced-from-phone', 'phone')]);
    expect(labels['aw-watcher-window_desk-synced-from-phone']).toBe('window @ phone');
  });

  test('rows nested under a host row drop the host name', () => {
    const labels = groupsFor([
      bucket('aw-watcher-window_desk-synced-from-phone', 'phone'),
      bucket('aw-watcher-window_desk', 'desk'),
    ]);
    expect(labels['host-group:phone']).toBe('phone');
    expect(labels['aw-watcher-window_desk-synced-from-phone']).toBe('window');
  });
});

// Labels are presentation, never event or color identities.
test('locale changes refresh real DataSet labels without resetting IDs, colors or viewport', () => {
  const { i18n } = require('~/i18n');
  const original = i18n.getLocaleMessage('de');
  setAppLocale('en');
  const vm = { ...VisTimeline.data(), ...VisTimeline.methods };
  VisTimeline.created.call(vm);
  const event = {
    id: 42,
    timestamp: '2020-01-01T00:00:00Z',
    duration: 20,
    data: { status: 'not-afk' },
  };
  vm.bucketsFromEither = [{ id: 'afk-host', type: 'afkstatus', events: [event] }];
  vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
  const start = new Date(event.timestamp).getTime();
  vm.timeline = {
    getWindow: () => ({ start: new Date(start), end: new Date(start + 10000) }),
    setOptions: jest.fn(),
    setWindow: jest.fn(),
    redraw: jest.fn(),
  };
  try {
    vm.update();
    const [id] = vm.itemData.getIds();
    const before = vm.itemData.get(id);
    expect(before.content).toBe('Active');
    vm.timeline.getWindow = () => ({ start: new Date(start), end: new Date(start + 20000) });
    vm.timeline.setWindow.mockClear();
    i18n.mergeLocaleMessage('de', { common: { active: 'Aktiv' } });
    setAppLocale('de');
    VisTimeline.watch['$i18n.locale'].call(vm);
    expect(vm.itemData.get(id).content).toBe('Aktiv');
    expect(vm.itemData.get(id).style).toBe(before.style);
    expect(vm.itemData.getIds()).toEqual([id]);
    expect(vm.timeline.setWindow).not.toHaveBeenCalled();
    expect(event.data.status).toBe('not-afk');
  } finally {
    i18n.setLocaleMessage('de', original);
    setAppLocale('en');
  }
});

describe('timeline window refit without queriedInterval (#1460)', () => {
  const ev = (ts: string) => ({
    id: 1,
    timestamp: ts,
    duration: 3600,
    data: { status: 'not-afk' },
  });

  test('a second dataset without queriedInterval moves the window to it', () => {
    const vm: any = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: false,
      queriedInterval: undefined,
      updateTimelineWindow: undefined,
    };
    VisTimeline.created.call(vm);
    const set = (ts: string) => {
      vm.bucketsFromEither = [{ id: 'aw-watcher-afk_host', type: 'afkstatus', events: [ev(ts)] }];
      vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    };
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({ start: new Date(), end: new Date() }),
    };

    set('2026-09-24T10:00:00Z');
    vm.update();
    set('2026-10-01T10:00:00Z');
    vm.update();

    const last = vm.timeline.setWindow.mock.calls.at(-1);
    expect(moment(last[0]).toISOString()).toBe('2026-10-01T10:00:00.000Z');
    expect(moment(last[1]).toISOString()).toBe('2026-10-01T11:00:00.000Z');
  });

  test('re-rendering the same data span without queriedInterval preserves the user window', () => {
    const vm: any = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: false,
      queriedInterval: undefined,
      updateTimelineWindow: undefined,
    };
    VisTimeline.created.call(vm);
    vm.bucketsFromEither = [
      { id: 'aw-watcher-afk_host', type: 'afkstatus', events: [ev('2026-09-24T10:00:00Z')] },
    ];
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({
        start: new Date('2026-09-24T10:15:00Z'),
        end: new Date('2026-09-24T10:45:00Z'),
      }),
    };

    vm.update();
    expect(vm.timeline.setWindow).toHaveBeenCalledTimes(1);
    vm.timeline.setWindow.mockClear();

    vm.update();
    expect(vm.timeline.setWindow).not.toHaveBeenCalled();
  });

  // Same-dataset refreshes and edits change only the first/last timestamp slightly.
  // The user's zoom must survive them; only a different dataset refits.
  const userWindowVm = (events: any[]) => {
    const vm: any = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: false,
      queriedInterval: undefined,
      updateTimelineWindow: undefined,
    };
    VisTimeline.created.call(vm);
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({
        start: new Date('2026-09-24T10:15:00Z'),
        end: new Date('2026-09-24T10:45:00Z'),
      }),
    };
    const set = (evs: any[]) => {
      vm.bucketsFromEither = [{ id: 'aw-watcher-afk_host', type: 'afkstatus', events: evs }];
      vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    };
    set(events);
    vm.update();
    vm.timeline.setWindow.mockClear();
    return { vm, set };
  };
  const ev2 = (id: number, ts: string, duration: number) => ({
    id,
    timestamp: ts,
    duration,
    data: { status: 'not-afk' },
  });

  test('a refresh that grows the last event keeps the user window', () => {
    const { vm, set } = userWindowVm([
      ev2(1, '2026-09-24T10:00:00Z', 1800),
      ev2(2, '2026-09-24T10:30:00Z', 1800),
    ]);
    set([ev2(1, '2026-09-24T10:00:00Z', 1800), ev2(2, '2026-09-24T10:30:00Z', 1805)]);
    vm.update();
    expect(vm.timeline.setWindow).not.toHaveBeenCalled();
  });

  test('deleting the first event keeps the user window', () => {
    const { vm, set } = userWindowVm([
      ev2(1, '2026-09-24T10:00:00Z', 300),
      ev2(2, '2026-09-24T10:05:00Z', 3300),
    ]);
    set([ev2(2, '2026-09-24T10:05:00Z', 3300)]);
    vm.update();
    expect(vm.timeline.setWindow).not.toHaveBeenCalled();
  });

  test('a half-overlapping range that leaves the zoomed window empty refits', () => {
    // Window is 10:15-10:45; 10:00-13:00 -> 11:00-14:00 has Jaccard overlap 0.5.
    const { vm, set } = userWindowVm([ev2(1, '2026-09-24T10:00:00Z', 10800)]);
    set([ev2(1, '2026-09-24T11:00:00Z', 10800)]);
    vm.update();
    const last = vm.timeline.setWindow.mock.calls.at(-1);
    expect(moment(last[0]).toISOString()).toBe('2026-09-24T11:00:00.000Z');
    expect(moment(last[1]).toISOString()).toBe('2026-09-24T14:00:00.000Z');
  });

  test('a mostly non-overlapping range refits the window', () => {
    const { vm, set } = userWindowVm([ev2(1, '2026-09-24T10:00:00Z', 3600)]);
    set([ev2(1, '2026-09-24T10:50:00Z', 3600)]);
    vm.update();
    const last = vm.timeline.setWindow.mock.calls.at(-1);
    expect(moment(last[0]).toISOString()).toBe('2026-09-24T10:50:00.000Z');
  });

  test('a pan past the last event survives a same-range re-render', () => {
    // Bucket.vue updateEvent() $set's the event and the buckets watcher calls
    // update() with resetWindow=true. Title-only edits keep start/end. Without
    // queriedInterval there are no min/max bounds, so the user can pan toward
    // now past the last event; that pan must survive the re-render.
    const vm: any = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: false,
      queriedInterval: undefined,
      updateTimelineWindow: undefined,
    };
    VisTimeline.created.call(vm);
    vm.bucketsFromEither = [
      {
        id: 'aw-watcher-afk_host',
        type: 'afkstatus',
        events: [ev2(1, '2026-09-24T10:00:00Z', 3600)],
      },
    ];
    vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({
        start: new Date('2026-09-24T11:30:00Z'),
        end: new Date('2026-09-24T12:00:00Z'),
      }),
    };

    vm.update();
    expect(vm.timeline.setWindow).toHaveBeenCalledTimes(1);
    vm.timeline.setWindow.mockClear();

    vm.update();
    expect(vm.timeline.setWindow).not.toHaveBeenCalled();
  });

  test('a pan past the last event survives a same-dataset last-event growth', () => {
    // Window already outside the data. Growing the last event by 5s changes
    // end, so the span-changed guard is true; without requiring that the
    // window touched the previous range, win.start > end would snap back.
    const vm: any = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: false,
      queriedInterval: undefined,
      updateTimelineWindow: undefined,
    };
    VisTimeline.created.call(vm);
    const set = (duration: number) => {
      vm.bucketsFromEither = [
        {
          id: 'aw-watcher-afk_host',
          type: 'afkstatus',
          events: [ev2(1, '2026-09-24T10:00:00Z', duration)],
        },
      ];
      vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    };
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({
        start: new Date('2026-09-24T11:30:00Z'),
        end: new Date('2026-09-24T12:00:00Z'),
      }),
    };
    set(3600);
    vm.update();
    vm.timeline.setWindow.mockClear();
    set(3605);
    vm.update();
    expect(vm.timeline.setWindow).not.toHaveBeenCalled();
  });

  test('an auto-fitted window refits when the dataset extends in place', () => {
    // 10:00-13:00 → 10:00-15:00: Jaccard 0.6, and the window still touches the
    // new data, so neither Jaccard nor disjoint fires. The window is still the
    // automatic fit of lastDataRange, so refit; otherwise 13:00-15:00 is offscreen.
    const vm: any = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: false,
      queriedInterval: undefined,
      updateTimelineWindow: undefined,
    };
    VisTimeline.created.call(vm);
    const set = (duration: number) => {
      vm.bucketsFromEither = [
        {
          id: 'aw-watcher-afk_host',
          type: 'afkstatus',
          events: [ev2(1, '2026-09-24T10:00:00Z', duration)],
        },
      ];
      vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    };
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({
        start: new Date('2026-09-24T10:00:00Z'),
        end: new Date('2026-09-24T13:00:00Z'),
      }),
    };
    set(10800);
    vm.update();
    vm.timeline.setWindow.mockClear();
    set(18000);
    vm.update();
    const last = vm.timeline.setWindow.mock.calls.at(-1);
    expect(moment(last[0]).toISOString()).toBe('2026-09-24T10:00:00.000Z');
    expect(moment(last[1]).toISOString()).toBe('2026-09-24T15:00:00.000Z');
  });

  test('an auto-fitted window refits when duration has sub-millisecond remainder', () => {
    // getWindow() truncates to whole ms; lastDataRange keeps start+duration*1000.
    // Strict equality would miss the auto-fit and leave 13:00-15:00 offscreen.
    const startMs = Date.parse('2026-09-24T10:00:00Z');
    const vm: any = {
      ...VisTimeline.data(),
      ...VisTimeline.methods,
      showRowLabels: false,
      queriedInterval: undefined,
      updateTimelineWindow: undefined,
    };
    VisTimeline.created.call(vm);
    const set = (duration: number) => {
      vm.bucketsFromEither = [
        {
          id: 'aw-watcher-afk_host',
          type: 'afkstatus',
          events: [ev2(1, '2026-09-24T10:00:00Z', duration)],
        },
      ];
      vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
    };
    vm.timeline = {
      setOptions: jest.fn(),
      setWindow: jest.fn(),
      getWindow: () => ({
        start: new Date(startMs),
        end: new Date(Math.trunc(startMs + 10800.123456 * 1000)),
      }),
    };
    set(10800.123456);
    vm.update();
    vm.timeline.setWindow.mockClear();
    set(18000);
    vm.update();
    const last = vm.timeline.setWindow.mock.calls.at(-1);
    expect(moment(last[0]).toISOString()).toBe('2026-09-24T10:00:00.000Z');
    expect(moment(last[1]).toISOString()).toBe('2026-09-24T15:00:00.000Z');
  });

  test('a mostly-new range refits even when the window still overlaps the new data', () => {
    // Isolates Jaccard: window 10:15-10:45 still touches 10:40-12:40, so the
    // disjoint fallback is false. overlap/union of 10:00-11:00 vs 10:40-12:40
    // is 20min/160min = 0.125, which must still refit.
    const { vm, set } = userWindowVm([ev2(1, '2026-09-24T10:00:00Z', 3600)]);
    set([ev2(1, '2026-09-24T10:40:00Z', 7200)]);
    vm.update();
    const last = vm.timeline.setWindow.mock.calls.at(-1);
    expect(moment(last[0]).toISOString()).toBe('2026-09-24T10:40:00.000Z');
    expect(moment(last[1]).toISOString()).toBe('2026-09-24T12:40:00.000Z');
  });

  describe('with the real vis-timeline range (#1468)', () => {
    const DAY = 86400000;
    const ranged = () => {
      // vis-timeline's own range, whose clamping includes a branch
      // that ignores a wider range while already at the largest zoom.
      const vm: any = {
        ...VisTimeline.data(),
        ...VisTimeline.methods,
        showRowLabels: false,
        queriedInterval: undefined,
        updateTimelineWindow: undefined,
      };
      VisTimeline.created.call(vm);
      const { Range: VisRange } = jest.requireActual(
        'vis-timeline/standalone/umd/vis-timeline-graph2d.min.js'
      ).timeline;
      const range = Object.create(VisRange.prototype);
      Object.assign(range, {
        start: 0,
        end: DAY,
        options: { min: null, max: null, zoomMin: vm.options.zoomMin, zoomMax: vm.options.zoomMax },
        body: { emitter: { emit: jest.fn() } },
      });
      vm.timeline = {
        setOptions: jest.fn(),
        setWindow: jest.fn((from, to) => range._applyRange(from, to)),
        getWindow: () => ({ start: new Date(range.start), end: new Date(range.end) }),
      };
      const show = (events: any[]) => {
        vm.bucketsFromEither = [{ id: 'aw-watcher-afk_host', type: 'afkstatus', events }];
        vm.eventIndex = VisTimeline.computed.eventIndex.call(vm);
        vm.update();
        return [range.start, range.end];
      };
      return { vm, show };
    };
    const center = ([start, end]: number[]) => (start + end) / 2;

    test('an untouched fit of more than three months follows a growing range', () => {
      const { show } = ranged();
      const start = Date.parse('2026-01-01T00:00:00Z');
      const span = (days: number) => [ev2(1, '2026-01-01T00:00:00Z', (days * DAY) / 1000)];
      expect(center(show(span(120)))).toBe(start + 60 * DAY);
      const shown = show(span(180));
      expect(center(shown)).toBe(start + 90 * DAY);
      expect(shown[1] - shown[0]).toBe(93 * DAY);
    });

    test('an untouched fit of less than a minute follows a growing range', () => {
      const { show } = ranged();
      const start = Date.parse('2026-01-01T00:00:00Z');
      show([ev2(1, '2026-01-01T00:00:00Z', 40)]);
      expect(show([ev2(1, '2026-01-01T00:00:00Z', 75)])).toEqual([start, start + 75000]);
    });

    test.each([
      ['with event IDs', (id: number) => id],
      ['without event IDs', () => undefined],
    ])('a lone first event going away or coming back keeps the zoom, %s', (_name, id) => {
      const { vm, show } = ranged();
      const lone = ev2(id(1) as number, '2026-09-24T10:00:00Z', 300);
      const rest = ev2(id(2) as number, '2026-09-24T14:00:00Z', 3600);
      show([lone, rest]);
      const zoom = [Date.parse('2026-09-24T14:15:00Z'), Date.parse('2026-09-24T14:45:00Z')];
      vm.timeline.setWindow(...zoom);
      expect(show([rest])).toEqual(zoom);
      expect(show([lone, rest])).toEqual(zoom);
    });

    test('a zoomed view still refits when many new events come with a longer range', () => {
      const { vm, show } = ranged();
      const hours = (n: number) =>
        Array.from({ length: n }, (_, i) =>
          ev2(i + 1, new Date(Date.parse('2026-09-24T00:00:00Z') + i * 3600000).toISOString(), 3600)
        );
      const start = Date.parse('2026-09-24T00:00:00Z');
      show(hours(4));
      vm.timeline.setWindow(start, start + 600000);
      expect(show(hours(48))).toEqual([start, start + 2 * DAY]);
    });
  });
});
