import App from '~/App.vue';
import { darkThemeHref, isDarkThemeApplied } from '~/util/theme';

// The startup path in App.vue that applies the saved theme to the page.
const applyTheme = (theme: string) => (App as any).methods.applyTheme.call({}, theme);
const darkLinks = () => Array.from(document.querySelectorAll('head link[href$="dark.css"]'));

describe('the dark stylesheet under a path, behind a reverse proxy', () => {
  afterEach(() => {
    darkLinks().forEach(link => link.remove());
    window.history.replaceState({}, '', '/');
  });

  test.each([
    ['/', '/dark.css'],
    ['/awdash/', '/awdash/dark.css'],
    ['/tools/awdash/index.html', '/tools/awdash/dark.css'],
  ])('a page at %s asks for %s', (pathname, expected) => {
    window.history.replaceState({}, '', pathname);
    applyTheme('dark');
    expect(darkLinks().map(link => link.getAttribute('href'))).toEqual([expected]);
    // The link App.vue just added is the one the rest of the app reads back.
    expect(darkThemeHref()).toBe(expected);
    expect(isDarkThemeApplied()).toBe(true);
  });

  test('light theme adds no stylesheet', () => {
    window.history.replaceState({}, '', '/awdash/');
    applyTheme('light');
    expect(darkLinks()).toEqual([]);
    expect(isDarkThemeApplied()).toBe(false);
  });
});
