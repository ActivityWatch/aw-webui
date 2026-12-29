import { config } from '@vue/test-utils';
import en from '~/i18n/locales/en';
// Install vue-i18n now: modules importing ~/i18n later (e.g. the settings store)
// would otherwise replace the $t stub below with the real, instance-bound one.
import { SUPPORTED, loadLocaleMessages } from '~/i18n';

// Locales are code-split and fetched on first use. Load them all up front so tests
// can set i18n.locale directly and switch synchronously.
beforeAll(() => Promise.all(SUPPORTED.map(loadLocaleMessages)));

function lookup(obj, keys) {
  const [head, ...rest] = keys;
  if (obj === undefined || obj === null) return null;
  if (rest.length === 0) return typeof obj[head] === 'string' ? obj[head] : null;
  if (typeof obj[head] === 'object') return lookup(obj[head], rest);
  return null;
}

// Provide a global stub for Vue-i18n's $t so component tests that mount
// components with i18n strings don't crash with "$t is not a function".
// Uses the actual English translations so tests can match on readable strings.
// A test's own `mocks: { $t }` still takes precedence.
const t = (key, params) => {
  const result = lookup(en, key.split('.'));
  if (result === null) return key;
  if (!params) return result;
  return result.replace(/\{(\w+)\}/g, (_, k) =>
    params[k] !== undefined ? String(params[k]) : `{${k}}`
  );
};
config.global.mocks.$t = t;
config.global.mocks.$tc = (key, _count, params) => t(key, params);

// Template helper functions, global properties in main.ts. Required on use: importing
// them here would load the stores before a test can mock what those depend on.
const filters = [
  'friendlytime',
  'shorttime',
  'shortdate',
  'iso8601',
  'friendlyduration',
  'friendlyperiod',
];
config.global.config = {
  globalProperties: Object.fromEntries(
    filters.map(name => [name, (...args) => require('~/util/filters')[name](...args)])
  ),
};

// jsdom has no ResizeObserver; bootstrap-vue-next positions dropdowns with it.
global.ResizeObserver =
  global.ResizeObserver ||
  jest.fn(() => ({ observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn() }));
