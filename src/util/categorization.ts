import { IEvent } from '~/util/interfaces';
import { isBrowserAppname } from '~/queries';

// Regex used to split event titles into words
const SPLIT_REGEX = /[\s\-,:()[\]/]/;

export interface WordEntry {
  word: string;
  duration: number;
  events: IEvent[];
}

/**
 * Finds common words and bigrams (two-word phrases) in event titles,
 * weighted by time duration rather than event count.
 *
 * For each bigram that accounts for >50% of the total duration of both
 * constituent words, the bigram is promoted and the constituent words'
 * durations are reduced accordingly. This means "Mozilla Firefox" appears
 * instead of separate "Mozilla" and "Firefox" entries when they almost
 * always co-occur.
 *
 * Names of apps are suggested as a whole, because a title often doesn't name its
 * app ("hero.psd @ 66.7%", "pytest tests/"). Browsers are not: a rule for the
 * browser would swallow every website.
 *
 * Words with length <= 2 or in `ignored_words` are skipped.
 */
export function findCommonPhrases(
  events: IEvent[],
  ignored_words: string[]
): Map<string, WordEntry> {
  const words = new Map<string, WordEntry>();
  const bigrams = new Map<string, { bigram: string; duration: number; events: IEvent[] }>();

  // Android/ScreenTime events have no title (only an app name), so fall
  // back to the app field there. Empty titles count as missing.
  const eventText = (event: IEvent): string => event.data.title || event.data.app || '';

  // Step 1: Build word duration dictionary
  for (const event of events) {
    // A word repeated within one title still only accounts for that event's
    // duration once, otherwise "Inbox - Inbox" would count twice the real time.
    for (const word of new Set(eventText(event).split(SPLIT_REGEX))) {
      if (word.length <= 2 || ignored_words.includes(word)) {
        continue;
      }
      const entry = words.get(word);
      if (entry) {
        entry.duration += event.duration;
        entry.events.push(event);
      } else {
        words.set(word, { word, duration: event.duration, events: [event] });
      }
    }
  }

  // Step 2: Build bigram duration dictionary (skip bigrams with filtered words)
  for (const event of events) {
    const parts = eventText(event).split(SPLIT_REGEX);
    const seen = new Set<string>(); // count each bigram once per event, as with words
    for (let i = 0; i < parts.length - 1; i++) {
      const w1 = parts[i];
      const w2 = parts[i + 1];
      if (w1.length <= 2 || ignored_words.includes(w1)) continue;
      if (w2.length <= 2 || ignored_words.includes(w2)) continue;
      const bigram = `${w1} ${w2}`;
      if (seen.has(bigram)) continue;
      seen.add(bigram);
      const entry = bigrams.get(bigram);
      if (entry) {
        entry.duration += event.duration;
        entry.events.push(event);
      } else {
        bigrams.set(bigram, { bigram, duration: event.duration, events: [event] });
      }
    }
  }

  // Step 3: Promote bigrams that dominate both constituent words (>50% threshold)
  // Snapshot original durations before the loop so that promoting one bigram
  // (which reduces its constituent words' durations) does not corrupt the
  // threshold check for a later bigram that shares a common word.  Without this,
  // a trigram such as "Alpha Beta Gamma" causes Beta.duration to reach 0 after
  // "Alpha Beta" is promoted, making 10/0 = Infinity pass the check for "Beta Gamma"
  // even though only 10/110 ≈ 9% of Beta's original time was spent in that bigram.
  const originalDurations = new Map<string, number>(
    Array.from(words.entries(), ([w, e]) => [w, e.duration])
  );
  const promotedEvents = new Map<string, Set<IEvent>>();
  for (const [bigram, bigramEntry] of bigrams) {
    const spaceIdx = bigram.indexOf(' ');
    const word1 = bigram.slice(0, spaceIdx);
    const word2 = bigram.slice(spaceIdx + 1);
    const w1Entry = words.get(word1);
    const w2Entry = words.get(word2);
    const w1OrigDuration = originalDurations.get(word1);
    const w2OrigDuration = originalDurations.get(word2);
    if (!w1Entry || !w2Entry || w1OrigDuration === undefined || w2OrigDuration === undefined)
      continue;

    const bigram_duration = bigramEntry.duration;
    if (bigram_duration / w1OrigDuration > 0.5 && bigram_duration / w2OrigDuration > 0.5) {
      // Promote bigram, reduce constituent word durations
      words.set(bigram, { word: bigram, duration: bigram_duration, events: bigramEntry.events });
      for (const word of [word1, word2]) {
        const covered = promotedEvents.get(word) ?? new Set<IEvent>();
        for (const event of bigramEntry.events) covered.add(event);
        promotedEvents.set(word, covered);
      }
    }
  }

  // Identical words and overlapping promoted phrases can cover the same event.
  // Retain only uncovered time, rather than subtracting that event twice.
  for (const [word, entry] of words) {
    const covered = promotedEvents.get(word);
    if (!covered) continue;
    entry.duration = entry.events.reduce(
      (duration, event) => duration + (covered.has(event) ? 0 : event.duration),
      0
    );
  }

  // Step 4: Add the apps. A rule for "Figma" matches the app and titles that
  // mention it, so an app and a word with the same name become one entry. A name
  // of several words need not be in `words`, so look for it in the events.
  const apps = new Map<string, Set<IEvent>>();
  for (const event of events) {
    const app = event.data.app;
    if (!app || app.length <= 2 || ignored_words.includes(app) || isBrowserAppname(app)) continue;
    if (!apps.has(app)) {
      const mentions = SPLIT_REGEX.test(app)
        ? events.filter(({ data }) => data.title?.includes(app) || data.app?.includes(app))
        : words.get(app)?.events;
      apps.set(app, new Set(mentions));
    }
    apps.get(app).add(event);
  }
  // Apps go first, so that on equal time the app is listed above its title's words.
  const result = new Map<string, WordEntry>();
  for (const [app, covered] of apps) {
    const appEvents = [...covered];
    const duration = appEvents.reduce((sum, event) => sum + event.duration, 0);
    result.set(app, { word: app, duration, events: appEvents });
  }
  for (const [word, entry] of words) {
    if (!result.has(word)) result.set(word, entry);
  }
  return result;
}
