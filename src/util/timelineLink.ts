import moment from 'moment';
import { IEvent } from './interfaces';

/** Route to the Timeline around an event: five minutes to each side, so that a short one is visible. */
export function timelineLink({ timestamp, duration }: Pick<IEvent, 'timestamp' | 'duration'>) {
  const start = moment(timestamp).subtract(5, 'minutes');
  const end = moment(timestamp)
    .add(duration || 0, 'seconds')
    .add(5, 'minutes');
  return { path: '/timeline', query: { start: start.toISOString(), end: end.toISOString() } };
}
