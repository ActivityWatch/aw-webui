import { execFileSync } from 'child_process';
import path from 'path';
import moment from 'moment';
import { get_day_start_with_offset, get_day_end_with_offset, get_day_period } from '~/util/time';
import { dateToTimeperiod } from '~/util/timeperiod';
import TopBucketData from '~/visualizations/TopBucketData.vue';

// Work Report, Billing and Top Bucket Data end a day outside the Activity view's
// timeperiod helpers. Replay them in zones whose start of day falls in a DST gap.
if (!process.env.AW_UI_DST_ZONE) {
  test.each(['Europe/Stockholm', 'Australia/Lord_Howe'])(
    'day ends replay under TZ=%s',
    zone => {
      execFileSync(
        process.execPath,
        [
          require.resolve('jest/bin/jest'),
          '--selectProjects',
          'jsdom',
          '--runInBand',
          '--coverage=false',
          '--runTestsByPath',
          __filename,
        ],
        {
          cwd: path.resolve(__dirname, '../..'),
          env: { ...process.env, TZ: zone, AW_UI_DST_ZONE: zone },
          stdio: 'pipe',
          timeout: 90000,
        }
      );
    },
    95000
  );
}

const describeZone = process.env.AW_UI_DST_ZONE ? describe : describe.skip;
describeZone('a DST-gap day ends at the next day start', () => {
  const stockholm = process.env.AW_UI_DST_ZONE === 'Europe/Stockholm';
  // 02:00 does not exist on these dates: Stockholm jumps to 03:00, Lord Howe to 02:30.
  const date = stockholm ? '2026-03-29' : '2026-10-04';
  const nextDate = stockholm ? '2026-03-30' : '2026-10-05';
  const offset = '02:00';
  const nextStart = get_day_start_with_offset(nextDate, offset);

  test('get_day_end_with_offset (Work Report, Billing)', () => {
    // Callers pass Moments: the report day itself, or "now" on that day.
    for (const input of [date, moment(date), moment(`${date}T12:34:56`)]) {
      expect(get_day_end_with_offset(input, offset)).toBe(nextStart);
    }
    expect(get_day_period(moment(date), offset).split('/')[1]).toBe(nextStart);
  });

  test('the day before the gap still ends at the gapped start', () => {
    const before = moment(date).subtract(1, 'days');
    expect(get_day_end_with_offset(before, offset)).toBe(get_day_start_with_offset(date, offset));
  });

  test('TopBucketData time range', () => {
    const tp = dateToTimeperiod(date, offset);
    const range = (TopBucketData as any).computed.timeRange.call({
      activityStore: { query_options: { timeperiod: tp } },
    });
    expect(moment(range.end).format()).toBe(nextStart);
  });
});
