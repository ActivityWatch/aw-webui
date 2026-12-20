import { execFileSync } from 'child_process';
import path from 'path';
import { get_activity_day } from '~/util/time';

// Node reads TZ once at startup and CI runs in UTC, so replay this file under a
// DST zone in a child Jest (same pattern as timeperiodDst.test.node.ts).
const ZONE = 'Europe/Berlin';

if (!process.env.AW_ACTIVITY_DAY_ZONE) {
  test(`activity-day regressions replay under TZ=${ZONE}`, () => {
    expect(() =>
      execFileSync(
        process.execPath,
        [
          require.resolve('jest/bin/jest'),
          '--selectProjects',
          'node',
          '--runInBand',
          '--coverage=false',
          '--runTestsByPath',
          __filename,
        ],
        {
          cwd: path.resolve(__dirname, '../..'),
          env: { ...process.env, TZ: ZONE, AW_ACTIVITY_DAY_ZONE: ZONE },
          stdio: 'pipe',
          timeout: 90000,
        }
      )
    ).not.toThrow();
  }, 95000);
}

const describeZone = process.env.AW_ACTIVITY_DAY_ZONE === ZONE ? describe : describe.skip;

describeZone('get_activity_day across DST mornings (ActivityWatch/aw-webui#1458)', () => {
  test.each([
    // 03:30+01:00 on the fall-back morning: before the 04:00 day start.
    ['2026-10-25T02:30:00Z', '2026-10-24'],
    // 04:30+02:00 on the spring-forward morning: after the 04:00 day start.
    ['2026-03-29T02:30:00Z', '2026-03-29'],
    // Ordinary mornings either side of the boundary.
    ['2026-06-10T01:59:00Z', '2026-06-09'],
    ['2026-06-10T02:00:00Z', '2026-06-10'],
  ])('%s belongs to %s with startOfDay 04:00', (iso, day) => {
    expect(get_activity_day(new Date(iso), '04:00')).toBe(day);
    expect(get_activity_day(new Date(iso).getTime(), '04:00')).toBe(day);
  });

  test('midnight start of day keeps the calendar date', () => {
    expect(get_activity_day(new Date('2026-10-24T22:30:00Z'), '00:00')).toBe('2026-10-25');
  });
});
