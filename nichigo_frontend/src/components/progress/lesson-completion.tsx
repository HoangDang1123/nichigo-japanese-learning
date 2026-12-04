"use client";

import * as React from "react";
import { CheckCircle2 } from "lucide-react";
import { progressApi, toProgressError, type LessonCompletion } from "../../api/progress";
import {
  COMPLETED_LABEL, COMPLETE_LABEL, NEEDS_ASSESSMENT_MESSAGE, completionControl, formatDate, runComplete, type CompletionControl,
} from "./progress-model";
import styles from "./progress.module.css";

export type CompletionLoad =
  | { status: "loading" }
  | { status: "ready"; completion: LessonCompletion }
  | { status: "hidden" }
  | { status: "error" };

export interface LessonCompletionState {
  load: CompletionLoad;
  completion: LessonCompletion | null;
  pending: boolean;
  message: string | null;
  /** Bumps when the server says the Lesson needs an Assessment, so the Assessment card is read again. */
  entryRefresh: number;
  complete: () => void;
  retry: () => void;
}

/** Reads GET completion for a Lesson of the reader and runs the explicit "Hoàn thành bài" action. */
export function useLessonCompletion(lessonSlug: string): LessonCompletionState {
  const [attempt, setAttempt] = React.useState(0);
  const key = `${lessonSlug}|${attempt}`;
  const [loaded, setLoaded] = React.useState<{ key: string; load: CompletionLoad } | null>(null);
  const [pending, setPending] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [entryRefresh, setEntryRefresh] = React.useState(0);

  React.useEffect(() => {
    const controller = new AbortController();
    progressApi.completion(lessonSlug, controller.signal).then(
      (completion) => { if (!controller.signal.aborted) setLoaded({ key, load: { status: "ready", completion } }); },
      (raw: unknown) => {
        if (controller.signal.aborted) return;
        const kind = toProgressError(raw).kind;
        if (kind === "cancelled") return;
        setLoaded({ key, load: kind === "unauthorized" || kind === "lesson_not_unlocked" || kind === "content_not_found" ? { status: "hidden" } : { status: "error" } });
      },
    );
    return () => controller.abort();
  }, [key, lessonSlug]);

  const load: CompletionLoad = loaded?.key === key ? loaded.load : { status: "loading" };
  const completion = load.status === "ready" ? load.completion : null;

  const complete = () => {
    if (pending || !completion) return;
    setPending(true);
    setMessage(null);
    void runComplete(progressApi.complete, lessonSlug).then((outcome) => {
      setPending(false);
      if (outcome.status === "done") {
        setLoaded({ key, load: { status: "ready", completion: outcome.completion } });
      } else if (outcome.status === "requires-assessment") {
        // The Lesson has an Assessment after all: drop the button and let the Assessment card take over.
        setLoaded({ key, load: { status: "ready", completion: { ...completion, hasAssessment: true } } });
        setEntryRefresh((n) => n + 1);
        setMessage(NEEDS_ASSESSMENT_MESSAGE);
      } else {
        setMessage(outcome.message);
      }
    });
  };
  return { load, completion, pending, message, entryRefresh, complete, retry: () => setAttempt((n) => n + 1) };
}

/** Presentational block: button, completed state, quiet error note. Renders nothing while loading or without access. */
export function LessonCompletionBlock({ load, control, pending, message, onComplete, onRetry }: {
  load: CompletionLoad["status"]; control: CompletionControl; pending: boolean; message: string | null; onComplete: () => void; onRetry: () => void;
}) {
  const note = <p className={`${styles.completionStatus} ${message ? "" : styles.completionStatusEmpty}`} role="status" aria-live="polite">{message ?? ""}</p>;
  if (load === "error") {
    return <section className={styles.completion} aria-label="Hoàn thành bài">
      <p className={styles.completionText}>Không tải được trạng thái hoàn thành bài.</p>
      <button type="button" className={styles.completionSecondary} onClick={onRetry}>Thử lại</button>
    </section>;
  }
  if (control.kind === "none") return message ? <section className={styles.completion} aria-label="Hoàn thành bài">{note}</section> : null;
  if (control.kind === "done") {
    const date = formatDate(control.completedAt);
    return <section className={styles.completion} aria-label="Hoàn thành bài">
      <p className={styles.completionDone}><CheckCircle2 size={20} aria-hidden="true" />{COMPLETED_LABEL}{date && <span className={styles.completionDate}> · {date}</span>}</p>
      {note}
    </section>;
  }
  return <section className={styles.completion} aria-label="Hoàn thành bài">
    <button type="button" className={styles.completionButton} onClick={onComplete} disabled={pending} aria-busy={pending}>{pending ? "Đang lưu…" : COMPLETE_LABEL}</button>
    {note}
  </section>;
}

export function LessonCompletionSection({ state }: { state: LessonCompletionState }) {
  return <LessonCompletionBlock load={state.load.status} control={completionControl(state.completion)} pending={state.pending}
    message={state.message} onComplete={state.complete} onRetry={state.retry} />;
}
