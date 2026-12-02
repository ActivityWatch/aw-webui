import {
  DaySummaryEvent,
  UNCATEGORIZED,
  daySeconds,
  daySummaryEventsFromQuery,
  summarizeDay,
} from '~/util/daySummary';

import reference from './fixtures/daySummaryReference.json';

/**
 * Reference data recorded from the measured prototype
 * (`scripts/research/render-day-summary.py --seeded-days`). Each entry is one
 * seeded day of events plus the summary the prototype computed for it, so the
 * port is checked against the artifact that was blind-tested, not against a
 * re-derivation.
 */
type ReferenceDay = {
  events: DaySummaryEvent[];
  expected: {
    total_s: number;
    events: number;
    switches: number;
    switches_per_active_hour: number;
    short_block_pct: number;
    by_category: { category: string; seconds: number; pct: number }[];
  };
};

const days = reference as unknown as Record<string, ReferenceDay>;

describe('summarizeDay matches the prototype reference', () => {
  for (const seed of Object.keys(days)) {
    test(`seeded day ${seed}`, () => {
      const { events, expected } = days[seed];
      const summary = summarizeDay(events);

      expect(summary.total_s).toBe(expected.total_s);
      expect(summary.events).toBe(expected.events);
      expect(summary.switches).toBe(expected.switches);
      expect(summary.short_block_pct).toBe(expected.short_block_pct);
      expect(summary.switches_per_active_hour).toBeCloseTo(expected.switches_per_active_hour, 2);

      expect(summary.by_category.map(c => c.category)).toEqual(
        expected.by_category.map(c => c.category)
      );
      for (let i = 0; i < expected.by_category.length; i++) {
        expect(summary.by_category[i].seconds).toBe(expected.by_category[i].seconds);
        expect(summary.by_category[i].pct).toBeCloseTo(expected.by_category[i].pct, 1);
      }
    });
  }
});

describe('summarizeDay readings', () => {
  const day = days['1'].events;

  test('active window is the observed span, padded to whole hours', () => {
    const summary = summarizeDay(day);
    const start = Math.min(...day.map(e => e.start_s));
    const end = Math.max(...day.map(e => e.start_s + e.duration_s));

    expect(summary.window.start_s).toBe(start);
    expect(summary.window.end_s).toBe(end);
    expect(summary.window.first_h).toBe(Math.max(0, Math.floor(start / 3600) - 1));
    expect(summary.window.last_h).toBe(Math.min(24, Math.floor(end / 3600) + 2));
  });

  test('fragmentation uses the observed window, not the sum of durations', () => {
    const summary = summarizeDay(day);
    const spanHours = (summary.window.end_s - summary.window.start_s) / 3600;

    expect(summary.switches_per_active_hour).toBeCloseTo(summary.switches / spanHours, 2);
    // A real day has a handful of switches per active hour; near zero is the
    // sum-of-ends bug.
    expect(summary.switches_per_active_hour).toBeGreaterThan(1);
    expect(summary.switches_per_active_hour).toBeLessThan(20);
  });

  test('segments are non-overlapping same-category runs', () => {
    const summary = summarizeDay(day);

    expect(summary.segments.length).toBeGreaterThan(0);
    let prevEnd = -1;
    for (const segment of summary.segments) {
      expect(segment.start_s).toBeGreaterThanOrEqual(prevEnd);
      expect(segment.duration_s).toBeGreaterThan(0);
      prevEnd = segment.start_s + segment.duration_s;
    }
    // Consecutive same-category segments are only allowed across an inactive
    // gap; touching or overlapping records must merge.
    for (let i = 1; i < summary.segments.length; i++) {
      const prev = summary.segments[i - 1];
      const curr = summary.segments[i];
      if (curr.category === prev.category) {
        expect(curr.start_s).toBeGreaterThan(prev.start_s + prev.duration_s);
      }
    }
  });

  test('an inactive gap is not painted as activity', () => {
    const summary = summarizeDay([
      { start_s: 0, duration_s: 600, app: 'zoom', category: 'Meetings' },
      { start_s: 1440, duration_s: 600, app: 'zoom', category: 'Meetings' },
    ]);

    expect(summary.segments).toHaveLength(2);
    expect(summary.segments[0].duration_s).toBe(600);
    expect(summary.segments[1].duration_s).toBe(600);
  });

  test('touching same-category records merge into one segment', () => {
    const summary = summarizeDay([
      { start_s: 0, duration_s: 600, app: 'code', category: 'Work' },
      { start_s: 600, duration_s: 300, app: 'code', category: 'Work' },
    ]);

    expect(summary.segments).toHaveLength(1);
    expect(summary.segments[0].duration_s).toBe(900);
  });

  test('a sub-hour day divides by its real fraction of an hour', () => {
    const summary = summarizeDay([
      { start_s: 0, duration_s: 900, app: 'a', category: 'Work' },
      { start_s: 900, duration_s: 900, app: 'b', category: 'Work' },
    ]);

    // 1800 s active = 0.5 h, two switches -> 4 switches/active hour.
    expect(summary.switches_per_active_hour).toBe(4);
  });

  test('empty day is a zeroed summary, not NaN', () => {
    const summary = summarizeDay([]);

    expect(summary.total_s).toBe(0);
    expect(summary.switches).toBe(0);
    expect(summary.switches_per_active_hour).toBe(0);
    expect(summary.short_block_pct).toBe(0);
    expect(summary.by_category).toEqual([]);
    expect(summary.segments).toEqual([]);
  });

  test('short blocks are strictly under five minutes', () => {
    const summary = summarizeDay([
      { start_s: 0, duration_s: 299, app: 'a', category: 'Work' },
      { start_s: 299, duration_s: 300, app: 'a', category: 'Work' },
    ]);

    expect(summary.short_block_pct).toBe(49);
  });
});

describe('daySummaryEventsFromQuery', () => {
  test('maps timestamp, duration, app and top-level category', () => {
    const mapped = daySummaryEventsFromQuery([
      {
        timestamp: new Date(2026, 11, 1, 8, 50, 0).toISOString(),
        duration: 600,
        data: { app: 'Firefox', $category: ['Work', 'Programming'] },
      },
    ]);

    expect(mapped).toEqual([
      { start_s: 8 * 3600 + 50 * 60, duration_s: 600, app: 'Firefox', category: 'Work' },
    ]);
  });

  test('a shared day start keeps post-midnight events after the evening', () => {
    // The activity view's default day starts at 04:00, so 23:00 and 01:00 the
    // next morning belong to the same day. Midnight-relative mapping would put
    // 01:00 before 23:00 and stretch a two-hour span into twenty-two.
    const dayStart = new Date(2026, 11, 1, 4, 0, 0);
    const mapped = daySummaryEventsFromQuery(
      [
        {
          timestamp: new Date(2026, 11, 1, 23, 0, 0).toISOString(),
          duration: 1800,
          data: { app: 'a', $category: ['Work'] },
        },
        {
          timestamp: new Date(2026, 11, 2, 1, 0, 0).toISOString(),
          duration: 1800,
          data: { app: 'b', $category: ['Work'] },
        },
      ],
      dayStart
    );

    expect(mapped[0].start_s).toBe(19 * 3600);
    expect(mapped[1].start_s).toBe(21 * 3600);
    expect(mapped[1].start_s - mapped[0].start_s).toBe(2 * 3600);
  });

  test('uncategorized events get a stable label instead of undefined', () => {
    const mapped = daySummaryEventsFromQuery([{ timestamp: '2026-12-01T10:00:00', duration: 30 }]);

    expect(mapped[0].category).toBe(UNCATEGORIZED);
    expect(mapped[0].app).toBe('');
  });
});

describe('stopwatch records', () => {
  test('count as time but not as an app switch', () => {
    const at = (start_s: number, app: string) => ({
      start_s,
      duration_s: 600,
      app,
      category: 'Work',
    });
    const s = summarizeDay([at(0, 'Firefox'), at(600, ''), at(1200, 'Firefox')]);

    expect(s.switches).toBe(1);
    expect(s.total_s).toBe(1800);
  });
});

describe('daySeconds', () => {
  test('maps local wall-clock time to seconds since midnight', () => {
    expect(daySeconds(new Date(2026, 11, 1, 0, 0, 0))).toBe(0);
    expect(daySeconds(new Date(2026, 11, 1, 8, 50, 0))).toBe(8 * 3600 + 50 * 60);
    expect(daySeconds(new Date(2026, 11, 1, 23, 59, 59))).toBe(86399);
  });
});
