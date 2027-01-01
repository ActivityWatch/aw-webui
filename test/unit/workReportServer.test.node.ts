import { serializeCategories } from '~/queries';
import { buildBillingQuery, buildWorkReportQuery, finalizeReportResult } from '~/util/workReport';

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
        at(340, 10, { label: 'Focus', running: false }), // a second timer inside that workshop
        at(400, 20, { label: 'Focus', running: false }), // ACME in the other bucket
      ],
    ],
    timers_2: ['general.stopwatch', [at(400, 20, { label: 'ACME call', running: false })]],
    timers_empty: ['general.stopwatch', [at(-24 * 60, 10, { label: 'Yesterday', running: false })]],
    w_filter_1: [
      'currentwindow',
      [at(0, 30, { app: 'Code', title: '' }), at(30, 30, { app: 'Dentist', title: '' })],
    ],
    w_filter_2: [
      'currentwindow',
      [at(0, 30, { app: 'Dentist', title: '' }), at(30, 30, { app: 'Code', title: '' })],
    ],
    a_filter: ['afkstatus', [at(0, 60, active)]],
    timers_filter: ['general.stopwatch', [at(0, 90, { label: 'Focus', running: false })]],
  };
  const suffix = `_report-test-${process.pid}`;
  const id = (name: string) => name + suffix;
  const classes = [
    [['Work'], { type: 'regex', regex: 'Code' }],
    [['Work', 'ACME'], { type: 'regex', regex: 'ACME' }],
    [['Private'], { type: 'regex', regex: 'Dentist' }],
  ] as any;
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
  const reportOf = async (query: string, categories: string[][] | null) =>
    finalizeReportResult(await ask(query), categories);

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
    const report = await reportOf(
      buildWorkReportQuery(
        hosts,
        serializeCategories(classes),
        [['Work'], ['Work', 'ACME']],
        stopwatches
      ),
      [['Work'], ['Work', 'ACME']]
    );
    expect(minutes(report.events)).toEqual({ Work: 80, 'Work > ACME': 125 });
    expect(report.duration).toBe(205 * 60);
  });

  describe.each([
    {
      hostCount: 1,
      cases: [
        { selected: [['Work'], ['Uncategorized']], expected: { Work: 30, Uncategorized: 30 } },
        { selected: [['Work']], expected: { Work: 30 } },
        { selected: [['Uncategorized']], expected: { Uncategorized: 30 } },
        { selected: [['Private']], expected: { Private: 30 } },
      ],
    },
    {
      hostCount: 2,
      cases: [
        // Each host is filtered before the union, so both contribute their Work.
        // The Focus timer still cannot fill time the other host recorded.
        { selected: [['Work'], ['Uncategorized']], expected: { Work: 60, Uncategorized: 30 } },
        { selected: [['Work']], expected: { Work: 60 } },
        { selected: [['Uncategorized']], expected: { Uncategorized: 30 } },
        { selected: [['Private']], expected: { Private: 60 } },
      ],
    },
  ])('category selection with $hostCount host(s)', ({ hostCount, cases }) => {
    const filterHosts = [1, 2].slice(0, hostCount).map(n => ({
      host: `${n}`,
      window: id(`w_filter_${n}`),
      afk: id('a_filter'),
    }));

    test.each(cases)(
      'unmatched timers do not fill excluded categories: $selected',
      async ({ selected, expected }) => {
        // Work 0-30, Private 30-60, Focus 0-90: only 60-90 is a real gap.
        const report = await reportOf(
          buildWorkReportQuery(filterHosts, serializeCategories(classes), selected, [
            id('timers_filter'),
          ]),
          selected
        );
        expect(minutes(report.events)).toEqual(expected);
        expect(report.duration).toBe(Object.values(expected).reduce((sum, n) => sum + n, 0) * 60);
      }
    );

    test('without stopwatches, per-host category selection stays unchanged', async () => {
      const report = await reportOf(
        buildWorkReportQuery(filterHosts, serializeCategories(classes), [
          ['Work'],
          ['Uncategorized'],
        ]),
        null
      );
      expect(minutes(report.events)).toEqual({ Work: 30 * hostCount });
      expect(report.duration).toBe(30 * hostCount * 60);
    });

    test('Billing keeps excluded window time and only adds the real gap', async () => {
      const billing = await reportOf(
        buildBillingQuery(filterHosts, serializeCategories(classes), [id('timers_filter')]),
        null
      );
      expect(minutes(billing.events)).toEqual({ Work: 30, Private: 30, Uncategorized: 30 });
      expect(billing.duration).toBe(90 * 60);
    });
  });

  test('an empty stopwatch bucket does not change which host time is selected', async () => {
    const filterHosts = [1, 2].map(n => ({
      host: `${n}`,
      window: id(`w_filter_${n}`),
      afk: id('a_filter'),
    }));
    const report = await reportOf(
      buildWorkReportQuery(
        filterHosts,
        serializeCategories(classes),
        [['Work']],
        [id('timers_empty')]
      ),
      [['Work']]
    );
    expect(minutes(report.events)).toEqual({ Work: 60 });
    expect(report.duration).toBe(60 * 60);

    const billing = await reportOf(
      buildBillingQuery(filterHosts, serializeCategories(classes), [id('timers_empty')]),
      null
    );
    expect(minutes(billing.events)).toEqual({ Work: 30, Private: 30 });
    expect(billing.duration).toBe(60 * 60);
  });

  test('Billing: a timer counts when its category has a backslash in the name', async () => {
    const rules = [[['Clients\\ACME'], { type: 'regex', regex: 'ACME' }]] as any;
    const billing = await reportOf(
      buildBillingQuery(hosts, serializeCategories(rules), [id('timers_2')]),
      null
    );
    expect(billing.duration).toBe((60 + 30 + 20) * 60);
  });

  test('Billing: every timer shows up once, under its category', async () => {
    const billing = await reportOf(
      buildBillingQuery(hosts, serializeCategories(classes), stopwatches),
      null
    );
    expect(minutes(billing.events)).toEqual({
      Work: 80,
      'Work > ACME': 125,
      Private: 10,
      Uncategorized: 15,
    });
    expect(billing.duration).toBe(230 * 60);
  });
});
