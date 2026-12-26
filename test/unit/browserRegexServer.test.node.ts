import { browserSearchQuery, fullDesktopQuery, serializeCategories } from '~/queries';
import { buildWorkReportQuery } from '~/util/workReport';

// CI runs this against both supported servers; local unit runs need no server.
const server = process.env.AW_QUERY_TEST_SERVER_URL;
const describeWithServer = server ? describe : describe.skip;

describeWithServer('browser regex matching through the server', () => {
  async function request(path: string, method: string, body?: unknown): Promise<any> {
    const response = await fetch(`${server}/api/0${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${text}`);
    }
    return text ? JSON.parse(text) : undefined;
  }

  test.each([
    ['arc', 'Arc.exe', 60],
    ['arc', 'arc.exe', 60],
    ['arc', 'ArcXexe', 0],
    ['chrome', 'Arc.exe', 60],
    ['chrome', 'arc.exe', 60],
    ['chrome', 'Dia.exe', 60],
    ['chrome', 'ArcXexe', 0],
    ['chrome', 'DiaXexe', 0],
  ])('%s bucket with %s retains %i seconds', async (browser, app, expected) => {
    const suffix = `regex-${process.pid}-${Date.now()}-${browser}-${app}`;
    const windowBucket = `aw-watcher-window_${suffix}`;
    const afkBucket = `aw-watcher-afk_${suffix}`;
    const browserBucket = `aw-watcher-web-${browser}_${suffix}`;
    const created: string[] = [];
    const timestamp = '2026-01-01T12:00:00Z';
    try {
      for (const [id, type, data] of [
        [windowBucket, 'currentwindow', { app, title: 'Browser test' }],
        [afkBucket, 'afkstatus', { status: 'not-afk' }],
        [browserBucket, 'web.tab.current', { url: 'https://example.com/', title: 'Browser test' }],
      ] as const) {
        await request(`/buckets/${id}`, 'POST', {
          client: 'aw-webui-regression-test',
          type,
          hostname: suffix,
        });
        created.push(id);
        await request(`/buckets/${id}/events`, 'POST', [{ timestamp, duration: 60, data }]);
      }
      const query = fullDesktopQuery({
        bid_window: windowBucket,
        bid_afk: afkBucket,
        bid_browsers: [browserBucket],
        filter_afk: true,
        include_audible: false,
        categories: [],
        filter_categories: [],
      });
      const result = await request('/query/', 'POST', {
        timeperiods: ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'],
        query,
      });
      expect(result[0].browser.duration).toBe(expected);
    } finally {
      for (const id of created) {
        await request(`/buckets/${id}`, 'DELETE');
      }
    }
  });

  test('regexes ending in a backslash match and leave other rules alone', async () => {
    const suffix = `backslash-${process.pid}-${Date.now()}`;
    const windowBucket = `aw-watcher-window_${suffix}`;
    const afkBucket = `aw-watcher-afk_${suffix}`;
    const activeBucket = `aw-watcher-afk_active_${suffix}`;
    const browserBucket = `aw-watcher-web-firefox_${suffix}`;
    const created: string[] = [];
    const at = (second: number) => `2026-01-01T12:00:${second}Z`;
    const titles = ['C:\\Users', 'D:\\Games', '"Draft; v2"', 'Other'];
    const timeperiods = ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'];
    try {
      for (const [id, type, events] of [
        [
          windowBucket,
          'currentwindow',
          titles.map((title, i) => ({
            timestamp: at(10 + i * 10),
            duration: 10,
            data: { app: 'Explorer', title },
          })),
        ],
        // The user is away the whole time, so only the always-active pattern counts.
        [afkBucket, 'afkstatus', [{ timestamp: at(10), duration: 40, data: { status: 'afk' } }]],
        [
          activeBucket,
          'afkstatus',
          [{ timestamp: at(10), duration: 40, data: { status: 'not-afk' } }],
        ],
        [
          browserBucket,
          'web.tab.current',
          titles.map((title, i) => ({
            timestamp: at(10 + i * 10),
            duration: 10,
            data: { url: 'https://example.com/', title },
          })),
        ],
      ] as const) {
        await request(`/buckets/${id}`, 'POST', {
          client: 'aw-webui-regression-test',
          type,
          hostname: suffix,
        });
        created.push(id);
        await request(`/buckets/${id}/events`, 'POST', events);
      }

      const params = {
        bid_window: windowBucket,
        bid_afk: afkBucket,
        bid_browsers: [],
        filter_afk: false,
        include_audible: false,
        categories: [
          [['C'], { type: 'regex', regex: 'C:\\\\' }],
          [['D'], { type: 'regex', regex: 'D:\\\\' }],
          [['Draft'], { type: 'regex', regex: '(\\"Draft; v2\\")' }],
        ] as [string[], { type: string; regex: string }][],
        filter_categories: [],
      };
      const [all] = await request('/query/', 'POST', {
        timeperiods,
        query: fullDesktopQuery(params),
      });
      const seconds = Object.fromEntries(
        all.window.cat_events.map((e: any) => [e.data.$category.join(' > '), e.duration])
      );
      expect(seconds).toEqual({ C: 10, D: 10, Draft: 10, Uncategorized: 10 });

      const [report] = await request('/query/', 'POST', {
        timeperiods,
        query: buildWorkReportQuery(
          [{ host: suffix, window: windowBucket, afk: activeBucket }],
          serializeCategories(params.categories),
          [['C'], ['Draft']]
        ).split('\n'),
      });
      expect(report.duration).toBe(20);

      const [active] = await request('/query/', 'POST', {
        timeperiods,
        query: fullDesktopQuery({ ...params, filter_afk: true, always_active_pattern: 'C:\\\\' }),
      });
      expect(active.window.duration).toBe(10);

      const [found] = await request('/query/', 'POST', {
        timeperiods,
        query: browserSearchQuery([browserBucket], 'c:\\\\'),
      });
      expect(found.map((e: any) => e.data.title)).toEqual(['C:\\Users']);
    } finally {
      for (const id of created) {
        await request(`/buckets/${id}`, 'DELETE');
      }
    }
  });

  test.each([
    { filter_afk: true, include_audible: false, duration: 10, sites: ['active'] },
    { filter_afk: true, include_audible: true, duration: 20, sites: ['active', 'audible'] },
    {
      filter_afk: false,
      include_audible: false,
      duration: 30,
      sites: ['active', 'silent', 'audible'],
    },
    {
      filter_afk: false,
      include_audible: true,
      duration: 30,
      sites: ['active', 'silent', 'audible'],
    },
  ])(
    'browser totals respect filter_afk=$filter_afk and include_audible=$include_audible',
    async ({ filter_afk, include_audible, duration, sites }) => {
      const suffix = `afk-${process.pid}-${Date.now()}`;
      const windowBucket = `aw-watcher-window_${suffix}`;
      const afkBucket = `aw-watcher-afk_${suffix}`;
      const browserBucket = `aw-watcher-web-firefox_${suffix}`;
      const created: string[] = [];
      const event = (second: number, seconds: number, data: Record<string, unknown>) => ({
        timestamp: new Date(Date.UTC(2026, 0, 1, 12, 0, second)).toISOString(),
        duration: seconds,
        data,
      });
      try {
        for (const [id, type, events] of [
          [
            windowBucket,
            'currentwindow',
            [event(0, 30, { app: 'Firefox', title: 'Browser test' })],
          ],
          [
            afkBucket,
            'afkstatus',
            [event(0, 10, { status: 'not-afk' }), event(10, 20, { status: 'afk' })],
          ],
          [
            browserBucket,
            'web.tab.current',
            ['active', 'silent', 'audible'].map((site, index) =>
              event(index * 10, 10, {
                url: `https://${site}.example/`,
                title: site,
                audible: site === 'audible',
              })
            ),
          ],
        ] as const) {
          await request(`/buckets/${id}`, 'POST', {
            client: 'aw-webui-regression-test',
            type,
            hostname: suffix,
          });
          created.push(id);
          await request(`/buckets/${id}/events`, 'POST', events);
        }
        const query = fullDesktopQuery({
          bid_window: windowBucket,
          bid_afk: afkBucket,
          bid_browsers: [browserBucket],
          filter_afk,
          include_audible,
          categories: [],
          filter_categories: [],
        });
        const result = await request('/query/', 'POST', {
          timeperiods: ['2026-01-01T12:00:00Z/2026-01-01T12:00:30Z'],
          query,
        });
        expect(result[0].window.duration).toBe(duration);
        expect(result[0].browser.duration).toBe(duration);
        expect(result[0].browser.urls.map(event => event.data.url).sort()).toEqual(
          sites.map(site => `https://${site}.example/`).sort()
        );
      } finally {
        for (const id of created) {
          await request(`/buckets/${id}`, 'DELETE');
        }
      }
    }
  );
});
