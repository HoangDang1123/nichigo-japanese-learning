/**
 * tour-position.ts — Placement of the tour popover and its arrow around a target box. Pure geometry (viewport coordinates),
 * so flip and shift behaviour can be tested without a DOM.
 */
import type { TourSide } from "./tour-logic";

export interface TourBox { left: number; top: number; right: number; bottom: number }
export interface TourSize { width: number; height: number }
export interface TourPlacement {
  /** Side of the target the popover sits on. The arrow is drawn on the opposite edge of the popover. */
  side: TourSide;
  left: number;
  top: number;
  /** Distance of the arrow centre from the popover's left (top/bottom sides) or top (left/right sides) edge. */
  arrowOffset: number;
}

export const TOUR_MARGIN = 12;
export const TOUR_GAP = 14;
export const TOUR_ARROW_INSET = 18;

const OPPOSITE: Record<TourSide, TourSide> = { top: "bottom", bottom: "top", left: "right", right: "left" };
const PERPENDICULAR: Record<TourSide, [TourSide, TourSide]> = { top: ["right", "left"], bottom: ["right", "left"], left: ["bottom", "top"], right: ["bottom", "top"] };

/** Free space between the target and the viewport edge on `side`, minus the margin. */
function spaceOn(side: TourSide, target: TourBox, viewport: TourSize): number {
  if (side === "top") return target.top - TOUR_MARGIN;
  if (side === "bottom") return viewport.height - target.bottom - TOUR_MARGIN;
  if (side === "left") return target.left - TOUR_MARGIN;
  return viewport.width - target.right - TOUR_MARGIN;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * Prefers `preferred`, then the opposite side, then the perpendicular sides; the first side with room for the popover plus
 * gap wins. If none fits, the side with the most room is used. The cross axis is centred on the target and shifted to stay
 * inside the viewport; the arrow offset keeps pointing at the target centre after the shift.
 */
export function placeTourPopover(target: TourBox, viewport: TourSize, panel: TourSize, preferred: TourSide = "bottom"): TourPlacement {
  const order: TourSide[] = [preferred, OPPOSITE[preferred], ...PERPENDICULAR[preferred]];
  const needed = (side: TourSide) => (side === "top" || side === "bottom" ? panel.height : panel.width) + TOUR_GAP;
  const side = order.find((candidate) => spaceOn(candidate, target, viewport) >= needed(candidate))
    ?? order.reduce((best, candidate) => (spaceOn(candidate, target, viewport) > spaceOn(best, target, viewport) ? candidate : best));

  const centerX = (target.left + target.right) / 2;
  const centerY = (target.top + target.bottom) / 2;
  let left: number;
  let top: number;
  let arrowOffset: number;
  if (side === "top" || side === "bottom") {
    left = clamp(centerX - panel.width / 2, TOUR_MARGIN, viewport.width - panel.width - TOUR_MARGIN);
    top = side === "bottom" ? target.bottom + TOUR_GAP : target.top - TOUR_GAP - panel.height;
    top = clamp(top, TOUR_MARGIN, viewport.height - panel.height - TOUR_MARGIN);
    arrowOffset = clamp(centerX - left, TOUR_ARROW_INSET, panel.width - TOUR_ARROW_INSET);
  } else {
    top = clamp(centerY - panel.height / 2, TOUR_MARGIN, viewport.height - panel.height - TOUR_MARGIN);
    left = side === "right" ? target.right + TOUR_GAP : target.left - TOUR_GAP - panel.width;
    left = clamp(left, TOUR_MARGIN, viewport.width - panel.width - TOUR_MARGIN);
    arrowOffset = clamp(centerY - top, TOUR_ARROW_INSET, panel.height - TOUR_ARROW_INSET);
  }
  return { side, left, top, arrowOffset };
}
