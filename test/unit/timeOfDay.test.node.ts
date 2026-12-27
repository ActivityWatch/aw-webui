import moment from 'moment';
import {
  dayActivity,
  daySlots,
  mergeIntervals,
  slotTime,
  SLOTS_PER_DAY,
  totalSeconds,
} from '~/util/timeOfDay';

const DAY = '2026-12-14';
const START = '04:00';

const event = (time: string, minutes: number, app = 'Editor') => ({
  timestamp: moment(time).toISOString(),
  duration: minutes * 60,
  data: { app },
});

// Slot number for a wall-clock time in a day that starts at 04:00
const slotAt = (hour: number, minute = 0) => ((hour + 20) % 24) * 4 + minute / 15;

const filled = (slots: { seconds: number }[]) =>
  Object.fromEntries(slots.map((s, i) => [i, s.seconds]).filter(([, seconds]) => seconds > 0));

describe('time of day', () => {
  test('splits an event at the slot borders', () => {
    const slots = daySlots([dayActivity([event(`${DAY}T10:10`, 25)], DAY, START)], DAY, START);
    expect(slots).toHaveLength(SLOTS_PER_DAY);
    expect(filled(slots)).toEqual({
      [slotAt(10)]: 300,
      [slotAt(10, 15)]: 900,
      [slotAt(10, 30)]: 300,
    });
  });

  test('keeps the hours after midnight in the day they belong to', () => {
    const night = event('2026-12-15T03:30', 60);
    expect(filled(daySlots([dayActivity([night], DAY, START)], DAY, START))).toEqual({
      [slotAt(3, 30)]: 900,
      [slotAt(3, 45)]: 900,
    });
    expect(
      filled(daySlots([dayActivity([night], '2026-12-15', START)], '2026-12-15', START))
    ).toEqual({ 0: 900, 1: 900 });
  });

  test('follows a day that does not start on a quarter hour', () => {
    const slots = daySlots([dayActivity([event(`${DAY}T04:10`, 20)], DAY, '04:10')], DAY, '04:10');
    expect(filled(slots)).toEqual({ 0: 900, 1: 300 });
  });

  test('counts time on two devices at once a single time, also for each app', () => {
    const laptop = dayActivity([event(`${DAY}T10:00`, 10, 'Browser')], DAY, START);
    const desktop = dayActivity(
      [event(`${DAY}T10:05`, 5, 'Browser'), event(`${DAY}T10:10`, 2, 'Editor')],
      DAY,
      START
    );
    const slot = daySlots([laptop, desktop], DAY, START)[slotAt(10)];
    expect(slot.seconds).toBe(12 * 60);
    expect(slot.apps).toEqual([
      { name: 'Browser', seconds: 10 * 60 },
      { name: 'Editor', seconds: 2 * 60 },
    ]);
  });

  test('merges overlapping, touching and nested intervals', () => {
    const merged = mergeIntervals([
      [5000, 6000],
      [0, 4000],
      [1000, 2000],
      [4000, 4500],
      [7000, 7000],
    ]);
    expect(merged).toEqual([
      [0, 4500],
      [5000, 6000],
    ]);
    expect(totalSeconds(merged)).toBe(5.5);
  });

  test('labels follow the clock whatever the date', () => {
    expect(slotTime(0, '04:00')).toBe('04:00');
    expect(slotTime(slotAt(2), '04:00')).toBe('02:00');
    expect(slotTime(SLOTS_PER_DAY, '04:10')).toBe('04:10');
  });

  // Run with TZ=Europe/Stockholm to see a day whose 02:00 does not exist (29 March).
  test.each(['00:00', '02:00', '02:30'])(
    'an event at 14:00 is under 14:00 all year when the day starts at %s',
    start => {
      for (let i = 0; i < 365; i++) {
        const day = moment('2026-01-01').add(i, 'days').format('YYYY-MM-DD');
        const slots = daySlots([dayActivity([event(`${day}T14:00`, 15)], day, start)], day, start);
        const used = Object.keys(filled(slots)).map(slot => slotTime(Number(slot), start));
        expect(used).toEqual(['14:00']);
      }
    }
  );

  test('keeps the time and column of an event on days when the clocks change', () => {
    // Every day of a year, so it covers the changes of whichever zone the tests run in.
    for (let i = 0; i < 365; i++) {
      const day = moment('2026-01-01').add(i, 'days').format('YYYY-MM-DD');
      const slots = daySlots([dayActivity([event(`${day}T14:00`, 30)], day, START)], day, START);
      expect(filled(slots)).toEqual({ [slotAt(14)]: 900, [slotAt(14, 15)]: 900 });
    }
  });
});
