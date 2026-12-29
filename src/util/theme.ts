// Single source of truth for the dark stylesheet path. App.vue and Theme.vue
// apply it as a <link href>, and isDarkThemeApplied() detects it.
export const DARK_THEME_HREF = '/dark.css';

// The dark stylesheet <link> is the source of truth for the theme actually
// applied to the page: App.vue manages it on startup and Theme.vue on
// setting changes. Reading the live system preference here instead could
// desync from the applied stylesheet (e.g. if the OS preference changes
// mid-session, the page keeps its startup theme).
export function isDarkThemeApplied(): boolean {
  return !!document.querySelector(`head link[href="${DARK_THEME_HREF}"]`);
}

// Applies a theme setting ('auto', 'light' or 'dark') to the page: Bootstrap's own
// colors follow the attribute, everything else the dark stylesheet.
export function applyTheme(theme: string): void {
  const dark = (theme === 'auto' ? detectPreferredTheme() : theme) === 'dark';
  document.documentElement.setAttribute('data-bs-theme', dark ? 'dark' : 'light');
  const link = document.querySelector(`head link[href="${DARK_THEME_HREF}"]`);
  if (dark && !link) {
    const themeLink = document.createElement('link');
    themeLink.setAttribute('href', DARK_THEME_HREF);
    themeLink.rel = 'stylesheet';
    document.head.appendChild(themeLink);
  } else if (!dark) {
    link?.remove();
  }
}

export function detectPreferredTheme(): 'light' | 'dark' {
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}
