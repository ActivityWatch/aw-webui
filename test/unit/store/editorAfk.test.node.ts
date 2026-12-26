import { createPinia, setActivePinia } from 'pinia';

import { editorActivityQuery } from '~/queries';
import { useActivityStore } from '~/stores/activity';
import { useBucketsStore } from '~/stores/buckets';
import { useSettingsStore } from '~/stores/settings';
import { createClient, getClient } from '~/util/awclient';

const laptop = {
  bid_window: 'window_laptop',
  bid_afk: 'afk_laptop',
  bid_browsers: ['web_laptop'],
  bid_editors: ['vscode_laptop'],
};
const text = (...args: Parameters<typeof editorActivityQuery>) =>
  editorActivityQuery(...args).join('\n');

describe('editorActivityQuery', () => {
  test('leaves out the time away before summing', () => {
    const q = text([laptop]);
    const clip = q.indexOf('filter_period_intersect(bucket_events, bucket_active)');
    expect(q).toContain('query_bucket("afk_laptop")');
    expect(clip).toBeGreaterThan(q.indexOf('query_bucket("vscode_laptop")'));
    expect(clip).toBeLessThan(q.indexOf('merge_events_by_keys(editor_events'));
    // The AFK bucket is enough
    expect(q).not.toContain('window_laptop');
  });

  test('counts all events when time away is not excluded', () => {
    const q = text([laptop], {
      filter_afk: false,
      include_audible: true,
      always_active_pattern: 'zoom',
    });
    expect(q).toContain('query_bucket("vscode_laptop")');
    expect(q).not.toMatch(/filter_period_intersect|afk_laptop|window_laptop/);
  });

  test('counts always-active apps and audible tabs as being there', () => {
    expect(text([laptop], { always_active_pattern: 'zoom' })).toContain(
      'filter_keyvals_regex(events, "app", "zoom")'
    );
    expect(text([laptop], { include_audible: true })).toContain(
      'not_afk = period_union(not_afk, audible_events)'
    );
  });

  test('does not filter a device without an AFK bucket', () => {
    const q = text([laptop, { bid_editors: ['vim_server'] }]);
    expect(q.match(/filter_period_intersect/g)).toHaveLength(1);
    expect(q).toContain('query_bucket("vim_server")');
  });

  test('reads an editor bucket shared by several devices once', () => {
    const shared = { bid_editors: ['vscode_unknown'] };
    const q = text([
      { bid_afk: 'afk_a', ...shared },
      { bid_afk: 'afk_b', ...shared },
      { bid_android: 'phone', ...shared },
    ]);
    expect(q.match(/query_bucket\("vscode_unknown"\)/g)).toHaveLength(1);
    expect(q).toContain('period_union(bucket_active, not_afk_0)');
    expect(q).toContain('period_union(bucket_active, not_afk_1)');
    expect(q.match(/filter_period_intersect/g)).toHaveLength(1);
  });

  test('does not filter a shared bucket if one computer has no AFK bucket', () => {
    const shared = { bid_editors: ['vim_unknown'] };
    expect(text([{ bid_afk: 'afk_a', ...shared }, shared])).not.toContain(
      'filter_period_intersect'
    );
  });
});

describe('query_editor', () => {
  let store: ReturnType<typeof useActivityStore>;
  let query: jest.SpyInstance;
  const options = {
    host: 'laptop',
    timeperiod: { start: '2020-01-01T00:00:00Z', length: [1, 'year'] as [number, string] },
    filter_afk: true,
  };

  beforeEach(async () => {
    setActivePinia(createPinia());
    createClient(true);
    useSettingsStore().$patch({ _loaded: true, startOfDay: '00:00' });
    const bucket = (id: string, type: string, hostname: string) =>
      ({ id, type, hostname, data: {} } as any);
    useBucketsStore().update_buckets([
      bucket('window_laptop', 'currentwindow', 'laptop'),
      bucket('afk_laptop', 'afkstatus', 'laptop'),
      bucket('web_laptop', 'web.tab.current', 'laptop'),
      bucket('vscode_laptop', 'app.editor.activity', 'laptop'),
      bucket('window_desk', 'currentwindow', 'desk'),
      bucket('afk_desk', 'afkstatus', 'desk'),
      bucket('vscode_desk', 'app.editor.activity', 'desk'),
    ]);
    store = useActivityStore();
    store.query_hosts = ['laptop'];
    await store.get_buckets({ host: 'laptop' });
    query = jest
      .spyOn(getClient(), 'query')
      .mockResolvedValue([{ files: [], languages: [], projects: [], duration: 0 }]);
  });
  afterEach(() => jest.restoreAllMocks());

  test('follows the "exclude time away" option', async () => {
    await store.query_editor(options);
    expect(query.mock.calls[0][1].join('\n')).toContain('afk_laptop');
    await store.query_editor({ ...options, filter_afk: false });
    expect(query.mock.calls[1][1].join('\n')).not.toContain('afk_laptop');
  });

  test('splits a year into days only if it has to read window events', async () => {
    await store.query_editor(options);
    expect(query).toHaveBeenCalledTimes(1);
    query.mockClear();
    await store.query_editor({ ...options, include_audible: true });
    expect(query).toHaveBeenCalledTimes(366);
  });

  test('shows no total when a day of a split range returns nothing', async () => {
    query.mockResolvedValue([]);
    query.mockResolvedValueOnce([{ files: [], languages: [], projects: [], duration: 99 }]);
    await store.query_editor({ ...options, include_audible: true });
    // One day's 99 seconds must not stand for the whole year
    expect(store.editor.duration).toBe(0);
  });

  test('filters each selected device by its own AFK bucket', async () => {
    const hosts = ['laptop', 'desk'];
    store.query_hosts = hosts;
    store.get_buckets_multidevice(hosts);
    await store.query_editor({ ...options, host: '@all', include_audible: true });
    const q = query.mock.calls[0][1].join('\n');
    expect(q).toMatch(/"afk_laptop"[^]*not_afk_0 = not_afk;[^]*"afk_desk"[^]*not_afk_1 = not_afk;/);
    expect(q).toMatch(
      /"vscode_laptop"\)\);\s*bucket_active = \[\];\s*bucket_active = [^;]*not_afk_0/
    );
    expect(q).toMatch(
      /"vscode_desk"\)\);\s*bucket_active = \[\];\s*bucket_active = [^;]*not_afk_1/
    );
    expect(q).not.toContain('web_laptop');
  });
});
