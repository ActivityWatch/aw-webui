/**
 * Whether a time input inside `el` is only half filled in, like "09:--". The browser shows
 * its message at that field. Such an input has the value '', the same as an empty one, so
 * without this check its time is ignored. Easy to run into in WebKit (aw-tauri on Linux),
 * where typing the hour doesn't move on to the minutes.
 */
export function reportHalfTimes(el: Element): boolean {
  const inputs = Array.from(el.querySelectorAll<HTMLInputElement>('input[type="time"]'));
  return inputs.some(input => input.validity.badInput && !input.reportValidity());
}
