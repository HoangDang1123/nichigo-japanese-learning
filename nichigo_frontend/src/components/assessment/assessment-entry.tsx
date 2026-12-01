"use client";

import * as React from "react";
import Link from "next/link";
import { assessmentApi, toAssessmentError, type AssessmentSummary } from "../../api/assessment";
import { PASS_PERCENT, assessmentHref, entryCardView, type EntryCardView } from "./assessment-model";
import styles from "./assessment.module.css";

/** Presentational entry card. Never mentions lesson completion (arrives with JPN-040). Renders nothing without an Assessment. */
export function AssessmentEntryCard({ view, href }: { view: EntryCardView; href: string }) {
  if (view.kind === "none") return null;
  const heading = view.kind === "passed" ? "Đã đạt" : view.kind === "failed" ? view.label : "Bài kiểm tra";
  return <section className={styles.entry} aria-labelledby="assessment-entry-heading">
    <h2 id="assessment-entry-heading" className={styles.entryTitle}>{heading}</h2>
    {view.kind === "passed" && <p className={styles.entryText}>Điểm cao nhất: {Math.round(view.best)}%</p>}
    {view.kind === "failed" && <p className={styles.entryText}>Cần {PASS_PERCENT}% để đạt. Bạn có thể làm lại không giới hạn.</p>}
    {view.kind === "resume" && view.passedBest !== null && <p className={styles.entryText}>Đã đạt trước đó · cao nhất {Math.round(view.passedBest)}%</p>}
    <Link href={href} className={styles.primaryAction}>{view.kind === "passed" || view.kind === "failed" ? view.action : view.label}</Link>
  </section>;
}

export type EntryLoad = { status: "loading" } | { status: "ready"; summary: AssessmentSummary } | { status: "hidden" } | { status: "error" };

/** Container: reads the summary route; loading, hidden (no assessment / no access) and error states render quietly. */
export function AssessmentEntry({ lessonSlug, pathSlug, placementId }: { lessonSlug: string; pathSlug: string; placementId: string }) {
  const [attempt, setAttempt] = React.useState(0);
  const key = `${lessonSlug}|${attempt}`;
  const [loaded, setLoaded] = React.useState<{ key: string; load: EntryLoad } | null>(null);
  React.useEffect(() => {
    const controller = new AbortController();
    assessmentApi.summary(lessonSlug, controller.signal).then(
      (summary) => { if (!controller.signal.aborted) setLoaded({ key, load: { status: "ready", summary } }); },
      (raw: unknown) => {
        if (controller.signal.aborted) return;
        const kind = toAssessmentError(raw).kind;
        if (kind === "cancelled") return;
        setLoaded({ key, load: kind === "unauthorized" || kind === "lesson_not_unlocked" || kind === "content_not_found" ? { status: "hidden" } : { status: "error" } });
      },
    );
    return () => controller.abort();
  }, [key, lessonSlug]);
  const load: EntryLoad = loaded?.key === key ? loaded.load : { status: "loading" };
  if (load.status === "loading" || load.status === "hidden") return null;
  if (load.status === "error") {
    return <section className={styles.entry} aria-label="Bài kiểm tra"><p className={styles.entryText}>Không tải được trạng thái bài kiểm tra.</p>
      <button type="button" className={styles.secondaryAction} onClick={() => setAttempt((n) => n + 1)}>Thử lại</button></section>;
  }
  return <AssessmentEntryCard view={entryCardView(load.summary)} href={assessmentHref(pathSlug, placementId)} />;
}
