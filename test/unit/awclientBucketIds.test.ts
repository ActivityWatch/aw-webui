import { createClient } from '~/util/awclient';

// The ID ends in the computer's name. Unescaped, "#" and "?" cut the address short, and
// the request goes to another bucket. With the real aw-client: if an update escapes IDs
// itself, they come out escaped twice and this fails.
describe('requests for a bucket of a computer with special characters in its name', () => {
  const id = 'aw-watcher-window_Mac #2? 50%25';
  const event = { timestamp: new Date('2026-10-26T09:00:00Z'), duration: 1, data: {} };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const calls: [string, (client: any) => Promise<unknown>][] = [
    ['ensureBucket', c => c.ensureBucket(id, 'type', 'host')],
    ['createBucket', c => c.createBucket(id, 'type', 'host')],
    ['deleteBucket', c => c.deleteBucket(id)],
    ['getBucketInfo', c => c.getBucketInfo(id)],
    ['getEvent', c => c.getEvent(id, 1)],
    ['getEvents', c => c.getEvents(id, { limit: 1 })],
    ['countEvents', c => c.countEvents(id)],
    ['insertEvent', c => c.insertEvent(id, event)],
    ['insertEvents', c => c.insertEvents(id, [event])],
    ['replaceEvent', c => c.replaceEvent(id, { ...event, id: 1 })],
    ['replaceEvents', c => c.replaceEvents(id, [{ ...event, id: 1 }])],
    ['deleteEvent', c => c.deleteEvent(id, 1)],
    ['heartbeat', c => c.heartbeat(id, 1, event)],
  ];

  test.each(calls)('%s reaches that bucket', async (_, call) => {
    const client = createClient(true);
    const paths: string[] = [];
    client.req.defaults.adapter = async config => {
      paths.push(new URL(config.url, 'http://127.0.0.1:5600').pathname);
      return { status: 200, statusText: 'OK', data: [], headers: {}, config };
    };
    await call(client);
    expect(paths.map(path => decodeURIComponent(path.split('/')[3]))).toEqual([id]);
  });
});
