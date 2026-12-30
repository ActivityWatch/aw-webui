// Bars too narrow to show any of their text are drawn without it: with thousands
// of bars on screen, their invisible text takes much of the time of every zoom
// and pan step (#516).
//
// The width of a bar changes with every zoom step, its duration doesn't. So bars
// are classed once by duration, in powers of two, and the timeline element lists
// the classes that are too narrow at the current zoom. The styles are in
// VisTimeline.vue and cover MIN_SPAN to MAX_SPAN.

// 2^10 ms is a second; 2^26 ms (19 h) is about 8 px on a 1,000 px page at the
// furthest zoom.
const MIN_SPAN = 10;
const MAX_SPAN = 26;
// Border (1 px) and padding (5 px) on the left and the border on the right leave
// no room for text below this width.
const MIN_TEXT_WIDTH = 8;

function span(ms: number): number {
  const exponent = Math.floor(Math.log2(Math.max(ms, 1)));
  return Math.min(Math.max(exponent, MIN_SPAN), MAX_SPAN);
}

export function barSpanClass(durationMs: number): string {
  return `timeline-span-${span(durationMs)}`;
}

/** The spans whose longest bar is too narrow for text, as a space-separated list. */
export function textlessSpans(windowMs: number, widthPx: number): string {
  if (!(windowMs > 0) || !(widthPx > 0)) return '';
  const maxMs = (MIN_TEXT_WIDTH * windowMs) / widthPx;
  const spans: number[] = [];
  // MAX_SPAN has no upper end, so its bars always keep their text.
  for (let n = MIN_SPAN; n < MAX_SPAN && 2 ** (n + 1) <= maxMs; n++) spans.push(n);
  return spans.join(' ');
}
