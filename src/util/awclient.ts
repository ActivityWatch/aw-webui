import { AWClient } from 'aw-client';
import type { AxiosError, AxiosInstance, AxiosRequestConfig } from 'axios';

import { useSettingsStore } from '~/stores/settings';
import { requestApiToken } from '~/util/apiTokenPrompt';
import { getBasePath } from '~/util/basePath';

const API_TOKEN_QUERY_PARAM = 'token';
const API_TOKEN_STORAGE_KEY = 'aw-api-token';
const ONE_TIME_CODE_FRAGMENT_PARAM = 'code';

let _client: AWClient | null;

function normalizeToken(token: string | null): string | null {
  if (!token) {
    return null;
  }

  const trimmed = token.trim();
  return trimmed ? trimmed : null;
}

function getSessionStorage(): Storage | null {
  if (typeof sessionStorage === 'undefined') {
    return null;
  }

  return sessionStorage;
}

export function getStoredApiToken(): string | null {
  return normalizeToken(getSessionStorage()?.getItem(API_TOKEN_STORAGE_KEY) ?? null);
}

export function getApiTokenFromLocation(currentLocation: Pick<Location, 'search'>): string | null {
  if (typeof URLSearchParams === 'undefined') {
    return null;
  }

  return normalizeToken(new URLSearchParams(currentLocation.search).get(API_TOKEN_QUERY_PARAM));
}

export function persistApiToken(token: string): void {
  getSessionStorage()?.setItem(API_TOKEN_STORAGE_KEY, token);
}

function forgetApiToken(client: { req: AxiosInstance }): void {
  getSessionStorage()?.removeItem(API_TOKEN_STORAGE_KEY);
  applyApiToken(client, null);
}

export function stripApiTokenFromCurrentUrl(): void {
  if (typeof window === 'undefined' || typeof history === 'undefined') {
    return;
  }

  const url = new URL(window.location.href);
  if (!url.searchParams.has(API_TOKEN_QUERY_PARAM)) {
    return;
  }

  url.searchParams.delete(API_TOKEN_QUERY_PARAM);
  const nextUrl = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(window.history.state, '', nextUrl || '/');
}

// NOTE: The token is visible in window.location.href from page load until this
// function executes.  In the intended WebView/launcher environment no third-party
// scripts run, so the exposure window is acceptable.  For general browser use,
// consider passing the credential via the URL fragment instead of a query param.
export function loadApiTokenFromBrowser(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const urlToken = getApiTokenFromLocation(window.location);
  if (urlToken) {
    persistApiToken(urlToken);
    stripApiTokenFromCurrentUrl();
    return urlToken;
  }

  return getStoredApiToken();
}

// A launcher that holds the API key can open `/#code=<one-time code>` instead of
// `/?token=<key>`, so the key never reaches argv or browser history. The fragment is
// not sent to the server, and the code is dead after the first exchange.
export function getOneTimeCodeFromLocation(currentLocation: Pick<Location, 'hash'>): string | null {
  if (typeof URLSearchParams === 'undefined') {
    return null;
  }

  // The router is created before this runs and turns `#code=...` into `#/code=...`.
  return normalizeToken(
    new URLSearchParams(currentLocation.hash.replace(/^#\/?/, '')).get(ONE_TIME_CODE_FRAGMENT_PARAM)
  );
}

function stripOneTimeCodeFromCurrentUrl(): void {
  if (typeof window === 'undefined' || typeof history === 'undefined') {
    return;
  }
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, '', `${pathname}${search}` || '/');
}

// Redeem the code in the address (if any) for the API key and keep it for this tab,
// like a `?token=` bootstrap. Resolves in every case: a failed exchange leaves the
// client without a key, and the first request of the page then asks for one.
export async function redeemOneTimeCode(client: { req: AxiosInstance }): Promise<string | null> {
  if (typeof window === 'undefined') {
    return null;
  }

  const code = getOneTimeCodeFromLocation(window.location);
  if (!code) {
    return null;
  }
  // Drop it first: a reload must not offer a used code again.
  stripOneTimeCodeFromCurrentUrl();

  try {
    // Take a 401 as an answer here. As an error it would reach the 401 handler, which
    // waits for the key prompt, and that is mounted only after this function returns.
    const response = await client.req.post(
      '/0/auth/exchange',
      { code },
      { validateStatus: () => true, timeout: 5000 }
    );
    const token = normalizeToken(response?.data?.token ?? null);
    if (token) {
      persistApiToken(token);
      applyApiToken(client, token);
    }
    return token;
  } catch (error) {
    console.warn(
      'Could not exchange the one-time code for an API key:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    return null;
  }
}

export function applyApiToken(client: { req: AxiosInstance }, token: string | null): void {
  const defaults = client.req.defaults;
  const headers = (defaults.headers as Record<string, Record<string, unknown>>) || {};
  const commonHeaders = headers.common || {};

  if (token) {
    commonHeaders.Authorization = `Bearer ${token}`;
  } else {
    delete commonHeaders.Authorization;
  }

  headers.common = commonHeaders;
  defaults.headers = headers as typeof defaults.headers;
}

function sentAuthorization(config: AxiosRequestConfig): string | null {
  const headers = config.headers as Record<string, unknown> | undefined;
  const value = headers?.Authorization ?? headers?.authorization;
  return typeof value === 'string' ? value : null;
}

function currentAuthorization(client: { req: AxiosInstance }): string | null {
  const headers = client.req.defaults.headers as Record<string, Record<string, unknown>>;
  const value = headers?.common?.Authorization;
  return typeof value === 'string' ? value : null;
}

// When the server has `[auth] api_key` set and the dashboard was opened without
// `?token=`, every API request fails with 401. Ask for the key once, keep it for
// this tab (same storage as the URL bootstrap) and retry the failed requests.
export function installUnauthorizedHandler(
  client: { req: AxiosInstance },
  askForToken: (rejected: boolean) => Promise<string | null> = requestApiToken
): void {
  client.req.interceptors.response.use(undefined, async (error: AxiosError) => {
    const config = error.config;
    if (error.response?.status !== 401 || !config) {
      throw error;
    }

    const sent = sentAuthorization(config);
    let auth = currentAuthorization(client);
    // Another request already obtained a new key while this one was in flight.
    if (!auth || auth === sent) {
      const token = await askForToken(sent !== null);
      if (!token) {
        // The server rejected the key in use; don't keep it for a reload.
        if (sent !== null && currentAuthorization(client) === sent) {
          forgetApiToken(client);
        }
        throw error;
      }
      persistApiToken(token);
      applyApiToken(client, token);
      auth = currentAuthorization(client);
    }

    config.headers = {
      ...(config.headers as object),
      Authorization: auth,
    } as typeof config.headers;
    return client.req.request(config);
  });
}

// The methods of AWClient that put a bucket ID into an address. The others, such as
// insertEvent and heartbeat, call one of these.
const BUCKET_ADDRESS_METHODS = [
  'ensureBucket',
  'createBucket',
  'deleteBucket',
  'getBucketInfo',
  'getEvent',
  'getEvents',
  'countEvents',
  'insertEvents',
  'replaceEvents',
  'deleteEvent',
  'send_heartbeat',
];

// A bucket's ID ends in the computer's name, and a "#" or "?" in it would cut the address
// short: "..._Mac#2" then reads, or deletes, the bucket "..._Mac". aw-client escapes IDs
// itself since ActivityWatch/aw-client-js#65, which is in no release yet (0.4.1 is the
// latest). Remove this with the update to one that has it, or IDs are escaped twice.
function escapeBucketIds(client: AWClient): void {
  const methods = client as unknown as Record<string, (id: string, ...args: unknown[]) => unknown>;
  for (const name of BUCKET_ADDRESS_METHODS) {
    const method = methods[name];
    methods[name] = (id, ...args) => method.call(client, encodeURIComponent(id), ...args);
  }
}

export function createClient(force?: boolean): AWClient {
  let baseURL = typeof window === 'undefined' ? '' : getBasePath(window.location);

  const production = typeof PRODUCTION !== 'undefined' && PRODUCTION;

  // If running with `npm node dev`, use testing server as origin.
  // Works since CORS is enabled by default when running `aw-server --testing`.
  if (!production) {
    const aw_server_url = typeof AW_SERVER_URL !== 'undefined' && AW_SERVER_URL;
    baseURL = aw_server_url || 'http://127.0.0.1:5666';
  }

  if (!_client || force) {
    _client = new AWClient('aw-webui', {
      testing: !production,
      baseURL,
    });
    escapeBucketIds(_client);
    applyApiToken(_client, loadApiTokenFromBrowser());
    installUnauthorizedHandler(_client);
  } else {
    throw 'Tried to instantiate global AWClient twice!';
  }
  return _client;
}

export function configureClient(): void {
  const settings = useSettingsStore();
  _client.req.defaults.timeout = 1000 * settings.requestTimeout;
}

export function getClient(): AWClient {
  if (!_client) {
    throw 'Tried to get global AWClient before instantiating it!';
  }
  return _client;
}
