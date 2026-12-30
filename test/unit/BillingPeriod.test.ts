import moment from 'moment';
import BillingView from '~/views/BillingView.vue';

const Billing: any = BillingView;

function billing(dateRange: string, startOfDay: string) {
  const vm: any = {
    ...Billing.methods,
    settingsStore: { startOfDay },
    dateRange,
    queriedDays: null,
    categoryRows: [],
    totalAmount: 0,
    totalDuration: 0,
    downloadFile: jest.fn(),
  };
  return vm;
}

describe('billed period names its last day, not the day after', () => {
  afterEach(() => jest.useRealTimers());

  test.each([
    // 31 December, in the afternoon
    [
      '2026-12-31T15:00:00',
      'thisMonth',
      '04:00',
      'Dec 1 – Dec 31, 2026',
      '2026-12-01',
      '2026-12-31',
    ],
    [
      '2026-12-31T15:00:00',
      'thisMonth',
      '00:00',
      'Dec 1 – Dec 31, 2026',
      '2026-12-01',
      '2026-12-31',
    ],
    ['2026-12-31T15:00:00', 'last7d', '04:00', 'Dec 25 – Dec 31, 2026', '2026-12-25', '2026-12-31'],
    // Before the day starts at 04:00 it is still the 31st
    [
      '2027-01-01T02:00:00',
      'thisMonth',
      '04:00',
      'Dec 1 – Dec 31, 2026',
      '2026-12-01',
      '2026-12-31',
    ],
    // The first day of a month is a period of one day
    [
      '2026-12-01T15:00:00',
      'thisMonth',
      '04:00',
      'Dec 1 – Dec 1, 2026',
      '2026-12-01',
      '2026-12-01',
    ],
  ])('%s, %s, day starts at %s', (now, range, startOfDay, label, first, last) => {
    jest.useFakeTimers().setSystemTime(moment(now).toDate());
    const vm = billing(range, startOfDay);
    expect(Billing.computed.periodLabel.call(vm)).toBe(label);

    vm.exportCSV();
    const [csv, filename] = vm.downloadFile.mock.calls[0];
    expect(csv).toContain(`# Period: ${first} to ${last}\n`);
    expect(filename).toBe(`billable-hours-${first.slice(0, 7)}.csv`);
  });

  test('the period of the last calculation is shown, not the one now selected', () => {
    const vm = billing('last7d', '04:00');
    vm.queriedDays = ['2026-11-01', '2026-11-30'];
    expect(Billing.computed.periodLabel.call(vm)).toBe('Nov 1 – Nov 30, 2026');
  });

  // In America/Nuuk 23:30 on 28 March 2026 does not exist and becomes 00:30 on the
  // 29th. Run with TZ=America/Nuuk to see it; elsewhere this is an ordinary day.
  test('a clock change that moves the end past midnight adds no day', () => {
    jest.useFakeTimers().setSystemTime(moment('2026-03-28T12:00:00').toDate());
    const vm = billing('thisMonth', '23:30');
    expect(Billing.computed.periodLabel.call(vm)).toBe('Mar 1 – Mar 27, 2026');
    vm.exportCSV();
    expect(vm.downloadFile.mock.calls[0][0]).toContain('# Period: 2026-03-01 to 2026-03-27\n');
  });
});
