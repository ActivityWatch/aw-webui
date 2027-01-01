import { serializeCategories } from '~/queries';
import { buildBillingQuery, buildWorkReportQuery } from '~/util/workReport';

// CI runs this against the supported servers; local unit runs need no server.
const server = process.env.AW_QUERY_TEST_SERVER_URL;
const describeWithServer = server ? describe : describe.skip;

async function request(path: string, method: string, body?: any) {
  const response = await fetch(`${server}/api/0${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

describeWithServer('reports count stopwatch timers', () => {
  const at = (minute: number, minutes: number, data: any) => ({
    timestamp: new Date(Date.UTC(2026, 0, 5, 9, minute)).toISOString(),
    duration: minutes * 60,
    data,
  });
  const active = { status: 'not-afk' };
  const data: Record<string, [string, any[]]> = {
    w_1: ['currentwindow', [at(0, 60, { app: 'Code', title: '' })]],
    a_1: ['afkstatus', [at(0, 60, active)]],
    w_2: ['currentwindow', [at(240, 30, { app: 'Code', title: '' })]],
    a_2: ['afkstatus', [at(240, 30, active)]],
    timers: [
      'general.stopwatch',
      [
        at(10, 10, { label: 'Focus', running: false }), // no category, at the keyboard
        at(30, 10, { label: 'Dentist', running: false }), // another category, at the keyboard
        at(120, 45, { label: 'ACME meeting', running: false }), // nobody at the computer
        at(180, 15, { label: 'Walk', running: false }), // no category, nobody there
        at(240, 10, { label: 'Focus', running: false }), // no category, second computer
        at(300, 60, { label: 'ACME workshop', running: false }),
        at(320, 10, { label: 'Focus', running: false }), // started during the workshop
        at(400, 20, { label: 'Focus', running: false }), // ACME in the other bucket
      ],
    ],
    timers_2: ['general.stopwatch', [at(400, 20, { label: 'ACME call', running: false })]],
  };
  const suffix = `_report-test-${process.pid}`;
  const id = (name: string) => name + suffix;
  const classes = [
    [['Work'], { type: 'regex', regex: 'Code' }],
    [['Work', 'ACME'], { type: 'regex', regex: 'ACME' }],
    [['Private'], { type: 'regex', regex: 'Dentist' }],
  ] as any;
  const names = classes.map((c: any) => c[0]);
  const stopwatches = [id('timers'), id('timers_2')];
  const hosts = [1, 2].map(n => ({ host: `${n}`, window: id(`w_${n}`), afk: id(`a_${n}`) }));
  const ask = async (query: string) =>
    (
      await request('/query/', 'POST', {
        timeperiods: ['2026-01-05T00:00:00Z/2026-01-06T00:00:00Z'],
        query: [query],
      })
    )[0];
  const minutes = (events: any[]) => {
    const sums: Record<string, number> = {};
    for (const e of events) {
      const name = e.data.$category.join(' > ');
      sums[name] = Math.round((sums[name] || 0) * 60 + e.duration) / 60;
    }
    return sums;
  };

  beforeAll(async () => {
    for (const [name, [type, events]] of Object.entries(data)) {
      await request(`/buckets/${id(name)}`, 'POST', { client: 'test', type, hostname: 'test' });
      await request(`/buckets/${id(name)}/events`, 'POST', events);
    }
  });
  afterAll(async () => {
    for (const name of Object.keys(data)) await request(`/buckets/${id(name)}?force=1`, 'DELETE');
  });

  test('Work report: the meeting counts, the dentist does not, "Focus" takes nothing away', async () => {
    const report = await ask(
      buildWorkReportQuery(
        hosts,
        serializeCategories(classes),
        [['Work'], ['Work', 'ACME']],
        stopwatches,
        names
      )
    );
    expect(minutes(report.events)).toEqual({ Work: 80, 'Work > ACME': 125 });
    expect(report.duration).toBe(205 * 60);
  });

  test('Billing: every timer shows up once, under its category', async () => {
    const billing = await ask(
      buildBillingQuery(hosts, serializeCategories(classes), stopwatches, names)
    );
    const { Uncategorized: uncategorized, ...categorized } = minutes(billing.events);
    expect(categorized).toEqual({ Work: 80, 'Work > ACME': 125, Private: 10 });
    // union_no_overlap of older servers (up to v0.13.2) keeps the "Focus" inside the
    // workshop. They are the ones whose flood() takes no second argument.
    const old = await ask('e = query_bucket("' + id('timers') + '"); RETURN = flood(e, 0);').then(
      () => false,
      () => true
    );
    expect(uncategorized).toBe(old ? 25 : 15);
  });
});
