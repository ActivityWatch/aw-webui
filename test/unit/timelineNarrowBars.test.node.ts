import { barSpanClass, textlessSpans } from '~/util/timelineNarrowBars';

const HOUR = 60 * 60 * 1000;

const isTextless = (durationMs: number, windowMs: number, widthPx: number) =>
  textlessSpans(windowMs, widthPx)
    .split(' ')
    .includes(barSpanClass(durationMs).replace('timeline-span-', ''));

test('bars get one class per power of two, with open ends', () => {
  expect(barSpanClass(1024)).toBe('timeline-span-10');
  expect(barSpanClass(2047)).toBe('timeline-span-10');
  expect(barSpanClass(2048)).toBe('timeline-span-11');
  expect(barSpanClass(0)).toBe('timeline-span-10');
  expect(barSpanClass(1000 * 24 * HOUR)).toBe('timeline-span-26');
});

test('no bar of 8 px or more loses its text, and none below 4 px keeps it', () => {
  for (const windowMs of [HOUR / 60, HOUR, 24 * HOUR, 93 * 24 * HOUR]) {
    for (const widthPx of [320, 1150, 3800]) {
      for (let ms = 1000; ms < windowMs; ms *= 1.3) {
        const px = (ms / windowMs) * widthPx;
        if (px >= 8) expect(isTextless(ms, windowMs, widthPx)).toBe(false);
        // The first and the last class are open-ended, so they switch later or never.
        if (px < 4 && ms >= 2 ** 10 && ms < 2 ** 26)
          expect(isTextless(ms, windowMs, widthPx)).toBe(true);
      }
    }
  }
});

test('an unknown window or width hides nothing', () => {
  expect(textlessSpans(24 * HOUR, 0)).toBe('');
  expect(textlessSpans(0, 1150)).toBe('');
  expect(textlessSpans(NaN, 1150)).toBe('');
});
