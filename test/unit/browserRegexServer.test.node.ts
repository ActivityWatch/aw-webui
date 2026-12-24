import { fullDesktopQuery } from '~/queries';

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

  test('two profile buckets of one browser both count, overlapping time once', async () => {
    const suffix = `profiles-${process.pid}-${Date.now()}`;
    const windowBucket = `aw-watcher-window_${suffix}`;
    const afkBucket = `aw-watcher-afk_${suffix}`;
    const workBucket = `aw-watcher-web-chrome_${suffix}_Work`;
    const homeBucket = `aw-watcher-web-chrome_${suffix}_Home`;
    const created: string[] = [];
    const event = (second: number, duration: number, data: Record<string, unknown>) => ({
      timestamp: new Date(Date.UTC(2026, 0, 1, 12, 0, second)).toISOString(),
      duration,
      data,
    });
    const site = (name: string) => ({ url: `https://${name}.example/`, title: name });
    try {
      for (const [id, type, events] of [
        [windowBucket, 'currentwindow', [event(0, 60, { app: 'Google-chrome', title: 'x' })]],
        [afkBucket, 'afkstatus', [event(0, 60, { status: 'not-afk' })]],
        [workBucket, 'web.tab.current', [event(0, 40, site('work'))]],
        [homeBucket, 'web.tab.current', [event(20, 40, site('home'))]],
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
        bid_browsers: [workBucket, homeBucket],
        filter_afk: true,
        include_audible: false,
        categories: [],
        filter_categories: [],
      });
      const result = await request('/query/', 'POST', {
        timeperiods: ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'],
        query,
      });
      expect(result[0].browser.duration).toBe(60);
      const seconds = result[0].browser.urls.map(e => [e.data.url, e.duration]);
      expect(Object.fromEntries(seconds)).toEqual({
        'https://work.example/': 40,
        'https://home.example/': 20,
      });
    } finally {
      for (const id of created) {
        await request(`/buckets/${id}`, 'DELETE');
      }
    }
  });
});
