import moment from 'moment';
import { IEvent } from './interfaces';

/**
 * Route to the Timeline around an event: five minutes to each side, so that a short one is visible.
 * The Timeline hides events of one second or less, so a link to one of those asks it to keep them.
 */
export function timelineLink({ timestamp, duration }: Pick<IEvent, 'timestamp' | 'duration'>) {
  const start = moment(timestamp).subtract(5, 'minutes');
  const end = moment(timestamp)
    .add(duration || 0, 'seconds')
    .add(5, 'minutes');
  const query: Record<string, string> = { start: start.toISOString(), end: end.toISOString() };
  if (!(duration > 1)) query.keepShort = '1';
  return { path: '/timeline', query };
}
