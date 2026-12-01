/**
 * tour-logic.ts — Pure logic of the spotlight tour (JPN-034): step definitions, filtering, progress text, button state and
 * storage gating. No DOM access here so it can be tested without a browser.
 */
export const TOUR_STORAGE_KEY = "nichigo.tour.v1";
export const TOUR_REPLAY_EVENT = "nichigo:tour-replay";

export type TourSide = "top" | "bottom" | "left" | "right";

export interface TourStepDef {
  id: string;
  /** Value of the `data-tour` attribute of the real element to highlight. */
  target: string;
  /** Used instead when `target` is not visible (for example a nav link inside the collapsed mobile menu). */
  fallbackTarget?: string;
  title: string;
  body: string;
  /** Preferred side of the target for the popover; flipped automatically when it does not fit. */
  preferredSide?: TourSide;
  /** Step is only relevant for visitors who are not signed in. */
  guestOnly?: boolean;
}

export const TOUR_STEPS: readonly TourStepDef[] = [
  { id: "path", target: "nav-learn", fallbackTarget: "menu-button", preferredSide: "right", title: "Lộ trình học", body: "Học theo lộ trình: mỗi ga là một chương, đi từ dễ tới khó." },
  { id: "skills", target: "nav-skills", fallbackTarget: "menu-button", preferredSide: "right", title: "Kỹ năng", body: "Tra cứu và ôn Kana, từ vựng, Kanji bất cứ lúc nào." },
  { id: "quota", target: "guest-quota", preferredSide: "bottom", guestOnly: true, title: "Lượt mở bài mỗi ngày", body: "Khách được mở 2 bài mới mỗi ngày; bài đã mở thì học lại thoải mái." },
  { id: "theme", target: "theme-switcher", preferredSide: "bottom", title: "Giao diện", body: "Chọn giao diện sáng, tối hoặc theo hệ thống." },
  { id: "account", target: "account", preferredSide: "bottom", guestOnly: true, title: "Tài khoản", body: "Tạo tài khoản để giữ tiến độ học trên mọi thiết bị." },
];

/** Keeps the steps relevant to this visitor whose real target is currently present (a missing target skips the step). */
export function filterAvailableSteps(steps: readonly TourStepDef[], signedIn: boolean, isPresent: (step: TourStepDef) => boolean): TourStepDef[] {
  return steps.filter((step) => !(step.guestOnly && signedIn) && isPresent(step));
}

/** Index of the nearest step in `direction` whose target is present, or -1 when none remain. */
export function nextAvailableIndex(steps: readonly TourStepDef[], from: number, direction: 1 | -1, isPresent: (step: TourStepDef) => boolean): number {
  for (let index = from + direction; index >= 0 && index < steps.length; index += direction) {
    if (isPresent(steps[index])) return index;
  }
  return -1;
}

export function progressText(index: number, total: number): string {
  return `Bước ${index + 1}/${total}`;
}

export interface TourButtons { showBack: boolean; primary: "next" | "finish" }

/** The first step has no Back; the last step shows Finish instead of Next. */
export function tourButtons(index: number, total: number): TourButtons {
  return { showBack: index > 0, primary: index >= total - 1 ? "finish" : "next" };
}

/* ── Storage gating ──────────────────────────────────────────────────────────────────────────────────────────────── */

export interface TourStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
export type TourSeenState = "seen" | "unseen" | "unavailable";

export function readTourSeen(storage: TourStorage | null): TourSeenState {
  if (!storage) return "unavailable";
  try {
    return storage.getItem(TOUR_STORAGE_KEY) === null ? "unseen" : "seen";
  } catch {
    return "unavailable";
  }
}

/** Records a completed or skipped tour. Returns false when storage is unavailable (never throws). */
export function writeTourSeen(storage: TourStorage | null): boolean {
  if (!storage) return false;
  try {
    storage.setItem(TOUR_STORAGE_KEY, "done");
    return true;
  } catch {
    return false;
  }
}

/**
 * Auto-start once: only when this browser has not completed or skipped the tour, and never twice in the same page session
 * (which also covers storage failures, where "seen" cannot be remembered).
 */
export function shouldAutoStart(state: TourSeenState, startedThisSession: boolean): boolean {
  return !startedThisSession && state !== "seen";
}
