// Label fitting for the category sunburst: names are cut to the radial space their
// slice has, so no label needs shifting or clipping.

const ELLIPSIS = '…';

// Inner rings get slightly larger labels.
export function sunburstLabelFontPx(relativeDepth: number): number {
  return { 1: 11, 2: 10, 3: 9 }[relativeDepth] ?? 8;
}

// Returns `text` if it fits in `maxWidth`, else the longest prefix plus an
// ellipsis that fits, or null when not even one character fits.
export function fitLabel(
  text: string,
  maxWidth: number,
  measure: (s: string) => number
): string | null {
  if (measure(text) <= maxWidth) return text;
  // Cut on code points, not UTF-16 units, so an emoji is never split in half.
  const chars = Array.from(text);
  const truncated = (n: number) => chars.slice(0, n).join('').trimEnd() + ELLIPSIS;
  let lo = 0;
  let hi = chars.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(truncated(mid)) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? truncated(lo) : null;
}

let canvasCtx: CanvasRenderingContext2D | null | undefined;

// Text width in px; falls back to an average glyph width where canvas is
// unavailable (e.g. jsdom).
export function measureText(text: string, fontPx: number, fontFamily: string): number {
  if (canvasCtx === undefined) {
    try {
      canvasCtx = document.createElement('canvas').getContext('2d');
    } catch (e) {
      canvasCtx = null;
    }
  }
  if (!canvasCtx) return text.length * fontPx * 0.6;
  canvasCtx.font = `${fontPx}px ${fontFamily}`;
  return canvasCtx.measureText(text).width;
}
