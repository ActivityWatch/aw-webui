import { readFileSync } from 'fs';
import { callLLM, listLocalModels, loadLLMConfig, saveLLMConfig } from '~/util/aiSummary';

describe('LLM config storage', () => {
  const values = new Map<string, string>();

  beforeAll(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        clear: () => values.clear(),
      },
      configurable: true,
    });
  });
  beforeEach(() => values.clear());

  test('persists provider settings without the API key', () => {
    saveLLMConfig({ provider: 'openai', model: 'gpt-6-luna', apiKey: 'secret' });

    expect(loadLLMConfig()).toEqual({ provider: 'openai', model: 'gpt-6-luna' });
    expect(localStorage.getItem('aw-ai-summary-llm-config')).not.toContain('secret');
  });

  test('keeps a saved local provider and its model', () => {
    saveLLMConfig({ provider: 'ollama', model: 'gemma3:4b', apiKey: '' });

    expect(loadLLMConfig()).toEqual({ provider: 'ollama', model: 'gemma3:4b' });
  });

  test('discards a stale unsupported provider', () => {
    localStorage.setItem(
      'aw-ai-summary-llm-config',
      JSON.stringify({ provider: 'custom', model: 'local-model' })
    );

    expect(loadLLMConfig()).toEqual({});
  });

  test.each([
    ['openai', 'gpt-4o-mini'],
    ['anthropic', 'claude-haiku-4-5-20251001'],
  ])(
    'forgets the former default of %s, which was saved without being chosen',
    (provider, model) => {
      localStorage.setItem('aw-ai-summary-llm-config', JSON.stringify({ provider, model }));

      expect(loadLLMConfig()).toEqual({ provider });
    }
  );
});

describe('callLLM', () => {
  const fetchMock = jest.fn();

  beforeAll(() => {
    Object.defineProperty(globalThis, 'fetch', {
      value: fetchMock,
      configurable: true,
    });
  });
  beforeEach(() => fetchMock.mockReset());

  test('opts in to browser access, without which Anthropic sends no CORS headers', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ content: [{ type: 'text', text: 'Summary' }] }),
    });

    await callLLM({ provider: 'anthropic', apiKey: 'secret', model: '' }, 'Activity');

    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      'x-api-key': 'secret',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    });
  });

  test('sends OpenAI requests to the CSP-allowed endpoint', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Summary' } }] }),
    });

    await expect(
      callLLM({ provider: 'openai', apiKey: 'secret', model: 'gpt-6-luna' }, 'Activity')
    ).resolves.toBe('Summary');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.openai.com/v1/chat/completions',
      expect.any(Object)
    );
  });

  test('sends Anthropic requests to the CSP-allowed endpoint', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ content: [{ type: 'text', text: 'Summary' }] }),
    });

    await expect(
      callLLM({ provider: 'anthropic', apiKey: 'secret', model: 'claude-haiku-5-5' }, 'Activity')
    ).resolves.toBe('Summary');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.anthropic.com/v1/messages',
      expect.any(Object)
    );
  });

  const answerWith = (body: unknown) =>
    fetchMock.mockResolvedValue({ ok: true, json: async () => body });
  const ask = (provider: 'openai' | 'anthropic') =>
    callLLM({ provider, apiKey: 'secret', model: '' }, 'Activity');
  const thinking = { type: 'thinking', thinking: '', signature: 'abc' };

  test('shows all text of an Anthropic answer that starts with thinking', async () => {
    answerWith({
      content: [thinking, { type: 'text', text: 'You ' }, { type: 'text', text: 'coded.' }],
      stop_reason: 'end_turn',
    });

    await expect(ask('anthropic')).resolves.toBe('You coded.');
  });

  test('sends OpenAI the token limit under the name that reasoning models accept', async () => {
    answerWith({ choices: [{ message: { content: 'Summary' }, finish_reason: 'stop' }] });

    await ask('openai');

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toHaveProperty('max_completion_tokens');
    expect(body).not.toHaveProperty('max_tokens');
  });

  test.each([
    ['anthropic', { content: [thinking], stop_reason: 'max_tokens' }, /limit of \d+ tokens/],
    ['anthropic', { content: [], stop_reason: 'refusal' }, /declined/],
    ['anthropic', { content: [thinking], stop_reason: 'end_turn' }, /empty answer/],
    [
      'openai',
      { choices: [{ message: { content: '' }, finish_reason: 'length' }] },
      /limit of \d+ tokens/,
    ],
    [
      'openai',
      { choices: [{ message: { content: null, refusal: 'No.' }, finish_reason: 'stop' }] },
      /declined/,
    ],
    ['openai', { choices: [] }, /empty answer/],
  ] as const)('says why there is no summary: %s %j', async (provider, body, message) => {
    answerWith(body);

    await expect(ask(provider)).rejects.toThrow(message);
  });

  test.each([
    ['anthropic', { content: [{ type: 'text', text: 'You cod' }], stop_reason: 'max_tokens' }],
    ['openai', { choices: [{ message: { content: 'You cod' }, finish_reason: 'length' }] }],
  ] as const)('keeps a cut-off answer and says that it is cut off: %s', async (provider, body) => {
    answerWith(body);

    await expect(ask(provider)).resolves.toMatch(/^You cod\n\n\[Cut off/);
  });

  test('names the key when the browser hides the answer, as with a wrong OpenAI key', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(ask('openai')).rejects.toThrow(/api\.openai\.com.*API key/);
  });

  describe('with Ollama', () => {
    const config = { provider: 'ollama' as const, apiKey: '', model: 'gemma3:4b' };
    const respond = (...chunks: object[]) =>
      fetchMock.mockResolvedValue({
        ok: true,
        text: async () => chunks.map(chunk => JSON.stringify(chunk) + '\n').join(''),
      });

    test('joins the streamed reply and needs no API key', async () => {
      respond(
        { message: { content: 'You ' }, done: false },
        { message: { content: 'coded.' }, done: false },
        { message: { content: '' }, done: true, done_reason: 'stop' }
      );

      await expect(callLLM(config, 'Activity')).resolves.toBe('You coded.');

      const [url, request] = fetchMock.mock.calls[0];
      expect(url).toBe('http://localhost:11434/api/chat');
      expect(JSON.parse(request.body)).toMatchObject({
        model: 'gemma3:4b',
        messages: [{ role: 'user', content: 'Activity' }],
        think: false,
        options: { num_predict: 1024 },
      });
    });

    test('says that the local answer was cut off', async () => {
      respond({ message: { content: 'You cod' } }, { done: true, done_reason: 'length' });

      await expect(callLLM(config, 'Activity')).resolves.toMatch(
        /^You cod\n\n\[Cut off: .* limit of 1024 tokens/
      );
    });

    test('says why a local model gave no summary', async () => {
      respond({ message: { content: '' }, done: true, done_reason: 'length' });
      await expect(callLLM(config, 'Activity')).rejects.toThrow('limit of 1024 tokens before');

      respond({ message: { content: '' }, done: true, done_reason: 'stop' });
      await expect(callLLM(config, 'Activity')).rejects.toThrow('empty answer');
    });

    test('reports an error that arrives in the middle of the stream', async () => {
      respond({ message: { content: 'You ' } }, { error: 'model runner has stopped' });

      await expect(callLLM(config, 'Activity')).rejects.toThrow('model runner has stopped');
    });

    test('reports a rejected request', async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 404,
        text: async () => '{"error":"model not found"}',
      });

      await expect(callLLM(config, 'Activity')).rejects.toThrow(
        'LLM request failed (404): {"error":"model not found"}'
      );
    });

    test('says that Ollama could not be reached instead of "Failed to fetch"', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

      await expect(callLLM(config, 'Activity')).rejects.toThrow('Could not reach Ollama');
      await expect(listLocalModels()).rejects.toThrow('Could not reach Ollama');
    });
  });
});

describe('listLocalModels', () => {
  const ollamaWith = (models: object[], details: Record<string, object> = {}) =>
    (globalThis.fetch as jest.Mock)
      .mockReset()
      .mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/api/tags')) return { ok: true, json: async () => ({ models }) };
        const found = details[JSON.parse(init.body as string).model];
        return { ok: Boolean(found), text: async () => 'not found', json: async () => found };
      });

  test('lists chat models that run on this computer, not cloud or embedding models', async () => {
    ollamaWith([
      { name: 'gemma3:4b', capabilities: ['completion', 'vision'] },
      { name: 'nomic-embed-text', capabilities: ['embedding'] },
      {
        name: 'gpt-oss:120b-cloud',
        remote_host: 'https://ollama.com:443',
        capabilities: ['completion'],
      },
    ]);

    await expect(listLocalModels()).resolves.toEqual(['gemma3:4b']);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  test('asks for the details of a model when an older Ollama does not list what it can do', async () => {
    ollamaWith(
      [
        { name: 'nomic-embed-text' },
        { name: 'gemma3:4b' },
        { name: 'from-before-capabilities' },
        { name: 'details-fail' },
      ],
      {
        'nomic-embed-text': { capabilities: ['embedding'] },
        'gemma3:4b': { capabilities: ['completion', 'vision'] },
        'from-before-capabilities': { details: {} },
      }
    );

    await expect(listLocalModels()).resolves.toEqual([
      'gemma3:4b',
      'from-before-capabilities',
      'details-fail',
    ]);
  });
});

test.each(['https://api.openai.com', 'https://api.anthropic.com', 'http://localhost:11434'])(
  'the CSP lets the page connect to %s',
  url => {
    const connectSrc = readFileSync('index.html', 'utf8').split('connect-src ')[1].split(';')[0];
    expect(connectSrc.split(' ')).toContain(url);
  }
);
