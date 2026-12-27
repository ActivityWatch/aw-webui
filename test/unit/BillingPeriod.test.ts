import moment from 'moment';
import BillingView from '~/views/BillingView.vue';

const Billing: any = BillingView;

function billing(dateRange: string, startOfDay: string) {
  const vm: any = {
    ...Billing.methods,
    settingsStore: { startOfDay },
    dateRange,
    queriedPeriod: '',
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
    const at = (day: string) => moment(`${day}T04:00:00`).format();
    vm.queriedPeriod = `${at('2026-11-01')}/${at('2026-12-01')}`;
    expect(Billing.computed.periodLabel.call(vm)).toBe('Nov 1 – Nov 30, 2026');
  });
});
