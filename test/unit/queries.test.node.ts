/**
 * Tests for browser app name regex patterns in queries.ts.
 *
 * The patterns in browser_appname_regex replaced exhaustive exact-match lists that were
 * previously hardcoded in browser_appnames. Every app name that was in the old lists is
 * tested here as a regression guard. If a real-world app name is discovered that doesn't
 * match, add it to the relevant test below AND update the regex pattern in queries.ts.
 *
 * Historical exact-match lists (pre-regex):
 *
 *   Chrome:   'Google Chrome', 'Google-chrome', 'Chrome.exe', 'chrome.exe',
 *             'google-chrome-stable', 'Chromium', 'Chromium-browser', 'chromium-browser',
 *             'Chromium-browser-chromium', 'Chromium.exe', 'chromium.exe',
 *             'Google-chrome-beta', 'Google-chrome-unstable'
 *             (Flatpak app IDs retained as exact: 'com.google.Chrome', 'com.google.ChromeDev',
 *              'org.chromium.Chromium')
 *             Chromium forks that report through the chrome extension bucket (#927):
 *             'Arc', 'arc.exe', 'Arc.exe', 'Dia', 'Dia.exe'
 *             (macOS bundle ID retained as exact: 'company.thebrowser.dia')
 *             Helium running the Chrome Web Store extension build (#898):
 *             'Helium', 'helium.exe'
 *             Ungoogled Chromium, which also runs the Chrome Web Store extension
 *             build but whose process name does not start with 'chromium':
 *             'ungoogled-chromium', 'ungoogled_chromium', 'Ungoogled Chromium',
 *             'ungoogled-chromium-bin'
 *
 *   Firefox:  'Firefox', 'Firefox.exe', 'firefox', 'firefox.exe',
 *             'Firefox Developer Edition', 'firefoxdeveloperedition',
 *             'Firefox-esr', 'Firefox Beta', 'Nightly', 'firefox-aurora', 'firefox-trunk-dev',
 *             'LibreWolf-Portable.exe', 'LibreWolf', 'LibreWolf.exe', 'Librewolf', 'Librewolf.exe',
 *             'librewolf', 'librewolf.exe', 'librewolf-default',
 *             'Waterfox', 'Waterfox.exe', 'waterfox', 'waterfox.exe'
 *             (Flatpak app IDs retained as exact: 'org.mozilla.firefox',
 *              'io.gitlab.librewolf-community', 'net.waterfox.waterfox')
 *
 *   Opera:    'opera.exe', 'Opera.exe', 'Opera'
 *             (Flatpak app ID retained: 'com.opera.Opera')
 *
 *   Brave:    'Brave-browser', 'brave-browser', 'Brave Browser', 'brave.exe', 'Brave.exe'
 *             (Flatpak app ID retained: 'com.brave.Browser')
 *
 *   Edge:     'msedge.exe', 'Microsoft Edge', 'Microsoft Edge Beta',
 *             'Microsoft-Edge-Stable', 'Microsoft-edge', 'microsoft-edge',
 *             'microsoft-edge-beta', 'microsoft-edge-dev'
 *             (Flatpak app IDs retained: 'com.microsoft.Edge', 'com.microsoft.EdgeDev')
 *
 *   Arc:      'arc.exe', 'Arc.exe', 'Arc'
 *             (also matched by the chrome pattern, since Arc reports to the chrome bucket
 *              unless the browser name is overridden in the extension settings)
 *
 *   Vivaldi:  'Vivaldi-stable', 'Vivaldi-snapshot', 'vivaldi.exe', 'Vivaldi.exe', 'Vivaldi'
 *             (Flatpak app ID retained: 'com.vivaldi.Vivaldi')
 *
 *   Orion:    'Orion'
 *
 *   Yandex:   'Yandex'
 *             (Flatpak app ID retained: 'ru.yandex.Browser')
 *
 *   Zen:      'Zen', 'Zen Browser', 'Zen-browser', 'zen', 'zen browser', 'zen-browser',
 *             'zen.exe', 'Zen.exe'
 *             (Flatpak app ID retained: 'app.zen_browser.zen')
 *
 *   Floorp:   'Floorp', 'floorp.exe', 'Floorp.exe', 'floorp'
 *             (Flatpak app ID retained: 'one.ablaze.floorp')
 */

import {
  analysisContextQuery,
  appQuery,
  browser_appname_regex,
  browser_appnames,
  activityQuery,
  androidBrowserQuery,
  browserOnlyQuery,
  browserSearchQuery,
  canonicalEvents,
  categoriesForQuery,
  categoryQuery,
  chromeAppnameRegex,
  editorActivityQuery,
  escape_doublequote,
  jsonForQuery,
  fullDesktopQuery,
  multideviceQuery,
  canonicalMultideviceEvents,
  querystr_to_array,
  replaceOutsideStrings,
} from '~/queries';
import type { DesktopQueryParams, MultiQueryParams } from '~/queries';
import type { Rule } from '~/util/classes';

// Convert ActivityWatch (?i) patterns to JS RegExp with i flag for testing.
// AW server uses Python-style (?i) inline flag; JS uses RegExp 'i' flag instead.
function toRegex(pattern: string): RegExp {
  const stripped = pattern.replace(/^\(\?i\)/, '');
  return new RegExp(stripped, 'i');
}

describe('browser_appname_regex', () => {
  test('chrome pattern matches all known Chrome/Chromium app names', () => {
    const re = toRegex(browser_appname_regex.chrome);
    // Every entry from the old exact-match list
    const knownNames = [
      'Google Chrome',
      'Google-chrome',
      'Chrome.exe',
      'chrome.exe',
      'google-chrome-stable',
      'Google_Chrome',
      'Chromium',
      'Chromium-browser',
      'chromium-browser',
      'Chromium-browser-chromium',
      'Chromium.exe',
      'chromium.exe',
      'Google-chrome-beta',
      'Google-chrome-unstable',
      // Chromium forks that report through the chrome extension bucket (#927)
      'Arc',
      'arc.exe',
      'Arc.exe',
      'Dia',
      'Dia.exe',
      // Helium running the Chrome Web Store extension build (#898)
      'Helium',
      'helium.exe',
      // Ungoogled Chromium via the Chrome Web Store extension build; its process
      // name does not start with 'chromium' so the base alternatives miss it.
      'ungoogled-chromium',
      'ungoogled_chromium',
      'Ungoogled Chromium',
      'ungoogled-chromium-bin',
    ];
    for (const name of knownNames) {
      expect(re.test(name)).toBe(true);
    }
  });

  test('chrome pattern does not false-positive', () => {
    const re = toRegex(browser_appname_regex.chrome);
    // Flatpak / bundle IDs are in the exact list, not matched by regex
    expect(re.test('com.google.Chrome')).toBe(false);
    expect(re.test('company.thebrowser.dia')).toBe(false);
    expect(re.test('Slack')).toBe(false);
    expect(re.test('Electron')).toBe(false);
    // The fork alternatives are anchored, so names merely starting with them don't match
    expect(re.test('archive')).toBe(false);
    expect(re.test('arcade')).toBe(false);
    expect(re.test('Dialog')).toBe(false);
    expect(re.test('Heliumburger')).toBe(false);
  });

  test('chrome exact list includes the Dia macOS bundle id', () => {
    expect(browser_appnames.chrome).toContain('company.thebrowser.dia');
  });

  test('chromeAppnameRegex only drops forks that have a dedicated bucket', () => {
    const noArc = toRegex(chromeAppnameRegex(['arc']));
    expect(noArc.test('Arc')).toBe(false);
    expect(noArc.test('arc.exe')).toBe(false);
    expect(noArc.test('Dia')).toBe(true);
    expect(noArc.test('Dia.exe')).toBe(true);
    expect(noArc.test('Google Chrome')).toBe(true);

    const noDia = toRegex(chromeAppnameRegex(['dia']));
    expect(noDia.test('Dia')).toBe(false);
    expect(noDia.test('Arc')).toBe(true);

    const both = toRegex(chromeAppnameRegex(['arc', 'dia']));
    expect(both.test('Arc')).toBe(false);
    expect(both.test('Dia')).toBe(false);
    expect(both.test('Chrome')).toBe(true);

    const noHelium = toRegex(chromeAppnameRegex(['helium']));
    expect(noHelium.test('Helium')).toBe(false);
    expect(noHelium.test('helium.exe')).toBe(false);
    expect(noHelium.test('Arc')).toBe(true);
    expect(noHelium.test('Google Chrome')).toBe(true);

    expect(chromeAppnameRegex()).toBe(browser_appname_regex.chrome);
  });

  test('firefox pattern matches all known Firefox/LibreWolf/Waterfox app names', () => {
    const re = toRegex(browser_appname_regex.firefox);
    // Every entry from the old exact-match list
    const knownNames = [
      'Firefox',
      'Firefox.exe',
      'firefox',
      'firefox.exe',
      'Firefox Developer Edition',
      'firefoxdeveloperedition',
      'Firefox-esr',
      'firefox-esr-esr140', // versioned ESR (issue #749)
      'Firefox Beta',
      'Nightly',
      'firefox-aurora',
      'firefox-trunk-dev',
      'LibreWolf-Portable.exe',
      'LibreWolf',
      'LibreWolf.exe',
      'Librewolf',
      'Librewolf.exe',
      'librewolf',
      'librewolf.exe',
      'librewolf-default',
      'Waterfox',
      'Waterfox.exe',
      'waterfox',
      'waterfox.exe',
    ];
    for (const name of knownNames) {
      expect(re.test(name)).toBe(true);
    }
  });

  test('firefox pattern matches Zen when it reports to a Firefox web watcher bucket', () => {
    const re = toRegex(browser_appname_regex.firefox);
    expect(re.test('Zen')).toBe(true);
    expect(re.test('Zen Browser')).toBe(true);
    expect(re.test('app.zen_browser.zen')).toBe(true);
    expect(re.test('appXzen_browserYzen')).toBe(false);
    expect(re.test('app.zen_browser.zen.helper')).toBe(false);
  });

  test.each(['zenity', 'Zenmap', 'Citizen', 'Zen Browser Helper'])(
    'Firefox and Zen patterns do not match unrelated app %s',
    name => {
      expect(toRegex(browser_appname_regex.firefox).test(name)).toBe(false);
      expect(toRegex(browser_appname_regex.zen).test(name)).toBe(false);
    }
  );

  test('opera pattern matches all known Opera app names', () => {
    const re = toRegex(browser_appname_regex.opera);
    const knownNames = ['opera.exe', 'Opera.exe', 'Opera'];
    for (const name of knownNames) {
      expect(re.test(name)).toBe(true);
    }
  });

  test('brave pattern matches all known Brave app names', () => {
    const re = toRegex(browser_appname_regex.brave);
    const knownNames = [
      'Brave-browser',
      'brave-browser',
      'Brave Browser',
      'brave.exe',
      'Brave.exe',
    ];
    for (const name of knownNames) {
      expect(re.test(name)).toBe(true);
    }
  });

  test('edge pattern matches all known Edge app names', () => {
    const re = toRegex(browser_appname_regex.edge);
    const knownNames = [
      'msedge.exe',
      'Microsoft Edge',
      'Microsoft Edge Beta',
      'Microsoft-Edge-Stable',
      'Microsoft-edge',
      'microsoft-edge',
      'microsoft-edge-beta',
      'microsoft-edge-dev',
    ];
    for (const name of knownNames) {
      expect(re.test(name)).toBe(true);
    }
  });

  test('arc pattern matches known Arc names but not arc-prefixed words', () => {
    const re = toRegex(browser_appname_regex.arc);
    // Known app names
    expect(re.test('Arc')).toBe(true);
    expect(re.test('arc.exe')).toBe(true);
    expect(re.test('Arc.exe')).toBe(true);
    // Must NOT match names that merely contain "arc"
    expect(re.test('archive')).toBe(false);
    expect(re.test('arcade')).toBe(false);
    expect(re.test('ReactNativeArcApp')).toBe(false);
  });

  test('vivaldi pattern matches all known Vivaldi app names', () => {
    const re = toRegex(browser_appname_regex.vivaldi);
    const knownNames = [
      'Vivaldi-stable',
      'Vivaldi-snapshot',
      'vivaldi.exe',
      'Vivaldi.exe',
      'Vivaldi',
    ];
    for (const name of knownNames) {
      expect(re.test(name)).toBe(true);
    }
  });

  test('orion pattern matches known Orion app names', () => {
    const re = toRegex(browser_appname_regex.orion);
    expect(re.test('Orion')).toBe(true);
    expect(re.test('orion')).toBe(true);
  });

  test('yandex pattern matches known Yandex app names', () => {
    const re = toRegex(browser_appname_regex.yandex);
    expect(re.test('Yandex')).toBe(true);
    expect(re.test('yandex')).toBe(true);
  });

  test('zen pattern matches all known Zen Browser app names', () => {
    const re = toRegex(browser_appname_regex.zen);
    const knownNames = [
      'Zen',
      'Zen Browser',
      'Zen-browser',
      'zen',
      'zen browser',
      'zen-browser',
      'zen.exe',
      'Zen.exe',
    ];
    for (const name of knownNames) {
      expect(re.test(name)).toBe(true);
    }
  });

  test('floorp pattern matches all known Floorp app names', () => {
    const re = toRegex(browser_appname_regex.floorp);
    const knownNames = ['Floorp', 'floorp.exe', 'Floorp.exe', 'floorp'];
    for (const name of knownNames) {
      expect(re.test(name)).toBe(true);
    }
  });
});

describe('Zen matching in generated query', () => {
  const params = {
    bid_window: 'aw-watcher-window_testhost',
    bid_afk: 'aw-watcher-afk_testhost',
    filter_afk: true,
    include_audible: false,
    categories: [],
    filter_categories: [],
  };
  const zenNames = ['Zen', 'Zen Browser', 'zen-browser', 'Zen.exe'];

  test.each(['zenhost', 'firefox-zen-profile', 'arc-zen-desktop'])(
    'does not discover dedicated browser buckets from hostname %s',
    hostname => {
      const query = fullDesktopQuery({
        ...params,
        bid_browsers: [`aw-watcher-web-chrome_${hostname}`, `aw-watcher-web-firefox_${hostname}`],
      }).join('\n');
      expect(query).toContain(
        `events_firefox = flood(query_bucket("aw-watcher-web-firefox_${hostname}"));`
      );
      expect(query).not.toContain('events_zen =');
      expect(query).not.toContain('events_arc =');
      const firefoxMatch = query.match(
        /window_firefox_re = filter_keyvals_regex\(events, "app", "(.*)"\);/
      );
      expect(firefoxMatch).not.toBeNull();
      expect(toRegex(firefoxMatch?.[1] ?? '').test('app.zen_browser.zen')).toBe(true);
    }
  );

  test.each([false, true])('Firefox fallback with dedicated Zen bucket=%s', dedicatedZen => {
    const query = fullDesktopQuery({
      ...params,
      bid_browsers: [
        'aw-watcher-web-firefox_testhost',
        ...(dedicatedZen ? ['aw-watcher-web-zen_testhost'] : []),
      ],
    }).join('\n');
    const firefoxMatch = query.match(
      /window_firefox_re = filter_keyvals_regex\(events, "app", "(.*)"\);/
    );
    expect(firefoxMatch).not.toBeNull();
    const firefoxRegex = toRegex(firefoxMatch?.[1] ?? '');
    for (const name of zenNames) {
      expect(firefoxRegex.test(name)).toBe(true);
    }
    for (const name of ['Firefox.exe', 'LibreWolf', 'Waterfox', 'Nightly']) {
      expect(firefoxRegex.test(name)).toBe(true);
    }
    expect(firefoxRegex.test('zenity')).toBe(false);
    expect(firefoxRegex.test('app.zen_browser.zen')).toBe(true);
    expect(firefoxRegex.test('appXzen_browserYzen')).toBe(false);
    expect(firefoxRegex.test('app.zen_browser.zen.helper')).toBe(false);
    expect(query).toContain(
      `window_firefox = filter_keyvals(events, "app", ${JSON.stringify(browser_appnames.firefox)});`
    );
    if (dedicatedZen) {
      const zenMatch = query.match(
        /window_zen_re = filter_keyvals_regex\(events, "app", "(.*)"\);/
      );
      expect(zenMatch).not.toBeNull();
      for (const name of zenNames) {
        expect(toRegex(zenMatch?.[1] ?? '').test(name)).toBe(true);
      }
      expect(query).toContain('"app.zen_browser.zen"');
      expect(query).toContain('events_firefox_zen = union_no_overlap(events_zen, events_firefox);');
      expect(query).toContain('browser_events = concat(browser_events, events_firefox_zen);');
      expect(query).not.toContain('browser_events = concat(browser_events, events_zen);');
      expect(query).not.toContain('browser_events = concat(browser_events, events_firefox);');
      expect(query.indexOf('events_firefox_zen = union_no_overlap')).toBeGreaterThan(
        query.indexOf('events_zen = filter_period_intersect')
      );
      expect(query.indexOf('events_firefox_zen = union_no_overlap')).toBeGreaterThan(
        query.indexOf('events_firefox = filter_period_intersect')
      );
    } else {
      expect(query).toContain('browser_events = concat(browser_events, events_firefox);');
      expect(query).not.toContain('events_firefox_zen');
    }
  });
});

describe('chrome fork matching in generated query', () => {
  const params = {
    bid_window: 'aw-watcher-window_testhost',
    bid_afk: 'aw-watcher-afk_testhost',
    filter_afk: true,
    include_audible: false,
    categories: [],
    filter_categories: [],
  };

  test('chrome bucket query includes Dia bundle id and process-name regex', () => {
    const query = fullDesktopQuery({
      ...params,
      bid_browsers: ['aw-watcher-web-chrome_testhost'],
    }).join('\n');
    expect(query).toContain('company.thebrowser.dia');
    // After fix: JSON.stringify double-escaping is undone, so query has single \.
    expect(query).toContain('dia(\\.exe)?$');
  });

  test('chrome-only bucket (no dedicated Helium bucket) still matches Helium app name (#898)', () => {
    const query = fullDesktopQuery({
      ...params,
      bid_browsers: ['aw-watcher-web-chrome_testhost'],
    }).join('\n');
    expect(query).toContain('helium(\\.exe)?$');
  });

  test('mixed chrome and Helium buckets: Helium bucket owns Helium events, chrome stream excludes Helium', () => {
    const query = fullDesktopQuery({
      ...params,
      bid_browsers: ['aw-watcher-web-chrome_testhost', 'aw-watcher-web-helium_testhost'],
    }).join('\n');
    const chromeWindowFilter = query.slice(
      query.indexOf('window_chrome_re ='),
      query.indexOf('events_chrome = filter_period_intersect')
    );
    // The chrome stream must NOT match Helium when a dedicated Helium bucket exists.
    expect(chromeWindowFilter).not.toContain('helium(\\.exe)?$');
    // Dia has no dedicated bucket and still writes to chrome — keep matching it.
    expect(chromeWindowFilter).toContain('dia(\\.exe)?$');
    // The Helium bucket keeps its own matching path.
    expect(query).toContain('window_helium_re =');
    expect(query).toContain('(?i)(helium)');
    // Streams concat plainly; no overlap-masking that would drop real activity.
    expect(query).toContain('browser_events = concat(browser_events, events_chrome);');
    expect(query).toContain('browser_events = concat(browser_events, events_helium);');
    expect(query).not.toContain('union_no_overlap');
  });

  test('mixed chrome and Arc buckets: Arc bucket owns Arc events, chrome stream excludes Arc', () => {
    const query = fullDesktopQuery({
      ...params,
      bid_browsers: ['aw-watcher-web-chrome_testhost', 'aw-watcher-web-arc_testhost'],
    }).join('\n');
    const chromeWindowFilter = query.slice(
      query.indexOf('window_chrome_re ='),
      query.indexOf('events_chrome = filter_period_intersect')
    );
    // The chrome stream must NOT match Arc when a dedicated Arc bucket exists.
    expect(chromeWindowFilter).not.toContain('arc(\\.exe)?$');
    // Dia has no dedicated bucket and still writes to chrome — keep matching it.
    expect(chromeWindowFilter).toContain('dia(\\.exe)?$');
    // The Arc bucket keeps its own matching path.
    expect(query).toContain('window_arc_re =');
    expect(query).toContain('arc(\\.exe)?$');
    // Streams concat plainly; no overlap-masking that would drop real activity.
    expect(query).toContain('browser_events = concat(browser_events, events_chrome);');
    expect(query).toContain('browser_events = concat(browser_events, events_arc);');
    expect(query).not.toContain('union_no_overlap');
  });

  test('unrelated browser buckets concat instead of dropping overlaps', () => {
    const query = fullDesktopQuery({
      ...params,
      bid_browsers: ['aw-watcher-web-chrome_testhost', 'aw-watcher-web-firefox_testhost'],
    }).join('\n');
    expect(query).toContain('browser_events = concat(browser_events, events_chrome);');
    expect(query).toContain('browser_events = concat(browser_events, events_firefox);');
    expect(query).not.toContain('union_no_overlap(browser_events, events_');
    expect(query).not.toContain('union_no_overlap(events_chrome, events_firefox)');
    expect(query).not.toContain('chrome_arc_events');
  });

  test('chrome+arc with a third browser concat all streams independently', () => {
    const query = fullDesktopQuery({
      ...params,
      bid_browsers: [
        'aw-watcher-web-chrome_testhost',
        'aw-watcher-web-arc_testhost',
        'aw-watcher-web-firefox_testhost',
      ],
    }).join('\n');
    expect(query).toContain('browser_events = concat(browser_events, events_chrome);');
    expect(query).toContain('browser_events = concat(browser_events, events_firefox);');
    expect(query).not.toContain('union_no_overlap');
  });
});

describe('browser regex escaping in generated query', () => {
  const params = {
    bid_window: 'aw-watcher-window_testhost',
    bid_afk: 'aw-watcher-afk_testhost',
    filter_afk: true,
    include_audible: false,
    categories: [],
    filter_categories: [],
  };

  test('arc bucket query emits single-backslash regex (not double-escaped)', () => {
    // Regression test for #1080: JSON.stringify was doubling backslashes, so
    // arc(\.exe)?$ became arc(\\.exe)?$ in the query text — aw-server-rust then
    // treated \\.exe as a literal backslash + any char + exe, so Arc.exe on
    // Windows never matched.
    const query = fullDesktopQuery({
      ...params,
      bid_browsers: ['aw-watcher-web-arc_testhost'],
    }).join('\n');
    expect(query).toContain('window_arc_re =');
    // After fix: single backslash (\.exe), not double (\\. exe)
    expect(query).toContain('arc(\\.exe)?$');
    expect(query).not.toContain('arc(\\\\.exe)?$');
  });

  test('chrome bucket regex with embedded arc/dia patterns uses single backslash', () => {
    const query = fullDesktopQuery({
      ...params,
      bid_browsers: ['aw-watcher-web-chrome_testhost'],
    }).join('\n');
    expect(query).toContain('window_chrome_re =');
    // arc and dia are embedded in the chrome regex; both should have single backslash
    expect(query).toContain('arc(\\.exe)?$');
    expect(query).toContain('dia(\\.exe)?$');
    expect(query).not.toContain('arc(\\\\.exe)?$');
    expect(query).not.toContain('dia(\\\\.exe)?$');
  });
});

describe('querystr_to_array', () => {
  test('splits simple multi-statement query correctly', () => {
    const query = 'events = query_bucket("aw-watcher-window_host"); RETURN = {"events": events};';
    const result = querystr_to_array(query);
    expect(result).toHaveLength(2);
    expect(result[0]).toBe('events = query_bucket("aw-watcher-window_host");');
    expect(result[1]).toBe('RETURN = {"events": events};');
  });

  test('does not split on semicolons inside string literals (category regex case)', () => {
    // A category rule with a semicolon in the regex — the naive .split(';') would shred this.
    const query = 'events = categorize(events, [["Work", {"type": "regex", "regex": "foo;bar"}]]);';
    const result = querystr_to_array(query);
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(
      'events = categorize(events, [["Work", {"type": "regex", "regex": "foo;bar"}]]);'
    );
  });

  test('handles escaped double-quotes inside string literals', () => {
    const query = 'x = "say \\"hello;world\\""; RETURN = x;';
    const result = querystr_to_array(query);
    expect(result).toHaveLength(2);
    expect(result[0]).toBe('x = "say \\"hello;world\\"";');
    expect(result[1]).toBe('RETURN = x;');
  });

  test('filters out empty statements from whitespace-only segments', () => {
    const query = '\n  events = query_bucket("bucket");\n  RETURN = events;\n';
    const result = querystr_to_array(query);
    expect(result).toHaveLength(2);
  });

  test('a saved pattern with an escaped quote does not split the query', () => {
    // The pattern is a regex: `a\\"b;c` matches a quote between a and b. Its
    // quote gets one more backslash, and aw-query drops exactly that one.
    const query = canonicalEvents({
      bid_window: 'aw-watcher-window_testhost',
      bid_afk: 'aw-watcher-afk_testhost',
      bid_browsers: [],
      filter_afk: true,
      categories: [],
      filter_categories: [],
      always_active_pattern: 'a\\"b;c',
    });
    const result = querystr_to_array(query);
    expect(result).toContain(
      'not_treat_as_afk = filter_keyvals_regex(events, "app", "a\\\\"b;c");'
    );
    // Nothing was cut at the semicolon inside the pattern.
    expect(result.filter(s => s.includes('filter_keyvals_regex'))).toHaveLength(2);
  });

  test('a quote after an even backslash run stays inside the literal, as on the server', () => {
    // aw-query ends a literal only at a quote with no backslash before it.
    const result = querystr_to_array('x = "a\\\\";b"; RETURN = x;');
    expect(result).toEqual(['x = "a\\\\";b";', 'RETURN = x;']);
  });

  // aw-query (Rust and Python) ends a literal at the first quote with no
  // backslash before it, turns each `\\"` into `"` and keeps every other
  // backslash as written.
  function awQueryLiteral(statement: string): string {
    const match = statement.match(/"app", "(.*)"\);$/);
    if (!match) throw new Error(`no app literal in: ${statement}`);
    expect(match[1]).not.toMatch(/(^|[^\\])"/);
    return match[1].replace(/\\"/g, '"');
  }

  function alwaysActiveStatements(pattern: string): string[] {
    const query = canonicalEvents({
      bid_window: 'aw-watcher-window_testhost',
      bid_afk: 'aw-watcher-afk_testhost',
      bid_browsers: [],
      filter_afk: true,
      categories: [],
      filter_categories: [],
      always_active_pattern: pattern,
    });
    return querystr_to_array(query).filter(s => s.includes('filter_keyvals_regex'));
  }

  // Every run length arrives unchanged, in one literal.
  test.each([0, 1, 2, 3, 4])('%i backslashes before a quote reach aw-query unchanged', n => {
    const pattern = `a${'\\'.repeat(n)}";b`;
    const statements = alwaysActiveStatements(pattern);
    // Two statements (app and title), neither cut at the `;` in the pattern.
    expect(statements).toHaveLength(2);
    for (const statement of statements) {
      expect(statement).toMatch(/^not_treat_as_afk = filter_keyvals_regex\(events, "(app|title)"/);
      expect(statement).toMatch(/"\);$/);
    }
    expect(awQueryLiteral(statements[0])).toBe(pattern);
  });

  // A trailing backslash would escape the closing quote. A valid pattern ends
  // in an escaped backslash, so an empty group keeps the regex the same.
  test.each([2, 4])('%i trailing backslashes get an empty group, not an error', n => {
    const pattern = `a;b${'\\'.repeat(n)}`;
    const statements = alwaysActiveStatements(pattern);
    expect(statements).toHaveLength(2);
    const sent = awQueryLiteral(statements[0]);
    expect(sent).toBe(`${pattern}(?:)`);
    expect(new RegExp(sent).exec(`x${pattern}`)?.[0]).toBe(
      new RegExp(pattern).exec(`x${pattern}`)?.[0]
    );
  });
});

describe('escape_doublequote', () => {
  // Bucket IDs are matched exactly, so two IDs must never encode the same way.
  test('IDs that differ only in backslashes before a quote stay distinct', () => {
    const ids = ['a"b', 'a\\"b', 'a\\\\"b', 'a\\\\\\"b'];
    const encoded = ids.map(escape_doublequote);
    expect(new Set(encoded).size).toBe(ids.length);
    // aw-query decodes each one back to the original ID.
    expect(encoded.map(e => e.replace(/\\"/g, '"'))).toEqual(ids);
  });

  test('an ID ending in a backslash is rejected, not changed', () => {
    expect(() => escape_doublequote('host\\')).toThrow(/ending in a backslash/);
    expect(() => escape_doublequote('host\\\\')).toThrow(/ending in a backslash/);
  });

  test('an unusable browser bucket is skipped, and the rest of the query still builds', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const query = fullDesktopQuery({
      bid_window: 'aw-watcher-window_host',
      bid_afk: 'aw-watcher-afk_host',
      bid_browsers: ['aw-watcher-web-chrome_bad\\', 'aw-watcher-web-chrome_good'],
      filter_afk: true,
      categories: [],
      filter_categories: [],
    }).join('\n');
    expect(query).toContain('query_bucket("aw-watcher-web-chrome_good")');
    expect(query).not.toContain('chrome_bad');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('chrome_bad'));
    warn.mockRestore();
  });

  // The stopwatch bucket id is arbitrary text too, so it must be escaped in
  // every query builder that interpolates it (it was passed through raw before).
  describe('stopwatch bucket id is escaped', () => {
    const stopwatch = 'aw-stopwatch_laptop"quoted';
    const desktop = (): DesktopQueryParams => ({
      bid_window: 'aw-watcher-window_host',
      bid_afk: 'aw-watcher-afk_host',
      bid_stopwatch: stopwatch,
      filter_afk: true,
      categories: [],
      filter_categories: [],
    });
    const multi = (): MultiQueryParams => ({
      hosts: ['host'],
      host_params: {},
      bid_stopwatch: stopwatch,
      filter_afk: true,
      always_active_pattern: '',
      categories: [],
      filter_categories: [],
    });

    test.each([
      ['fullDesktopQuery', () => fullDesktopQuery(desktop())],
      ['analysisContextQuery', () => analysisContextQuery(desktop())],
      ['categoryQuery (desktop)', () => categoryQuery(desktop())],
      ['multideviceQuery (base params)', () => multideviceQuery(multi())],
      ['categoryQuery (multidevice)', () => categoryQuery(multi())],
    ])('%s', (_name, build) => {
      const query = build().join('\n');
      // Escaped once: the literal decodes back to the original id and never
      // closes the string early.
      expect(query).toContain('query_bucket("aw-stopwatch_laptop\\"quoted")');
      expect(query).not.toContain('query_bucket("aw-stopwatch_laptop"quoted")');
    });

    describe.each([
      ['Android', { bid_android: 'aw-watcher-android_phone' }],
      ['ScreenTime', { bid_android: 'aw-import-screentime_phone', isIos: true }],
    ])('%s host', (_name, mobile) => {
      test.each([
        ['multideviceQuery', multideviceQuery],
        ['categoryQuery', categoryQuery],
      ])('%s escapes the base stopwatch id once', (_builder, build) => {
        const params = { ...multi(), host_params: { host: mobile } };
        const query = build(params).join('\n');
        expect(query).toContain('query_bucket("aw-stopwatch_laptop\\"quoted")');
        expect(query).not.toContain('query_bucket("aw-stopwatch_laptop"quoted")');
        expect(query).not.toContain('\\\\"quoted');
        expect(params.bid_stopwatch).toBe(stopwatch);
      });

      test.each([
        ['multideviceQuery', multideviceQuery],
        ['categoryQuery', categoryQuery],
      ])('%s rejects an unrepresentable stopwatch id', (_builder, build) => {
        expect(() =>
          build({ ...multi(), bid_stopwatch: 'aw-stopwatch_bad\\', host_params: { host: mobile } })
        ).toThrow(/ending in a backslash/);
      });
    });

    test('a per-host override is escaped once, not twice', () => {
      const query = multideviceQuery({
        hosts: ['host'],
        host_params: { host: { bid_stopwatch: stopwatch } },
        filter_afk: true,
        always_active_pattern: '',
        categories: [],
        filter_categories: [],
      }).join('\n');
      expect(query).toContain('query_bucket("aw-stopwatch_laptop\\"quoted")');
      expect(query).not.toContain('\\\\"quoted');
    });
  });

  test('multidevice bucket IDs that differ by a backslash query different buckets', () => {
    const literals = ['a"b', 'a\\"b'].map(id => {
      const query = multideviceQuery({
        filter_afk: true,
        always_active_pattern: '',
        categories: [],
        filter_categories: [],
        hosts: ['phone'],
        host_params: { phone: { bid_android: id, isIos: true } },
      });
      const statement = query.find(s => s.includes('query_bucket('));
      if (!statement) throw new Error('no query_bucket statement');
      const match = statement.match(/query_bucket\("(.*?[^\\])"\)/);
      if (!match) throw new Error(`no bucket literal in: ${statement}`);
      return match[1].replace(/\\"/g, '"');
    });
    expect(literals).toEqual(['a"b', 'a\\"b']);
  });
});

// AQL has no comment syntax, so any comment leaking into a generated query
// makes the server reject it (#999). Strip string literals first, so
// comment-like text inside them (e.g. "https://" in a category regex) is
// allowed, then look for `//` and `/*` anywhere, not only at line starts.
function stripStringLiterals(query: string): string {
  return query.replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

describe('generated AQL contains no JavaScript comments', () => {
  // A category regex with comment-like text, which must not be flagged
  const categories: [string[], Rule][] = [
    [['Work'], { type: 'regex', regex: 'https://work|/\\*' }],
  ];
  const desktop: DesktopQueryParams = {
    bid_window: 'aw-watcher-window_testhost',
    bid_afk: 'aw-watcher-afk_testhost',
    bid_browsers: ['aw-watcher-web-firefox_testhost'],
    bid_stopwatch: 'aw-stopwatch',
    filter_afk: true,
    include_audible: true,
    always_active_pattern: 'zoom',
    categories,
    filter_categories: [['Work']],
  };
  const multi: MultiQueryParams = {
    hosts: ['testhost', 'phone'],
    host_params: { phone: { bid_android: 'aw-watcher-android-test' } },
    filter_afk: true,
    always_active_pattern: '',
    categories,
    filter_categories: [],
  };

  test.each([
    ['fullDesktopQuery', () => fullDesktopQuery(desktop)],
    ['multideviceQuery', () => multideviceQuery(multi)],
    ['analysisContextQuery', () => analysisContextQuery(desktop)],
    ['categoryQuery (desktop)', () => categoryQuery(desktop)],
    ['categoryQuery (multidevice)', () => categoryQuery(multi)],
    ['appQuery', () => appQuery('aw-watcher-android-test', categories, [])],
    ['editorActivityQuery', () => editorActivityQuery(['aw-watcher-vim_testhost'])],
    ['activityQuery', () => activityQuery(['aw-watcher-afk_testhost'])],
  ])('%s', (_name, build) => {
    const query = build().join('\n');
    const code = stripStringLiterals(query);
    expect(code).not.toMatch(/\/\//);
    expect(code).not.toMatch(/\/\*/);
  });

  test('the check itself catches inline and block comments', () => {
    const code = (q: string) => stripStringLiterals(q);
    expect(code('events = []; // inline')).toMatch(/\/\//);
    expect(code('/* block */ events = [];')).toMatch(/\/\*/);
    expect(code('x = "https://a/*b";')).not.toMatch(/\/\/|\/\*/);
  });
});

// Regression guard for ActivityWatch/aw-webui#959:
// aw-watcher-android events carry "app"/"package"/"classname" but NOT "title".
// merge_events_by_keys skips events missing any requested key, so including
// "title" in the Android (non-iOS) path collapsed all activity to 0s.
describe('appQuery merge key regression', () => {
  const categories: any[] = [];
  const filter_categories: string[][] = [];

  test('Android watcher path does NOT merge on "title"', () => {
    const q = appQuery('aw-watcher-android_device', categories, filter_categories, false);
    const joined = q.join('\n');
    // The canonical-events step must not reference "title" for the non-iOS path
    expect(joined).not.toContain('merge_events_by_keys(events, ["app", "title"])');
    // The title_events step must merge on "classname" but not "title"
    expect(joined).toContain('"app", "classname"');
    expect(joined).not.toContain('"app", "classname", "title"');
  });

  test('iOS ScreenTime path DOES merge on "title"', () => {
    const q = appQuery('aw-import-screentime_device', categories, filter_categories, true);
    const joined = q.join('\n');
    // The canonical-events step must reference "title" for the iOS path
    expect(joined).toContain('merge_events_by_keys(events, ["app", "title"])');
    // The title_events step must merge on ["app", "title"] for iOS (no "classname" — ScreenTime events lack it)
    expect(joined).toContain(
      'title_events = sort_by_duration(merge_events_by_keys(events, ["app", "title"]));'
    );
    expect(joined).not.toContain('"app", "classname", "title"');
  });
});

// Regression guard for the category/Category-Builder ScreenTime caller paths:
// query_category_time_by_period and CategoryBuilder.vue both call categoryQuery/
// canonicalEvents with bid_android.  They were missing isIos, causing ScreenTime
// buckets to lose title distinctions before category assignment.
describe('categoryQuery merge key regression (ScreenTime callers)', () => {
  const categories: any[] = [];
  const filter_categories: string[][] = [];

  test('Android watcher bucket does NOT merge on "title" in category query', () => {
    const q = categoryQuery({
      bid_android: 'aw-watcher-android_device',
      categories,
      filter_categories,
      filter_afk: false,
    });
    const joined = q.join('\n');
    expect(joined).not.toContain('merge_events_by_keys(events, ["app", "title"])');
  });

  test('iOS ScreenTime bucket DOES merge on "title" in category query when isIos=true', () => {
    const q = categoryQuery({
      bid_android: 'aw-import-screentime_device',
      isIos: true,
      categories,
      filter_categories,
      filter_afk: false,
    });
    const joined = q.join('\n');
    expect(joined).toContain('merge_events_by_keys(events, ["app", "title"])');
  });
});

test('canonicalEvents serializes select_keys into categorize()', () => {
  const query = canonicalEvents({
    bid_android: 'aw-watcher-android_test',
    categories: [[['Work'], { type: 'regex', regex: 'Firefox', select_keys: ['app'] }]],
    filter_categories: [],
  });
  expect(query).toContain('"select_keys":["app"]');
  expect(query).toContain('"regex":"Firefox"');
});

describe('androidBrowserQuery', () => {
  test('matches mobile packages exactly without desktop substring regexes', () => {
    const joined = androidBrowserQuery(
      'aw-watcher-android_device',
      ['aw-watcher-web-firefox', 'aw-watcher-web-brave'],
      [],
      []
    ).join('\n');
    expect(joined).toContain('org.mozilla.fenix');
    expect(joined).toContain('com.brave.browser_nightly');
    // aw-android records display labels in app and identifiers in package.
    expect(joined).toContain('window_firefox = filter_keyvals(events, "package",');
    expect(joined).not.toContain('filter_keyvals(events, "app",');
    // Firefox's desktop "nightly" alternative would also match Brave Nightly.
    expect(joined).not.toContain('filter_keyvals_regex(events, "app"');
  });

  test.each([
    ['yandex', 'ru.yandex.browser'],
    ['edge', 'com.microsoft.emmx.dev'],
  ])('matches the Android package for %s without losing URL events', (browser, androidPackage) => {
    const joined = androidBrowserQuery(
      'aw-watcher-android_device',
      [`aw-watcher-web-${browser}_phone`],
      [],
      []
    ).join('\n');
    const foregroundFilter = joined
      .split('\n')
      .find(line => line.includes(`window_${browser} = filter_keyvals(events, "package",`));
    expect(foregroundFilter).toContain(`"${androidPackage}"`);
    expect(joined).toContain(`filter_period_intersect(events_${browser}, window_${browser})`);
  });

  test('does not treat browser names in a hostname or profile as bucket identifiers', () => {
    const joined = androidBrowserQuery(
      'aw-watcher-android_device',
      ['aw-watcher-web-firefox_chromephone', 'aw-watcher-web-brave_firefox-profile'],
      [],
      []
    ).join('\n');
    expect(joined.match(/filter_period_intersect/g)).toHaveLength(2);
    expect(joined).not.toContain('events_chrome =');
    expect(joined).toContain(
      'events_firefox = flood(query_bucket("aw-watcher-web-firefox_chromephone"))'
    );
    expect(joined).toContain(
      'events_brave = flood(query_bucket("aw-watcher-web-brave_firefox-profile"))'
    );
  });

  test('preserves browser-only data for unknown custom browser names', () => {
    const joined = androidBrowserQuery(
      'aw-watcher-android_device',
      ['aw-watcher-web-cromite_phone', 'aw-watcher-web-personal_phone', 'aw-watcher-web-arc_phone'],
      [],
      []
    ).join('\n');
    expect(joined).toContain('query_bucket("aw-watcher-web-cromite_phone")');
    expect(joined).toContain('query_bucket("aw-watcher-web-personal_phone")');
    expect(joined).toContain('query_bucket("aw-watcher-web-arc_phone")');
    expect(joined).not.toContain('filter_period_intersect');
    expect(joined).toContain('split_url_events');
  });

  test('queries every bucket when a browser has multiple profiles', () => {
    const buckets = [
      'aw-watcher-web-firefox_profile1',
      'aw-watcher-web-firefox_profile2',
      'aw-watcher-web-firefox-synced-from-phone',
    ];
    const joined = androidBrowserQuery('aw-watcher-android_device', buckets, [], []).join('\n');
    for (const bucket of buckets) {
      expect(joined).toContain(`query_bucket("${bucket}")`);
    }
    expect(joined.match(/filter_period_intersect/g)).toHaveLength(3);
  });

  test('keeps all browser aggregates until chunks have been merged', () => {
    const joined = androidBrowserQuery(
      'aw-watcher-android_device',
      ['aw-watcher-web-chrome'],
      [],
      []
    ).join('\n');
    expect(joined).not.toContain('limit_events(browser_');
  });

  test('keeps event timestamps so URL intersection uses real foreground periods', () => {
    const joined = androidBrowserQuery(
      'aw-watcher-android_device',
      ['aw-watcher-web-chrome'],
      [],
      [],
      false
    ).join('\n');
    // Without keep_event_timestamps, canonicalEvents merges by app and
    // collapses Chrome 09:00–09:10 + 10:00–10:10 into one 20-minute event.
    expect(joined).not.toContain('merge_events_by_keys(events, ["app"])');
    expect(joined).not.toContain('merge_events_by_keys(events, ["app", "title"])');
    expect(joined).toContain('filter_period_intersect');
  });

  test('does not apply category filter before selecting browser foreground periods', () => {
    const joined = androidBrowserQuery(
      'aw-watcher-android_device',
      ['aw-watcher-web-chrome'],
      [[['Work'], { type: 'regex', regex: 'Chrome' }]],
      [['Work']],
      false
    ).join('\n');
    expect(joined).not.toContain('filter_keyvals(events, "$category"');
    expect(joined).toContain('com.android.chrome');
  });

  test('returns browser domains, urls, and titles in RETURN', () => {
    const joined = androidBrowserQuery(
      'aw-watcher-android_device',
      ['aw-watcher-web-chrome'],
      [],
      [],
      false
    ).join('\n');
    expect(joined).toContain('"domains"');
    expect(joined).toContain('"urls"');
    expect(joined).toContain('"titles"');
    expect(joined).toContain('"duration"');
  });
});

describe('browserOnlyQuery', () => {
  test('returns a non-empty query array', () => {
    const q = browserOnlyQuery(['aw-watcher-web-firefox']);
    expect(q.length).toBeGreaterThan(0);
  });

  test('queries all provided browser buckets', () => {
    const buckets = ['aw-watcher-web-firefox', 'aw-watcher-web-chrome'];
    const joined = browserOnlyQuery(buckets).join('\n');
    expect(joined).toContain('"aw-watcher-web-firefox"');
    expect(joined).toContain('"aw-watcher-web-chrome"');
  });

  test('returns browser domains, urls, and titles in RETURN', () => {
    const joined = browserOnlyQuery(['aw-watcher-web-firefox']).join('\n');
    expect(joined).toContain('"domains"');
    expect(joined).toContain('"urls"');
    expect(joined).toContain('"titles"');
    expect(joined).toContain('"duration"');
  });

  test('no inline or block comments in generated query', () => {
    const joined = browserOnlyQuery(['aw-watcher-web-firefox']).join('\n');
    const stripped = joined.replace(/"[^"]*"/g, '""');
    expect(stripped).not.toMatch(/\/\//);
    expect(stripped).not.toMatch(/\/\*/);
  });
});

describe('multideviceQuery browser support', () => {
  const multiWithBrowsers: MultiQueryParams = {
    hosts: ['laptop', 'phone'],
    host_params: {
      laptop: {
        bid_window: 'aw-watcher-window_laptop',
        bid_afk: 'aw-watcher-afk_laptop',
        bid_browsers: ['aw-watcher-web-firefox_laptop'],
      },
      phone: {
        bid_android: 'aw-watcher-android-synced-from-phone',
        isIos: false,
        bid_browsers: ['aw-watcher-android-web-synced-from-phone'],
      },
    },
    filter_afk: true,
    always_active_pattern: '',
    categories: [],
    filter_categories: [],
  };

  test('combines desktop and android browser buckets via union_no_overlap and returns browser', () => {
    const joined = multideviceQuery(multiWithBrowsers).join('\n');
    expect(joined).toContain('query_bucket("aw-watcher-web-firefox_laptop")');
    expect(joined).toContain('query_bucket("aw-watcher-android-web-synced-from-phone")');
    expect(joined).toContain('browser_events_laptop_0 = browser_events;');
    expect(joined).toContain('browser_events_phone_1 = browser_events;');
    expect(joined).toContain(
      'browser_events = union_no_overlap(browser_events, browser_events_laptop_0);'
    );
    expect(joined).toContain(
      'browser_events = union_no_overlap(browser_events, browser_events_phone_1);'
    );
    expect(joined).toContain('"browser": {');
    expect(joined).toContain('"domains": browser_domains');
    expect(joined).toContain('"urls": browser_urls');
    expect(joined).toContain('"titles": browser_titles');
    expect(joined).toContain('"duration": browser_duration');
  });

  test('handles iOS ScreenTime hosts with browser buckets without package intersection', () => {
    const joined = multideviceQuery({
      ...multiWithBrowsers,
      hosts: ['laptop', 'iphone'],
      host_params: {
        laptop: multiWithBrowsers.host_params.laptop,
        iphone: {
          bid_android: 'aw-import-screentime_iphone',
          isIos: true,
          bid_browsers: ['aw-watcher-web-safari_iphone'],
        },
      },
    }).join('\n');
    expect(joined).toContain('query_bucket("aw-watcher-web-safari_iphone")');
    expect(joined).not.toContain('filter_keyvals(events, "package"');
    expect(joined).toContain(
      'browser_events = union_no_overlap(browser_events, browser_events_iphone_1);'
    );
  });

  test('categoryQuery skips browser buckets when include_audible is not enabled', () => {
    const joined = categoryQuery(multiWithBrowsers).join('\n');
    expect(joined).not.toContain('aw-watcher-web-firefox_laptop');
    expect(joined).not.toContain('aw-watcher-android-web-synced-from-phone');
  });

  test('does not limit per-chunk browser aggregates before merging across days', () => {
    const joined = multideviceQuery(multiWithBrowsers).join('\n');
    expect(joined).not.toContain('limit_events(browser_urls');
    expect(joined).not.toContain('limit_events(browser_domains');
    expect(joined).not.toContain('limit_events(browser_titles');
  });

  test('canonicalEvents with return_variable_suffix and no bid_browsers avoids undefined browser_events', () => {
    const q = canonicalEvents({
      bid_window: 'aw-watcher-window_laptop',
      bid_afk: 'aw-watcher-afk_laptop',
      filter_afk: true,
      categories: [],
      filter_categories: [],
      return_variable_suffix: 'timeline_0',
    });
    expect(q).toContain('browser_events_timeline_0 = [];');
    expect(q).not.toContain('browser_events_timeline_0 = browser_events;');
  });

  test('emits no inline or block comments when browsers are included', () => {
    const joined = multideviceQuery(multiWithBrowsers).join('\n');
    const stripped = joined.replace(/"[^"]*"/g, '""');
    expect(stripped).not.toMatch(/\/\//);
    expect(stripped).not.toMatch(/\/\*/);
  });
});

describe('replaceOutsideStrings', () => {
  const marker = '__CATEGORIES__';
  const categories = '[["Work",{"type":"regex","regex":"$& $1"}]]';

  test('replaces an unquoted placeholder', () => {
    const query = 'events = categorize(events, __CATEGORIES__); RETURN = events;';
    expect(replaceOutsideStrings(query, marker, categories)).toBe(
      `events = categorize(events, ${categories}); RETURN = events;`
    );
  });

  test('leaves the marker alone inside a string literal', () => {
    const query = 'RETURN = filter_keyvals(events, "app", ["__CATEGORIES__"]);';
    expect(replaceOutsideStrings(query, marker, categories)).toBe(query);
  });

  test('replaces every unquoted placeholder and skips quoted ones', () => {
    const query = 'a = __CATEGORIES__; b = "x__CATEGORIES__y"; c = __CATEGORIES__;';
    expect(replaceOutsideStrings(query, marker, categories)).toBe(
      `a = ${categories}; b = "x__CATEGORIES__y"; c = ${categories};`
    );
  });

  test('keeps placeholders inside strings after an even backslash run', () => {
    const query = `a = "two${'\\'.repeat(2)}"__CATEGORIES__"; b = __CATEGORIES__;`;
    expect(replaceOutsideStrings(query, marker, categories)).toBe(
      `a = "two${'\\'.repeat(2)}"__CATEGORIES__"; b = ${categories};`
    );
  });

  test('does not treat a marker after an escaped quote as quoted', () => {
    const query = 'a = "say \\"x\\""; b = __CATEGORIES__;';
    expect(replaceOutsideStrings(query, marker, categories)).toBe(
      `a = "say \\"x\\""; b = ${categories};`
    );
  });
});

describe('desktop browser AFK filtering', () => {
  const params = {
    bid_window: 'aw-watcher-window_host',
    bid_afk: 'aw-watcher-afk_host',
    bid_browsers: ['aw-watcher-web-firefox_host'],
    filter_afk: true,
    categories: [],
    filter_categories: [],
  };
  const browserFilter = 'browser_events = filter_period_intersect(browser_events, not_afk);';

  test.each([false, true])(
    'clips browser statistics to the final active periods (include_audible=%s)',
    include_audible => {
      const statements = fullDesktopQuery({ ...params, include_audible });
      const clip = statements.indexOf(browserFilter);
      expect(clip).toBeGreaterThan(-1);
      expect(clip).toBeGreaterThan(
        statements.indexOf('browser_events = sort_by_timestamp(browser_events);')
      );
      if (include_audible) {
        const audibleUnion = statements.indexOf('not_afk = period_union(not_afk, audible_events);');
        expect(audibleUnion).toBeGreaterThan(-1);
        expect(clip).toBeGreaterThan(audibleUnion);
      }
      expect(clip).toBeLessThan(
        statements.indexOf('browser_urls = merge_events_by_keys(browser_events, ["url"]);')
      );
    }
  );

  test.each([false, true])(
    'preserves unfiltered browser time when filter_afk=false (include_audible=%s)',
    include_audible => {
      const statements = fullDesktopQuery({ ...params, filter_afk: false, include_audible });
      expect(statements).not.toContain(browserFilter);
    }
  );

  test('does not reference browser events when browser buckets are omitted', () => {
    const query = canonicalEvents({ ...params, bid_browsers: undefined });
    expect(query).not.toContain('browser_events');
  });
});

describe('exclude_categories', () => {
  const categories: any[] = [[['Work'], { type: 'regex', regex: 'vim' }]];
  const desktop: DesktopQueryParams = {
    bid_window: 'aw-watcher-window_testhost',
    bid_afk: 'aw-watcher-afk_testhost',
    filter_afk: true,
    categories,
    filter_categories: [],
  };
  const EXCLUDE = 'events = exclude_keyvals(events, "$category", [["Uncategorized"],["Work"]]);';

  test('hides the listed paths after categorizing', () => {
    const q = canonicalEvents({ ...desktop, exclude_categories: [['Uncategorized'], ['Work']] });
    expect(q).toContain(EXCLUDE);
    expect(q.indexOf(EXCLUDE)).toBeGreaterThan(q.indexOf('events = categorize('));
  });

  test.each(['Dev\\Ops', 'Work \nProject', 'Work\\nProject'])(
    'encodes hidden category %j the same way as categorization and the Show filter',
    name => {
      const q = canonicalEvents({
        ...desktop,
        categories: [[[name], { type: 'regex', regex: 'vim' }]],
        filter_categories: [[name]],
        exclude_categories: [[name]],
      });
      const encoded = jsonForQuery([[name]]);
      expect(q).toContain(`events = categorize(events, [[${encoded.slice(1, -1)},`);
      expect(q).toContain(`events = filter_keyvals(events, "$category", ${encoded});`);
      expect(q).toContain(`events = exclude_keyvals(events, "$category", ${encoded});`);
    }
  );

  test('emits nothing for an empty or missing list', () => {
    expect(canonicalEvents({ ...desktop, exclude_categories: [] })).not.toContain(
      'exclude_keyvals'
    );
    expect(canonicalEvents(desktop)).not.toContain('exclude_keyvals');
  });

  describe('multidevice', () => {
    const multi: MultiQueryParams = {
      hosts: ['testhost', 'phone'],
      host_params: { phone: { bid_android: 'aw-watcher-android-test' } },
      filter_afk: true,
      always_active_pattern: '',
      categories,
      filter_categories: [],
      exclude_categories: [['Work']],
    };
    const HIDE = 'exclude_keyvals(events, "$category", [["Work"]])';

    test('hides once on the merged events, not per host before the union', () => {
      const q = multideviceQuery(multi).join('\n');
      expect(q.match(/exclude_keyvals\(events, "\$category"/g)).toHaveLength(1);
      // Per-host filtering would let a lower-priority host's overlapping event
      // through where the priority host's hidden event was removed.
      const lastUnion = q.lastIndexOf('events = union_no_overlap(events, events_phone_1);');
      expect(lastUnion).toBeGreaterThan(-1);
      expect(q.indexOf(HIDE)).toBeGreaterThan(lastUnion);
    });

    test('applies Show category once, after the union and after hide', () => {
      const q = multideviceQuery({ ...multi, filter_categories: [['Games']] }).join('\n');
      const show = 'events = filter_keyvals(events, "$category", [["Games"]]);';
      expect(q.match(/filter_keyvals\(events, "\$category"/g)).toHaveLength(1);
      expect(q.indexOf(show)).toBeGreaterThan(q.indexOf(HIDE));
      expect(q.indexOf(HIDE)).toBeGreaterThan(
        q.lastIndexOf('events = union_no_overlap(events, events_phone_1);')
      );
    });

    test.each(['Dev\\Ops', 'Work \nProject', 'Work\\nProject'])(
      'encodes merged and stopwatch filters for category %j like categorization',
      name => {
        const q = canonicalMultideviceEvents(
          {
            ...multi,
            bid_stopwatch: 'aw-stopwatch',
            categories: [[[name], { type: 'regex', regex: 'vim' }]],
            filter_categories: [[name]],
            exclude_categories: [[name]],
          },
          true,
          true
        );
        const encoded = jsonForQuery([[name]]);
        expect(q).toContain(`events = categorize(events, [[${encoded.slice(1, -1)},`);
        expect(q).toContain(`events = exclude_keyvals(events, "$category", ${encoded});`);
        expect(q).toContain(`events = filter_keyvals(events, "$category", ${encoded});`);
        expect(q).toContain(
          `shown_events = exclude_keyvals(shown_events, "$category", ${encoded});`
        );
        expect(q).toContain(
          `shown_events = filter_keyvals(shown_events, "$category", ${encoded});`
        );
        expect(q).toContain(
          `stopwatch_shown = exclude_keyvals(stopwatch_shown, "$category", ${encoded});`
        );
        expect(q).toContain(
          `browser_visible_events = exclude_keyvals(browser_visible_events, "$category", ${encoded});`
        );
      }
    );

    test('emits no category step without a filter or hide', () => {
      const q = multideviceQuery({ ...multi, exclude_categories: [] }).join('\n');
      expect(q).not.toContain('exclude_keyvals');
      expect(q).not.toContain('filter_keyvals(events, "$category"');
    });

    test('hides stopwatch sessions before they can replace underlying window time', () => {
      const q = canonicalMultideviceEvents({
        ...multi,
        bid_stopwatch: 'aw-stopwatch',
        exclude_categories: [['Uncategorized']],
      });
      const stopwatchHide = q.indexOf(
        'stopwatch_shown = exclude_keyvals(stopwatch_shown, "$category", [["Uncategorized"]]);'
      );
      expect(stopwatchHide).toBeGreaterThan(-1);
      expect(q.indexOf('events = union_no_overlap(stopwatch_shown, events);')).toBeGreaterThan(
        stopwatchHide
      );
      expect(q).not.toContain('events = union_no_overlap(stopwatch_events, events);');
      // Only stopwatch sessions are hidden per host; windows still reserve
      // their priority until the shared hide runs after the host union.
      expect(q.match(/events = exclude_keyvals\(events, "\$category"/g)).toHaveLength(1);
      expect(q.indexOf('events = exclude_keyvals(events, "$category"')).toBeGreaterThan(
        q.lastIndexOf('events = union_no_overlap(events, events_phone_1);')
      );
    });

    test('host-specific hides replace shared hides for stopwatch sessions', () => {
      const q = canonicalMultideviceEvents({
        ...multi,
        hosts: ['testhost'],
        bid_stopwatch: 'aw-stopwatch',
        exclude_categories: [['Uncategorized']],
        host_params: {
          testhost: { bid_window: desktop.bid_window, exclude_categories: [['Media']] },
        },
      });
      expect(q).toContain(
        'stopwatch_shown = exclude_keyvals(stopwatch_shown, "$category", [["Media"]]);'
      );
    });

    test.each(['filter_categories', 'exclude_categories'] as const)(
      'preserves explicit desktop host %s overrides',
      key => {
        const q = canonicalMultideviceEvents({
          ...multi,
          exclude_categories: [],
          host_params: {
            ...multi.host_params,
            testhost: { bid_window: desktop.bid_window, [key]: [['Work']] },
          },
        });
        const transform = key === 'filter_categories' ? 'filter_keyvals' : 'exclude_keyvals';
        const hostFilter = q.indexOf(`events = ${transform}(events, "$category", [["Work"]]);`);
        expect(hostFilter).toBeGreaterThan(-1);
        expect(hostFilter).toBeLessThan(
          q.indexOf('events = union_no_overlap(events, events_testhost_0);')
        );
        expect(q.match(new RegExp(`${transform}\\(events, "\\$category"`, 'g'))).toHaveLength(1);
      }
    );

    test.each(['filter_categories', 'exclude_categories'] as const)(
      'host %s overrides replace rather than intersect with shared settings',
      key => {
        const q = canonicalMultideviceEvents(
          {
            ...multi,
            [key]: [['Games']],
            host_params: {
              ...multi.host_params,
              testhost: { bid_window: desktop.bid_window, [key]: [['Work']] },
            },
          },
          true
        );
        const union = q.indexOf('events = union_no_overlap(events, events_testhost_0);');
        expect(q.slice(union)).not.toContain('filter_keyvals');
        expect(q.slice(union)).not.toContain('exclude_keyvals');
        expect(q).toContain('host_cumulative_1 = sum_durations(events);');
      }
    );

    test('per-host durations count only what the filter and hide leave', () => {
      const q = canonicalMultideviceEvents(multi, true);
      expect(q).toContain('shown_events = events;');
      expect(q).toContain('shown_events = exclude_keyvals(shown_events, "$category", [["Work"]]);');
      expect(q).toContain('host_cumulative_1 = sum_durations(shown_events);');
      expect(q).toContain('raw_shown_events = events_phone_1;');
      expect(q).toContain('host_raw_1 = sum_durations(raw_shown_events);');
    });

    test.each([true, false])(
      'preserves mobile browser time without app overlap when hiding (isIos=%s)',
      isIos => {
        const q = canonicalMultideviceEvents(
          {
            ...multi,
            host_params: {
              phone: {
                bid_android: isIos ? 'aw-import-screentime_phone' : 'aw-watcher-android_phone',
                isIos,
                bid_browsers: ['aw-watcher-custom_phone'],
              },
            },
          },
          false,
          true
        );
        expect(q).toContain('query_bucket("aw-watcher-custom_phone")');
        expect(q).not.toContain('filter_period_intersect(browser_events_phone_1,');
        expect(q).not.toContain('filter_period_intersect(browser_events, events)');
        expect(q).toContain(
          'browser_events = union_no_overlap(browser_events, browser_events_phone_1);'
        );
      }
    );

    test.each([false, true])(
      'clips desktop browsers after Hide but before Show (trackHostDurations=%s)',
      trackHostDurations => {
        const q = canonicalMultideviceEvents(
          { ...multi, exclude_categories: [['Games']], filter_categories: [['Work']] },
          trackHostDurations,
          true
        );
        const hide = q.indexOf('events = exclude_keyvals(events, "$category", [["Games"]]);');
        const clip = q.indexOf(
          'browser_events_testhost_0 = filter_period_intersect(browser_events_testhost_0, events);'
        );
        const show = q.indexOf('events = filter_keyvals(events, "$category", [["Work"]]);');
        expect(hide).toBeGreaterThan(
          q.lastIndexOf('events = union_no_overlap(events, events_phone_1);')
        );
        expect(clip).toBeGreaterThan(hide);
        expect(show).toBeGreaterThan(clip);
        expect(
          q.match(
            /browser_events_testhost_0 = filter_period_intersect\(browser_events_testhost_0, events\);/g
          )
        ).toHaveLength(1);
      }
    );

    test('clips browser results before Show category narrows events', () => {
      const q = canonicalMultideviceEvents(
        { ...multi, filter_categories: [['Games']] },
        false,
        true
      );
      const clip = q.indexOf(
        'browser_events_testhost_0 = filter_period_intersect(browser_events_testhost_0, events);'
      );
      expect(clip).toBeGreaterThan(q.indexOf(HIDE));
      expect(q.indexOf('events = filter_keyvals(events, "$category"')).toBeGreaterThan(clip);
    });

    test('hides browser time using its own host before another host can keep it alive', () => {
      const q = canonicalMultideviceEvents(multi, false, true);
      const hide = q.indexOf(
        'browser_visible_events = exclude_keyvals(browser_visible_events, "$category", [["Work"]]);'
      );
      const clip = q.indexOf(
        'browser_events = filter_period_intersect(browser_events, browser_visible_events);'
      );
      expect(hide).toBeGreaterThan(-1);
      expect(clip).toBeGreaterThan(hide);
      expect(clip).toBeLessThan(
        q.indexOf('browser_events = union_no_overlap(browser_events, browser_events_testhost_0);')
      );
      expect(q).not.toContain('events_testhost_0 = exclude_keyvals');
    });

    test('hides desktop browser time before a shown stopwatch can cover its hidden window', () => {
      const q = canonicalMultideviceEvents(
        { ...multi, bid_stopwatch: 'aw-stopwatch' },
        false,
        true
      );
      const clip = q.indexOf(
        'browser_events = filter_period_intersect(browser_events, browser_visible_events);'
      );
      expect(clip).toBeGreaterThan(-1);
      expect(clip).toBeLessThan(q.indexOf('events = union_no_overlap(stopwatch_shown, events);'));
    });

    test('clips desktop browser results to what is left when hiding', () => {
      const q = canonicalMultideviceEvents(multi, false, true);
      const clip =
        'browser_events_testhost_0 = filter_period_intersect(browser_events_testhost_0, events);';
      expect(q.indexOf(clip)).toBeGreaterThan(q.indexOf(HIDE));
      expect(q.indexOf(clip)).toBeLessThan(
        q.indexOf('browser_events = union_no_overlap(browser_events, browser_events_testhost_0);')
      );
      expect(
        canonicalMultideviceEvents({ ...multi, exclude_categories: [] }, false, true)
      ).not.toContain(clip);
    });
  });

  test('clips desktop browser results to the remaining window events, before the stopwatch union', () => {
    const q = canonicalEvents({
      ...desktop,
      bid_browsers: ['aw-watcher-web-firefox'],
      bid_stopwatch: 'aw-stopwatch',
      exclude_categories: [['Work']],
    });
    const clip = q.indexOf('browser_events = filter_period_intersect(browser_events, events);');
    expect(clip).toBeGreaterThan(q.indexOf('events = exclude_keyvals('));
    expect(clip).toBeLessThan(q.indexOf('events = union_no_overlap(stopwatch_shown, events);'));
  });

  test('hides stopwatch sessions on their own so they do not cut the window time under them', () => {
    const q = canonicalEvents({
      ...desktop,
      bid_stopwatch: 'aw-stopwatch',
      exclude_categories: [['Uncategorized']],
    });
    const hide = '[["Uncategorized"]]';
    const windowHide = q.indexOf(`events = exclude_keyvals(events, "$category", ${hide});`);
    const swHide = q.indexOf(
      `stopwatch_shown = exclude_keyvals(stopwatch_shown, "$category", ${hide});`
    );
    const union = q.indexOf('events = union_no_overlap(stopwatch_shown, events);');
    expect(windowHide).toBeGreaterThan(q.indexOf('events = categorize('));
    expect(q).toContain('stopwatch_shown = categorize(stopwatch_events,');
    expect(swHide).toBeGreaterThan(-1);
    // Union runs after both sides are hidden, never on the raw window events.
    expect(union).toBeGreaterThan(windowHide);
    expect(union).toBeGreaterThan(swHide);
    expect(q).not.toContain('events = union_no_overlap(stopwatch_events, events);');
    expect(q).toContain(
      'stopwatch_events = filter_period_intersect(stopwatch_events, stopwatch_shown);'
    );
  });

  test('clips browser results before the Show category filter narrows events', () => {
    const q = canonicalEvents({
      ...desktop,
      bid_browsers: ['aw-watcher-web-firefox'],
      filter_categories: [['Work']],
      exclude_categories: [['Games']],
    });
    const clip = q.indexOf('browser_events = filter_period_intersect(browser_events, events);');
    const show = q.indexOf('events = filter_keyvals(events, "$category"');
    expect(clip).toBeGreaterThan(-1);
    expect(show).toBeGreaterThan(clip);
  });

  test('leaves browser and stopwatch results alone when nothing is hidden', () => {
    const q = canonicalEvents({
      ...desktop,
      bid_browsers: ['aw-watcher-web-firefox'],
      bid_stopwatch: 'aw-stopwatch',
    });
    expect(q).not.toContain('filter_period_intersect(browser_events, events)');
    expect(q).not.toContain('stopwatch_shown');
    expect(q).toContain('events = union_no_overlap(stopwatch_events, events);');
  });

  test('appQuery passes the list to the Android path', () => {
    const q = appQuery('aw-watcher-android-test', categories, [], false, 100, [['Work']]);
    expect(q.join('\n')).toContain('exclude_keyvals(events, "$category", [["Work"]])');
  });
});

describe('always_active_pattern escaping', () => {
  // validateRegex accepts a double quote, so the setting can contain one.
  const pattern = 'Meeting "Daily"';
  const escaped = 'filter_keyvals_regex(events, "app", "Meeting \\"Daily\\"")';
  const desktop: DesktopQueryParams = {
    bid_window: 'aw-watcher-window_testhost',
    bid_afk: 'aw-watcher-afk_testhost',
    filter_afk: true,
    always_active_pattern: pattern,
    categories: [],
    filter_categories: [],
  };

  test.each([
    ['fullDesktopQuery', () => fullDesktopQuery(desktop).join('\n')],
    ['categoryQuery', () => categoryQuery(desktop).join('\n')],
    ['analysisContextQuery', () => analysisContextQuery(desktop).join('\n')],
    ['canonicalEvents', () => canonicalEvents(desktop)],
    [
      'multideviceQuery',
      () =>
        multideviceQuery({
          hosts: ['testhost'],
          host_params: {
            testhost: { bid_window: desktop.bid_window, bid_afk: desktop.bid_afk },
          },
          filter_afk: true,
          always_active_pattern: pattern,
          categories: [],
          filter_categories: [],
        }).join('\n'),
    ],
  ])('%s escapes quotes in the pattern', (_name, build) => {
    const query = build();
    expect(query).toContain(escaped);
    expect(query).not.toContain('"Meeting "Daily""');
  });
});

describe('multidevice bucket id escaping', () => {
  // Bucket hostnames can be any text, e.g. a ScreenTime import's device name.
  const base = {
    filter_afk: true,
    always_active_pattern: '',
    categories: [],
    filter_categories: [],
  };

  test('android host bucket ids', () => {
    const query = multideviceQuery({
      ...base,
      hosts: ['phone'],
      host_params: {
        phone: { bid_android: 'aw-import-screentime_Bob "Work" iPhone', isIos: true },
      },
    }).join('\n');
    expect(query).toContain('query_bucket("aw-import-screentime_Bob \\"Work\\" iPhone")');
  });

  test('desktop host bucket ids derived from the hostname', () => {
    const query = categoryQuery({ ...base, hosts: ['my "box"'], host_params: {} }).join('\n');
    expect(query).toContain('query_bucket("aw-watcher-window_my \\"box\\"")');
    expect(query).toContain('query_bucket("aw-watcher-afk_my \\"box\\"")');
  });
});

test('filter_categories names are written the same way as in categorize', () => {
  // categorize un-doubles JSON's backslashes; the filter must match it, or a
  // selected category whose name has a backslash filters out every event.
  const q = categoryQuery({
    bid_window: 'w_h',
    bid_afk: 'a_h',
    filter_afk: true,
    categories: [[['Dev\\Ops'], { type: 'regex', regex: 'x' }]],
    filter_categories: [['Dev\\Ops']],
  }).join('\n');
  const cat = q.match(/categorize\(events, \[\[\["([^"]*)"/)[1];
  const filt = q.match(/"\$category", \[\["([^"]*)"/)[1];
  expect(cat).toBe('Dev\\Ops');
  expect(filt).toBe(cat);
});

describe('JSON query literals ending in backslashes', () => {
  test.each([2, 4])('category regex with %i trailing backslashes keeps statements intact', n => {
    const pattern = 'C:' + '\\'.repeat(n);
    const statements = categoryQuery({
      bid_window: 'w_h',
      bid_afk: 'a_h',
      filter_afk: true,
      categories: [[['Paths'], { type: 'regex', regex: pattern }]],
      filter_categories: [['Paths']],
    });
    const encoded = statements.find(s => s.startsWith('events = categorize'));
    expect(encoded).toContain(`"regex":"${pattern}(?:)"`);
    expect(encoded).not.toContain('filter_keyvals');
    expect(statements[statements.length - 1]).toBe('RETURN = { "cat_events": cat_events };');
    for (const sample of ['C:', 'C:\\', 'C:\\\\', 'xC:\\y']) {
      expect(new RegExp(pattern + '(?:)').test(sample)).toBe(new RegExp(pattern).test(sample));
    }
  });

  test('browser search applies the regex workaround to both fields', () => {
    const pattern = 'C:' + '\\'.repeat(2);
    const statements = browserSearchQuery(['aw-watcher-web-chrome_h'], pattern);
    expect(statements.filter(s => s.includes('filter_keyvals_regex'))).toHaveLength(2);
    expect(statements.join('\n')).toContain(`"(?i)${pattern}(?:)"`);
    expect(statements[statements.length - 1]).toBe('RETURN = browser_results;');
  });

  test('literal category names are rejected rather than silently changed', () => {
    expect(() => jsonForQuery([['Paths\\']])).toThrow(/ending in a backslash/);
  });

  test('shared category encoder preserves names, select_keys and saved regexes', () => {
    const pattern = 'C:' + '\\'.repeat(2);
    const categories: DesktopQueryParams['categories'] = [
      [['Dev\\Ops'], { type: 'regex', regex: pattern, select_keys: ['title'], ignore_case: true }],
    ];
    const original = JSON.stringify(categories);
    expect(categoriesForQuery(categories)).toBe(
      `[[["Dev\\Ops"],{"type":"regex","regex":"${pattern}(?:)","select_keys":["title"],"ignore_case":true}]]`
    );
    expect(JSON.stringify(categories)).toBe(original);
    expect(() => categoriesForQuery([[['Paths\\'], { type: 'none' }]])).toThrow(
      /ending in a backslash/
    );
  });
});

describe('category history bucket encoding', () => {
  test('desktop history uses the same encoded sources as totals', () => {
    const params: DesktopQueryParams = {
      bid_window: 'window_my "box"',
      bid_afk: 'afk_my "box"',
      bid_browsers: ['aw-watcher-web-chrome_bad\\', 'aw-watcher-web-chrome_good "box"'],
      filter_afk: true,
      include_audible: true,
      categories: [],
      filter_categories: [],
    };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const historyQuery = categoryQuery(params).join('\n');
      const totals = fullDesktopQuery(params).join('\n');
      for (const id of [params.bid_window, params.bid_afk, params.bid_browsers[1]]) {
        const literal = `query_bucket("${escape_doublequote(id)}")`;
        expect(totals).toContain(literal);
        expect(historyQuery).toContain(literal);
      }
      expect(historyQuery).not.toContain('chrome_bad');
      expect(historyQuery).toContain('RETURN = { "cat_events": cat_events };');
    } finally {
      warn.mockRestore();
    }
  });

  test('multidevice host overrides are encoded exactly once', () => {
    const query = categoryQuery({
      hosts: ['host'],
      host_params: { host: { bid_window: 'window_"box"', bid_afk: 'afk_"box"' } },
      filter_afk: true,
      always_active_pattern: '',
      categories: [],
      filter_categories: [],
    }).join('\n');
    expect(query).toContain('query_bucket("window_\\"box\\"")');
    expect(query).toContain('query_bucket("afk_\\"box\\"")');
  });
});

test('multidevice stopwatch overrides are still escaped', () => {
  const query = categoryQuery({
    hosts: ['host'],
    host_params: {
      host: { bid_window: 'window_host', bid_afk: 'afk_host', bid_stopwatch: 'stopwatch_"work"' },
    },
    filter_afk: true,
    always_active_pattern: '',
    categories: [],
    filter_categories: [],
  }).join('\n');
  expect(query).toContain('query_bucket("stopwatch_\\"work\\"")');
});

test.each(['\t', '\n', '\r', '\b', '\f', '\u0001'])(
  'query JSON keeps control character %p distinct from its literal escape text',
  control => {
    const literal = JSON.stringify(control).slice(1, -1);
    const encodedControl = jsonForQuery([[`Dev${control}Ops`]]);
    const encodedLiteral = jsonForQuery([[`Dev${literal}Ops`]]);
    expect(encodedControl).not.toBe(encodedLiteral);
    expect(encodedControl).toBe(`[["Dev${control}Ops"]]`);
    expect(encodedLiteral).toBe(`[["Dev${literal}Ops"]]`);
  }
);
