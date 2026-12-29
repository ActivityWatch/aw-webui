describe('i18n', () => {
  const loadI18n = async () => {
    jest.resetModules();
    const mod = require('~/i18n');
    await mod.initialLocaleReady;
    return mod;
  };

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('lang');
    document.documentElement.removeAttribute('dir');
  });

  afterEach(() => {
    jest.resetModules();
  });

  test('isAppLocale accepts supported locales only', async () => {
    const { isAppLocale } = await loadI18n();
    expect(isAppLocale('en')).toBe(true);
    expect(isAppLocale('uk')).toBe(true);
    expect(isAppLocale('de')).toBe(true);
    expect(isAppLocale('ru')).toBe(true);
    expect(isAppLocale('zh-CN')).toBe(true);
    expect(isAppLocale('es')).toBe(true);
    expect(isAppLocale('ar')).toBe(true);
    expect(isAppLocale('hi')).toBe(true);
    expect(isAppLocale('ur')).toBe(true);
    expect(isAppLocale('ja')).toBe(true);
    expect(isAppLocale('ja-JP')).toBe(false);
    expect(isAppLocale('fr')).toBe(true);
    expect(isAppLocale('fr-FR')).toBe(false);
    expect(isAppLocale('pt-BR')).toBe(true);
    expect(isAppLocale('pt')).toBe(false);
    expect(isAppLocale('bn')).toBe(true);
    expect(isAppLocale('bn-BD')).toBe(false);
    expect(isAppLocale('id')).toBe(true);
    expect(isAppLocale('id-ID')).toBe(false);
    expect(isAppLocale('sw')).toBe(true);
    expect(isAppLocale('ko')).toBe(true);
    expect(isAppLocale('ko-KR')).toBe(false);
    expect(isAppLocale('zh-TW')).toBe(true);
    expect(isAppLocale('zh-Hant')).toBe(false);
    expect(isAppLocale('')).toBe(false);
    expect(isAppLocale(null)).toBe(false);
  });

  test('initial locale comes from localStorage when valid', async () => {
    localStorage.setItem('locale', 'uk');
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('uk');
  });

  test('initial locale detects browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'de-DE',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('de');
  });

  test('initial locale detects Chinese browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'zh-CN',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('zh-CN');
  });

  test('initial locale detects Spanish browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'es-MX',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('es');
  });

  test('setAppLocale switches to Spanish messages', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('es');
    expect(i18n.global.locale.value).toBe('es');
    expect(i18n.global.t('common.save')).not.toBe('Save');
    expect(document.documentElement.lang).toBe('es');
    expect(localStorage.getItem('locale')).toBe('es');
  });

  test('initial Arabic locale sets lang and rtl direction on load', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'ar-EG',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('ar');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  test('switching to Arabic sets rtl and switching back restores ltr', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('ar');
    expect(i18n.global.locale.value).toBe('ar');
    expect(i18n.global.t('common.save')).not.toBe('Save');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(localStorage.getItem('locale')).toBe('ar');
    await setAppLocale('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  test('Arabic dates keep Western digits', async () => {
    const { setAppLocale } = await loadI18n();
    const moment = require('moment');
    await setAppLocale('ar');
    expect(moment.locale()).toBe('ar');
    const formatted = moment('2026-10-19T19:23:00').format('LLLL');
    expect(formatted).toContain('19');
    expect(formatted).not.toMatch(/[٠-٩]/);
  });

  test('initial locale detects Hindi browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'hi-IN',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('hi');
  });

  test('setAppLocale switches to Hindi messages', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('hi');
    expect(i18n.global.locale.value).toBe('hi');
    expect(i18n.global.t('common.save')).not.toBe('Save');
    expect(document.documentElement.lang).toBe('hi');
    expect(localStorage.getItem('locale')).toBe('hi');
  });

  test('Hindi dates keep Latin digits', async () => {
    const { setAppLocale } = await loadI18n();
    const moment = require('moment');
    await setAppLocale('hi');
    expect(moment.locale()).toBe('hi');
    const formatted = moment('2026-10-19T19:23:00').format('LLLL');
    expect(formatted).toContain('19');
    expect(formatted).not.toMatch(/[०-९]/);
  });

  test('every supported locale has one endonym, independent of the UI locale', async () => {
    const { LANGUAGE_NAMES, SUPPORTED } = await loadI18n();
    expect(Object.keys(LANGUAGE_NAMES)).toEqual(SUPPORTED);
    expect(LANGUAGE_NAMES.ar).toBe('العربية');
    expect(LANGUAGE_NAMES.ja).toBe('日本語');
    expect(LANGUAGE_NAMES['pt-BR']).toBe('Português (Brasil)');
    expect(LANGUAGE_NAMES.ur).toBe('اردو');
  });

  test('initial locale detects Japanese browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'ja-JP',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('ja');
    expect(document.documentElement.lang).toBe('ja');
    expect(document.documentElement.dir).toBe('ltr');
  });

  test('saved Japanese preference wins over the browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'de-DE',
      configurable: true,
    });
    localStorage.setItem('locale', 'ja');
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('ja');
    expect(document.documentElement.lang).toBe('ja');
  });

  test('initial locale detects Indonesian browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'id-ID',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('id');
    expect(document.documentElement.lang).toBe('id');
    expect(document.documentElement.dir).toBe('ltr');
  });

  test.each(['in-ID', 'in', 'IN-id'])(
    'initial locale maps legacy %s browser language to Indonesian',
    async language => {
      Object.defineProperty(navigator, 'language', {
        value: language,
        configurable: true,
      });
      const { i18n } = await loadI18n();
      expect(i18n.global.locale.value).toBe('id');
      expect(document.documentElement.lang).toBe('id');
    }
  );

  test('saved Indonesian preference wins over browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'de-DE',
      configurable: true,
    });
    localStorage.setItem('locale', 'id');
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('id');
    expect(document.documentElement.lang).toBe('id');
    expect(document.documentElement.dir).toBe('ltr');
  });

  test('setAppLocale switches to Japanese messages', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('ja');
    expect(i18n.global.locale.value).toBe('ja');
    expect(i18n.global.t('common.save')).toBe('保存');
    expect(document.documentElement.lang).toBe('ja');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('locale')).toBe('ja');
  });

  test('switching from Arabic to Japanese restores ltr', async () => {
    const { setAppLocale } = await loadI18n();
    await setAppLocale('ar');
    expect(document.documentElement.dir).toBe('rtl');
    await setAppLocale('ja');
    expect(document.documentElement.lang).toBe('ja');
    expect(document.documentElement.dir).toBe('ltr');
  });

  test('Japanese dates use the ja Moment locale', async () => {
    const { setAppLocale } = await loadI18n();
    const moment = require('moment');
    await setAppLocale('ja');
    expect(moment.locale()).toBe('ja');
    const formatted = moment('2026-10-19T19:23:00').format('LL');
    expect(formatted).toBe('2026年10月19日');
    expect(moment('2026-10-19T19:23:00').format('dddd')).toBe('月曜日');
  });

  test('Japanese messages keep every interpolation placeholder from English', async () => {
    const en = require('~/i18n/locales/en').default;
    const ja = require('~/i18n/locales/ja').default;
    const placeholders = v => (v.match(/\{[^}]+\}/g) || []).sort();
    const walk = (a, b, path) => {
      for (const [k, v] of Object.entries(a)) {
        if (typeof v === 'string') {
          expect([path + k, placeholders(b[k] ?? '')]).toEqual([path + k, placeholders(v)]);
        } else {
          walk(v, b[k] ?? {}, path + k + '.');
        }
      }
    };
    walk(en, ja, '');
  });

  test('initial locale detects French browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'fr-CA',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('fr');
  });

  test('setAppLocale switches to French messages', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('fr');
    expect(i18n.global.locale.value).toBe('fr');
    expect(i18n.global.t('common.save')).not.toBe('Save');
    expect(document.documentElement.lang).toBe('fr');
    expect(localStorage.getItem('locale')).toBe('fr');
  });

  test('initial locale maps any Portuguese browser language to pt-BR', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'pt-PT',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('pt-BR');
  });

  test('setAppLocale switches to Brazilian Portuguese messages', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('pt-BR');
    expect(i18n.global.locale.value).toBe('pt-BR');
    expect(i18n.global.t('common.save')).not.toBe('Save');
    expect(document.documentElement.lang).toBe('pt-BR');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('locale')).toBe('pt-BR');
  });

  test('Brazilian Portuguese messages keep every interpolation placeholder from English', async () => {
    const en = require('~/i18n/locales/en').default;
    const ptBR = require('~/i18n/locales/pt-BR').default;
    const placeholders = v => (v.match(/\{[^}]+\}/g) || []).sort();
    const walk = (a, b, path) => {
      for (const [k, v] of Object.entries(a)) {
        if (typeof v === 'string') {
          expect([path + k, placeholders(b[k] ?? '')]).toEqual([path + k, placeholders(v)]);
        } else {
          walk(v, b[k] ?? {}, path + k + '.');
        }
      }
    };
    walk(en, ptBR, '');
  });

  test('setAppLocale switches to Indonesian messages', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('id');
    expect(i18n.global.locale.value).toBe('id');
    expect(i18n.global.t('common.save')).toBe('Simpan');
    expect(document.documentElement.lang).toBe('id');
    expect(localStorage.getItem('locale')).toBe('id');
  });

  test('every locale shows the Indonesian endonym', async () => {
    const { LANGUAGE_NAMES, SUPPORTED, setAppLocale } = await loadI18n();
    for (const locale of SUPPORTED) {
      await setAppLocale(locale);
      expect(LANGUAGE_NAMES.id).toBe('Bahasa Indonesia');
    }
  });

  test('switching from Arabic to Indonesian restores ltr', async () => {
    const { setAppLocale } = await loadI18n();
    await setAppLocale('ar');
    expect(document.documentElement.dir).toBe('rtl');
    await setAppLocale('id');
    expect(document.documentElement.lang).toBe('id');
    expect(document.documentElement.dir).toBe('ltr');
    await setAppLocale('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
  });

  test('Indonesian dates use Indonesian names and Western digits', async () => {
    const { setAppLocale } = await loadI18n();
    const moment = require('moment');
    await setAppLocale('id');
    expect(moment.locale()).toBe('id');
    // 2026-10-19 is a Monday
    const formatted = moment('2026-10-19T19:23:00').format('LLLL');
    expect(formatted).toContain('Senin');
    expect(formatted).toContain('Oktober');
    expect(formatted).toContain('19');
    // switching away from Arabic must not leak its digit overrides into id
    await setAppLocale('ar');
    await setAppLocale('id');
    expect(moment('2026-10-19T19:23:00').format('LLLL')).toBe(formatted);
  });

  test.each(['bn-BD', 'bn-IN', 'bn'])(
    'initial locale detects Bengali browser language %s',
    async tag => {
      Object.defineProperty(navigator, 'language', {
        value: tag,
        configurable: true,
      });
      const { i18n } = await loadI18n();
      expect(i18n.global.locale.value).toBe('bn');
      expect(document.documentElement.lang).toBe('bn');
      expect(document.documentElement.dir).toBe('ltr');
    }
  );

  test('saved Bengali locale wins over browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'de-DE',
      configurable: true,
    });
    localStorage.setItem('locale', 'bn');
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('bn');
  });

  test('setAppLocale switches to Bengali messages and persists', async () => {
    const { setAppLocale, i18n, LANGUAGE_NAMES } = await loadI18n();
    await setAppLocale('bn');
    expect(i18n.global.locale.value).toBe('bn');
    expect(LANGUAGE_NAMES.bn).toBe('বাংলা');
    expect(i18n.global.t('common.save')).not.toBe('Save');
    expect(document.documentElement.lang).toBe('bn');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('locale')).toBe('bn');
  });

  // The total-time alert matches the literal category "All" (aw-notify-rs and
  // aw-android compare it verbatim), so the help must not translate it.
  // zh-CN instead says to leave the field empty, which saves "All".
  test('notification help names the literal All category in every locale', async () => {
    const { setAppLocale, i18n, SUPPORTED } = await loadI18n();
    for (const locale of SUPPORTED) {
      if (locale === 'zh-CN') continue;
      await setAppLocale(locale);
      expect([locale, i18n.global.t('settings.notifications.categoryHelp')]).toEqual([
        locale,
        expect.stringMatching(/\bAll\b/),
      ]);
    }
  });

  test('Bengali notification help preserves the literal total-time category', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('bn');
    expect(i18n.global.t('settings.notifications.categoryHelp')).toContain('"All"');
  });

  test('switching from Arabic to Bengali restores ltr', async () => {
    const { setAppLocale } = await loadI18n();
    await setAppLocale('ar');
    expect(document.documentElement.dir).toBe('rtl');
    await setAppLocale('bn');
    expect(document.documentElement.lang).toBe('bn');
    expect(document.documentElement.dir).toBe('ltr');
  });

  test('initial Arabic locale switches live to Bengali with ltr', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'ar-EG',
      configurable: true,
    });
    const { setAppLocale } = await loadI18n();
    expect(document.documentElement.dir).toBe('rtl');
    await setAppLocale('bn');
    expect(document.documentElement.dir).toBe('ltr');
  });

  test('Bengali dates use Bengali month names with Western digits', async () => {
    const { setAppLocale } = await loadI18n();
    const moment = require('moment');
    await setAppLocale('bn');
    expect(moment.locale()).toBe('bn');
    const m = moment('2026-10-19T19:23:00');
    expect(m.format('MMMM')).toBe('অক্টোবর');
    const formatted = m.format('LLLL');
    expect(formatted).toContain('অক্টোবর');
    expect(formatted).toContain('19');
    expect(formatted).toContain('2026');
    expect(formatted).not.toMatch(/[০-৯]/);
  });

  test.each(['ur-PK', 'ur-IN', 'ur'])(
    'initial locale detects Urdu browser language %s',
    async lang => {
      Object.defineProperty(navigator, 'language', {
        value: lang,
        configurable: true,
      });
      const { i18n } = await loadI18n();
      expect(i18n.global.locale.value).toBe('ur');
      expect(document.documentElement.lang).toBe('ur');
      expect(document.documentElement.dir).toBe('rtl');
    }
  );

  test('initial Urdu locale comes from localStorage', async () => {
    localStorage.setItem('locale', 'ur');
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('ur');
    expect(document.documentElement.lang).toBe('ur');
    expect(document.documentElement.dir).toBe('rtl');
  });

  test('switching ur -> en -> ur toggles lang, dir and persists the locale', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('ur');
    expect(i18n.global.locale.value).toBe('ur');
    expect(i18n.global.t('common.save')).not.toBe('Save');
    expect(document.documentElement.lang).toBe('ur');
    expect(document.documentElement.dir).toBe('rtl');
    expect(localStorage.getItem('locale')).toBe('ur');
    await setAppLocale('en');
    expect(i18n.global.locale.value).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('locale')).toBe('en');
    await setAppLocale('ur');
    expect(document.documentElement.lang).toBe('ur');
    expect(document.documentElement.dir).toBe('rtl');
    expect(localStorage.getItem('locale')).toBe('ur');
  });

  test('Urdu notification help preserves the total-time category sentinel', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('ur');
    expect(i18n.global.t('settings.notifications.categoryHelp')).toContain('"All"');
  });

  test('Urdu dates use Urdu month names and Western digits', async () => {
    const { setAppLocale } = await loadI18n();
    const moment = require('moment');
    await setAppLocale('ur');
    expect(moment.locale()).toBe('ur');
    const formatted = moment('2026-10-19T19:23:00').format('LLLL');
    expect(formatted).toContain('اکتوبر');
    expect(formatted).toContain('2026');
    expect(formatted).toContain('19');
    expect(formatted).not.toMatch(/[٠-٩۰-۹]/);
  });

  test('initial locale falls back to en', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'it-IT',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('en');
  });

  test('setAppLocale updates i18n, moment, document, and storage', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('zh-CN');
    expect(i18n.global.locale.value).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(localStorage.getItem('locale')).toBe('zh-CN');
  });

  test('initial locale detects Swahili browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'sw-KE',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('sw');
  });

  test('setAppLocale switches to Swahili messages', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('sw');
    expect(i18n.global.locale.value).toBe('sw');
    expect(i18n.global.t('common.save')).toBe('Hifadhi');
    expect(document.documentElement.lang).toBe('sw');
    expect(localStorage.getItem('locale')).toBe('sw');
  });

  test('initial locale detects Korean browser language', async () => {
    Object.defineProperty(navigator, 'language', {
      value: 'ko-KR',
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe('ko');
  });

  test('setAppLocale switches to Korean messages', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('ko');
    expect(i18n.global.locale.value).toBe('ko');
    expect(i18n.global.t('common.save')).toBe('저장');
    expect(document.documentElement.lang).toBe('ko');
    expect(localStorage.getItem('locale')).toBe('ko');
  });

  test.each([
    ['zh-TW', 'zh-TW'],
    ['zh-HK', 'zh-TW'],
    ['zh-MO', 'zh-TW'],
    ['zh-Hant', 'zh-TW'],
    ['zh-Hant-TW', 'zh-TW'],
    ['zh-Hant-HK', 'zh-TW'],
    ['zh-Hant-CN', 'zh-TW'],
    ['zh-Hans', 'zh-CN'],
    ['zh-Hans-TW', 'zh-CN'],
    ['zh-Hans-HK', 'zh-CN'],
    ['zh-Hans-CN', 'zh-CN'],
    ['zh', 'zh-CN'],
    ['zh-CN', 'zh-CN'],
    ['zh-SG', 'zh-CN'],
  ])('initial locale maps Chinese browser language %s to %s', async (tag, expected) => {
    Object.defineProperty(navigator, 'language', {
      value: tag,
      configurable: true,
    });
    const { i18n } = await loadI18n();
    expect(i18n.global.locale.value).toBe(expected);
    expect(document.documentElement.lang).toBe(expected);
    expect(document.documentElement.dir).toBe('ltr');
  });

  test.each(['zh-CN', 'zh-TW'])(
    'saved %s preference wins over a Chinese browser language of the other script',
    async saved => {
      Object.defineProperty(navigator, 'language', {
        value: saved === 'zh-CN' ? 'zh-Hant-TW' : 'zh-Hans-CN',
        configurable: true,
      });
      localStorage.setItem('locale', saved);
      const { i18n } = await loadI18n();
      expect(i18n.global.locale.value).toBe(saved);
      expect(document.documentElement.lang).toBe(saved);
    }
  );

  test('setAppLocale switches to Traditional Chinese messages and persists', async () => {
    const { setAppLocale, i18n, LANGUAGE_NAMES } = await loadI18n();
    await setAppLocale('zh-TW');
    expect(i18n.global.locale.value).toBe('zh-TW');
    expect(LANGUAGE_NAMES['zh-TW']).toBe('繁體中文');
    expect(i18n.global.t('common.save')).toBe('儲存');
    expect(document.documentElement.lang).toBe('zh-TW');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('locale')).toBe('zh-TW');
  });

  test('switching zh-CN -> zh-TW -> zh-CN changes messages without mixing scripts', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('zh-CN');
    const simplified = i18n.global.t('common.save');
    await setAppLocale('zh-TW');
    expect(i18n.global.t('common.save')).not.toBe(simplified);
    await setAppLocale('zh-CN');
    expect(i18n.global.t('common.save')).toBe(simplified);
  });

  test('switching from Arabic to Traditional Chinese restores ltr', async () => {
    const { setAppLocale } = await loadI18n();
    await setAppLocale('ar');
    expect(document.documentElement.dir).toBe('rtl');
    await setAppLocale('zh-TW');
    expect(document.documentElement.lang).toBe('zh-TW');
    expect(document.documentElement.dir).toBe('ltr');
  });

  test.each(['livenessRunning', 'livenessStopped', 'livenessNever'])(
    'Traditional Chinese translates notification status %s without English fallback',
    async key => {
      const { setAppLocale, i18n } = await loadI18n();
      await setAppLocale('zh-TW');
      const path = `settings.notifications.${key}`;
      expect(i18n.global.te(path, 'zh-TW')).toBe(true);
      expect(i18n.global.t(path)).not.toBe(i18n.global.t(path, {}, { locale: 'en' }));
    }
  );

  test('Traditional Chinese falls back to English, not Simplified Chinese', async () => {
    const { i18n } = await loadI18n();
    expect(i18n.global.fallbackLocale.value).toBe('en');
  });

  test('Traditional Chinese dates use the zh-tw Moment locale', async () => {
    const { setAppLocale } = await loadI18n();
    const moment = require('moment');
    await setAppLocale('zh-TW');
    expect(moment.locale()).toBe('zh-tw');
    // 2026-10-19 is a Monday
    expect(moment('2026-10-19T19:23:00').format('LL')).toBe('2026年10月19日');
    expect(moment('2026-10-19T19:23:00').format('dddd')).toBe('星期一');
    // switching away from Arabic must not leak its digit overrides into zh-tw
    await setAppLocale('ar');
    await setAppLocale('zh-TW');
    expect(moment('2026-10-19T19:23:00').format('LL')).toBe('2026年10月19日');
  });

  test('Traditional Chinese messages keep every interpolation placeholder from English', async () => {
    const en = require('~/i18n/locales/en').default;
    const zhTW = require('~/i18n/locales/zh-TW').default;
    const placeholders = v => (v.match(/\{[^}]+\}/g) || []).sort();
    const walk = (a, b, path) => {
      for (const [k, v] of Object.entries(a)) {
        if (typeof v === 'string') {
          expect([path + k, placeholders(b[k] ?? '')]).toEqual([path + k, placeholders(v)]);
        } else {
          walk(v, b[k] ?? {}, path + k + '.');
        }
      }
    };
    walk(en, zhTW, '');
  });

  test('setAppLocale falls back to en for invalid locale', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    await setAppLocale('not-a-locale');
    expect(i18n.global.locale.value).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem('locale')).toBe('en');
  });

  test('other locales than English load on first use', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    expect(i18n.global.availableLocales).not.toContain('de');
    await setAppLocale('de');
    expect(i18n.global.availableLocales).toContain('de');
    expect(i18n.global.t('nav.timeline')).toBe('Zeitleiste');
  });

  test('a slower locale fetch does not overwrite a newer choice', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    const deSwitch = setAppLocale('de');
    await setAppLocale('en');
    await deSwitch;
    expect(i18n.global.locale.value).toBe('en');
    expect(localStorage.getItem('locale')).toBe('en');
  });

  test('a superseded switch resolves to the newest choice, not the language still showing', async () => {
    const { setAppLocale, i18n } = await loadI18n();
    // Neither chunk is loaded; `de` settles first while `fr` is still in flight.
    const de = setAppLocale('de');
    const fr = setAppLocale('fr');
    await expect(Promise.all([de, fr])).resolves.toEqual(['fr', 'fr']);
    expect(i18n.global.locale.value).toBe('fr');
  });

  describe('when a locale chunk fails to download', () => {
    let consoleError: jest.SpyInstance;

    beforeEach(() => {
      jest.doMock('~/i18n/locales/de', () => {
        throw new Error('offline');
      });
      consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
      jest.dontMock('~/i18n/locales/de');
      consoleError.mockRestore();
    });

    test('startup falls back to English', async () => {
      localStorage.setItem('locale', 'de');
      const { i18n } = await loadI18n();
      expect(i18n.global.locale.value).toBe('en');
      expect(i18n.global.t('nav.timeline')).toBe('Timeline');
      expect(document.documentElement.lang).toBe('en');
      expect(require('moment').locale()).toBe('en');
      expect(consoleError).toHaveBeenCalled();
    });

    test('resolves to the locale actually applied, not the one requested', async () => {
      localStorage.setItem('locale', 'sv');
      const { setAppLocale, i18n } = await loadI18n();
      // A failed download leaves `sv` applied, so the caller must not assume `de`.
      await expect(setAppLocale('de')).resolves.toBe('sv');
      expect(i18n.global.locale.value).toBe('sv');
      // A bundled locale applies synchronously and resolves to itself.
      await expect(setAppLocale('en')).resolves.toBe('en');
    });

    test('a later switch keeps the current language', async () => {
      localStorage.setItem('locale', 'sv');
      const { setAppLocale, i18n } = await loadI18n();
      await setAppLocale('de');
      expect(i18n.global.locale.value).toBe('sv');
      expect(i18n.global.availableLocales).not.toContain('de');
      expect(document.documentElement.lang).toBe('sv');
      expect(document.documentElement.dir).toBe('ltr');
      expect(require('moment').locale()).toBe('sv');
      expect(localStorage.getItem('locale')).toBe('sv');
      expect(consoleError).toHaveBeenCalled();
    });
  });
});
