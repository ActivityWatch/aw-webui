import axios, { AxiosError, AxiosRequestConfig } from 'axios';

import { applyApiToken, getStoredApiToken, installUnauthorizedHandler } from '~/util/awclient';
import {
  apiTokenPromptState,
  cancelApiTokenPrompt,
  requestApiToken,
  submitApiToken,
} from '~/util/apiTokenPrompt';

const KEY = 'right-key';

// A fake aw-server: 401 unless the request carries `Bearer right-key`.
function fakeServer() {
  const seen: (string | null)[] = [];
  const adapter = async (config: AxiosRequestConfig) => {
    const headers = config.headers as Record<string, unknown>;
    const auth = (headers?.Authorization as string) ?? null;
    seen.push(auth);
    const response = { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
    if (auth !== `Bearer ${KEY}`) {
      const unauthorized = { ...response, data: {}, status: 401, statusText: 'Unauthorized' };
      throw new AxiosError('401', 'ERR_BAD_REQUEST', config as never, null, unauthorized as never);
    }
    return response;
  };
  const client = { req: axios.create({ adapter: adapter as never }) };
  return { client, seen };
}

describe('API key prompt on 401', () => {
  beforeEach(() => {
    sessionStorage.clear();
    cancelApiTokenPrompt();
  });

  test('prompts, stores the key for the tab and retries the request', async () => {
    const { client, seen } = fakeServer();
    const askForToken = jest.fn().mockResolvedValue(KEY);
    installUnauthorizedHandler(client, askForToken);

    const res = await client.req.get('/api/0/buckets/');

    expect(res.status).toBe(200);
    expect(askForToken).toHaveBeenCalledWith(false);
    expect(seen).toEqual([null, `Bearer ${KEY}`]);
    expect(getStoredApiToken()).toBe(KEY);
    expect(client.req.defaults.headers.common.Authorization).toBe(`Bearer ${KEY}`);
  });

  test('says the key was rejected when a stored key gets 401', async () => {
    const { client } = fakeServer();
    applyApiToken(client, 'stale-key');
    const askForToken = jest.fn().mockResolvedValue(KEY);
    installUnauthorizedHandler(client, askForToken);

    await client.req.get('/api/0/buckets/');

    expect(askForToken).toHaveBeenCalledWith(true);
  });

  test('asks again after a wrong key, then succeeds', async () => {
    const { client, seen } = fakeServer();
    const askForToken = jest.fn().mockResolvedValueOnce('typo').mockResolvedValueOnce(KEY);
    installUnauthorizedHandler(client, askForToken);

    await client.req.get('/api/0/buckets/');

    expect(askForToken.mock.calls).toEqual([[false], [true]]);
    expect(seen).toEqual([null, 'Bearer typo', `Bearer ${KEY}`]);
  });

  test('cancelling rejects with the original 401 and keeps no key', async () => {
    const { client } = fakeServer();
    installUnauthorizedHandler(client, jest.fn().mockResolvedValue(null));

    await expect(client.req.get('/api/0/buckets/')).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(getStoredApiToken()).toBeNull();
  });

  test('cancelling after a rejected key forgets that key', async () => {
    const { client } = fakeServer();
    const askForToken = jest.fn().mockResolvedValueOnce('typo').mockResolvedValueOnce(null);
    installUnauthorizedHandler(client, askForToken);

    await expect(client.req.get('/api/0/buckets/')).rejects.toMatchObject({
      response: { status: 401 },
    });
    // A reload must not resend the key the server just rejected.
    expect(getStoredApiToken()).toBeNull();
    expect(client.req.defaults.headers.common.Authorization).toBeUndefined();
  });

  test('concurrent 401s share one prompt', async () => {
    const { client } = fakeServer();
    installUnauthorizedHandler(client);

    const requests = Promise.all([
      client.req.get('/api/0/buckets/'),
      client.req.get('/api/0/settings/'),
      client.req.get('/api/0/export'),
    ]);
    // Let all three fail and reach the prompt.
    await new Promise(r => setTimeout(r, 0));
    expect(apiTokenPromptState.visible).toBe(true);
    submitApiToken(`  ${KEY}  `);

    const results = await requests;
    expect(results.map(r => r.status)).toEqual([200, 200, 200]);
    expect(apiTokenPromptState.visible).toBe(false);
  });

  test('non-401 errors pass through without prompting', async () => {
    const askForToken = jest.fn();
    const client = {
      req: axios.create({
        adapter: (async (config: AxiosRequestConfig) => {
          const response = { data: {}, status: 500, statusText: 'x', headers: {}, config };
          throw new AxiosError('500', 'ERR_BAD_RESPONSE', config as never, null, response as never);
        }) as never,
      }),
    };
    installUnauthorizedHandler(client, askForToken);

    await expect(client.req.get('/api/0/buckets/')).rejects.toMatchObject({
      response: { status: 500 },
    });
    expect(askForToken).not.toHaveBeenCalled();
  });

  test('requestApiToken ignores blank submissions', async () => {
    const pendingToken = requestApiToken(false);
    submitApiToken('   ');
    expect(apiTokenPromptState.visible).toBe(true);
    submitApiToken(KEY);
    await expect(pendingToken).resolves.toBe(KEY);
  });
});
