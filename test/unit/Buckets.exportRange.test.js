import { createLocalVue, shallowMount } from '@vue/test-utils';
import { createPinia, PiniaVuePlugin, setActivePinia } from 'pinia';
import VueRouter from 'vue-router';
import Buckets from '~/views/Buckets.vue';
import asyncErrorCapturedMixin from '~/mixins/asyncErrorCaptured';
import { exportRangeQuery } from '~/util/export';

const mockDownloadBlob = jest.fn();
jest.mock('~/util/export', () => ({
  ...jest.requireActual('~/util/export'),
  downloadBlob: (...args) => mockDownloadBlob(...args),
  androidExportFromUrl: () => false,
}));
jest.mock('~/util/awclient', () => ({
  ...jest.requireActual('~/util/awclient'),
  getClient: () => ({ getBuckets: jest.fn().mockResolvedValue({}) }),
}));

const localVue = createLocalVue();
localVue.use(PiniaVuePlugin);
localVue.mixin(asyncErrorCapturedMixin);
const flushPromises = () => new Promise(resolve => setTimeout(resolve, 0));
const stubs = Object.fromEntries(
  [
    'b-card',
    'b-badge',
    'b-dropdown',
    'b-dropdown-item-button',
    'b-dropdown-item',
    'b-dropdown-divider',
    'b-modal',
    'b-button',
    'b-alert',
    'b-card-group',
    'b-form-file',
    'b-spinner',
    'icon',
    'router-link',
    'aw-devonly',
    'aw-bucket-merge',
    'aw-bucket-validate',
    'aw-export-dialog',
  ].map(name => [name, true])
);
const BUCKET = 'aw-watcher-window_host';
const range = exportRangeQuery({ from: '2026-10-26', to: '2026-10-30' });
const suffix = '_2026-10-26_2026-10-30';
const chosen = { from: '2026-10-26', to: '2026-10-30' };

describe('Raw Data exports, through one dialog', () => {
  let wrapper, get, clicked;

  beforeEach(async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    get = jest.fn().mockResolvedValue({ data: new Blob(['{}']) });
    mockDownloadBlob.mockReset();
    clicked = [];
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      clicked.push({ href: this.href, download: this.download });
    });
    wrapper = shallowMount(Buckets, {
      localVue,
      pinia,
      stubs,
      mocks: {
        $t: (key, values) => (values?.error ? `${key}: ${values.error}` : key),
        $aw: { req: { get, defaults: { baseURL: 'http://127.0.0.1:5600/api' } } },
      },
    });
    await flushPromises();
    await wrapper.vm.bucketsStore.$patch({
      buckets: [{ id: BUCKET, hostname: 'host', type: 'currentwindow', data: {} }],
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    wrapper.destroy();
  });

  const dialog = () => wrapper.find('aw-export-dialog-stub');
  const paths = () => get.mock.calls.map(([path]) => path);
  const files = () => mockDownloadBlob.mock.calls.map(([name]) => name);

  test('a bucket menu has one export entry, which opens the dialog for that bucket', async () => {
    const entries = wrapper
      .findAll('b-dropdown-item-stub')
      .filter(e => e.text().includes('buckets.exportBucket'));
    expect(entries.length).toBe(1);
    expect(wrapper.html()).not.toContain('buckets.exportBucketJson');
    expect(wrapper.html()).not.toContain('buckets.exportEventsCsv');
    entries.at(0).vm.$emit('click');
    await wrapper.vm.$nextTick();
    expect(dialog().props('visible')).toBe(true);
    expect(dialog().props('bucketId')).toBe(BUCKET);
  });

  test('"Export all buckets…" opens the same dialog, for all buckets', async () => {
    const button = wrapper
      .findAll('b-button-stub')
      .filter(b => b.attributes('title') === 'buckets.exportAll');
    button.at(0).vm.$emit('click');
    await wrapper.vm.$nextTick();
    expect(dialog().props('visible')).toBe(true);
    expect(dialog().props('bucketId')).toBeNull(); // all buckets
  });

  test('no range: the whole history, as before', async () => {
    wrapper.vm.open_export(BUCKET);
    await wrapper.vm.run_export({ format: 'json', from: '', to: '' });
    wrapper.vm.open_export(null);
    await wrapper.vm.run_export({ format: 'json', from: '', to: '' });
    expect(paths()).toEqual([`/0/buckets/${BUCKET}/export`, '/0/export']);
    expect(files()).toEqual([`aw-bucket-export-${BUCKET}.json`, 'aw-buckets-export.json']);
  });

  test('a bucket as JSON, a bucket as CSV, all buckets: each with the chosen range', async () => {
    wrapper.vm.open_export(BUCKET);
    await wrapper.vm.run_export({ format: 'json', ...chosen });
    wrapper.vm.open_export(BUCKET);
    await wrapper.vm.run_export({ format: 'csv', ...chosen });
    wrapper.vm.open_export(null);
    await wrapper.vm.run_export({ format: 'json', ...chosen });
    expect(paths()).toEqual([`/0/buckets/${BUCKET}/export${range}`, `/0/export${range}`]);
    expect(files()).toEqual([
      `aw-bucket-export-${BUCKET}${suffix}.json`,
      `aw-buckets-export${suffix}.json`,
    ]);
    // Without an API key, the CSV is a plain browser download of the ranged URL.
    expect(clicked).toEqual([
      {
        href: `http://127.0.0.1:5600/api/0/buckets/${BUCKET}/export/csv${range}`,
        download: `aw-events-export-${BUCKET}${suffix}.csv`,
      },
    ]);
  });

  test('exporting closes the dialog, which offers the same range next time', async () => {
    wrapper.vm.open_export(BUCKET);
    await wrapper.vm.run_export({ format: 'json', ...chosen });
    expect(wrapper.vm.export_dialog_open).toBe(false);
    wrapper.vm.open_export('another');
    await wrapper.vm.$nextTick();
    expect(dialog().props('initialFrom')).toBe(chosen.from);
    expect(dialog().props('initialTo')).toBe(chosen.to);
  });

  test('all buckets are offered without the last range: a backup has everything', async () => {
    wrapper.vm.open_export(BUCKET);
    await wrapper.vm.run_export({ format: 'csv', ...chosen, fromTime: '09:00', toTime: '17:30' });
    wrapper.vm.open_export(null);
    await wrapper.vm.$nextTick();
    for (const field of ['initialFrom', 'initialTo', 'initialFromTime', 'initialToTime'])
      expect(dialog().props(field)).toBe('');
  });

  test('a CSV with times: the exact range, in the URL and the file name', async () => {
    const timed = { from: '2026-10-26', to: '2026-10-26', fromTime: '09:00', toTime: '17:30' };
    wrapper.vm.open_export(BUCKET);
    await wrapper.vm.run_export({ format: 'csv', ...timed });
    expect(clicked).toEqual([
      {
        href: `http://127.0.0.1:5600/api/0/buckets/${BUCKET}/export/csv${exportRangeQuery(timed)}`,
        download: `aw-events-export-${BUCKET}_2026-10-26T0900_2026-10-26T1730.csv`,
      },
    ]);
    // Independent of exportRangeQuery: local wall times, whatever the test's TZ.
    expect(Object.fromEntries(new URL(clicked[0].href).searchParams)).toEqual({
      start: new Date(2026, 9, 26, 9, 0).toISOString(),
      end: new Date(2026, 9, 26, 17, 30).toISOString(),
    });
    wrapper.vm.open_export(BUCKET);
    await wrapper.vm.$nextTick();
    expect(dialog().props('initialFromTime')).toBe('09:00');
    expect(dialog().props('initialToTime')).toBe('17:30');
  });

  // The Research Edition refuses an export with a message for the participant.
  test('a refused export shows the reason the server gives', async () => {
    const message = 'Export refused. Send this message to the study team.';
    const refused = Object.assign(new Error('Request failed with status code 409'), {
      response: { data: { text: async () => JSON.stringify({ message }) } },
    });
    get.mockRejectedValue(refused);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    wrapper.vm.open_export(null);
    await wrapper.vm.run_export({ format: 'json', from: '', to: '' });
    expect(wrapper.vm.export_error).toBe(`buckets.exportFailed: ${message}`);
    expect(wrapper.vm.exporting).toBe(false);
    expect(files()).toEqual([]);
  });

  test.each([
    ['no answer', undefined],
    ['an answer that is not JSON', { data: { text: async () => '<html>' } }],
  ])('a failed export with %s shows the error itself', async (_, response) => {
    get.mockRejectedValue(Object.assign(new Error('Network Error'), { response }));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    wrapper.vm.open_export(null);
    await wrapper.vm.run_export({ format: 'json', from: '', to: '' });
    expect(wrapper.vm.export_error).toBe('buckets.exportFailed: Network Error');
  });

  // A bucket's name ends in the computer's name, which may be anything.
  test.each(['Mac #2', 'What? Mac', '50%25', 'a/b'])(
    'on a computer called "%s", a bucket opens and exports as JSON',
    async computer => {
      const id = `aw-watcher-window_${computer}`;
      await wrapper.vm.bucketsStore.$patch({
        buckets: [{ id, hostname: computer, type: 'currentwindow', data: {} }],
      });
      const link = wrapper.find('router-link-stub.bucket-link').attributes('to');
      const router = new VueRouter({ routes: [{ path: '/buckets/:id' }] });
      expect(router.resolve(link).route.params.id).toBe(id);

      wrapper.vm.open_export(id);
      await wrapper.vm.run_export({ format: 'json', from: '', to: '' });
      const { pathname } = new URL(`http://127.0.0.1:5600/api${paths()[0]}`);
      expect(pathname.split('/').map(decodeURIComponent)).toEqual([
        '',
        'api',
        '0',
        'buckets',
        id,
        'export',
      ]);
    }
  );
});
