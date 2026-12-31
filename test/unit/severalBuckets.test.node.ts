import { setActivePinia, createPinia } from 'pinia';
import {
  activeDurationQuery,
  analysisContextQuery,
  canonicalEvents,
  editorActivityQuery,
  fullDesktopQuery,
} from '~/queries';
import { useBucketsStore } from '~/stores/buckets';
import { toBucketIds } from '~/util/bucketIds';
import { buildMultideviceHostParams } from '~/util/multidevice';
import { categoryTimelineQuery } from '~/util/timelineCategories';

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
      both.replace('events', 'tracked_events')
    );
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
