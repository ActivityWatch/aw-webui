import { setActivePinia, createPinia } from 'pinia';
import {
  activeDurationQuery,
  analysisContextQuery,
  canonicalEvents,
  editorActivityQuery,
  fullDesktopQuery,
} from '~/queries';
import { useActivityStore } from '~/stores/activity';
import { useBucketsStore } from '~/stores/buckets';
import { createClient, getClient } from '~/util/awclient';
import { toBucketIds } from '~/util/bucketIds';
import { buildMultideviceHostParams } from '~/util/multidevice';
import { setSupportsMergeSubwatcherFields } from '~/util/serverCapabilities';
import { categoryTimelineQuery } from '~/util/timelineCategories';
import {
  buildBillingQuery,
  buildWorkReportQuery,
  getWorkReportHostBuckets,
} from '~/util/workReport';
import Timeline from '~/views/Timeline.vue';
import SunburstClock from '~/visualizations/SunburstClock.vue';

// Somebody used aw-watcher-window-hyprland, then the bundled watcher. The old
// bucket comes first by name, and the page showed "No data" from that day on.
const hypr = 'aw-watcher-window-hyprland_pc';
const bundled = 'aw-watcher-window_pc';
const afk = 'aw-watcher-afk_pc';
const both = `events = union_no_overlap(flood(query_bucket("${hypr}")), flood(query_bucket("${bundled}")));`;
const params: any = {
  bid_window: [hypr, bundled],
  bid_afk: afk,
  filter_afk: true,
  categories: [],
  filter_categories: null,
};

const bucket = (id: string, type: string) =>
  ({ id, type, hostname: 'pc', client: 'c', created: '2026-01-01', data: {} } as any);

describe('several window or AFK buckets on one device', () => {
  beforeAll(() => createClient());

  test('toBucketIds keeps a single id as it was', () => {
    expect(toBucketIds([])).toBeUndefined();
    expect(toBucketIds(['a'])).toBe('a');
    expect(toBucketIds(['a', 'b'])).toEqual(['a', 'b']);
  });

  test('the store hands out every bucket of the device', () => {
    setActivePinia(createPinia());
    const store = useBucketsStore();
    store.update_buckets([
      bucket(bundled, 'currentwindow'),
      bucket(hypr, 'currentwindow'),
      bucket(afk, 'afkstatus'),
    ]);
    expect(store.desktopBucketIds('pc')).toEqual({ bid_window: [hypr, bundled], bid_afk: afk });
  });

  test('the Activity queries read all of them', () => {
    expect(fullDesktopQuery(params).join('\n')).toContain(both);
    expect(canonicalEvents({ ...params, bid_window: bundled, bid_afk: ['a_1', 'a_2'] })).toContain(
      'not_afk = union_no_overlap(flood(query_bucket("a_1")), flood(query_bucket("a_2")));'
    );
    const source = { bid_window: [hypr, bundled], bid_afk: afk, bid_editors: ['e'] };
    const options = { always_active_pattern: 'Zoom' };
    expect(activeDurationQuery([source], options).join('\n')).toContain(both);
    expect(activeDurationQuery([source], { filter_afk: false }).join('\n')).toContain(both);
    expect(activeDurationQuery([{ bid_afk: ['a_1', 'a_2'] }]).join('\n')).toContain('"a_2"');
    expect(editorActivityQuery([source], options).join('\n')).toContain(both);
    expect(analysisContextQuery(params).join('\n')).toContain(
      `tracked_events = union_no_overlap(query_bucket("${hypr}"), query_bucket("${bundled}"));`
    );
  });

  test('an old AFK bucket does not hide the one in use', () => {
    const union = 'union_no_overlap(flood(query_bucket("a_1")), flood(query_bucket("a_2")))';
    const source = { bid_window: bundled, bid_afk: ['a_1', 'a_2'], bid_editors: ['e'] };
    expect(activeDurationQuery([source]).join('\n')).toContain(union);
    expect(editorActivityQuery([source]).join('\n')).toContain(union);
    expect(fullDesktopQuery({ ...params, ...source }).join('\n')).toContain(union);
    const { host_params } = buildMultideviceHostParams(
      ['pc'],
      () => [bundled],
      () => ['a_1', 'a_2']
    );
    expect(host_params.pc).toEqual({ bid_window: bundled, bid_afk: ['a_1', 'a_2'] });
    setActivePinia(createPinia());
    const store = useBucketsStore();
    store.update_buckets(['a_1', 'a_2'].map(id => bucket(id, 'afkstatus')));
    expect(store.desktopBucketIds('pc').bid_afk).toEqual(['a_1', 'a_2']);
  });

  test('every query of the Activity page asks for every bucket', async () => {
    setActivePinia(createPinia());
    const buckets = useBucketsStore();
    buckets.update_buckets([
      bucket(hypr, 'currentwindow'),
      bucket(bundled, 'currentwindow'),
      bucket('a_1', 'afkstatus'),
      bucket('a_2', 'afkstatus'),
      bucket('e', 'app.editor.activity'),
    ]);
    const store = useActivityStore();
    const query = jest.spyOn(getClient(), 'query').mockImplementation(async () => []);
    const options: any = {
      host: 'pc',
      timeperiod: { start: '2026-01-01T04:00:00Z', length: [1, 'day'] },
      always_active_pattern: 'Zoom',
      filter_afk: true,
    };
    await store.get_buckets(options);
    store.query_hosts = ['pc'];
    store.set_available();
    store.query_options = options;
    // The empty answers make some of them fail afterwards; only the question counts.
    for (const ask of [
      store.query_desktop_full,
      store.query_active_history,
      store.query_editor,
      store.query_category_time_by_period,
      // The bars above the page, coloured by category
      () => store.ensure_period_category_history(options.timeperiod),
    ]) {
      query.mockClear();
      await ask(options).catch(() => undefined);
      expect(query).toHaveBeenCalled();
      const code = (query.mock.calls[0][1] as string[]).join('\n');
      for (const id of [hypr, bundled, 'a_1', 'a_2']) expect(code).toContain(`"${id}"`);
    }
    query.mockRestore();
  });

  describe.each([
    ['Work report', (hosts: any[]) => buildWorkReportQuery(hosts, '[]', [])],
    ['Billing', (hosts: any[]) => buildBillingQuery(hosts, '[]')],
  ])('%s', (_name, build) => {
    test('reads every window and AFK bucket, like Activity', () => {
      const hosts = getWorkReportHostBuckets(
        ['pc'],
        [
          bucket(hypr, 'currentwindow'),
          bucket(bundled, 'currentwindow'),
          bucket('a_1', 'afkstatus'),
          bucket('a_2', 'afkstatus'),
        ]
      );
      expect(hosts).toEqual([
        { host: 'pc', window: [hypr, bundled], afk: ['a_1', 'a_2'], browsers: [] },
      ]);
      const code = build(hosts);
      expect(code).toContain(both.replace('events', 'events_0'));
      expect(code).toContain(
        'not_afk_0 = union_no_overlap(flood(query_bucket("a_1")), flood(query_bucket("a_2")));'
      );
    });

    test('puts web addresses onto the events of all windows before the rules', () => {
      setSupportsMergeSubwatcherFields(true);
      const code = build([
        { host: 'pc', window: [hypr, bundled], afk, browsers: ['aw-watcher-web-firefox_pc'] },
      ]);
      setSupportsMergeSubwatcherFields(false);
      const steps = [
        both.replace('events', 'events_0'),
        'events_0 = filter_period_intersect(events_0, not_afk_0);',
        'query_bucket("aw-watcher-web-firefox_pc")',
        'merge_subwatcher_fields(',
        'events_0 = events;',
        'events_0 = categorize(events_0',
      ].map(step => code.indexOf(step));
      expect(steps).not.toContain(-1);
      expect(steps).toEqual([...steps].sort((a, b) => a - b));
    });

    test('reads a bucket without a host name by its exact id', () => {
      const code = build([
        { host: 'unknown', window: 'aw-watcher-window_', afk: ['aw-watcher-afk_', 'a"\\1'] },
      ]);
      expect(code).not.toContain('find_bucket');
      expect(code).toContain('events_0 = flood(query_bucket("aw-watcher-window_"));');
      expect(code).toContain('flood(query_bucket("aw-watcher-afk_"))');
      expect(code).toContain('query_bucket("a\\"\\\\1")');
    });
  });

  test('the clock reads a bucket without a host name by its exact id', async () => {
    const query = jest.fn(async () => [[]]);
    const time = { format: () => 't' };
    const ask = (SunburstClock as any).methods.todaysEvents;
    const clock = { $aw: { query }, starttime: time, endtime: time };
    await ask.call(clock, ['aw-watcher-window_', bundled]);
    expect(query).toHaveBeenCalledWith(
      ['t/t'],
      [
        `RETURN = union_no_overlap(flood(query_bucket("aw-watcher-window_")), flood(query_bucket("${bundled}")));`,
      ]
    );
  });

  test('Exclude AFK in the Timeline reads an AFK bucket by its exact id', async () => {
    const query = jest.spyOn(getClient(), 'query').mockImplementation(async () => [[]]);
    const time = { format: () => 't' };
    const cut = (Timeline as any).methods._queryAfkFilteredBucket;
    await cut.call({ daterange: [time, time] }, 'web', 'aw-watcher-afk_pc_', undefined);
    const code = (query.mock.calls[0][1] as string[]).join('\n');
    query.mockRestore();
    expect(code).toContain('flood(query_bucket("aw-watcher-afk_pc_"))');
    expect(code).not.toContain('find_bucket');
  });

  test('one bucket: the total of the AI summary is counted as before', () => {
    const code = analysisContextQuery({ ...params, bid_window: bundled }).join('\n');
    expect(code).toContain(`tracked_events = query_bucket("${bundled}");`);
  });

  test('several devices: each one with all its buckets', () => {
    const { host_params } = buildMultideviceHostParams(
      ['pc'],
      () => [hypr, bundled],
      () => [afk]
    );
    expect(host_params.pc).toEqual({ bid_window: [hypr, bundled], bid_afk: afk });
  });

  test('the category row of the Timeline looks for activity in every AFK bucket', () => {
    const all = [
      bucket(bundled, 'currentwindow'),
      bucket('a_1', 'afkstatus'),
      bucket('a_2', 'afkstatus'),
    ];
    const code = categoryTimelineQuery([all[0]], all, params).join('\n');
    expect(code).toContain(
      'union_no_overlap(flood(query_bucket("a_1")), flood(query_bucket("a_2")))'
    );
  });

  test('ids are escaped one by one', () => {
    const code = fullDesktopQuery({ ...params, bid_window: ['a"1', 'b"2'] }).join('\n');
    expect(code).toContain('query_bucket("a\\"1")');
    expect(code).toContain('query_bucket("b\\"2")');
  });
});
