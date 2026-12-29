import { tooltipOffset } from '~/util/tooltipPosition';

const view = { top: 0, bottom: 800, width: 1300 };
const popup = { width: 400, height: 150 };

// Where the popup ends up on the screen. Unmoved, its lower left corner is at the mouse.
function place(mouse: { x: number; y: number }, size = popup, area = view) {
  const { x, y } = tooltipOffset(mouse, size, area);
  const bottom = mouse.y + y;
  const left = mouse.x + x;
  return { left, right: left + size.width, top: bottom - size.height, bottom };
}

describe('tooltipOffset', () => {
  test('stands at the same distance above the mouse in every row', () => {
    for (let y = 170; y <= 800; y += 10) {
      expect(place({ x: 300, y }).bottom).toBe(y - 15);
    }
  });

  test('goes below the mouse where the screen has no room above', () => {
    expect(place({ x: 300, y: 169 })).toMatchObject({ top: 184, bottom: 334 });
  });

  test('does not hide behind a menu at the top of the screen', () => {
    const underMenu = { ...view, top: 61 };
    expect(place({ x: 300, y: 231 }, popup, underMenu).top).toBe(66);
    expect(place({ x: 300, y: 230 }, popup, underMenu).top).toBe(245);
  });

  test('takes the side with more room when neither has enough', () => {
    const low = { top: 0, bottom: 200, width: 1300 };
    expect(place({ x: 300, y: 120 }, popup, low).bottom).toBe(105);
    expect(place({ x: 300, y: 80 }, popup, low).top).toBe(95);
  });

  test('never leaves the screen sideways', () => {
    expect(place({ x: 1290, y: 400 }).right).toBe(1295);
    expect(place({ x: 1, y: 400 }).left).toBe(5);
    // A phone narrower than the popup: the start of the text stays readable.
    expect(place({ x: 200, y: 400 }, popup, { top: 0, bottom: 800, width: 360 }).left).toBe(5);
  });
});
