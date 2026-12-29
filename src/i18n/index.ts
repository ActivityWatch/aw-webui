import { createI18n } from 'vue-i18n';
import moment from 'moment';
import 'moment/locale/ar';
import 'moment/locale/bn';
import 'moment/locale/de';
import 'moment/locale/es';
import 'moment/locale/fr';
import 'moment/locale/hi';
import 'moment/locale/id';
import 'moment/locale/ja';
import 'moment/locale/ko';
import 'moment/locale/pt-br';
import 'moment/locale/ru';
import 'moment/locale/sv';
import 'moment/locale/sw';
import 'moment/locale/uk';
import 'moment/locale/ur';
import 'moment/locale/zh-cn';
import 'moment/locale/zh-tw';

import en from './locales/en';

export type AppLocale =
  | 'ar'
  | 'bn'
  | 'de'
  | 'en'
  | 'es'
  | 'fr'
  | 'hi'
  | 'id'
  | 'ja'
  | 'ko'
  | 'pt-BR'
  | 'ru'
  | 'sv'
  | 'sw'
  | 'uk'
  | 'ur'
  | 'zh-CN'
  | 'zh-TW';

export const SUPPORTED: AppLocale[] = [
  'ar',
  'bn',
  'de',
  'en',
  'es',
  'fr',
  'hi',
  'id',
  'ja',
  'ko',
  'pt-BR',
  'ru',
  'sv',
  'sw',
  'uk',
  'ur',
  'zh-CN',
  'zh-TW',
];

/**
 * Each language's name in that language (its endonym), shown in the language picker
 * regardless of the active UI locale. Kept here, not in the locale files, so adding a
 * locale only touches this list instead of every locale file.
 */
export const LANGUAGE_NAMES: Record<AppLocale, string> = {
  ar: 'العربية',
  bn: 'বাংলা',
  de: 'Deutsch',
  en: 'English',
  es: 'Español',
  fr: 'Français',
  hi: 'हिन्दी',
  id: 'Bahasa Indonesia',
  ja: '日本語',
  ko: '한국어',
  'pt-BR': 'Português (Brasil)',
  ru: 'Русский',
  sv: 'Svenska',
  sw: 'Kiswahili',
  uk: 'Українська',
  ur: 'اردو',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
};

export function isAppLocale(value: string | null | undefined): value is AppLocale {
  return SUPPORTED.includes(value as AppLocale);
}

const HTML_LANG: Record<AppLocale, string> = {
  ar: 'ar',
  bn: 'bn',
  de: 'de',
  en: 'en',
  es: 'es',
  fr: 'fr',
  hi: 'hi',
  id: 'id',
  ja: 'ja',
  ko: 'ko',
  'pt-BR': 'pt-BR',
  ru: 'ru',
  sv: 'sv',
  sw: 'sw',
  uk: 'uk',
  ur: 'ur',
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
};

/**
 * Chinese browser tags: an explicit script subtag wins over the region, so `zh-Hans-TW`
 * stays Simplified and `zh-Hant-CN` gets Traditional. Without a script, the Traditional
 * regions (TW, HK, MO) get zh-TW; bare `zh` and every other region keep zh-CN. zh-TW is
 * Taiwan wording; HK/MO users get it as the nearest Traditional-script dictionary.
 */
function detectChineseLocale(lang: string): AppLocale {
  const subtags = lang.split(/[-_]/).slice(1);
  if (subtags.includes('hant')) return 'zh-TW';
  if (subtags.includes('hans')) return 'zh-CN';
  if (subtags.some(t => t === 'tw' || t === 'hk' || t === 'mo')) return 'zh-TW';
  return 'zh-CN';
}

function detectBrowserLocale(): AppLocale | null {
  if (typeof navigator === 'undefined') {
    return null;
  }
  const lang = (navigator.language || '').toLowerCase();
  if (lang.startsWith('ar')) return 'ar';
  if (lang.startsWith('bn')) return 'bn';
  if (lang.startsWith('de')) return 'de';
  if (lang.startsWith('en')) return 'en';
  if (lang.startsWith('es')) return 'es';
  if (lang.startsWith('fr')) return 'fr';
  if (lang.startsWith('hi')) return 'hi';
  // 'in' is the legacy ISO 639 code that Java (and older Android WebViews) report.
  if (lang.startsWith('id') || lang === 'in' || lang.startsWith('in-')) return 'id';
  if (lang.startsWith('ja')) return 'ja';
  if (lang.startsWith('ko')) return 'ko';
  // Brazilian Portuguese is the only Portuguese variant; pt-PT users get it too.
  if (lang.startsWith('pt')) return 'pt-BR';
  if (lang.startsWith('ru')) return 'ru';
  if (lang.startsWith('sv')) return 'sv';
  if (lang.startsWith('sw')) return 'sw';
  if (lang.startsWith('uk')) return 'uk';
  if (lang.startsWith('ur')) return 'ur';
  if (lang.startsWith('zh')) return detectChineseLocale(lang);
  return null;
}

export function getInitialLocale(): AppLocale {
  try {
    const saved = localStorage.getItem('locale');
    if (saved !== null && isAppLocale(saved)) {
      return saved;
    }
  } catch {
    /* ignore */
  }
  return detectBrowserLocale() ?? 'en';
}

const MOMENT_LOCALE: Record<AppLocale, string> = {
  ar: 'ar',
  bn: 'bn',
  de: 'de',
  en: 'en',
  es: 'es',
  fr: 'fr',
  hi: 'hi',
  id: 'id',
  ja: 'ja',
  ko: 'ko',
  'pt-BR': 'pt-br',
  ru: 'ru',
  sv: 'sv',
  sw: 'sw',
  uk: 'uk',
  ur: 'ur',
  'zh-CN': 'zh-cn',
  'zh-TW': 'zh-tw',
};

interface LocaleDictionary {
  [key: string]: string | LocaleDictionary;
}

const initialLocale = getInitialLocale();

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale: initialLocale,
  fallbackLocale: 'en',
  // Other locales are code-split and added by loadLocaleMessages() on first use.
  messages: { en } as Record<string, LocaleDictionary>,
  missingWarn: process.env.NODE_ENV !== 'production',
  fallbackWarn: process.env.NODE_ENV !== 'production',
});

// Code-split: each locale is its own chunk, so the main bundle carries only English
// (the fallback) and grows by nothing when a language is added. One static import()
// per locale, so the bundler can see every chunk.
const LOADERS: Record<Exclude<AppLocale, 'en'>, () => Promise<{ default: LocaleDictionary }>> = {
  ar: () => import('./locales/ar'),
  bn: () => import('./locales/bn'),
  de: () => import('./locales/de'),
  es: () => import('./locales/es'),
  fr: () => import('./locales/fr'),
  hi: () => import('./locales/hi'),
  id: () => import('./locales/id'),
  ja: () => import('./locales/ja'),
  ko: () => import('./locales/ko'),
  'pt-BR': () => import('./locales/pt-BR'),
  ru: () => import('./locales/ru'),
  sv: () => import('./locales/sv'),
  sw: () => import('./locales/sw'),
  uk: () => import('./locales/uk'),
  ur: () => import('./locales/ur'),
  'zh-CN': () => import('./locales/zh-CN'),
  'zh-TW': () => import('./locales/zh-TW'),
};

function isLoaded(locale: AppLocale): boolean {
  return locale === 'en' || i18n.global.availableLocales.includes(locale);
}

/** Fetch a locale's messages into i18n if they are not loaded yet. */
export async function loadLocaleMessages(locale: AppLocale): Promise<void> {
  if (isLoaded(locale)) return;
  const messages = (await LOADERS[locale]()).default;
  i18n.global.setLocaleMessage(locale, messages);
}

// moment's `ur` locale already formats with Western digits, so it needs no override.
// moment's `ar` locale renders Arabic-Indic digits, while the translated UI strings
// and every number the app formats itself use Western digits. Keep dates consistent.
// updateLocale also activates `ar` globally, so it must run before the line below.
moment.updateLocale('ar', {
  preparse: (s: string) => s,
  postformat: (s: string) => s,
});

// moment's `hi` locale renders Devanagari digits, while CLDR's default number
// system for Hindi (and the rest of this UI) is Latin digits. Keep dates consistent.
// updateLocale also activates `hi` globally, so it must run before the line below.
moment.updateLocale('hi', {
  preparse: (s: string) => s,
  postformat: (s: string) => s,
});

// moment's `bn` locale renders Bengali digits, while the translated UI strings
// and every number the app formats itself use Western digits. Keep dates consistent.
moment.updateLocale('bn', {
  preparse: (s: string) => s,
  postformat: (s: string) => s,
});

// One entry per line (prettier would join them), so RTL locale PRs never edit the same line.
// prettier-ignore
const RTL_LOCALES: AppLocale[] = [
  'ar',
  'ur',
];

export function isRtlLocale(locale: AppLocale): boolean {
  return RTL_LOCALES.includes(locale);
}

function applyDocumentLocale(locale: AppLocale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = HTML_LANG[locale];
  document.documentElement.dir = isRtlLocale(locale) ? 'rtl' : 'ltr';
}

export function getAppLocale(): string {
  return i18n.global.locale.value;
}

moment.locale(MOMENT_LOCALE[initialLocale]);
applyDocumentLocale(initialLocale);

// Restores moment's global locale to the app locale after a library changed it.
// vis-timeline calls moment.locale(navigator.languages) when its module is first
// evaluated, which happens lazily on the first timeline render (#1324).
export function restoreMomentLocale(): void {
  moment.locale(MOMENT_LOCALE[isAppLocale(getAppLocale()) ? getAppLocale() : 'en']);
}

/** Resolves once the initial locale's messages are loaded. Mount the app after it. */
export const initialLocaleReady: Promise<void> = loadLocaleMessages(initialLocale).catch(err => {
  console.error(`Failed to load the ${initialLocale} locale, using English`, err);
  // Leave a language the user switched to in the meantime alone.
  if (getAppLocale() !== initialLocale) return;
  i18n.global.locale.value = 'en';
  moment.locale(MOMENT_LOCALE.en);
  applyDocumentLocale('en');
});

// Counts switches so a slow locale fetch cannot overwrite a newer choice.
let localeSwitch = 0;
// The newest switch's result, so superseded calls can resolve to it.
let latestSwitch: Promise<AppLocale> = Promise.resolve(initialLocale);

function applyAppLocale(locale: AppLocale): void {
  i18n.global.locale.value = locale;
  moment.locale(MOMENT_LOCALE[locale]);
  applyDocumentLocale(locale);
  try {
    localStorage.setItem('locale', locale);
  } catch {
    /* ignore */
  }
}

/**
 * Switch the UI language. An already-loaded locale switches synchronously; otherwise
 * its messages are fetched first, and the returned promise resolves once the switch
 * is applied. If the fetch fails, the current language stays.
 *
 * Resolves to the locale that is actually applied afterwards, which is the requested
 * one on success, the previous one when the fetch failed, and a newer choice when this
 * call was superseded. Callers that mirror the locale in their own state must use the
 * resolved value, not the requested one, or they will disagree with the UI.
 */
export function setAppLocale(locale: string): Promise<AppLocale> {
  const next = isAppLocale(locale) ? locale : 'en';
  const thisSwitch = ++localeSwitch;
  if (isLoaded(next)) {
    applyAppLocale(next);
    return (latestSwitch = Promise.resolve(next));
  }
  // A superseded call resolves to whatever the newest call ends up applying, never to
  // the language shown while that newer fetch is still in flight.
  const settle = (): Promise<AppLocale> =>
    thisSwitch === localeSwitch ? Promise.resolve(getAppLocale() as AppLocale) : latestSwitch;
  return (latestSwitch = loadLocaleMessages(next).then(
    () => {
      if (thisSwitch === localeSwitch) applyAppLocale(next);
      return settle();
    },
    err => {
      console.error(`Failed to load the ${next} locale`, err);
      return settle();
    }
  ));
}
