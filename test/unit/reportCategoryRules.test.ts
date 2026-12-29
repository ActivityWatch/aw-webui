import { createPinia, setActivePinia } from 'pinia';
import WorkReportComponent from '~/views/WorkReport.vue';
import BillingViewComponent from '~/views/BillingView.vue';
import { getClient } from '~/util/awclient';

jest.mock('~/util/awclient', () => ({ getClient: jest.fn() }));

// Both servers read `\"` as an escaped quote, so a rule sent as `"C:\\"` never
// closes its string and the whole report fails to load.
test.each([
  ['Work Report', WorkReportComponent as any],
  ['Billing', BillingViewComponent as any],
])('%s closes a category rule ending in a backslash', async (_name, view) => {
  setActivePinia(createPinia());
  const query = jest.fn().mockResolvedValue([{ events: [], duration: 0 }]);
  (getClient as jest.Mock).mockReturnValue({ query });
  const period = '2026-10-29T04:00:00Z/2026-10-30T04:00:00Z';
  const ctx: any = {
    ...view.data(),
    ...view.methods,
    $t: (key: string) => key,
    getTimeperiod: () => period,
    getTimeperiods: () => [period],
    selectedHosts: ['desktop'],
    selectedCategories: ['["Files"]'],
    categoryStore: {
      all_categories: [['Files']],
      classes_for_query: [[['Files'], { type: 'regex', regex: 'C:\\\\' }]],
    },
    bucketsStore: {
      buckets: [
        { id: 'window', hostname: 'desktop', type: 'currentwindow' },
        { id: 'afk', hostname: 'desktop', type: 'afkstatus' },
      ],
    },
  };
  await view.methods.loadData.call(ctx);
  expect(query.mock.calls[0][1][0]).toContain(
    '[[["Files"],{"type":"regex","regex":"C:\\\\(?:)"}]]'
  );
});
