import moment from 'moment';
import { get_day_period } from '~/util/time';

export const SLOT_MINUTES = 15;
export const SLOTS_PER_DAY = (24 * 60) / SLOT_MINUTES;
const SLOT_MS = SLOT_MINUTES * 60 * 1000;

export type Interval = [number, number]; // start and end in ms since the epoch

interface TimedEvent {
  timestamp: string | Date;
  duration: number;
  data: Record<string, any>;
}

export interface Slot {
  seconds: number;
  // Longest first
  apps: { name: string; seconds: number }[];
}

/** Sorted intervals without overlaps, so time is never counted twice. */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  const merged: Interval[] = [];
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else if (end > start) merged.push([start, end]);
  }
  return merged;
}

export function totalSeconds(merged: Interval[]): number {
  return merged.reduce((sum, [start, end]) => sum + (end - start), 0) / 1000;
}

/**
 * Splits intervals at the slot borders and calls `add` with the slot number and seconds
 * of each piece. Slot 0 starts at the start of the day.
 *
 * The slot follows the wall clock, so 14:00 stays in the same column when the clocks
 * change. The hour that happens twice then holds up to double the time.
 */
function forEachSlot(
  intervals: Interval[],
  dayStart: moment.Moment,
  add: (slot: number, seconds: number) => void
) {
  const dayStartMs = dayStart.valueOf();
  const startMinute = dayStart.hours() * 60 + dayStart.minutes();
  for (const [start, end] of intervals) {
    let from = start;
    while (from < end) {
      // Every UTC offset in use is a multiple of 15 minutes, so the borders are evenly
      // spaced from the start of the day even across a clock change.
      const border = dayStartMs + (Math.floor((from - dayStartMs) / SLOT_MS) + 1) * SLOT_MS;
      const to = Math.min(end, border);
      const wall = moment(border - SLOT_MS);
      const minute = wall.hours() * 60 + wall.minutes() - startMinute;
      add((((minute + 24 * 60) % (24 * 60)) / SLOT_MINUTES) | 0, (to - from) / 1000);
      from = to;
    }
  }
}

export interface DayActivity {
  intervals: Interval[];
  // Only the time in each app, by slot
  apps: Map<string, number>[];
}

/** Reduces one day's events to what the heatmap needs. Events outside the day are clipped. */
export function dayActivity(events: TimedEvent[], day: string, startOfDay: string): DayActivity {
  const [dayStart, dayEnd] = get_day_period(day, startOfDay)
    .split('/')
    .map(t => moment(t));
  const apps: Map<string, number>[] = Array.from({ length: SLOTS_PER_DAY }, () => new Map());
  const intervals: Interval[] = [];
  for (const event of events) {
    const eventStart = moment(event.timestamp).valueOf();
    const start = Math.max(eventStart, dayStart.valueOf());
    const end = Math.min(eventStart + event.duration * 1000, dayEnd.valueOf());
    if (end <= start) continue;
    intervals.push([start, end]);
    const app = event.data.app;
    if (!app) continue;
    forEachSlot([[start, end]], dayStart, (slot, seconds) => {
      apps[slot].set(app, (apps[slot].get(app) || 0) + seconds);
    });
  }
  return { intervals: mergeIntervals(intervals), apps };
}

/** The slots of one day. With several devices, time when two were in use counts once. */
export function daySlots(devices: DayActivity[], day: string, startOfDay: string): Slot[] {
  const dayStart = moment(get_day_period(day, startOfDay).split('/')[0]);
  const seconds: number[] = new Array(SLOTS_PER_DAY).fill(0);
  forEachSlot(mergeIntervals(devices.flatMap(d => d.intervals)), dayStart, (slot, s) => {
    seconds[slot] += s;
  });
  return seconds.map((s, slot) => {
    const apps = new Map<string, number>();
    for (const device of devices) {
      for (const [name, time] of device.apps[slot]) apps.set(name, (apps.get(name) || 0) + time);
    }
    return {
      seconds: s,
      apps: [...apps]
        .map(([name, time]) => ({ name, seconds: time }))
        .sort((a, b) => b.seconds - a.seconds),
    };
  });
}
