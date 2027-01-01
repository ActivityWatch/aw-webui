import { getBasePath } from '~/util/basePath';

// Single source of truth for the dark stylesheet path. App.vue and Theme.vue
// apply it as a <link href>, and isDarkThemeApplied() detects it. The
// stylesheet sits next to the page, so it follows the folder the page was
// loaded from: '/dark.css' at the root of a host, '/awdash/dark.css' when a
// reverse proxy serves the UI under a path (see util/basePath).
export function darkThemeHref(
  currentLocation: Pick<Location, 'pathname'> = window.location
): string {
  return `${getBasePath(currentLocation)}/dark.css`;
}

// The dark stylesheet <link> is the source of truth for the theme actually
// applied to the page: App.vue manages it on startup and Theme.vue on
// setting changes. Reading the live system preference here instead could
// desync from the applied stylesheet (e.g. if the OS preference changes
// mid-session, the page keeps its startup theme).
export function isDarkThemeApplied(): boolean {
  return !!document.querySelector(`head link[href="${darkThemeHref()}"]`);
}

export function detectPreferredTheme(): 'light' | 'dark' {
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}
