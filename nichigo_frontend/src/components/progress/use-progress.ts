"use client";

import * as React from "react";
import { learningPathApi } from "../../api/learning-path";
import { progressApi } from "../../api/progress";
import { BUNDLE_LOADING, PROGRESS_LOADING, loadBundle, loadProgress, type BundleLoad, type ProgressLoad } from "./progress-data";

interface Loaded<T> { key: string; attempt: number; state: T }

/** Progress only (Learning Path). `enabled` false means no request is made and the result is `none`. */
export function useProgress(enabled: boolean, key: string): ProgressLoad {
  const [loaded, setLoaded] = React.useState<Loaded<ProgressLoad> | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    loadProgress(progressApi.progress, controller.signal).then(
      (state) => { if (!controller.signal.aborted) setLoaded({ key, attempt: 0, state }); },
      () => { /* cancelled */ },
    );
    return () => controller.abort();
  }, [enabled, key]);
  if (!enabled) return { status: "none" };
  return loaded?.key === key ? loaded.state : PROGRESS_LOADING;
}

/** Published path and progress (Home, /progress) with a retry. */
export function useProgressBundle(enabled: boolean, key: string): { state: BundleLoad; retry: () => void } {
  const [attempt, setAttempt] = React.useState(0);
  const [loaded, setLoaded] = React.useState<Loaded<BundleLoad> | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    loadBundle({ list: learningPathApi.list, path: learningPathApi.path, progress: progressApi.progress }, controller.signal).then(
      (state) => { if (!controller.signal.aborted) setLoaded({ key, attempt, state }); },
      () => { /* cancelled */ },
    );
    return () => controller.abort();
  }, [enabled, key, attempt]);
  const retry = React.useCallback(() => setAttempt((n) => n + 1), []);
  if (!enabled) return { state: { status: "none" }, retry };
  return { state: loaded?.key === key && loaded.attempt === attempt ? loaded.state : BUNDLE_LOADING, retry };
}
