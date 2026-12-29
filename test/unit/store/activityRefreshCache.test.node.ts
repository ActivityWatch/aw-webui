import { createPinia, setActivePinia } from 'pinia';

import { useActivityStore } from '~/stores/activity';
import { useBucketsStore } from '~/stores/buckets';
import { useSettingsStore } from '~/stores/settings';
import { createClient, getClient } from '~/util/awclient';

describe('activity store force refresh clears aw-client queryCache', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    createClient(true);
  });

  test('force: true refetches ended periods instead of returning stale aw-client queryCache', async () => {
    const settingsStore = useSettingsStore();
    settingsStore.$patch({ _loaded: true, startOfDay: '00:00' });

    const bucketsStore = useBucketsStore();
    bucketsStore.$patch({
      buckets: [
        {
          id: 'aw-watcher-window_test-host',
          type: 'currentwindow',
          hostname: 'test-host',
          client: 'aw-watcher-window',
          created: '2024-01-01T00:00:00Z',
        },
        {
          id: 'aw-watcher-afk_test-host',
          type: 'afkstatus',
          hostname: 'test-host',
          client: 'aw-watcher-afk',
          created: '2024-01-01T00:00:00Z',
        },
      ],
    } as any);

    const client = getClient() as unknown as {
      _post: (endpoint: string, data: { timeperiods: string[]; query: string[] }) => Promise<any>;
    };

    let serverDuration = 7200;
    let serverApps = [
      { timestamp: '2025-01-15T10:00:00Z', duration: 7200, data: { app: 'DeletedApp' } },
    ];

    const postSpy = jest.spyOn(client, '_post').mockImplementation(async (_endpoint, data) => {
      const joined = data.query.join('\n');
      if (joined.includes('app_events')) {
        return data.timeperiods.map(() => ({
          window: {
            app_events: serverApps,
            title_events: [],
            cat_events: [],
            app_cat_events: [],
            active_events: [],
            duration: serverDuration,
            raw_duration: serverDuration,
          },
          browser: {
            domains: [],
            urls: [],
            titles: [],
            duration: 0,
          },
        }));
      }
      // active history query returns total duration per period
      return data.timeperiods.map(() => serverDuration);
    });

    const activityStore = useActivityStore();
    const timeperiod = {
      start: '2025-01-15T00:00:00+00:00',
      length: [1, 'day'] as [number, string],
    };

    // First load populates aw-client's queryCache for this ended period.
    await activityStore.ensure_loaded({
      host: 'test-host',
      timeperiod,
      filter_afk: true,
      include_category_history: false,
      skip_active_history: true,
    });
    expect(activityStore.active.duration).toBe(7200);
    expect(activityStore.window.top_apps.map(e => e.data.app)).toEqual(['DeletedApp']);
    const callsAfterFirstLoad = postSpy.mock.calls.length;

    // Server data changes (e.g. an event was deleted or edited).
    serverDuration = 3600;
    serverApps = [{ timestamp: '2025-01-15T10:00:00Z', duration: 3600, data: { app: 'KeptApp' } }];

    // Non-force reload still reuses aw-client's cache for ended periods.
    await activityStore.ensure_loaded({
      host: 'test-host',
      timeperiod,
      filter_afk: true,
      include_category_history: false,
      skip_active_history: true,
    });
    expect(postSpy.mock.calls.length).toBe(callsAfterFirstLoad);
    expect(activityStore.active.duration).toBe(7200);

    // Explicit Refresh (force: true) clears aw-client's queryCache and fetches fresh data.
    await activityStore.ensure_loaded({
      host: 'test-host',
      timeperiod,
      filter_afk: true,
      include_category_history: false,
      skip_active_history: true,
      force: true,
    });
    expect(postSpy.mock.calls.length).toBeGreaterThan(callsAfterFirstLoad);
    expect(activityStore.active.duration).toBe(3600);
    expect(activityStore.window.top_apps.map(e => e.data.app)).toEqual(['KeptApp']);
  });
});
