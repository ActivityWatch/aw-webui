import {
  buildBillingQuery,
  buildWorkReportQuery,
  finalizeReportResult,
  getSupportedWorkReportHosts,
  getUnsupportedWorkReportHosts,
  getWorkReportHostBuckets,
  getWorkReportHostOptions,
  getWorkReportStopwatches,
  summarizeWorkSessions,
} from '~/util/workReport';

const buckets = [
  {
    id: 'aw-watcher-window_laptop',
    hostname: 'laptop',
    device_id: 'laptop',
    type: 'currentwindow',
    data: {},
  },
  {
    id: 'aw-watcher-afk_laptop',
    hostname: 'laptop',
    device_id: 'laptop',
    type: 'afkstatus',
    data: {},
  },
  {
    id: 'aw-watcher-window_phone',
    hostname: 'phone',
    device_id: 'phone',
    type: 'currentwindow',
    data: {},
  },
];

describe('workReport host helpers', () => {
  test('getWorkReportHostOptions disables hosts without AFK buckets', () => {
    expect(getWorkReportHostOptions(buckets as any)).toEqual([
      { value: 'laptop', text: 'laptop', disabled: false },
      { value: 'phone', text: 'phone (requires aw-watcher-afk)', disabled: true },
    ]);
  });

  test('getUnsupportedWorkReportHosts returns selected hosts missing AFK buckets', () => {
    expect(getUnsupportedWorkReportHosts(['laptop', 'phone'], buckets as any)).toEqual(['phone']);
  });

  test('getSupportedWorkReportHosts returns only hosts with AFK buckets', () => {
    expect(getSupportedWorkReportHosts(['laptop', 'phone'], buckets as any)).toEqual(['laptop']);
  });

  test('buildWorkReportQuery uses single-arg flood() for both window and afk buckets', () => {
    // Regression: aw-query's flood() takes one argument. A previous version
    // passed breakTimeSeconds as a second argument, which made aw-server
    // respond with HTTP 400 "Tried to call function flood with invalid amount
    // of arguments" and broke the whole report.
    const query = buildWorkReportQuery(
      [{ host: 'laptop', window: 'aw-watcher-window_laptop', afk: 'aw-watcher-afk_laptop' }],
      '[]',
      []
    );
    expect(query).toContain('events_0 = flood(query_bucket("aw-watcher-window_laptop"));');
    expect(query).toContain('not_afk_0 = flood(query_bucket("aw-watcher-afk_laptop"));');
    // Must NOT contain flood() with two arguments
    expect(query).not.toMatch(/flood\([^)]+,[^)]+\)/);
  });

  test('buildWorkReportQuery produces a snapshot-stable query for multiple hosts', () => {
    const query = buildWorkReportQuery(
      [
        { host: 'laptop', window: 'aw-watcher-window_laptop', afk: 'aw-watcher-afk_laptop' },
        { host: 'desktop', window: 'aw-watcher-window_desktop', afk: 'aw-watcher-afk_desktop' },
      ],
      '[]',
      [['Work']]
    );
    expect(query).toMatchSnapshot();
  });

  test('getSupportedWorkReportHosts preserves selected host order', () => {
    const moreBuckets = [
      ...buckets,
      {
        id: 'aw-watcher-window_desktop',
        hostname: 'desktop',
        device_id: 'desktop',
        type: 'currentwindow',
        data: {},
      },
      {
        id: 'aw-watcher-afk_desktop',
        hostname: 'desktop',
        device_id: 'desktop',
        type: 'afkstatus',
        data: {},
      },
    ];

    expect(getSupportedWorkReportHosts(['desktop', 'phone', 'laptop'], moreBuckets as any)).toEqual(
      ['desktop', 'laptop']
    );
  });

  test('synced and Android buckets are named by hostname and queried by real id', () => {
    // Regression for ActivityWatch/aw-webui#1058: host names used to be
    // derived from bucket ids, so synced devices showed up as
    // "home-desktop-synced-from-home-desktop" and the query asked for
    // "aw-watcher-window_home-desktop-synced-from-home-desktop", which
    // doesn't exist.
    const syncedBuckets = [
      ...buckets.slice(0, 2),
      {
        id: 'aw-watcher-window_home-desktop-synced-from-home-desktop',
        hostname: 'home-desktop',
        device_id: 'home-desktop',
        type: 'currentwindow',
        data: {},
      },
      {
        id: 'aw-watcher-afk_home-desktop-synced-from-home-desktop',
        hostname: 'home-desktop',
        device_id: 'home-desktop',
        type: 'afkstatus',
        data: {},
      },
      {
        id: 'aw-watcher-android-synced-from-pixel-8',
        hostname: 'pixel-8',
        device_id: 'pixel-8',
        type: 'currentwindow',
        data: {},
      },
    ];

    expect(getWorkReportHostOptions(syncedBuckets as any)).toEqual([
      { value: 'laptop', text: 'laptop', disabled: false },
      { value: 'home-desktop', text: 'home-desktop', disabled: false },
      { value: 'pixel-8', text: 'pixel-8 (requires aw-watcher-afk)', disabled: true },
    ]);

    const hostBuckets = getWorkReportHostBuckets(
      ['home-desktop', 'pixel-8', 'laptop'],
      syncedBuckets as any
    );
    expect(hostBuckets).toEqual([
      {
        host: 'home-desktop',
        window: 'aw-watcher-window_home-desktop-synced-from-home-desktop',
        afk: 'aw-watcher-afk_home-desktop-synced-from-home-desktop',
      },
      { host: 'laptop', window: 'aw-watcher-window_laptop', afk: 'aw-watcher-afk_laptop' },
    ]);

    const query = buildWorkReportQuery(hostBuckets, '[]', []);
    expect(query).toContain(
      'events_0 = flood(query_bucket("aw-watcher-window_home-desktop-synced-from-home-desktop"));'
    );
    expect(query).toContain(
      'not_afk_0 = flood(query_bucket("aw-watcher-afk_home-desktop-synced-from-home-desktop"));'
    );
  });
});

describe('summarizeWorkSessions', () => {
  const ev = (time: string, duration: number) => ({
    timestamp: `2026-10-02T${time}:00Z`,
    duration,
  });
  const fiveMinutes = 5 * 60;

  it('returns no sessions for no events', () => {
    expect(summarizeWorkSessions([], fiveMinutes)).toEqual({ bridgedSeconds: 0, sessions: 0 });
  });

  it('merges events separated by short gaps into one session', () => {
    // 09:00-09:10, 09:12-09:20, 09:23-09:30: gaps of 2 and 3 minutes
    const events = [ev('09:00', 600), ev('09:12', 480), ev('09:23', 420)];
    expect(summarizeWorkSessions(events, fiveMinutes)).toEqual({
      bridgedSeconds: 300,
      sessions: 1,
    });
  });

  it('starts a new session after a gap longer than the break time', () => {
    // 09:00-09:10, then a 20 minute break, then 09:30-09:40 and 09:41-09:45
    const events = [ev('09:41', 240), ev('09:00', 600), ev('09:30', 600)];
    expect(summarizeWorkSessions(events, fiveMinutes)).toEqual({
      bridgedSeconds: 60,
      sessions: 2,
    });
  });

  it('measures gaps from the latest end so far for nested events', () => {
    // 09:00-10:00 contains 09:10-09:11; 10:02 follows the outer event after 2 minutes
    const events = [ev('09:00', 3600), ev('09:10', 60), ev('10:02', 60)];
    expect(summarizeWorkSessions(events, fiveMinutes)).toEqual({
      bridgedSeconds: 120,
      sessions: 1,
    });
  });

  it('treats every gap as a break when the break time is zero', () => {
    const events = [ev('09:00', 60), ev('09:02', 60)];
    expect(summarizeWorkSessions(events, 0)).toEqual({ bridgedSeconds: 0, sessions: 2 });
  });
});

describe('stopwatch timers in the reports', () => {
  const stopwatch = (id: string, hostname: string) =>
    ({ id, hostname, type: 'general.stopwatch', data: {} } as any);
  const hosts = [{ host: 'laptop', window: 'w', afk: 'a' }];

  test('the Stopwatch page saves without a host, so its bucket counts for every host', () => {
    const all = [...buckets, stopwatch('aw-stopwatch', 'unknown')] as any;
    expect(getWorkReportStopwatches(['laptop', 'phone'], all)).toEqual(['aw-stopwatch']);
    expect(getWorkReportStopwatches(['laptop'], buckets as any)).toEqual([]);
  });

  test("a host's own stopwatch bucket is taken before the one without a host", () => {
    const all = [stopwatch('aw-stopwatch', 'unknown'), stopwatch('mine', 'laptop')];
    expect(getWorkReportStopwatches(['laptop'], all)).toEqual(['mine']);
    expect(getWorkReportStopwatches(['laptop', 'phone'], all)).toEqual(['mine', 'aw-stopwatch']);
  });

  test('without a stopwatch the queries stay as they were', () => {
    for (const query of [
      buildWorkReportQuery(hosts, '[]', [['Work']], [], [['Work']]),
      buildBillingQuery(hosts, '[]', [], [['Work']]),
    ]) {
      expect(query).not.toContain('timers');
    }
  });

  test('older servers can read it: flood() with one argument, no call inside categorize()', () => {
    for (const query of [
      buildWorkReportQuery(hosts, '[]', [['Work']], ['aw-stopwatch'], [['Work']]),
      buildBillingQuery(hosts, '[]', ['aw-stopwatch'], [['Work']]),
    ]) {
      expect(query).toContain('timers_0 = query_bucket("aw-stopwatch");');
      expect(query).toContain('"windows": [events_0]');
      expect(query).not.toContain('union_no_overlap(events, timers_');
      expect(query).not.toMatch(/flood\([^)]+,[^)]+\)/);
      expect(query).not.toMatch(/categorize\(\w+\(/);
    }
  });
});

test('a missing query result is an error, not a report of zero hours', () => {
  expect(() => finalizeReportResult(null)).toThrow('no result');
  expect(finalizeReportResult({ events: [], duration: 0 })).toEqual({ events: [], duration: 0 });
});

describe('stopwatch time is merged in the browser', () => {
  const at = (minute: number, minutes: number, category: string[]) => ({
    timestamp: new Date(Date.UTC(2026, 0, 5, 9, minute)).toISOString(),
    duration: minutes * 60,
    data: { $category: category },
  });
  const sums = (events: { duration: number; data: { $category?: string[] } }[]) => {
    const out: Record<string, number> = {};
    for (const event of events) {
      const name = (event.data.$category || ['Uncategorized']).join(' > ');
      out[name] = (out[name] || 0) + event.duration / 60;
    }
    return out;
  };
  const work = ['Work'];
  const priv = ['Private'];
  const uncat = ['Uncategorized'];
  const hosts = [
    [at(0, 30, work), at(30, 30, priv)],
    [at(0, 30, priv), at(30, 30, work)],
  ];

  test('an empty stopwatch bucket does not drop the second host', () => {
    // Work 0-30 / Private 30-60 on the first host, and the reverse on the second.
    // Selecting Work counted 60 minutes before any stopwatch bucket existed.
    const result = finalizeReportResult(
      { windows: hosts, named_timers: [[]], other_timers: [[]] },
      [work]
    );
    expect(sums(result.events)).toEqual({ Work: 60 });
    expect(result.duration).toBe(60 * 60);
  });

  test('an unmatched timer fills the real gap and not the other host', () => {
    const unmatched = [at(0, 90, uncat)];
    expect(
      sums(
        finalizeReportResult(
          { windows: hosts.slice(0, 1), named_timers: [[]], other_timers: [unmatched] },
          [work, uncat]
        ).events
      )
    ).toEqual({ Work: 30, Uncategorized: 30 });
    expect(
      sums(
        finalizeReportResult({ windows: hosts, named_timers: [[]], other_timers: [unmatched] }, [
          work,
          uncat,
        ]).events
      )
    ).toEqual({ Work: 60, Uncategorized: 30 });
    expect(
      sums(
        finalizeReportResult(
          { windows: hosts, named_timers: [[]], other_timers: [unmatched] },
          null
        ).events
      )
    ).toEqual({ Work: 30, Private: 30, Uncategorized: 30 });
  });

  test('a shorter categorized timer keeps the tail of the longer one', () => {
    const result = finalizeReportResult(
      {
        windows: [[]],
        named_timers: [[at(0, 60, ['Work', 'ACME']), at(20, 10, ['Work', 'Call'])]],
        other_timers: [[]],
      },
      null
    );
    expect(sums(result.events)).toEqual({ 'Work > ACME': 50, 'Work > Call': 10 });
    expect(result.duration).toBe(60 * 60);
  });

  test('two unmatched timers inside one categorized timer add nothing', () => {
    const result = finalizeReportResult(
      {
        windows: [[]],
        named_timers: [[at(300, 60, ['Work', 'ACME'])]],
        other_timers: [[at(320, 10, uncat), at(340, 10, uncat)]],
      },
      null
    );
    expect(sums(result.events)).toEqual({ 'Work > ACME': 60 });
    expect(result.duration).toBe(60 * 60);
  });

  test('two unmatched timers sticking out of one window count the gap once', () => {
    const result = finalizeReportResult(
      {
        windows: [[at(0, 60, work)]],
        named_timers: [[]],
        other_timers: [[at(50, 20, uncat), at(55, 25, uncat)]],
      },
      [work, uncat]
    );
    expect(sums(result.events)).toEqual({ Work: 60, Uncategorized: 20 });
  });

  test('a month of disjoint windows keeps every minute and the gap after it', () => {
    // One event per minute, then a timer in the gap. The nested scan this
    // replaced reparsed every kept span for every new event.
    const events = Array.from({ length: 30000 }, (_, i) => at(i, 1, work));
    const result = finalizeReportResult(
      {
        windows: [events],
        named_timers: [[]],
        other_timers: [[at(30000, 10, uncat)]],
      },
      [work, uncat]
    );
    expect(sums(result.events)).toEqual({ Work: 30000, Uncategorized: 10 });
    expect(result.duration).toBe(30010 * 60);
  });
});
