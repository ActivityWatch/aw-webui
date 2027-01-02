// What the Timeline opens with on a phone. Four hours on a screen about 360 px wide
// leave most events only one to three pixels (ActivityWatch/activitywatch#1303).

export const DEFAULT_TIMELINE_SECONDS = 4 * 60 * 60;
const PHONE_TIMELINE_SECONDS = 60 * 60;

function mediaMatches(query: string): boolean {
  return Boolean(typeof window !== 'undefined' && window.matchMedia?.(query)?.matches);
}

// The first save stores every setting, so a stored four hours does not mean that
// someone chose it. Any other value was chosen, and is kept.
export function initialTimelineSeconds(setting: number): number {
  const phone = mediaMatches('(max-width: 575.98px)');
  return phone && setting === DEFAULT_TIMELINE_SECONDS ? PHONE_TIMELINE_SECONDS : setting;
}

export function isTouchScreen(): boolean {
  return mediaMatches('(pointer: coarse)');
}
