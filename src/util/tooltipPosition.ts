// Room between the mouse and the popup, so that it covers neither the bar nor the cursor.
const GAP = 15;
// Room between the popup and the edge of the screen.
const MARGIN = 5;

interface Size {
  width: number;
  height: number;
}

// The part of the screen where the popup can be seen, in viewport coordinates.
interface Area {
  top: number;
  bottom: number;
  width: number;
}

/**
 * How far to move a popup whose lower left corner is at the mouse.
 *
 * It goes above the mouse, or below where the screen has no room above, and stays within the
 * left and right edge.
 */
export function tooltipOffset(mouse: { x: number; y: number }, popup: Size, area: Area) {
  const above = mouse.y - area.top - GAP - MARGIN;
  const below = area.bottom - mouse.y - GAP - MARGIN;
  const fitsAbove = popup.height <= above || above >= below;
  const left = Math.max(MARGIN, Math.min(mouse.x, area.width - MARGIN - popup.width));
  return { x: left - mouse.x, y: fitsAbove ? -GAP : popup.height + GAP };
}
