import _ from 'lodash';
import { Category, matchString, loadClasses } from './classes';
import Color from 'color';
import * as d3 from 'd3';
import { IEvent, IBucket } from './interfaces';
import { pathBasename } from './paths';
import { useSettingsStore } from '~/stores/settings';
import { isDarkThemeApplied } from '~/util/theme';

// See here for examples:
//   https://bl.ocks.org/pstuffa/3393ff2711a53975040077b7453781a9
//

const COLOR_UNCAT = '#CCC';

const scale = d3.scaleOrdinal(['#90CAF9', '#FFE082', '#EF9A9A', '#A5D6A7']);

// Needed to prewarm the color table
scale.domain(
  '0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20'.split(/, /)
);

const customColors = {
  afk: '#EEE',
  'not-afk': '#7F6',
  hibernating: '#DD6',

  'google-chrome': '#6AA7FE', // Google Blue: "#4885ed"
  chromium: '#8CF', // Google Blue: "#4885ed"
  firefox: '#F94', // Firefox Orange: "#E55B0A"
  spotify: '#5FA', // Spotify Green: "#1ED760"
  alacritty: '#FD8',

  vue: '#5d9', // Vue teal #4fc08d
  python: '#369', // Python blue #2b5b84
  javascript: '#f6b', // JavaScript pink #eb47a5

  // Developer domains
  localhost: '#CCC',
  'github.com': '#EBF',
  'stackoverflow.com': Color('#F48024').lighten(0.3),

  'google.com': '#0AF',
  'google.se': '#0AF',

  // Social media sites
  'messenger.com': Color('#3b5998').lighten(0.5),
  'facebook.com': Color('#3b5998').lighten(0.5),

  // Categories
  uncategorized: COLOR_UNCAT,
};

function hashcode(str: string): number {
  let hash = 0;
  if (str.length === 0) {
    return hash;
  }
  for (let i = 0; i < str.length; i++) {
    const character = str.charCodeAt(i);
    hash = (hash << 5) - hash + character;
    hash = hash & hash; // Convert to 32bit integer
  }
  return hash;
}

export function getColorFromString(appname: string): string {
  appname = appname || '';
  appname = appname.toLowerCase();
  // Only own keys are custom colors; inherited Object.prototype members are not.
  if (Object.prototype.hasOwnProperty.call(customColors, appname)) {
    return customColors[appname];
  }
  return scale(Math.abs(hashcode(appname) % 20).toString());
}

// A stored color can be typed freely or imported from a file. Color() throws on
// invalid values (e.g. '#ab', 'bluee'), which would stop rendering mid-chart.
export function isValidColor(value: unknown): value is string {
  if (typeof value !== 'string' || value === '') return false;
  try {
    Color(value);
    return true;
  } catch {
    return false;
  }
}

// The color seen on screen: a see-through color lets the page show through.
function flattenOnPage(color: string) {
  const c = Color(color).rgb();
  const alpha = c.alpha();
  if (alpha === 1) return c;
  // Background of .aw-container, see static/dark.css
  const page = Color(isDarkThemeApplied() ? '#1a1d24' : '#fff');
  return Color.rgb(
    c.red() * alpha + page.red() * (1 - alpha),
    c.green() * alpha + page.green() * (1 - alpha),
    c.blue() * alpha + page.blue() * (1 - alpha)
  );
}

// Text drawn on a category color: whichever of dark/white contrasts better with
// it, so a dark bar gets white text and a light bar dark text in every theme.
export function getReadableTextColor(background: string, dark = '#333'): string {
  const bg = flattenOnPage(background);
  return bg.contrast(Color(dark)) >= bg.contrast(Color('#fff')) ? dark : '#fff';
}

// TODO: Move into vuex?
export function getColorFromCategory(c: Category, allCats: Category[]): string {
  // Returns the color for a certain category, falling back to parents if none
  // set. An invalid color is treated as unset.
  if (c && c.data && isValidColor(c.data.color)) {
    return c.data.color;
  } else if (c && c.name.slice(0, -1).length > 0) {
    // If no color is set on category, traverse parents until one is found
    const parent = c.name.slice(0, -1);
    const parentCat = allCats.find(cc => _.isEqual(cc.name, parent));
    if (parentCat === undefined) {
      console.error("Couldn't find parent!", parent);
    }
    return getColorFromCategory(parentCat, allCats);
  } else {
    return COLOR_UNCAT;
  }
}

// TODO: Move into vuex?
export function getCategoryColorFromString(str: string): string {
  // TODO: Don't load classes on every call
  const allCats = loadClasses();
  const c = matchString(str, allCats);
  if (c !== null) {
    return getColorFromCategory(c, allCats);
  } else {
    return fallbackColor(str);
  }
}

function useColorFallbackEnabled(): boolean {
  try {
    // The setting is saved to the server and hydrated into the store; the
    // localStorage key is legacy and is no longer written by the settings UI.
    return useSettingsStore().useColorFallback;
  } catch {
    // No active Pinia (standalone tools/tests): fall back to the legacy key.
    return typeof localStorage !== 'undefined' ? localStorage.useColorFallback === 'true' : true;
  }
}

function fallbackColor(str: string): string {
  // Get fallback color
  if (useColorFallbackEnabled()) {
    return getColorFromString(str);
  } else {
    return COLOR_UNCAT;
  }
}

export function getTitleAttr(bucket: { type?: string }, e: IEvent) {
  if (bucket.type == 'currentwindow') {
    return e.data.app;
  } else if (bucket.type == 'web.tab.current') {
    // Imported or hand-edited events can omit url (ActivityWatch/aw-webui#1411).
    const url = e.data.url;
    if (typeof url !== 'string') return '';
    const domainRegex = /^.+:\/\/(?:www.)?([^/]+)/;
    const match = url.match(domainRegex);
    return match ? match[1] : url;
  } else if (bucket.type == 'afkstatus') {
    return e.data.status;
  } else if (bucket.type?.startsWith('app.editor')) {
    const file = e.data.file;
    return typeof file === 'string' ? pathBasename(file) : '';
  } else if (bucket.type?.startsWith('general.stopwatch')) {
    return e.data.label;
  } else {
    const title = e.data.title;
    if (title && typeof title === 'string') {
      return title;
    }

    const keys = Object.keys(e.data);
    if (keys.length === 1) {
      const val = e.data[keys[0]];
      if (typeof val === 'string') {
        return val.length > 50 ? val.slice(0, 50) : val;
      }
    }

    return '';
  }
}

export function getCategorizationStringFromEvent(
  bucket: Pick<IBucket, 'type'>,
  e: IEvent
): string | null {
  if (bucket.type == 'currentwindow') {
    // using linebreak and "m" regex flag to make `$` and `^` work
    return e.data.app + '\n' + e.data.title;
  } else if (bucket.type == 'web.tab.current') {
    // same as above
    return e.data.title + '\n' + e.data.url;
  } else if (bucket.type?.startsWith('app.editor')) {
    return e.data.file;
  } else if (bucket.type?.startsWith('general.stopwatch')) {
    return e.data.label;
  }

  return null;
}

export function getCategoryColorFromEvent(bucket: Pick<IBucket, 'type'>, e: IEvent) {
  const categorizationString = getCategorizationStringFromEvent(bucket, e);
  if (categorizationString !== null) {
    const allCats = loadClasses();
    const matched = matchString(categorizationString, allCats, e);
    if (matched !== null) {
      return getColorFromCategory(matched, allCats);
    }
    return fallbackColor(categorizationString);
  }

  if (bucket.type == 'afkstatus') {
    return getColorFromString(e.data.status);
  }

  return getColorFromString(getTitleAttr(bucket, e));
}
