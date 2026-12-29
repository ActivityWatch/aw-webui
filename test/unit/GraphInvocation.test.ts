import { shallowMount } from '@vue/test-utils';
import { nextTick, h } from 'vue';
import { createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from '~/plugins/bootstrap';
import Graph from '~/views/Graph.vue';
import { getClient as getClientImpl } from '~/util/awclient';

jest.mock('~/util/awclient', () => ({ getClient: jest.fn() }));

const getClient = getClientImpl as jest.Mock;

const mockCategoryStore = {
  load: jest.fn().mockResolvedValue(undefined),
  classes_for_query: [] as [string[], unknown][],
  get_category_color: jest.fn(() => '#336699'),
};

const mockBucketsStore = {
  desktopBucketIds: jest.fn((host: string) => ({
    bid_window: `aw-watcher-window_${host}`,
    bid_afk: `aw-watcher-afk_${host}`,
  })),
};

jest.mock('~/stores/categories', () => ({
  useCategoryStore: () => mockCategoryStore,
}));

jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => mockBucketsStore,
}));

function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await nextTick();
};

const event = (name: string) => ({
  timestamp: '2026-01-01T12:00:00Z',
  duration: 60,
  data: { title: `TITLE_${name}`, app: `APP_${name}`, $category: [name] },
});

describe('Graph Generate invocation ownership', () => {
  const wrappers: Array<{ unmount: () => void }> = [];

  beforeEach(() => {
    mockCategoryStore.load.mockResolvedValue(undefined);
    mockCategoryStore.classes_for_query = [];
    mockCategoryStore.get_category_color.mockReturnValue('#336699');
    mockBucketsStore.desktopBucketIds.mockImplementation((host: string) => ({
      bid_window: `aw-watcher-window_${host}`,
      bid_afk: `aw-watcher-afk_${host}`,
    }));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    wrappers.forEach(wrapper => wrapper.unmount());
    wrappers.length = 0;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  function mountGraph(query = jest.fn()) {
    getClient.mockReturnValue({ query });
    const wrapper: any = shallowMount(Graph, {
      global: {
        renderStubDefaultSlot: true,
        plugins: [createBootstrap(), bootstrapComponents],
        stubs: {
          icon: true,
          'aw-query-options': true,
          'aw-force-graph': {
            name: 'ForceGraphStub',
            props: ['data'],
            render() {
              return h('pre', { class: 'graph-data' }, JSON.stringify(this.data));
            },
          },
        },
      },
    });
    wrappers.push(wrapper);
    wrapper.setData({
      queryOptions: {
        hostname: 'OLD',
        filter_afk: true,
        start: '2026-01-01',
        stop: '2026-01-02',
      },
    });
    return wrapper;
  }

  async function overlappingGenerates() {
    const old = deferred<unknown[][]>();
    const recent = deferred<unknown[][]>();
    const query = jest.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(recent.promise);
    const wrapper = mountGraph(query);
    await flush();
    const first = wrapper.vm.generate();
    await wrapper.setData({
      queryOptions: {
        hostname: 'NEW',
        filter_afk: true,
        start: '2026-01-01',
        stop: '2026-01-02',
      },
    });
    const second = wrapper.vm.generate();
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0][0]).toContain('2026-01-01');
    expect(query.mock.calls[0][1].join('\n')).toContain('aw-watcher-window_OLD');
    expect(query.mock.calls[1][1].join('\n')).toContain('aw-watcher-window_NEW');
    return { wrapper, old, recent, first, second };
  }

  function nodeIds(wrapper: any): string[] {
    return (wrapper.vm.graphdata.nodes || []).map((node: { id: string }) => node.id);
  }

  const categoryId = (...path: string[]) => JSON.stringify(path);

  test.each(['new-first', 'old-first'])(
    'only publishes the latest Generate success (%s)',
    async order => {
      const { wrapper, old, recent, first, second } = await overlappingGenerates();
      if (order === 'old-first') {
        old.resolve([[event('OLD')]]);
        await first;
        await flush();
        expect(wrapper.vm.queryOptions.hostname).toBe('NEW');
        expect(wrapper.vm.status).toBe('searching');
        expect(nodeIds(wrapper)).not.toEqual([categoryId('OLD')]);
      }
      recent.resolve([[event('NEW')]]);
      await second;
      await flush();
      if (order === 'new-first') {
        old.resolve([[event('OLD')]]);
        await first;
        await flush();
      }
      expect(wrapper.vm.queryOptions.hostname).toBe('NEW');
      expect(nodeIds(wrapper)).toEqual([categoryId('NEW')]);
      expect(JSON.parse(wrapper.find('.graph-data').text()).nodes[0].id).toBe(categoryId('NEW'));
      expect(wrapper.vm.error).toBe('');
      expect(wrapper.vm.status).toBeNull();
      expect(wrapper.vm.events).toEqual([event('NEW')]);
    }
  );

  test.each(['success', 'failure'])(
    'an obsolete %s cannot stop the pending spinner or replace current results',
    async outcome => {
      const { wrapper, old, recent, first, second } = await overlappingGenerates();
      if (outcome === 'success') old.resolve([[event('OLD')]]);
      else old.reject(new Error('OLD FAILURE'));
      await first;
      await flush();
      expect(wrapper.vm.status).toBe('searching');
      expect(wrapper.text()).toContain('Searching...');
      expect(nodeIds(wrapper)).not.toEqual([categoryId('OLD')]);
      expect(wrapper.vm.error).toBe('');
      recent.resolve([[event('NEW')]]);
      await second;
      await flush();
      expect(wrapper.vm.status).toBeNull();
      expect(nodeIds(wrapper)).toEqual([categoryId('NEW')]);
    }
  );

  test.each(['old-first', 'new-first'])(
    'an obsolete success cannot clear the current failure (%s)',
    async order => {
      const { wrapper, old, recent, first, second } = await overlappingGenerates();
      if (order === 'old-first') {
        old.resolve([[event('OLD')]]);
        await first;
        await flush();
      }
      recent.reject({ response: { data: { message: 'Current failure' } } });
      await expect(second).resolves.toBeUndefined();
      await flush();
      if (order === 'new-first') {
        old.resolve([[event('OLD')]]);
        await first;
        await flush();
      }
      expect(wrapper.vm.error).toBe('Current failure');
      expect(wrapper.find('b-alert-stub[variant="danger"]').text()).toBe('Current failure');
      expect(wrapper.vm.events).toBeNull();
      expect(wrapper.vm.graphdata).toEqual({});
      expect(wrapper.find('.graph-data').exists()).toBe(false);
      expect(wrapper.vm.status).toBeNull();
    }
  );

  test('an obsolete failure cannot replace the current failure', async () => {
    const { wrapper, old, recent, first, second } = await overlappingGenerates();
    recent.reject({ response: { data: { message: 'Current failure' } } });
    await expect(second).resolves.toBeUndefined();
    old.reject(new Error('Old offline failure'));
    await expect(first).resolves.toBeUndefined();
    await flush();
    expect(wrapper.vm.error).toBe('Current failure');
    expect(wrapper.vm.status).toBeNull();
  });

  test.each([
    [
      { response: { data: { message: 'Invalid query' } }, message: 'Request failed' },
      'Invalid query',
    ],
    [new Error('synthetic offline'), 'synthetic offline'],
    [{ response: {} }, 'The request failed.'],
    [null, 'The request failed.'],
    ['Connection lost', 'Connection lost'],
  ])('first failure settles without graphing null: %p', async (failure, message) => {
    const wrapper = mountGraph(jest.fn().mockRejectedValue(failure));
    await flush();
    await expect(wrapper.vm.generate()).resolves.toBeUndefined();
    await flush();
    expect(wrapper.vm.error).toBe(message);
    expect(wrapper.find('b-alert-stub[variant="danger"]').text()).toBe(message);
    expect(wrapper.vm.events).toBeNull();
    expect(wrapper.vm.graphdata).toEqual({});
    expect(wrapper.find('.graph-data').exists()).toBe(false);
    expect(wrapper.vm.status).toBeNull();
  });

  test('keeps the submitted depth while controls change during a pending Generate', async () => {
    const response = deferred<unknown[][]>();
    const wrapper = mountGraph(jest.fn().mockReturnValue(response.promise));
    await flush();
    await wrapper.setData({ maxDepth: 1 });
    const generation = wrapper.vm.generate();
    await wrapper.setData({ maxDepth: 2 });
    const submittedEvent = event('Work');
    submittedEvent.data.$category = ['Work', 'Code'];
    response.resolve([[submittedEvent]]);
    await generation;
    await flush();
    expect(wrapper.vm.maxDepth).toBe(2);
    expect(nodeIds(wrapper)).toEqual([categoryId('Work')]);
    expect(nodeIds(wrapper)).not.toContain(categoryId('Work', 'Code'));
    expect(wrapper.vm.events).toEqual([submittedEvent]);
    expect(wrapper.vm.status).toBeNull();
  });

  test('a failure after success clears retained events and graph data', async () => {
    const response = deferred<unknown[][]>();
    const query = jest
      .fn()
      .mockResolvedValueOnce([[event('SUCCESS')]])
      .mockReturnValueOnce(response.promise);
    const wrapper = mountGraph(query);
    await flush();
    await wrapper.vm.generate();
    await flush();
    expect(wrapper.vm.events).toEqual([event('SUCCESS')]);
    expect(nodeIds(wrapper)).toEqual([categoryId('SUCCESS')]);
    expect(wrapper.find('.graph-data').text()).toContain('SUCCESS');
    const generation = wrapper.vm.generate();
    await flush();
    expect(wrapper.vm.status).toBe('searching');
    response.reject(new Error('Refresh failed'));
    await expect(generation).resolves.toBeUndefined();
    await flush();
    expect(wrapper.vm.events).toBeNull();
    expect(wrapper.vm.graphdata).toEqual({});
    expect(wrapper.find('.graph-data').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Found 1 events');
    expect(wrapper.find('b-alert-stub[variant="danger"]').text()).toBe('Refresh failed');
    expect(wrapper.vm.status).toBeNull();
  });

  test('retry after first failure publishes the new graph', async () => {
    const retry = deferred<unknown[][]>();
    const query = jest
      .fn()
      .mockRejectedValueOnce(new Error('synthetic offline'))
      .mockReturnValueOnce(retry.promise);
    const wrapper = mountGraph(query);
    await flush();
    await expect(wrapper.vm.generate()).resolves.toBeUndefined();
    await flush();
    expect(wrapper.vm.error).toBe('synthetic offline');
    const second = wrapper.vm.generate();
    await flush();
    expect(wrapper.vm.status).toBe('searching');
    expect(wrapper.vm.error).toBe('');
    retry.resolve([[event('RETRY')]]);
    await second;
    await flush();
    expect(wrapper.vm.error).toBe('');
    expect(nodeIds(wrapper)).toEqual([categoryId('RETRY')]);
    expect(wrapper.vm.events).toEqual([event('RETRY')]);
    expect(wrapper.vm.status).toBeNull();
  });

  test('keeps literal separators distinct from hierarchy in generated graph data', () => {
    const wrapper = mountGraph();
    const data = wrapper.vm.generateGraphData([
      {
        timestamp: '2026-01-01T12:00:00Z',
        duration: 60,
        data: { $category: ['Work>Code'] },
      },
      {
        timestamp: '2026-01-01T12:01:00Z',
        duration: 120,
        data: { $category: ['Work', 'Code'] },
      },
    ]);
    expect(data.nodes.map(node => node.id)).toEqual([
      categoryId('Work>Code'),
      categoryId('Work', 'Code'),
    ]);
    expect(data.nodes.map(node => node.value)).toEqual([60, 120]);
    expect(data.nodes.map(node => node.label)).toEqual(['Work>Code', 'Code']);
    expect(data.nodes[0].group).not.toBe(data.nodes[1].group);
    expect(data.links).toEqual([
      { source: categoryId('Work>Code'), target: categoryId('Work', 'Code'), value: 1 },
    ]);
  });

  test('empty success completes without nodes or error', async () => {
    const wrapper = mountGraph(jest.fn().mockResolvedValue([[]]));
    await flush();
    await wrapper.vm.generate();
    await flush();
    expect(wrapper.vm.events).toEqual([]);
    expect(wrapper.vm.graphdata).toEqual({ nodes: [], links: [] });
    expect(wrapper.vm.error).toBe('');
    expect(wrapper.vm.status).toBeNull();
    expect(wrapper.text()).toContain('Found 0 events');
  });

  test('ordered success keeps hostname, duration and Generate button ownership', async () => {
    const old = deferred<unknown[][]>();
    const recent = deferred<unknown[][]>();
    const query = jest.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(recent.promise);
    const wrapper = mountGraph(query);
    await flush();
    const generate = wrapper.find('b-button-stub[variant="success"]');
    expect(generate.exists()).toBe(true);
    expect(generate.text()).toContain('Generate');
    await generate.trigger('click');
    await wrapper.setData({
      queryOptions: {
        hostname: 'NEW',
        filter_afk: true,
        start: '2026-01-01',
        stop: '2026-01-02',
      },
    });
    await generate.trigger('click');
    expect(query).toHaveBeenCalledTimes(2);
    recent.resolve([[event('NEW')]]);
    await flush();
    old.resolve([[event('OLD')]]);
    await flush();
    expect(wrapper.vm.queryOptions.hostname).toBe('NEW');
    expect(wrapper.text()).toContain('Hostname: NEW');
    expect(nodeIds(wrapper)).toEqual([categoryId('NEW')]);
    expect(wrapper.text()).toContain('Found 1 events');
    expect(wrapper.find('b-alert-stub[variant="danger"]').exists()).toBe(false);
    // Verify this selector can detect an error under shallowMount.
    await wrapper.setData({ error: 'Synthetic visible error' });
    expect(wrapper.find('b-alert-stub[variant="danger"]').text()).toBe('Synthetic visible error');
  });
});
