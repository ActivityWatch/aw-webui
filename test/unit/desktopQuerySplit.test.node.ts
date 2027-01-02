import moment from 'moment';

import {
  DESKTOP_QUERY_EVENT_LIMIT,
  categoryByPeriodFromChunks,
  fullDesktopMerger,
  mergeEventsByKeys,
  mergeFullDesktopResults,
  periodsForFullDesktopQuery,
} from '~/util/desktopQuerySplit';
import { IEvent } from '~/util/interfaces';

function ev(
  data: Record<string, unknown>,
  duration: number,
  timestamp = '2026-02-01T00:00:00Z'
): IEvent {
  return { timestamp, duration, data };
}

describe('periodsForFullDesktopQuery', () => {
  const now = new Date('2026-08-28T12:00:00Z');

  test('keeps a single day as one period', () => {
    const periods = periodsForFullDesktopQuery(
      { start: '2026-08-01T04:00:00Z', length: [1, 'day'] },
      now
    );
    expect(periods).toHaveLength(1);
    expect(periods[0]).toContain('2026-08-01');
  });

  test('keeps an exact interval up to a day as one request with exact bounds', () => {
    const periods = periodsForFullDesktopQuery(
      { start: '2026-08-01T13:00:00Z', length: [90 * 60 * 1000, 'milliseconds'] },
      now
    );
    expect(periods.map(p => p.split('/').map(x => moment(x).toISOString()))).toEqual([
      ['2026-08-01T13:00:00.000Z', '2026-08-01T14:30:00.000Z'],
    ]);
  });

  test('splits a longer exact interval into days with a clipped final chunk', () => {
    const periods = periodsForFullDesktopQuery(
      { start: '2026-08-01T13:00:00Z', length: [2.25 * 24 * 3600 * 1000, 'milliseconds'] },
      now
    );
    const bounds = periods.map(p => p.split('/').map(x => moment(x).valueOf()));
    expect(bounds).toHaveLength(3);
    expect(bounds[0][0]).toBe(moment('2026-08-01T13:00:00Z').valueOf());
    expect(bounds[2][1]).toBe(moment('2026-08-03T19:00:00Z').valueOf());
    bounds.forEach(([, end], i) => i < 2 && expect(bounds[i + 1][0]).toBe(end));
  });

  test('splits a week into 7 days', () => {
    const periods = periodsForFullDesktopQuery(
      { start: '2026-08-03T04:00:00Z', length: [1, 'week'] },
      now
    );
    expect(periods).toHaveLength(7);
  });

  test('splits February into daysInMonth', () => {
    const periods = periodsForFullDesktopQuery(
      { start: '2026-02-01T04:00:00Z', length: [1, 'month'] },
      now
    );
    expect(periods).toHaveLength(28);
  });

  test('drops days that start in the future', () => {
    const periods = periodsForFullDesktopQuery(
      { start: '2026-08-27T04:00:00Z', length: [1, 'week'] },
      now
    );
    expect(periods.length).toBeGreaterThan(0);
    expect(periods.length).toBeLessThan(7);
    for (const period of periods) {
      expect(new Date(period.split('/')[0]) < now).toBe(true);
    }
  });
});

describe('long ranges', () => {
  const now = new Date('2026-08-28T12:00:00Z');
  // 2026-01-15 .. 2026-05-14, local day starts
  const tp = {
    start: moment('2026-01-15T04:00:00').format(),
    length: [120, 'days'] as [number, string],
  };

  test('splits into days, which never cross a calendar month', () => {
    const periods = periodsForFullDesktopQuery(tp, now);
    const total = periods.reduce((acc, p) => {
      const [a, b] = p.split('/').map(d => moment(d));
      expect(b.diff(a, 'days', true)).toBeLessThanOrEqual(1.1);
      // start and (end - 1ms) are in the same month, counting days from 04:00
      const dayStart = (m: moment.Moment) => m.clone().subtract(4, 'hours');
      expect(dayStart(a).month()).toBe(dayStart(b).subtract(1, 'ms').month());
      return acc + Math.round(b.diff(a, 'days', true));
    }, 0);
    expect(total).toBe(120);
    expect(periods).toHaveLength(120);
  });

  test('categoryByPeriodFromChunks sums chunk cat_events per month', () => {
    const periods = periodsForFullDesktopQuery(tp, now);
    const cat = (name: string, d: number) => ev({ $category: [name] }, d);
    const chunks = periods.map(p => [
      p,
      { window: { cat_events: [cat('Work', 10), cat('Media', 1)] } },
    ]) as any;
    const byPeriod = categoryByPeriodFromChunks(tp, chunks);
    const months = Object.keys(byPeriod);
    expect(months.map(k => moment(k.split('/')[0]).format('YYYY-MM-DD'))).toEqual([
      '2026-01-15',
      '2026-02-01',
      '2026-03-01',
      '2026-04-01',
      '2026-05-01',
    ]);
    const chunksInFeb = periods.filter(p => moment(p.split('/')[0]).month() === 1).length;
    const feb = byPeriod[months[1]].cat_events;
    expect(feb[0].data.$category).toEqual(['Work']);
    expect(feb[0].duration).toBe(10 * chunksInFeb);
  });
});

describe('mergeEventsByKeys', () => {
  test('sums duration for the same key and keeps the earliest timestamp', () => {
    const merged = mergeEventsByKeys(
      [
        ev({ app: 'Firefox' }, 10, '2026-02-02T00:00:00Z'),
        ev({ app: 'Firefox' }, 5, '2026-02-01T00:00:00Z'),
        ev({ app: 'Code' }, 20, '2026-02-01T00:00:00Z'),
      ],
      ['app']
    );
    expect(merged.map(e => [e.data.app, e.duration])).toEqual([
      ['Code', 20],
      ['Firefox', 15],
    ]);
    expect(merged.find(e => e.data.app === 'Firefox')?.timestamp).toBe('2026-02-01T00:00:00Z');
  });

  test('groups title events by app+title', () => {
    const merged = mergeEventsByKeys(
      [
        ev({ app: 'Firefox', title: 'A' }, 3),
        ev({ app: 'Firefox', title: 'B' }, 4),
        ev({ app: 'Firefox', title: 'A' }, 2),
      ],
      ['app', 'title']
    );
    expect(merged).toHaveLength(2);
    expect(merged.find(e => e.data.title === 'A')?.duration).toBe(5);
  });

  test('respects the top-N limit after sort', () => {
    const events = Array.from({ length: DESKTOP_QUERY_EVENT_LIMIT + 5 }, (_, i) =>
      ev({ app: `app-${i}` }, i + 1)
    );
    const merged = mergeEventsByKeys(events, ['app'], DESKTOP_QUERY_EVENT_LIMIT);
    expect(merged).toHaveLength(DESKTOP_QUERY_EVENT_LIMIT);
    expect(merged[0].duration).toBe(DESKTOP_QUERY_EVENT_LIMIT + 5);
  });
});

describe('mergeEventsByKeys grouping', () => {
  const durations = (events: IEvent[], keys: string[]) =>
    mergeEventsByKeys(events, keys).map(e => e.duration);

  test('keeps values apart that only look alike', () => {
    const values = [undefined, null, 'null', 'undefined', '', 1, '1', ['1'], '["1"]', '\0"1"'];
    const events = values.map((title, i) => ev({ title }, i + 1));
    // every value forms its own group, and merges with its own repeat
    expect(durations(events, ['title'])).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(durations([...events, ...events], ['title'])).toEqual([
      20, 18, 16, 14, 12, 10, 8, 6, 4, 2,
    ]);
  });

  test('keeps the parts of a multi-key group apart', () => {
    const events = [
      ev({ app: 'a\0b', title: 'c' }, 3),
      ev({ app: 'a', title: 'b\0c' }, 2),
      ev({ app: 'a', title: ['b'] }, 1),
      ev({ app: 'a', title: ['b'] }, 1),
    ];
    expect(durations(events, ['app', 'title'])).toEqual([3, 2, 2]);
  });

  test('keeps first-seen order between equal durations, without changing the input', () => {
    const events = [ev({ app: 'b' }, 1), ev({ app: 'a' }, 2), ev({ app: 'b' }, 1)];
    const before = JSON.stringify(events);
    expect(mergeEventsByKeys(events, ['app']).map(e => e.data.app)).toEqual(['b', 'a']);
    expect(JSON.stringify(events)).toBe(before);
  });
});

describe('fullDesktopMerger', () => {
  test('sums groups across chunks added one at a time', () => {
    const chunk = (app: string, duration: number) => ({
      window: {
        app_events: [ev({ app }, duration), ev({ app: 'shared' }, 1)],
        active_events: [ev({ app }, duration)],
        duration,
      },
      browser: { domains: [ev({ $domain: `${app}.example` }, duration)], duration },
      stopwatch: { stopwatch_events: [ev({ label: app }, duration)] },
    });
    const merger = fullDesktopMerger();
    [chunk('a', 0.1), chunk('b', 0.2), {}, chunk('a', 0.3)].forEach(c => merger.add(c));
    const { window: win, browser, stopwatch } = merger.result();
    const totals = (events: IEvent[] | undefined, key: string) =>
      events?.map(e => [e.data[key], e.duration]);

    expect(totals(win?.app_events, 'app')).toEqual([
      ['shared', 3],
      ['a', 0.4],
      ['b', 0.2],
    ]);
    expect(totals(browser?.domains, '$domain')).toEqual([
      ['a.example', 0.4],
      ['b.example', 0.2],
    ]);
    expect(totals(stopwatch?.stopwatch_events, 'label')).toEqual([
      ['a', 0.4],
      ['b', 0.2],
    ]);
    expect(totals(win?.active_events, 'app')).toEqual([
      ['a', 0.1],
      ['b', 0.2],
      ['a', 0.3],
    ]);
    expect(win?.duration).toBeCloseTo(0.6);
    expect(browser?.duration).toBeCloseTo(0.6);
  });
});

describe('mergeFullDesktopResults', () => {
  test('adds up the active time and its part with windows', () => {
    const merged = mergeFullDesktopResults([
      { window: { not_afk_duration: 100, not_afk_window_duration: 90 } },
      { window: { not_afk_duration: 50, not_afk_window_duration: 0 } },
    ]);
    expect(merged.window).toMatchObject({ not_afk_duration: 150, not_afk_window_duration: 90 });
  });

  test('merges window, browser, and stopwatch slices and sums durations', () => {
    const merged = mergeFullDesktopResults([
      {
        window: {
          app_events: [ev({ app: 'Firefox' }, 10)],
          app_cat_events: [ev({ app: 'Firefox', $category: ['Work'] }, 10)],
          title_events: [ev({ app: 'Firefox', title: 'A' }, 10)],
          cat_events: [ev({ $category: ['Work'] }, 10)],
          active_events: [ev({ status: 'not-afk' }, 10, '2026-02-01T00:00:00Z')],
          duration: 10,
        },
        browser: {
          domains: [ev({ $domain: 'example.com' }, 4)],
          urls: [ev({ url: 'https://example.com/' }, 4)],
          titles: [ev({ title: 'Example' }, 4)],
          duration: 4,
        },
        stopwatch: { stopwatch_events: [ev({ label: 'pomodoro' }, 8)] },
      },
      {
        window: {
          app_events: [ev({ app: 'Firefox' }, 7), ev({ app: 'Code' }, 3)],
          app_cat_events: [
            ev({ app: 'Firefox', $category: ['Work'] }, 7),
            ev({ app: 'Code', $category: ['Work'] }, 3),
          ],
          title_events: [ev({ app: 'Firefox', title: 'A' }, 7)],
          cat_events: [ev({ $category: ['Work'] }, 7), ev({ $category: ['Media'] }, 3)],
          active_events: [ev({ status: 'not-afk' }, 7, '2026-02-02T00:00:00Z')],
          duration: 10,
        },
        browser: {
          domains: [ev({ $domain: 'example.com' }, 2)],
          urls: [ev({ url: 'https://example.com/' }, 2)],
          titles: [ev({ title: 'Example' }, 2)],
          duration: 2,
        },
        stopwatch: { stopwatch_events: [ev({ label: 'pomodoro' }, 1)] },
      },
    ]);

    expect(merged.window?.duration).toBe(20);
    expect(merged.window?.app_events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          data: expect.objectContaining({ app: 'Firefox' }),
          duration: 17,
        }),
        expect.objectContaining({ data: expect.objectContaining({ app: 'Code' }), duration: 3 }),
      ])
    );
    expect(merged.window?.cat_events).toHaveLength(2);
    expect(
      merged.window?.app_cat_events?.map(e => [e.data.app, e.data.$category, e.duration])
    ).toEqual([
      ['Firefox', ['Work'], 17],
      ['Code', ['Work'], 3],
    ]);
    expect(merged.window?.active_events).toHaveLength(2);
    expect(merged.browser?.duration).toBe(6);
    expect(merged.browser?.domains?.[0].duration).toBe(6);
    expect(merged.stopwatch?.stopwatch_events?.[0].duration).toBe(9);
  });

  test('tolerates missing slices', () => {
    const merged = mergeFullDesktopResults([{}, { window: { duration: 5, app_events: [] } }]);
    expect(merged.window?.duration).toBe(5);
    expect(merged.window?.app_events).toEqual([]);
    expect(merged.browser?.duration).toBe(0);
  });
});
