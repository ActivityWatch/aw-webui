import { findCommonPhrases } from '~/util/categorization';
import { IEvent } from '~/util/interfaces';

function makeEvent(title: string, duration: number): IEvent {
  return {
    timestamp: new Date().toISOString(),
    duration,
    data: { title },
  };
}

describe('findCommonPhrases', () => {
  test('returns empty map for empty events', () => {
    expect(findCommonPhrases([], [])).toEqual(new Map());
  });

  test('suggests the app itself when its titles do not name it, but no browsers', () => {
    const event = (app: string, title: string, duration: number): IEvent => ({
      timestamp: '2026-01-01T00:00:00Z',
      duration,
      data: { app, title },
    });
    const photoshop = event('Adobe Photoshop 2025', 'hero@2x.psd @ 66.7%', 100);
    const figma = event('Figma', 'Onboarding', 60);
    const figmaTab = event('Google Chrome', 'Mobile app Figma', 30);
    const teams = event('Microsoft Teams', 'Microsoft Teams', 50);
    const others = [
      'Safari',
      'firefox-esr',
      'msedge.exe',
      'com.brave.Browser',
      'com.apple.mobilesafari',
      'com.google.chrome.ios',
      'Samsung Internet',
    ].map(app => event(app, 'Netflix', 10));
    const result = findCommonPhrases([photoshop, figma, figmaTab, teams, ...others], ['Netflix']);

    expect([...result.keys()][0]).toBe('Adobe Photoshop 2025');
    expect(result.get('Adobe Photoshop 2025')?.events).toEqual([photoshop]);
    // What a rule for "Figma" would match: the app, and the tab that mentions it.
    expect(result.get('Figma')?.duration).toBe(90);
    // Already a phrase in the title: not counted twice.
    expect(result.get('Microsoft Teams')?.duration).toBe(50);
    for (const { data } of [figmaTab, ...others]) expect(result.has(data.app)).toBe(false);
  });

  test('suggests apps whose name only resembles a browser (#1521)', () => {
    const apps = ['Krita Nightly', 'Operations Center', 'Chrome Remote Desktop'];
    const events = apps.map(app => ({ ...makeEvent('untitled', 10), data: { app, title: 'x' } }));
    expect([...findCommonPhrases(events, []).keys()]).toEqual(expect.arrayContaining(apps));
  });

  test('counts titles that name an app of several words (#1623)', () => {
    const event = (app: string, title: string, duration: number): IEvent => ({
      ...makeEvent(title, duration),
      data: { app, title },
    });
    const notes = event('Visual Studio Code', 'notes', 30);
    const own = event('Visual Studio Code', 'a.ts - Visual Studio Code', 5);
    const tab = event('Google Chrome', 'Visual Studio Code', 90);
    // A rule for the name matches neither of these.
    const others = [event('Google Chrome', 'Visual Studio', 7), event('Code', 'Studio', 7)];
    const result = findCommonPhrases([notes, own, tab, ...others], []);

    expect(result.get('Visual Studio Code')).toEqual({
      word: 'Visual Studio Code',
      duration: 125,
      events: [notes, own, tab],
    });
  });

  test('counts titles that name an app of two words, also when they are no phrase', () => {
    const event = (app: string, title: string, duration: number): IEvent => ({
      ...makeEvent(title, duration),
      data: { app, title },
    });
    // "Microsoft" is mostly in other titles, so "Microsoft Teams" is not promoted.
    const teams = event('Microsoft Teams', 'Standup', 30);
    const tab = event('Google Chrome', 'Microsoft Teams', 40);
    const other = event('Google Chrome', 'Microsoft Learn', 100);
    const result = findCommonPhrases([teams, tab, other], []);

    expect(result.get('Microsoft Teams')?.duration).toBe(70);
  });

  test('does not suggest an ignored app', () => {
    const event = { ...makeEvent('notes', 100), data: { app: 'Obsidian', title: 'notes' } };
    expect([...findCommonPhrases([event], ['Obsidian']).keys()]).toEqual(['notes']);
  });

  test('counts a word repeated within one title once for that event (#1400)', () => {
    const event = makeEvent('Inbox - Inbox', 100);
    const result = findCommonPhrases([event], []);
    expect(result.get('Inbox')?.duration).toBe(100);
    expect(result.get('Inbox')?.events).toEqual([event]);
  });

  test('counts a repeated bigram once per event, so promotion still needs >50% of real time', () => {
    // "Alpha Beta" appears twice in one 100 s event; Beta also has 150 s elsewhere.
    // Real share of Beta is 100/250 = 40%, which must not promote the bigram.
    const events = [makeEvent('Alpha Beta Alpha Beta', 100), makeEvent('Beta', 150)];
    const result = findCommonPhrases(events, []);
    expect(result.has('Alpha Beta')).toBe(false);
    expect(result.get('Beta')?.duration).toBe(250);
  });

  test('subtracts identical phrase words only once, preserving independent word time', () => {
    const events = [makeEvent('Inbox Inbox', 100), makeEvent('Inbox', 80)];
    const result = findCommonPhrases(events, []);
    expect(result.get('Inbox Inbox')?.duration).toBe(100);
    expect(result.get('Inbox Inbox')?.events).toEqual([events[0]]);
    expect(result.get('Inbox')?.duration).toBe(80);
  });

  test('subtracts overlapping promoted phrases once per event and word', () => {
    const events = [makeEvent('Alpha Beta Alpha', 100)];
    const result = findCommonPhrases(events, []);
    expect(result.get('Alpha Beta')?.duration).toBe(100);
    expect(result.get('Beta Alpha')?.duration).toBe(100);
    expect(result.get('Alpha')?.duration).toBe(0);
    expect(result.get('Beta')?.duration).toBe(0);
  });

  test('subtracts the union of promoted phrase events, preserving uncovered word time', () => {
    const events = [
      makeEvent('Alpha Beta Gamma', 100),
      makeEvent('Alpha Beta', 30),
      makeEvent('Beta Gamma', 20),
      makeEvent('Beta', 80),
    ];
    const result = findCommonPhrases(events, []);
    expect(result.get('Alpha Beta')?.duration).toBe(130);
    expect(result.get('Beta Gamma')?.duration).toBe(120);
    expect(result.get('Alpha Beta')?.events).toEqual([events[0], events[1]]);
    expect(result.get('Beta Gamma')?.events).toEqual([events[0], events[2]]);
    expect(result.get('Alpha')?.duration).toBe(0);
    expect(result.get('Beta')?.duration).toBe(80);
    expect(result.get('Gamma')?.duration).toBe(0);
  });

  test('falls back to app name for events without a title (Android)', () => {
    const events: IEvent[] = [
      { timestamp: new Date().toISOString(), duration: 100, data: { app: 'Firefox' } },
      { timestamp: new Date().toISOString(), duration: 70, data: { app: 'Firefox' } },
      // An empty title should also fall back to the app name
      { timestamp: new Date().toISOString(), duration: 30, data: { title: '', app: 'Firefox' } },
    ];
    const result = findCommonPhrases(events, []);
    expect(result.get('Firefox')?.duration).toBeCloseTo(200);
  });

  test('counts single words by duration', () => {
    // Single-word titles produce no bigrams, so durations accumulate directly
    const events = [makeEvent('hello', 100), makeEvent('hello', 50), makeEvent('world', 80)];
    const result = findCommonPhrases(events, []);
    expect(result.get('hello')?.duration).toBeCloseTo(150);
    expect(result.get('world')?.duration).toBeCloseTo(80);
  });

  test('promotes bigram when it dominates both constituent words', () => {
    // "Mozilla Firefox" always appears together
    const events = [makeEvent('Mozilla Firefox', 100), makeEvent('Mozilla Firefox', 100)];
    const result = findCommonPhrases(events, []);
    // Bigram should be promoted
    expect(result.get('Mozilla Firefox')).toBeDefined();
    expect(result.get('Mozilla Firefox')?.duration).toBe(200);
    // Constituent word durations reduced to 0
    expect(result.get('Mozilla')?.duration).toBe(0);
    expect(result.get('Firefox')?.duration).toBe(0);
  });

  test('does not promote bigram when one word appears independently too often', () => {
    const events = [
      makeEvent('Mozilla Firefox', 60),
      makeEvent('Mozilla Browser', 100), // "Mozilla" has independent time
    ];
    // Mozilla total: 160, Firefox: 60, bigram "Mozilla Firefox": 60
    // 60/160 = 0.375 < 0.5 → bigram NOT promoted
    const result = findCommonPhrases(events, []);
    expect(result.get('Mozilla Firefox')).toBeUndefined();
    expect(result.get('Mozilla')).toBeDefined();
    expect(result.get('Firefox')).toBeDefined();
  });

  test('filters out words with length <= 2', () => {
    const events = [makeEvent('is at go home', 100)];
    const result = findCommonPhrases(events, []);
    expect(result.get('is')).toBeUndefined();
    expect(result.get('at')).toBeUndefined();
    expect(result.get('go')).toBeUndefined();
    expect(result.get('home')).toBeDefined();
  });

  test('filters out ignored words', () => {
    const events = [makeEvent('GitHub Chrome Test', 100)];
    const result = findCommonPhrases(events, ['GitHub', 'Chrome']);
    expect(result.get('GitHub')).toBeUndefined();
    expect(result.get('Chrome')).toBeUndefined();
    expect(result.get('Test')).toBeDefined();
  });

  test('ignored words are not used as bigram components', () => {
    const events = [makeEvent('GitHub Desktop', 100), makeEvent('GitHub Desktop', 100)];
    const result = findCommonPhrases(events, ['GitHub']);
    // "GitHub" is ignored, so "GitHub Desktop" bigram should not be promoted
    expect(result.get('GitHub Desktop')).toBeUndefined();
    expect(result.get('Desktop')).toBeDefined();
  });

  test('handles titles split by various separator characters', () => {
    const events = [makeEvent('foo-bar,baz:qux(quux)', 100)];
    const result = findCommonPhrases(events, []);
    expect(result.get('foo')).toBeDefined();
    expect(result.get('bar')).toBeDefined();
    expect(result.get('baz')).toBeDefined();
    expect(result.get('qux')).toBeDefined();
    expect(result.get('quux')).toBeDefined();
  });

  test('accumulated duration across multiple events', () => {
    const events = [
      makeEvent('Python Programming', 30),
      makeEvent('Python Programming', 30),
      makeEvent('Python Programming', 30),
      makeEvent('Python Programming', 30),
    ];
    const result = findCommonPhrases(events, []);
    // All events have same title → bigram fully dominates
    expect(result.get('Python Programming')?.duration).toBe(120);
    expect(result.get('Python')?.duration).toBe(0);
    expect(result.get('Programming')?.duration).toBe(0);
  });

  test('returns Map with word entries containing events list', () => {
    const events = [makeEvent('Hello World', 100)];
    const result = findCommonPhrases(events, []);
    const entry = result.get('Hello');
    expect(entry).toBeDefined();
    expect(entry?.word).toBe('Hello');
    expect(entry?.events).toHaveLength(1);
    expect(entry?.events[0]).toBe(events[0]);
  });

  test('trigram: does not double-promote when middle word duration is consumed', () => {
    // "Alpha Beta" dominates (110s); "Alpha Beta Gamma" appears rarely (10s).
    // Word totals: Alpha=110, Beta=110, Gamma=10
    // Bigram totals: "Alpha Beta"=110, "Beta Gamma"=10
    // "Alpha Beta" correctly promotes (110/110 > 0.5 for both words).
    // After promotion, Beta.duration drops to 0.  Without snapshotting original
    // durations, "Beta Gamma" sees 10/0 = Infinity and incorrectly promotes too.
    // With the fix, the check uses the original Beta=110: 10/110 ≈ 0.09 < 0.5 → no promotion.
    const events = [makeEvent('Alpha Beta', 100), makeEvent('Alpha Beta Gamma', 10)];
    const result = findCommonPhrases(events, []);
    expect(result.get('Alpha Beta')).toBeDefined(); // correctly promoted
    expect(result.get('Beta Gamma')).toBeUndefined(); // must NOT be promoted
    const betaEntry = result.get('Beta');
    expect(betaEntry?.duration).toBeGreaterThanOrEqual(0); // no negative durations
  });
});
