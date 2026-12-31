import { defineStore } from 'pinia';
import moment, { Moment } from 'moment';
import { getClient } from '~/util/awclient';
import {
  Category,
  CategorySet,
  getDefaultClasses,
  cleanCategory,
  repairCategorySettings,
} from '~/util/classes';
import { SavedQuery } from '~/util/savedQueries';
import { AlertGoal, cleanAlertGoals } from '~/util/alerts';
import { View, defaultViews } from '~/stores/views';
import type { PrivacyFilterRule } from '~/util/privacyFilters';
import type { TimelineTimeFormat } from '~/util/timelineTimeFormat';
import { cloneDeep, isEqual, pick } from 'lodash';
import { AppLocale, i18n, isAppLocale, setAppLocale } from '~/i18n';

function jsonEq(a: any, b: any) {
  try {
    const jsonA = JSON.parse(JSON.stringify(a));
    const jsonB = JSON.parse(JSON.stringify(b));
    return isEqual(jsonA, jsonB);
  } catch (e) {
    // Don't abort the whole settings save if one key cannot be serialized
    // (circular Vue objects, etc.). Treat as "not equal" so we still attempt POST.
    console.error('jsonEq failed', e);
    return false;
  }
}

// Views cancel their in-flight requests with getClient().abort() (see
// stores/activity.ts), which aborts every request on the shared client. A
// settings read belongs to a load or a save, not to a view, so retry it against
// the fresh controller instead of failing the save half-done.
const SETTINGS_CANCEL_RETRIES = 3;
async function getServerSettings(client: ReturnType<typeof getClient>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await client.get_settings();
    } catch (error) {
      if (error?.code !== 'ERR_CANCELED' || attempt >= SETTINGS_CANCEL_RETRIES) throw error;
    }
  }
}

let settingsLoadPromise: Promise<void> | null = null;
// Order overlapping edits of the same preference, including their comparison,
// POST and reload. Independent preferences need not wait for one another.
// Keep request bookkeeping out of persisted/reactive settings.
const keyUpdates = new WeakMap<object, Record<string, Promise<void>>>();
// Auto-saving controls read these values to compose their next edit. Reloads
// must not replace pending local intent with an earlier server snapshot.
const pendingValues = new WeakMap<object, Record<string, any>>();
// A completed newer reload supersedes older responses, not independent writes.
const settingsLoads = new WeakMap<
  object,
  { issued: number; applied: number; categoriesApplied: number }
>();
const CATEGORY_SETTING_KEYS = ['classes', 'category_sets', 'active_set_ids'] as const;

// Backoffs for NewReleaseNotification
export const SHORT_BACKOFF_PERIOD = 24 * 60 * 60;
export const LONG_BACKOFF_PERIOD = 5 * 24 * 60 * 60;

// Initial wait period for UserSatisfactionPoll
export const INITIAL_WAIT_PERIOD = 7 * 24 * 60 * 60;

// Integer percentages and CSS pixels. Automatic width preserves route defaults.
export const DEFAULT_TEXT_SIZE = 100;
export const DEFAULT_CONTENT_WIDTH = 0;
export function isTextSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 80 && value <= 150;
}
export function isContentWidth(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (value === 0 || (value >= 600 && value <= 2400))
  );
}

// Keep only well-formed category paths (non-empty arrays of strings).
export function cleanCategoryPaths(value: unknown): string[][] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (path): path is string[] =>
      Array.isArray(path) && path.length > 0 && path.every(part => typeof part === 'string')
  );
}

interface State {
  // Timestamp when user was first seen (first time webapp is run)
  initialTimestamp: Moment;

  startOfDay: string;
  startOfWeek: string;
  durationDefault: number;
  timelineGroupGranularity: number;
  timelineTimeFormat: TimelineTimeFormat;
  useColorFallback: boolean;
  // Draw the Timeline's Categorized row. Off skips its categorization query.
  timelineShowCategorized: boolean;
  landingpage: string;
  theme: 'light' | 'dark' | 'auto';
  locale: string;
  textSize: number;
  contentWidth: number;

  newReleaseCheckData: Record<string, any>;
  userSatisfactionPollData: {
    isEnabled: boolean;
    nextPollTime: Moment;
    timesPollIsShown: number;
  };
  uncategorizedNotificationData: {
    isEnabled: boolean;
    // Below this total tracked duration (seconds) the hint is hidden —
    // avoids nagging on quiet days.
    minTotalSeconds: number;
    // Hint shows when the uncategorized fraction crosses this ratio.
    minRatio: number;
  };
  always_active_pattern: string;
  privacy_filters: PrivacyFilterRule[];
  classes: Category[];
  // Named category sets — each set is an independent collection of category rules.
  // The active_set_ids list controls which sets are combined (in priority order).
  category_sets: CategorySet[];
  // Ordered list of active set IDs. First entry has highest priority when merging.
  active_set_ids: string[];
  views: View[];
  saved_queries: SavedQuery[];
  // Words the Category Builder's "Ignore" button hides from its suggestions.
  category_builder_ignored_words: string[];
  // Alert goals for the Alerts view. Empty by default; `hasStoredAlerts`
  // distinguishes "user saved an empty list" from "never saved".
  alerts: AlertGoal[];

  // Whether to show certain WIP features
  devmode: boolean;
  requestTimeout: number;

  // Whether to hide visualizations that lack required data (default: off)
  hideUnsupportedVisualizations: boolean;
  multideviceHostOrder: string[];
  // Categories the Activity view hides by default (e.g. Uncategorized).
  // Each entry is a category path; its subcategories are hidden too.
  activityHiddenCategories: string[][];
  // Color the small per-period bars above the Activity view by category.
  activityPeriodCategories: boolean;

  // Honor-system "I already support ActivityWatch" flag. Stored in the server's
  // settings store (not localStorage) so every browser and the desktop clients
  // (aw-qt, aw-tauri) see the same answer. It only suppresses in-app support
  // prompts; it is never verified, and nothing is sent anywhere when it is set.
  supporter: boolean;

  // Set to true if settings loaded
  _loaded: boolean;
  // Raw server values, before repairs, defaults or localStorage migration. Category
  // editors retain their own copy so unrelated preference reloads cannot rebase drafts.
  _serverCategorySettings: Record<string, unknown> | null;
  // Keys that were actually present in storage (server or localStorage) on load.
  // Presence of `classes` alone is not enough to suppress a shipped preset:
  // first-run `save()` writes every key, including the install-default class
  // list. `loadCategories()` additionally checks whether those classes still
  // look unconfigured.
  _storedKeys: string[];
}

// Settings that no longer exist. The server has no delete endpoint, so stale values
// may still be stored; skip them on load so they don't get patched back into state.
const REMOVED_KEYS = new Set(['showYearly', 'useMultidevice']);

export const useSettingsStore = defineStore('settings', {
  state: (): State => ({
    initialTimestamp: moment(),

    startOfDay: '04:00',
    startOfWeek: 'Monday',
    durationDefault: 4 * 60 * 60,
    timelineGroupGranularity: 0,
    timelineTimeFormat: '24h',
    useColorFallback: false,
    timelineShowCategorized: true,
    landingpage: '/home',

    theme: 'auto',
    locale: 'en',
    textSize: DEFAULT_TEXT_SIZE,
    contentWidth: DEFAULT_CONTENT_WIDTH,

    newReleaseCheckData: {
      isEnabled: true,
      nextCheckTime: moment().add(SHORT_BACKOFF_PERIOD, 'seconds'),
      howOftenToCheck: SHORT_BACKOFF_PERIOD,
      timesChecked: 0,
    },
    userSatisfactionPollData: {
      isEnabled: true,
      nextPollTime: moment().add(INITIAL_WAIT_PERIOD, 'seconds'),
      timesPollIsShown: 0,
    },
    uncategorizedNotificationData: {
      isEnabled: true,
      minTotalSeconds: 60 * 60, // 1 hour
      minRatio: 0.3, // 30%
    },

    always_active_pattern: '',
    privacy_filters: [],
    classes: getDefaultClasses(),
    category_sets: [],
    active_set_ids: ['default'],
    views: defaultViews,
    saved_queries: [],
    category_builder_ignored_words: [],
    alerts: [],

    // Developer settings
    // NOTE: PRODUCTION might be undefined (in tests, for example)
    devmode: typeof PRODUCTION === 'undefined' ? true : !PRODUCTION,
    requestTimeout: 30,
    hideUnsupportedVisualizations: false,
    multideviceHostOrder: [],
    activityHiddenCategories: [],
    activityPeriodCategories: false,

    supporter: false,

    _loaded: false,
    _serverCategorySettings: null,
    _storedKeys: [],
  }),

  getters: {
    loaded(state: State) {
      return state._loaded;
    },
    /** Whether the user has a stored categorization of their own (as opposed to defaults). */
    hasStoredCategories(state: State) {
      return state._storedKeys.includes('classes') || state._storedKeys.includes('category_sets');
    },
    /** Whether alert goals have ever been stored, so a saved empty list is not
     * mistaken for a first run (which seeds sample goals). */
    hasStoredAlerts(state: State) {
      return state._storedKeys.includes('alerts');
    },
  },

  actions: {
    async ensureLoaded() {
      if (this.loaded) {
        return;
      }

      if (!settingsLoadPromise) {
        settingsLoadPromise = this.load().finally(() => {
          settingsLoadPromise = null;
        });
      }

      await settingsLoadPromise;
    },
    async load({ save }: { save?: boolean } = {}) {
      if (typeof localStorage === 'undefined') {
        console.error('localStorage is not supported');
        return;
      }
      const client = getClient();

      const loads = settingsLoads.get(this.$state) || {
        issued: 0,
        applied: 0,
        categoriesApplied: 0,
      };
      settingsLoads.set(this.$state, loads);
      const request = ++loads.issued;
      // Fetch from server, fall back to localStorage
      const server_settings = await getServerSettings(client);
      if (request < loads.applied) {
        // A newer response already applied. The state is up-to-date, but if
        // this call requested persistence we must still honour that intent.
        if (save) await this.save();
        return;
      }
      loads.applied = request;
      const applyCategories = request >= loads.categoriesApplied;
      if (applyCategories) {
        loads.categoriesApplied = request;
        this._serverCategorySettings = cloneDeep(pick(server_settings, CATEGORY_SETTING_KEYS));
      }

      // Build a unified map: server value wins, localStorage is fallback.
      // Skip keys that are missing from BOTH sources — otherwise `null` from
      // localStorage.getItem overrides the defaults defined in `state()`.
      const storage: Record<string, unknown> = {
        textSize: DEFAULT_TEXT_SIZE,
        contentWidth: DEFAULT_CONTENT_WIDTH,
      };
      const used = new Set<string>();

      // 1. Server settings take priority
      for (const key of Object.keys(server_settings)) {
        if (key.startsWith('_') || REMOVED_KEYS.has(key)) continue;
        if (key === 'locale' && !isAppLocale(server_settings[key])) {
          console.warn('Ignoring invalid locale from server:', server_settings[key]);
          continue;
        }
        storage[key] =
          key === 'textSize'
            ? isTextSize(server_settings[key])
              ? server_settings[key]
              : DEFAULT_TEXT_SIZE
            : key === 'contentWidth'
            ? isContentWidth(server_settings[key])
              ? server_settings[key]
              : DEFAULT_CONTENT_WIDTH
            : key === 'alerts'
            ? cleanAlertGoals(server_settings[key])
            : key === 'activityHiddenCategories'
            ? cleanCategoryPaths(server_settings[key])
            : server_settings[key];
        used.add(key);
      }

      // 2. localStorage fills in gaps, but skip missing keys (null)
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('_') || REMOVED_KEYS.has(key) || used.has(key)) continue;
        const raw = localStorage.getItem(key);
        if (raw === null || raw === 'null') continue; // key absent or stored as null → keep state() default

        // Keys ending with 'Data' are JSON-serialized objects in localStorage
        const isJsonKey =
          key.endsWith('Data') ||
          key == 'views' ||
          key == 'classes' ||
          key == 'category_sets' ||
          key == 'active_set_ids' ||
          key == 'saved_queries' ||
          key == 'category_builder_ignored_words' ||
          key == 'multideviceHostOrder' ||
          key == 'activityHiddenCategories' ||
          key == 'alerts';
        try {
          if (isJsonKey) {
            let parsed = JSON.parse(raw);
            if (key == 'classes') {
              parsed = parsed.map(cleanCategory);
            } else if (key == 'alerts') {
              parsed = cleanAlertGoals(parsed);
            } else if (key == 'activityHiddenCategories') {
              parsed = cleanCategoryPaths(parsed);
            }
            storage[key] = parsed;
          } else if (key === 'textSize' || key === 'contentWidth') {
            const value = raw.trim() === '' ? NaN : Number(raw);
            const valid = key === 'textSize' ? isTextSize(value) : isContentWidth(value);
            if (valid) storage[key] = value;
          } else if (key === 'timelineGroupGranularity') {
            const seconds = Number(raw);
            if (Number.isFinite(seconds) && seconds >= 0) storage[key] = seconds;
          } else if (raw === 'true' || raw === 'false') {
            storage[key] = raw === 'true';
          } else if (key === 'locale') {
            if (isAppLocale(raw)) {
              storage[key] = raw;
            } else {
              console.warn('Ignoring invalid locale from storage:', raw);
            }
          } else {
            storage[key] = raw;
          }
        } catch (e) {
          console.error('failed to parse', key, raw, e);
        }
      }
      // Older versions stored a pattern such as `2048` or `true` as that JSON value
      // instead of as text, and the queries need text.
      const pattern = storage.always_active_pattern;
      if (pattern === null) delete storage.always_active_pattern;
      else if (pattern !== undefined && typeof pattern !== 'string') {
        storage.always_active_pattern = JSON.stringify(pattern);
      }

      let storedKeys = Object.keys(storage);
      if (!applyCategories) {
        // A category-only recovery supersedes these fields, not the rest of
        // this full refresh (e.g. saved queries fetched before an edit).
        for (const key of CATEGORY_SETTING_KEYS) delete storage[key];
        storedKeys = [
          ...Object.keys(storage),
          ...this._storedKeys.filter(key =>
            CATEGORY_SETTING_KEYS.some(category => category === key)
          ),
        ];
      }

      // Missing supporter storage means the default, including when reconciling
      // an optimistic first-ever choice after a rejected POST.
      this.$patch({
        supporter: false,
        ...repairCategorySettings(storage),
        ...pendingValues.get(this),
        _loaded: true,
        _storedKeys: storedKeys,
      });

      // The router reads the start page before settings are loaded, so keep this
      // browser's copy equal to the server's, wherever the page was chosen.
      if ('landingpage' in server_settings && this.landingpage) {
        localStorage.setItem('landingpage', this.landingpage);
      }

      const localeFromServer = 'locale' in server_settings;
      const localeFromLocalStorage = localStorage.getItem('locale') != null;

      if ((localeFromServer || localeFromLocalStorage) && isAppLocale(this.locale)) {
        // Wait for an unloaded language so the page never shows in the wrong one first.
        // A failed download leaves the UI in the previous language, so mirror what was
        // applied rather than the stored preference. Nothing is saved here, so the
        // preference survives on the server and is retried on the next load.
        const applied = await setAppLocale(this.locale);
        if (applied !== this.locale) this.$patch({ locale: applied });
      } else if (isAppLocale(i18n.locale)) {
        this.$patch({ locale: i18n.locale as AppLocale });
      }

      // Since `requestTimeout` is used to initialize the client, we need to set it again
      // https://github.com/ActivityWatch/activitywatch/issues/979
      client.req.defaults.timeout = this.requestTimeout * 1000;

      if (save) {
        await this.save();
      }
    },
    async reloadCategorySettings() {
      // Order category fields separately: recovery must not cancel unrelated
      // fields in a full settings response that is still in flight.
      const loads = settingsLoads.get(this.$state) || {
        issued: 0,
        applied: 0,
        categoriesApplied: 0,
      };
      settingsLoads.set(this.$state, loads);
      const request = ++loads.issued;
      const raw = await getServerSettings(getClient());
      if (request < loads.categoriesApplied) return;
      loads.categoriesApplied = request;
      const keys = CATEGORY_SETTING_KEYS;
      this._serverCategorySettings = cloneDeep(pick(raw, keys));
      const server = repairCategorySettings(raw);
      for (const key of keys) {
        if (server[key] === undefined) continue;
        this[key] = server[key];
        if (!this._storedKeys.includes(key)) this._storedKeys.push(key);
      }
    },
    // Omitted keys retain full-save/migration behavior; [] deliberately saves nothing.
    async save(
      explicitKeys?: string[],
      explicitValues: Record<string, any> = {},
      expectedCategories?: Record<string, unknown>
    ) {
      // Important check, to avoid saving settings before they are loaded (potentially overwriting them with defaults)
      if (!this.loaded) {
        console.error('Settings not loaded, not saving');
        return;
      }
      // Capture intent before any transport wait: another save's reload can
      // replace shared state while this save is still pending.
      const settings = cloneDeep({ ...this.$state, ...explicitValues });
      const keys = explicitKeys?.slice();

      // We want to avoid saving to localStorage to not accidentally mess up pre-migration data
      // For example, if the user is using several browsers, and opened in their non-main browser on first run after upgrade.
      const saveToLocalStorage = false;

      // Save to localStorage and backend
      // NOTE: localStorage deprecated, will be removed in future
      const client = getClient();

      // Fetch current settings from server
      const server_settings = await getServerSettings(client);

      // Check immediately before the POST sequence, using the editor's original
      // server snapshot, not the latest settings-store reload. The API has no CAS:
      // another client can still write after this GET, and the keys are not atomic.
      if (
        expectedCategories !== undefined &&
        !['classes', 'category_sets', 'active_set_ids'].every(
          key =>
            // A failed response/reload may follow successful POSTs. Retry only
            // when each server field still equals our baseline or intended value.
            isEqual(pick(server_settings, [key]), pick(expectedCategories, [key])) ||
            isEqual(pick(server_settings, [key]), pick(settings, [key]))
        )
      ) {
        throw new Error(
          'Categories changed in another window or tab. Your edits are still unsaved. ' +
            'Export your edits before reloading or discarding them, then apply them to the latest categories.'
        );
      }

      // Save settings
      for (const key of Object.keys(settings)) {
        // A stale session must not overwrite unrelated preferences confirmed elsewhere.
        if (keys && !keys.includes(key)) continue;

        // Skip keys starting with underscore, as they are local to the vuex store.
        if (key.startsWith('_')) {
          continue;
        }

        // A never-saved alerts list keeps its default. Saving it with some other
        // setting would make the Alerts view read it as deliberately emptied
        // (see hasStoredAlerts) and hide the sample goals.
        if (
          key === 'alerts' &&
          !settings._storedKeys.includes('alerts') &&
          !keys?.includes('alerts')
        ) {
          continue;
        }

        const value = settings[key];

        // Save to localStorage
        // NOTE: we always save the theme and landingpage to localStorage, since they are used before the settings are loaded
        if (saveToLocalStorage || key == 'theme' || key == 'landingpage') {
          if (typeof value === 'object') {
            localStorage.setItem(key, JSON.stringify(value));
          } else {
            localStorage.setItem(key, value);
          }
        }

        // Save changed settings to backend
        if (server_settings[key] === undefined || !jsonEq(server_settings[key], value)) {
          if (server_settings[key] === undefined && value === false && !keys?.includes(key)) {
            // Skip saving settings that are set to false and not already saved on the server,
            // unless the caller asked for this key: a default-true setting turned off must persist.
            continue;
          }
          console.log('Saving', { [key]: value });
          //console.log('Was:', server_settings[key]);
          //console.log('Now:', value);
          const body = JSON.stringify(value);
          await client.req.post('/0/settings/' + key, value, {
            headers: {
              'Content-Type': 'application/json',
            },
            // By default axios sends a string that is itself valid JSON unquoted,
            // which stores the text "2048" as a number. Ignore the argument: a retry
            // after a 401 passes the body that was already serialized.
            transformRequest: [() => body],
          });
        }
      }

      // After save, reload
      await this.load({ save: false });
    },
    async update(new_state: Record<string, any>, expectedCategories?: Record<string, unknown>) {
      console.log('Updating state', new_state);
      await this.ensureLoaded();
      const appearanceKeys = ['textSize', 'contentWidth'].filter(key => key in new_state);
      for (const key of appearanceKeys) {
        const valid =
          key === 'textSize' ? isTextSize(new_state[key]) : isContentWidth(new_state[key]);
        if (!valid) throw new Error('Invalid appearance preference: ' + key);
      }
      // Serialize overlapping updates of any key: save() skips a key whose server
      // value already equals the new one, so an A -> B -> A change that overlaps
      // the first POST would otherwise end on B (ActivityWatch/aw-webui#1408).
      const keys = Object.keys(new_state);
      const updates = keyUpdates.get(this) || {};
      keyUpdates.set(this, updates);
      const predecessors = keys.map(key => updates[key]);
      let release: () => void;
      const settled = new Promise<void>(resolve => {
        release = resolve;
      });
      for (const key of keys) updates[key] = settled;
      const intent = cloneDeep(new_state);
      // Pending values override reloads, so apply the same sanitizers before
      // publishing or capturing them rather than restoring unclean input.
      if ('activityHiddenCategories' in intent) {
        intent.activityHiddenCategories = cleanCategoryPaths(intent.activityHiddenCategories);
      }
      if ('alerts' in intent) intent.alerts = cleanAlertGoals(intent.alerts);
      const optimistic = pendingValues.get(this) || {};
      pendingValues.set(this, optimistic);
      for (const key of keys) {
        if (!appearanceKeys.includes(key)) optimistic[key] = intent[key];
      }
      // Publish auto-saved edits before waiting, so callers comparing or spreading
      // the store see the latest requested value. Appearance drafts retain their
      // ordered patch/rollback behavior.
      this.$patch(optimistic);
      // Pinia recursively patches nested objects. Capture the resulting complete
      // preference, not the partial input, before a later edit can change it.
      for (const key of keys) {
        if (!appearanceKeys.includes(key)) {
          intent[key] = cloneDeep(this.$state[key]);
          optimistic[key] = intent[key];
        }
      }
      if (predecessors.some(Boolean)) await Promise.all(predecessors);
      // Snapshot only after predecessors have settled: transient optimistic
      // values are not a rollback baseline. A failed predecessor releases too.
      const previousAppearance: Record<string, number> = {};
      for (const key of appearanceKeys) previousAppearance[key] = this[key];
      for (const key of appearanceKeys) this.$patch({ [key]: intent[key] });
      try {
        // Explicitly updated keys are saved even if never stored before. A
        // successful save reloads _storedKeys from the server.
        await this.save(keys, intent, expectedCategories);
      } catch (error) {
        // Appearance edits are drafts until Save. Roll back their applied values
        // on rejection so a failed request cannot masquerade as a saved layout.
        this.$patch(previousAppearance);
        throw error;
      } finally {
        for (const key of keys) {
          if (updates[key] === settled) {
            delete updates[key];
            delete optimistic[key];
          }
        }
        release();
      }
    },
  },
});
