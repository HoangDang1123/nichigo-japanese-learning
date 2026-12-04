"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { TourPopoverView } from "./tour-popover";
import { placeTourPopover, type TourPlacement } from "./tour-position";
import {
  TOUR_REPLAY_EVENT, TOUR_STEPS, filterAvailableSteps, nextAvailableIndex, readTourSeen, shouldAutoStart, writeTourSeen,
  type TourStepDef, type TourStorage,
} from "./tour-logic";
import styles from "./spotlight-tour.module.css";

const HIGHLIGHT_PADDING = 6;

/** Auto-start happens at most once per page session, even when storage cannot remember completion. */
let autoStartedThisSession = false;

function getStorage(): TourStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Asks the mounted tour to start again (used by the account menu "Xem lại hướng dẫn"). */
export function requestTourReplay(): void {
  window.dispatchEvent(new CustomEvent(TOUR_REPLAY_EVENT));
}

function visibleElement(key: string): HTMLElement | null {
  for (const element of Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${key}"]`))) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return element;
  }
  return null;
}

/** The real element of a step: its own target, or the fallback (menu button) when the target is hidden. */
function findTarget(step: TourStepDef): HTMLElement | null {
  return visibleElement(step.target) ?? (step.fallbackTarget ? visibleElement(step.fallbackTarget) : null);
}

const hasTarget = (step: TourStepDef) => findTarget(step) !== null;

interface TourSession { steps: TourStepDef[]; index: number; startPath: string }
interface MeasuredLayout {
  stepId: string;
  highlight: { left: number; top: number; width: number; height: number };
  placement: TourPlacement;
}

export interface SpotlightTourProps {
  pathname: string;
  /** True once the auth check has settled; the tour does not start while the account state is still unknown. */
  ready: boolean;
  signedIn: boolean;
}

export function SpotlightTour({ pathname, ready, signedIn }: SpotlightTourProps) {
  const [session, setSession] = React.useState<TourSession | null>(null);
  const [layout, setLayout] = React.useState<MeasuredLayout | null>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const returnFocusRef = React.useRef<HTMLElement | null>(null);
  const directionRef = React.useRef<1 | -1>(1);
  const frameRef = React.useRef(0);
  const sessionRef = React.useRef(session);
  // Must be a layout effect declared before the measuring layout effect below: layout effects run before passive effects, so a
  // passive sync would leave the ref stale (null on the first step) when measure() runs.
  React.useLayoutEffect(() => { sessionRef.current = session; }, [session]);

  const close = React.useCallback((markSeen: boolean) => {
    if (markSeen) writeTourSeen(getStorage());
    setSession(null);
    setLayout(null);
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    requestAnimationFrame(() => { if (target?.isConnected) target.focus({ preventScroll: true }); });
  }, []);

  const start = React.useCallback(() => {
    if (sessionRef.current) return;
    const steps = filterAvailableSteps(TOUR_STEPS, signedIn, hasTarget);
    if (steps.length === 0) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    directionRef.current = 1;
    setSession({ steps, index: 0, startPath: pathname });
  }, [signedIn, pathname]);

  // Auto-start once on Home, after the account state has settled and layout is ready.
  React.useEffect(() => {
    if (!ready || pathname !== "/" || autoStartedThisSession) return;
    if (!shouldAutoStart(readTourSeen(getStorage()), autoStartedThisSession)) return;
    const frame = requestAnimationFrame(() => {
      if (autoStartedThisSession) return;
      autoStartedThisSession = true;
      start();
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, pathname, start]);

  // Replay from the account menu (any page that shows the shell).
  React.useEffect(() => {
    const onReplay = () => requestAnimationFrame(start);
    window.addEventListener(TOUR_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(TOUR_REPLAY_EVENT, onReplay);
  }, [start]);

  // A route change closes the tour cleanly (not marked as seen: the visitor neither finished nor skipped it). Derived during
  // render, the pattern React recommends for resetting state when an input changes.
  if (session && session.startPath !== pathname) {
    setSession(null);
    setLayout(null);
  }

  const step = session ? session.steps[session.index] : null;

  const measure = React.useCallback(() => {
    const current = sessionRef.current;
    const panel = panelRef.current;
    if (!current || !panel) return;
    const currentStep = current.steps[current.index];
    const element = findTarget(currentStep);
    if (!element) {
      // Missing target: skip this step in the direction of travel; close when none remain. Never leaves a blocked page.
      const next = nextAvailableIndex(current.steps, current.index, directionRef.current, hasTarget);
      if (next === -1) close(false);
      else setSession({ ...current, index: next });
      return;
    }
    const rect = element.getBoundingClientRect();
    const box = { left: rect.left - HIGHLIGHT_PADDING, top: rect.top - HIGHLIGHT_PADDING, right: rect.right + HIGHLIGHT_PADDING, bottom: rect.bottom + HIGHLIGHT_PADDING };
    setLayout({
      stepId: currentStep.id,
      highlight: { left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top },
      placement: placeTourPopover(box, { width: window.innerWidth, height: window.innerHeight }, { width: panel.offsetWidth, height: panel.offsetHeight }, currentStep.preferredSide),
    });
  }, [close]);

  // On each step: bring the target into view, measure it, and keep focus inside the popover.
  React.useLayoutEffect(() => {
    if (!step) return;
    findTarget(step)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    measure();
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    // Defensive: one more measure next frame so the backdrop never blocks the page without a highlight and popover.
    const retry = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(retry);
  }, [step, measure]);

  // Re-measure on resize and scroll (throttled to one frame).
  React.useEffect(() => {
    if (!session) return;
    const schedule = () => {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = requestAnimationFrame(measure);
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      cancelAnimationFrame(frameRef.current);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [session, measure]);

  const goNext = React.useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    directionRef.current = 1;
    const next = nextAvailableIndex(current.steps, current.index, 1, hasTarget);
    if (next === -1) close(true);
    else setSession({ ...current, index: next });
  }, [close]);

  const goBack = React.useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    directionRef.current = -1;
    const previous = nextAvailableIndex(current.steps, current.index, -1, hasTarget);
    if (previous !== -1) setSession({ ...current, index: previous });
  }, []);

  // Keyboard: Esc skips, arrows move, Enter on the popover itself advances (buttons handle their own Enter).
  React.useEffect(() => {
    if (!session) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        if (sessionRef.current && sessionRef.current.index < sessionRef.current.steps.length - 1) goNext();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        goBack();
      } else if (event.key === "Enter" && event.target === panelRef.current) {
        event.preventDefault();
        goNext();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [session, close, goNext, goBack]);

  if (!session || !step) return null;
  const placement = layout && layout.stepId === step.id ? layout : null;
  return createPortal(
    <>
      <div className={styles.backdrop} aria-hidden="true" />
      {placement && <div className={styles.highlight} aria-hidden="true" style={placement.highlight} />}
      <TourPopoverView title={step.title} body={step.body} index={session.index} total={session.steps.length}
        placement={placement ? placement.placement : null} panelRef={panelRef}
        onBack={goBack} onNext={goNext} onFinish={() => close(true)} onSkip={() => close(true)} />
    </>,
    document.body,
  );
}
