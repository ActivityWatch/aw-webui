import { AWClient } from 'aw-client';
import type { AxiosError, AxiosInstance, AxiosRequestConfig } from 'axios';

import { useSettingsStore } from '~/stores/settings';
import { requestApiToken } from '~/util/apiTokenPrompt';

const API_TOKEN_QUERY_PARAM = 'token';
const API_TOKEN_STORAGE_KEY = 'aw-api-token';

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

export function createClient(force?: boolean): AWClient {
  let baseURL = '';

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

export async function deleteEvent(
  client: AWClient,
  bucketId: string,
  eventId: number
): Promise<void> {
  const response = await client.req.delete(`/0/buckets/${bucketId}/events/${eventId}`, {
    signal: client.controller.signal,
  });
  if (response.data?.success !== 1) throw new Error('Some deletions failed.');
}
