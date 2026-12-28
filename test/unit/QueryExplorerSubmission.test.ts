import { createLocalVue, shallowMount } from '@vue/test-utils';
import BootstrapVue from 'bootstrap-vue';
import moment from 'moment';
import QueryExplorer from '~/views/QueryExplorer.vue';

const mockSettings = { ensureLoaded: jest.fn(), saved_queries: [] };
const mockCategories = { load: jest.fn(), classes_for_query: [] };

jest.mock('~/stores/settings', () => ({ useSettingsStore: () => mockSettings }));
jest.mock('~/stores/categories', () => ({ useCategoryStore: () => mockCategories }));
jest.mock('~/stores/server', () => ({
  useServerStore: () => ({ info: { hostname: 'current-device' } }),
}));

const localVue = createLocalVue();
localVue.use(BootstrapVue);

function deferred() {
  let resolve: (value: any) => void;
  let reject: (error: any) => void;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const timestamp = '2026-10-31T12:00:00Z';
const oldEvents = [{ timestamp, duration: 10, data: { title: 'Old' } }];
const newEvents = [{ timestamp, duration: 20, data: { title: 'New' } }];
const initialEvents = [{ timestamp, duration: 30, data: { title: 'Initial' } }];

describe('Query Explorer submission ownership', () => {
  const wrappers = [];

  beforeEach(() => {
    mockCategories.classes_for_query = [];
    mockSettings.ensureLoaded.mockResolvedValue(undefined);
  });

  afterEach(() => {
    wrappers.forEach(wrapper => wrapper.destroy());
    wrappers.length = 0;
    jest.clearAllMocks();
  });

  function mountExplorer(query = jest.fn()) {
    const wrapper: any = shallowMount(QueryExplorer, {
      localVue,
      mocks: { $route: { query: { q: 'RETURN = "old";' } }, $aw: { query } },
      stubs: {
        icon: true,
        'aw-selectable-eventview': {
          name: 'EventResults',
          props: ['events', 'event_type'],
          template: '<div />',
        },
      },
    });
    wrappers.push(wrapper);
    return wrapper;
  }

  function makeDeleteVm(events, $aw, query = jest.fn().mockResolvedValue(undefined)) {
    const vm: any = {
      events,
      deletingEvents: false,
      deleteRemaining: 0,
      error: '',
      keepEventsVisible: false,
      $aw,
      $t: key => key,
      query,
    };
    vm.getDeletionBucketIds = buckets =>
      QueryExplorer.methods.getDeletionBucketIds.call(vm, buckets);
    vm.showDeleteError = message => QueryExplorer.methods.showDeleteError.call(vm, message);
    vm.resolveEventBucket = (event, bucketIds) =>
      QueryExplorer.methods.resolveEventBucket.call(vm, event, bucketIds);
    return vm;
  }

  async function overlappingQueries() {
    const old = deferred();
    const recent = deferred();
    const query = jest.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(recent.promise);
    const wrapper = mountExplorer(query);
    await wrapper.setData({ events: initialEvents });
    const first = wrapper.vm.query();
    await wrapper.setData({ query_code: 'RETURN = "new";' });
    const second = wrapper.vm.query();
    expect(query).toHaveBeenCalledTimes(2);
    return { wrapper, old, recent, first, second };
  }

  test.each(['old-first', 'new-first'])('only publishes the latest success (%s)', async order => {
    const { wrapper, old, recent, first, second } = await overlappingQueries();
    if (order === 'old-first') {
      old.resolve([oldEvents]);
      await first;
      expect(wrapper.vm.events).toEqual(initialEvents);
    }
    recent.resolve([newEvents]);
    await second;
    if (order === 'new-first') {
      old.resolve([oldEvents]);
      await first;
    }
    expect(wrapper.vm.events).toEqual(newEvents);
    expect(wrapper.vm.error).toBe('');
  });

  test.each(['old-first', 'new-first'])(
    'ignores an obsolete failure around the latest success (%s)',
    async order => {
      const { wrapper, old, recent, first, second } = await overlappingQueries();
      if (order === 'old-first') {
        old.reject({ response: { data: { message: 'Old failure' } } });
        await first;
        expect(wrapper.vm.error).toBe('');
      }
      recent.resolve([newEvents]);
      await second;
      if (order === 'new-first') {
        old.reject({ response: { data: { message: 'Old failure' } } });
        await first;
      }
      expect(wrapper.vm.events).toEqual(newEvents);
      expect(wrapper.vm.error).toBe('');
    }
  );

  test.each(['old-first', 'new-first'])(
    'an obsolete success cannot clear the current failure (%s)',
    async order => {
      const { wrapper, old, recent, first, second } = await overlappingQueries();
      if (order === 'old-first') {
        old.resolve([oldEvents]);
        await first;
        expect(wrapper.vm.events).toEqual(initialEvents);
      }
      recent.reject({ response: { data: { message: 'Current failure' } } });
      await second;
      if (order === 'new-first') {
        old.resolve([oldEvents]);
        await first;
      }
      expect(wrapper.vm.events).toEqual(initialEvents);
      expect(wrapper.vm.error).toBe('Current failure');
    }
  );

  test('an obsolete failure cannot replace the current failure', async () => {
    const { wrapper, old, recent, first, second } = await overlappingQueries();
    recent.reject({ response: { data: { message: 'Current failure' } } });
    await second;
    old.reject(new Error('Old offline failure'));
    await expect(first).resolves.toBeUndefined();
    expect(wrapper.vm.error).toBe('Current failure');
  });

  test('hides previous query results after a failure and shows results after a successful rerun', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([oldEvents])
      .mockRejectedValueOnce({ response: { data: { message: 'Invalid query' } } })
      .mockResolvedValueOnce([[...newEvents, ...initialEvents]]);
    const wrapper = mountExplorer(query);

    await wrapper.vm.query();
    await wrapper.vm.$nextTick();
    expect(wrapper.findComponent({ name: 'EventResults' }).isVisible()).toBe(true);
    expect(wrapper.text()).toContain('Number of events: 1');

    await wrapper.setData({ query_code: 'RETURN = nope(;' });
    await wrapper.vm.query();
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.alert-danger').text()).toBe('Invalid query');
    expect(wrapper.vm.events).toEqual(oldEvents);
    expect(wrapper.findComponent({ name: 'EventResults' }).isVisible()).toBe(false);
    expect(wrapper.text()).not.toContain('Number of events:');

    await wrapper.setData({ query_code: 'RETURN = "new";' });
    await wrapper.vm.query();
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.error).toBe('');
    expect(wrapper.findComponent({ name: 'EventResults' }).props('events')).toEqual([
      ...newEvents,
      ...initialEvents,
    ]);
    expect(wrapper.text()).toContain('Number of events: 2');
  });

  test('keeps query results visible when deletion fails', async () => {
    const wrapper = mountExplorer();
    await wrapper.setData({ events: oldEvents });
    wrapper.vm.showDeleteError('Network Error');
    await wrapper.vm.$nextTick();

    expect(wrapper.findComponent({ name: 'EventResults' }).isVisible()).toBe(true);
    expect(wrapper.find('.alert-danger').text()).toBe('Network Error');
  });

  test.each([
    [
      { response: { data: { message: 'Invalid query' } }, message: 'Request failed' },
      'Invalid query',
    ],
    [new Error('offline'), 'offline'],
    [{ response: {} }, 'The query request failed.'],
    [null, 'The query request failed.'],
    [undefined, 'The query request failed.'],
    ['Connection lost', 'Connection lost'],
  ])('handles a current failure safely: %p', async (failure, message) => {
    const wrapper = mountExplorer(jest.fn().mockRejectedValue(failure));
    await wrapper.setData({ events: initialEvents });
    await expect(wrapper.vm.query()).resolves.toBeUndefined();
    expect(wrapper.vm.error).toBe(message);
    expect(wrapper.find('.alert-danger').text()).toBe(message);
    expect(wrapper.vm.events).toEqual(initialEvents);
  });

  test.each(['success', 'failure'])(
    'a newer category validation failure supersedes a pending %s',
    async outcome => {
      const request = deferred();
      const query = jest.fn().mockReturnValue(request.promise);
      const wrapper = mountExplorer(query);
      const first = wrapper.vm.query();
      await wrapper.setData({ query_code: 'RETURN = __CATEGORIES__;' });
      await wrapper.vm.query();
      const message = '__CATEGORIES__ was used in query but no categories have been defined yet.';
      expect(wrapper.vm.error).toBe(message);
      expect(query).toHaveBeenCalledTimes(1);
      if (outcome === 'success') request.resolve([oldEvents]);
      else request.reject({ response: { data: { message: 'Obsolete failure' } } });
      await first;
      expect(wrapper.vm.events).toEqual([]);
      expect(wrapper.vm.error).toBe(message);
    }
  );

  describe('loading a saved query', () => {
    const preset = { id: 'p', name: 'Preset', query_code: 'RETURN = "preset";' };

    beforeEach(() => {
      mockSettings.saved_queries = [preset];
    });

    afterEach(() => {
      mockSettings.saved_queries = [];
    });

    async function loadPreset(wrapper) {
      await wrapper.setData({ selected_saved_query_id: preset.id });
      wrapper.vm.loadSelectedQuery();
      expect(wrapper.vm.query_code).toBe(preset.query_code);
    }

    test('clears the previous run so its result is not shown for the new query', async () => {
      const wrapper = mountExplorer();
      await wrapper.setData({ events: oldEvents, error: 'Old failure' });
      await loadPreset(wrapper);
      expect(wrapper.vm.events).toEqual([]);
      expect(wrapper.vm.error).toBe('');
    });

    test.each(['success', 'failure'])(
      'a run still pending from the previous query cannot publish its %s',
      async outcome => {
        const request = deferred();
        const wrapper = mountExplorer(jest.fn().mockReturnValue(request.promise));
        const run = wrapper.vm.query();
        await loadPreset(wrapper);
        expect(wrapper.vm.query_loading).toBe(false);
        expect(wrapper.find('button.btn-success').attributes('disabled')).toBeUndefined();
        if (outcome === 'success') request.resolve([oldEvents]);
        else request.reject({ response: { data: { message: 'Old failure' } } });
        await run;
        expect(wrapper.vm.events).toEqual([]);
        expect(wrapper.vm.error).toBe('');
      }
    );
  });

  // ActivityWatch/aw-webui#1413: a native date input ignores a max that is not YYYY-MM-DD.
  // Local time, not UTC: the view works in local dates (same pin as ActivityUrlValidation).
  test('the start and end date inputs have a YYYY-MM-DD max', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 9, 20, 18, 0, 0));
    try {
      const wrapper = mountExplorer();
      const max = wrapper
        .findAll('input[type="date"]')
        .wrappers.map(input => input.attributes('max'));
      expect(max).toEqual(['2026-10-20', '2026-10-21']);
    } finally {
      jest.useRealTimers();
    }
  });

  test('remounting after midnight refreshes today and tomorrow', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 9, 20, 18, 0, 0));
    try {
      const first = mountExplorer();
      expect(first.vm.today).toBe('2026-10-20');
      expect(first.vm.tomorrow).toBe('2026-10-21');
      jest.setSystemTime(new Date(2026, 9, 21, 1, 0, 0));
      const second = mountExplorer();
      expect(second.vm.today).toBe('2026-10-21');
      expect(second.vm.tomorrow).toBe('2026-10-22');
    } finally {
      jest.useRealTimers();
    }
  });

  test('refreshes date caps overnight without remounting or changing the selected dates', async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 9, 20, 23, 59, 30));
    const wrapper = mountExplorer();
    try {
      await wrapper.setData({ startdate: '2026-10-01', enddate: '2026-10-03' });
      jest.advanceTimersByTime(60000);
      await wrapper.vm.$nextTick();
      expect(wrapper.findAll('input[type="date"]').wrappers.map(i => i.attributes('max'))).toEqual([
        '2026-10-21',
        '2026-10-22',
      ]);
      expect(wrapper.vm.startdate).toBe('2026-10-01');
      expect(wrapper.vm.enddate).toBe('2026-10-03');
    } finally {
      wrapper.destroy();
      jest.useRealTimers();
    }
  });

  test.each(['focus', 'visibilitychange', 'focusin'])(
    'refreshes date caps on %s after a suspended clock',
    async event => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 9, 20, 18));
      const wrapper = mountExplorer();
      try {
        expect(wrapper.vm.today).toBe('2026-10-20');
        jest.setSystemTime(new Date(2026, 9, 22, 9));
        (event === 'focus' ? window : document).dispatchEvent(new Event(event));
        await wrapper.vm.$nextTick();
        expect(wrapper.vm.today).toBe('2026-10-22');
        expect(wrapper.vm.tomorrow).toBe('2026-10-23');
      } finally {
        wrapper.destroy();
        jest.useRealTimers();
      }
    }
  );

  test('destroying the explorer removes its clock timer and event listeners', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 9, 20, 18));
    const wrapper = mountExplorer();
    const vm = wrapper.vm;
    try {
      wrapper.destroy();
      const stoppedAt = vm.dateClock;
      jest.setSystemTime(new Date(2026, 9, 22, 9));
      jest.advanceTimersByTime(60000);
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('focusin'));
      expect(vm.dateClock).toBe(stoppedAt);
    } finally {
      jest.useRealTimers();
    }
  });

  test('preserves category expansion, quoted semicolons, dates and non-event results', async () => {
    mockCategories.classes_for_query = [['Work', { type: 'regex', regex: 'Code' }]];
    const query = jest.fn().mockResolvedValue([42]);
    const wrapper = mountExplorer(query);
    await wrapper.setData({
      query_code: 'categories = __CATEGORIES__; RETURN = "a;b";',
      startdate: '2026-10-01',
      enddate: '2026-10-03',
      error: 'Previous failure',
    });
    await wrapper.vm.query();
    expect(query).toHaveBeenCalledWith(
      [moment('2026-10-01').format() + '/' + moment('2026-10-03').format()],
      ['categories = [["Work",{"type":"regex","regex":"Code"}]];', 'RETURN = "a;b";']
    );
    expect(wrapper.vm.events).toBe(42);
    expect(wrapper.vm.error).toBe('');
  });

  // String.replace treats `$$`, `$&`, `` $` `` and `$'` in a replacement string as
  // patterns, so category names/regexes containing them were corrupted.
  test('inserts category rules containing $ sequences verbatim, at every placeholder', async () => {
    const rules = [
      [['Finance', '$$$'], { type: 'regex', regex: '^\\$$' }],
      [['Odd', "a$`b$'c$&d"], { type: 'none' }],
    ];
    mockCategories.classes_for_query = rules;
    const query = jest.fn().mockResolvedValue([[]]);
    const wrapper = mountExplorer(query);
    await wrapper.setData({ query_code: 'a = __CATEGORIES__; RETURN = __CATEGORIES__;' });
    await wrapper.vm.query();
    // The servers don't un-double backslashes, so the regex must arrive as `^\$$`.
    const json =
      '[[["Finance","$$$"],{"type":"regex","regex":"^\\$$"}],' +
      '[["Odd","a$`b$\'c$&d"],{"type":"none"}]]';
    expect(query.mock.calls[0][1]).toEqual([`a = ${json};`, `RETURN = ${json};`]);
  });

  test('closes a category rule ending in a backslash', async () => {
    mockCategories.classes_for_query = [[['Files'], { type: 'regex', regex: 'C:\\\\' }]];
    const query = jest.fn().mockResolvedValue([[]]);
    const wrapper = mountExplorer(query);
    await wrapper.setData({ query_code: 'RETURN = __CATEGORIES__;' });
    await wrapper.vm.query();
    expect(query.mock.calls[0][1]).toEqual([
      'RETURN = [[["Files"],{"type":"regex","regex":"C:\\\\(?:)"}]];',
    ]);
  });

  test('leaves a quoted __CATEGORIES__ search text alone and fills the real placeholder', async () => {
    const rules = [[['Work'], { type: 'regex', regex: '^work' }]];
    mockCategories.classes_for_query = rules;
    const query = jest.fn().mockResolvedValue([[]]);
    const wrapper = mountExplorer(query);
    await wrapper.setData({
      query_code: 'events = filter_keyvals([], "app", ["__CATEGORIES__"]); c = __CATEGORIES__;',
    });
    await wrapper.vm.query();
    const json = JSON.stringify(rules);
    expect(query.mock.calls[0][1]).toEqual([
      `events = filter_keyvals([], "app", ["__CATEGORIES__"]);`,
      `c = ${json};`,
    ]);
  });

  test('Run and Ctrl-Enter share latest-submission ownership in the mounted view', async () => {
    const old = deferred();
    const recent = deferred();
    const query = jest.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(recent.promise);
    const wrapper = mountExplorer(query);
    const run = wrapper.find('.form-inline button');
    await run.trigger('click');
    await wrapper.find('textarea').setValue('RETURN = "new";');
    await wrapper
      .find('textarea')
      .trigger('keypress', { key: 'Enter', keyCode: 13, ctrlKey: true });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][1]).toEqual(['RETURN = "old";']);
    expect(query.mock.calls[1][1]).toEqual(['RETURN = "new";']);

    recent.resolve([newEvents]);
    await recent.promise;
    await wrapper.vm.$nextTick();
    old.resolve([oldEvents]);
    await old.promise;
    await wrapper.vm.$nextTick();

    expect(wrapper.find('textarea').element.value).toBe('RETURN = "new";');
    expect(wrapper.findComponent({ name: 'EventResults' }).props('events')).toEqual(newEvents);
    expect(wrapper.text()).toContain('Number of events: 1');
    expect(wrapper.find('.alert-danger').exists()).toBe(false);
  });

  test('keeps an event when a single delete response reports failure', async () => {
    const event = { ...newEvents[0], id: 12 };
    const vm = makeDeleteVm([event], {
      getBuckets: jest.fn().mockResolvedValue({ 'actual-device': {} }),
      getEvent: jest.fn().mockResolvedValue(event),
      controller: { signal: undefined },
      req: { delete: jest.fn().mockResolvedValue({ data: { success: 0 } }) },
    });
    const confirmDialog = jest.spyOn(window, 'confirm').mockReturnValue(true);

    try {
      await QueryExplorer.methods.deleteEvent.call(vm, event);
      expect(vm.events).toEqual([event]);
      expect(vm.error).toBe('Some deletions failed.');
      expect(vm.keepEventsVisible).toBe(true);
    } finally {
      confirmDialog.mockRestore();
    }
  });

  test('keeps events when a bulk delete response reports failure', async () => {
    const event = { ...newEvents[0], id: 13 };
    const vm = makeDeleteVm([event], {
      getBuckets: jest.fn().mockResolvedValue({ 'actual-device': {} }),
      getEvent: jest.fn().mockResolvedValue(event),
      controller: { signal: undefined },
      req: { delete: jest.fn().mockResolvedValue({ data: { success: 0 } }) },
    });
    const confirmDialog = jest.spyOn(window, 'confirm').mockReturnValue(true);

    try {
      await QueryExplorer.methods.deleteSelectedEvents.call(vm, [event]);
      expect(vm.events).toEqual([event]);
      expect(vm.error).toBe('Some deletions failed.');
      expect(vm.keepEventsVisible).toBe(true);
      expect(vm.query).not.toHaveBeenCalled();
    } finally {
      confirmDialog.mockRestore();
    }
  });

  test('ignores bucket lookup 404s and keeps unmatched events visible', async () => {
    const event = { ...newEvents[0], id: 14 };
    const vm = makeDeleteVm(
      [event],
      {
        getBuckets: jest.fn().mockResolvedValue({ bucketA: {}, bucketB: {} }),
        getEvent: jest.fn().mockRejectedValue({ response: { status: 404 } }),
        controller: { signal: undefined },
        req: { delete: jest.fn() },
      },
      jest.fn()
    );
    const confirmDialog = jest.spyOn(window, 'confirm').mockReturnValue(true);

    try {
      await QueryExplorer.methods.deleteSelectedEvents.call(vm, [event]);
      expect(vm.$aw.getEvent).toHaveBeenCalledTimes(2);
      expect(vm.$aw.req.delete).not.toHaveBeenCalled();
      expect(vm.events).toEqual([event]);
      expect(vm.error).toBe('ui.eventView.eventSourceMissing');
      expect(vm.keepEventsVisible).toBe(true);
      expect(vm.query).not.toHaveBeenCalled();
    } finally {
      confirmDialog.mockRestore();
    }
  });

  test('deletes selected events ten at a time and refreshes the query', async () => {
    const events = Array.from({ length: 11 }, (_, id) => ({
      ...newEvents[0],
      id,
    }));
    const pendingDeletes: Array<() => void> = [];
    const deleteRequest = jest.fn(
      () => new Promise(resolve => pendingDeletes.push(() => resolve({ data: { success: 1 } })))
    );
    const bucketIds = {
      'old-device': { type: 'currentwindow', hostname: 'old-device' },
      'actual-device': { type: 'currentwindow', hostname: 'current-device' },
    };
    const getEvent = jest.fn(async (bucketId, id) => ({
      ...events[id],
      timestamp:
        bucketId === 'old-device'
          ? new Date(new Date(events[id].timestamp).getTime() - 1000)
          : new Date(events[id].timestamp),
    }));
    const vm = makeDeleteVm(events, {
      getBuckets: jest.fn().mockResolvedValue(bucketIds),
      getEvent,
      controller: { signal: undefined },
      req: { delete: deleteRequest },
    });
    const confirmDialog = jest.spyOn(window, 'confirm').mockReturnValue(true);

    try {
      const deletion = QueryExplorer.methods.deleteSelectedEvents.call(vm, events);
      for (let i = 0; i < 100 && deleteRequest.mock.calls.length < 10; i++) {
        await Promise.resolve();
      }
      expect(deleteRequest).toHaveBeenCalledTimes(10);
      expect(vm.deleteRemaining).toBe(11);
      expect(getEvent.mock.calls[0][0]).toBe('actual-device');
      pendingDeletes.splice(0).forEach(resolve => resolve());
      for (let i = 0; i < 100 && deleteRequest.mock.calls.length < 11; i++) {
        await Promise.resolve();
      }
      expect(deleteRequest).toHaveBeenCalledTimes(11);
      expect(vm.events).toHaveLength(1);
      expect(vm.deleteRemaining).toBe(1);
      expect(
        deleteRequest.mock.calls.every(([url]) => url.includes('/actual-device/events/'))
      ).toBe(true);
      pendingDeletes.splice(0).forEach(resolve => resolve());
      await deletion;

      expect(vm.events).toHaveLength(0);
      expect(vm.query).toHaveBeenCalledTimes(1);
      expect(vm.deleteRemaining).toBe(0);
    } finally {
      confirmDialog.mockRestore();
    }
  });
});
