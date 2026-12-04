"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { LessonDto } from "@/api/learning-path";
import { learningPathApi } from "@/api/learning-path";
import { useGuest } from "@/lib/guest/use-guest";
import { EmptyState } from "../states/empty-state";
import { ErrorState } from "../states/error-state";
import { START_LABEL, loadAccess, readerHref, type LessonAccessView } from "./learning-path-data";
import { AssessmentEntry } from "../assessment/assessment-entry";
import { LessonCompletionSection, useLessonCompletion } from "../progress/lesson-completion";
import { entryCompletedAt } from "../progress/progress-model";
import { LessonItem } from "./lesson-item";
import { LOCKED_MESSAGE, READER_LOADING, loadReader, type LessonNav, type ReaderState } from "./lesson-reader-data";
import { LessonReaderSkeleton } from "./lesson-reader-skeleton";
import { useStartLesson, type StartLessonControls } from "./use-start-lesson";
import styles from "./lesson-reader.module.css";

const noop = () => { /* the reader shows no quota number; messages come from the start flow */ };
const chapterHref = (nav: LessonNav) => `/learn?chapter=${encodeURIComponent(nav.station.id)}`;

function BackLink({ nav }: { nav: LessonNav }) {
  return <Link href={chapterHref(nav)} className={styles.backLink}><ArrowLeft size={16} aria-hidden="true" />Quay lại chặng: {nav.station.title}</Link>;
}

function StartStatus({ message }: { message: string | null }) {
  return <p className={`${styles.status} ${message ? "" : styles.statusEmpty}`} role="status" aria-live="polite">{message ?? ""}</p>;
}

/** Container: path + pinned Lesson, then the access of the next lesson (only when an actor exists). */
export function LessonReader({ pathSlug, placementId }: { pathSlug: string; placementId: string }) {
  const guest = useGuest();
  const [attempt, setAttempt] = React.useState(0);
  const key = `${pathSlug}|${placementId}|${attempt}`;
  const [loaded, setLoaded] = React.useState<{ key: string; state: ReaderState } | null>(null);
  const [nextAccess, setNextAccess] = React.useState<{ key: string; status: LessonAccessView } | null>(null);
  const start = useStartLesson(pathSlug, noop);

  React.useEffect(() => {
    const controller = new AbortController();
    loadReader({ path: learningPathApi.path, lesson: learningPathApi.lesson }, pathSlug, placementId, controller.signal).then(
      (state) => { if (!controller.signal.aborted) setLoaded({ key, state }); },
      () => { /* cancelled */ },
    );
    return () => controller.abort();
  }, [key, pathSlug, placementId]);

  const state: ReaderState = loaded?.key === key ? loaded.state : READER_LOADING;
  const nextId = state.status === "success" ? state.nav.next?.placementId ?? null : null;
  const actor = guest.isUser || guest.identity === "present";
  const nextKey = nextId ? `${key}|${nextId}|${actor ? "actor" : "none"}` : null;

  React.useEffect(() => {
    if (!nextId || !nextKey || !actor) return;
    const controller = new AbortController();
    loadAccess({ access: learningPathApi.access }, pathSlug, [{ placementId: nextId }], controller.signal).then(
      (result) => { if (!controller.signal.aborted) setNextAccess({ key: nextKey, status: result.access[nextId] ?? "locked" }); },
      () => { /* cancelled */ },
    );
    return () => controller.abort();
  }, [nextId, nextKey, actor, pathSlug]);

  const retry = () => setAttempt((n) => n + 1);
  if (state.status === "loading") return <div className={styles.page}><LessonReaderSkeleton /></div>;
  if (state.status === "error") return <div className={styles.page}><ErrorState title="Không thể tải bài học" description={state.message} onRetry={retry} /></div>;
  if (state.status === "not-found") {
    return <div className={styles.page}><EmptyState title="Không tìm thấy bài học" description="Bài học này không tồn tại hoặc hiện chưa được xuất bản." action={<Link href="/learn" className={styles.navLink}>Về lộ trình học</Link>} /></div>;
  }
  if (state.status === "locked") {
    return (
      <div className={styles.page}>
        <BackLink nav={state.nav} />
        <section className={styles.notice} aria-labelledby="locked-heading">
          <h2 id="locked-heading">{state.nav.lesson.title}</h2>
          <p>{LOCKED_MESSAGE}</p>
          <button type="button" className={`${styles.navButton}`} disabled={start.pendingId !== null} onClick={() => start.start(placementId, retry)}>{start.pendingId ? "Đang mở…" : START_LABEL}</button>
          <StartStatus message={start.message} />
        </section>
      </div>
    );
  }
  const next = nextAccess?.key === nextKey ? nextAccess.status : "locked";
  return <LessonArticle lesson={state.lesson} nav={state.nav} pathSlug={pathSlug} nextUnlocked={next === "unlocked"} nextLoading={actor && nextKey !== null && nextAccess?.key !== nextKey} start={start} />;
}

export function LessonArticle({ lesson, nav, pathSlug, nextUnlocked, nextLoading = false, start }: {
  lesson: LessonDto; nav: LessonNav; pathSlug: string; nextUnlocked: boolean; nextLoading?: boolean; start: StartLessonControls;
}) {
  const sections = [...lesson.sections].sort((a, b) => a.position - b.position);
  const objectives = [...lesson.objectives].sort((a, b) => a.position - b.position);
  const completion = useLessonCompletion(lesson.slug);
  return (
    <div className={styles.page}>
      <BackLink nav={nav} />
      <header className={styles.head}>
        <p className={styles.counter}>Bài {nav.index}/{nav.total}</p>
        <h1>{lesson.title}</h1>
        {lesson.summary && <p className={styles.summary}>{lesson.summary}</p>}
        {objectives.length > 0 && <div className={styles.objectives}>
          <h2>Mục tiêu bài học</h2>
          <ul>{objectives.map((o) => <li key={`${o.position}-${o.text}`}>{o.text}</li>)}</ul>
        </div>}
      </header>
      {sections.map((section) => <section className={styles.section} key={section.id} aria-label={section.title || "Nội dung bài học"}>
        {section.title && <h2>{section.title}</h2>}
        <ul className={styles.items}>
          {[...section.items].sort((a, b) => a.position - b.position).map((item) => <li key={item.id}><LessonItem content={item.content} /></li>)}
        </ul>
      </section>)}
      {sections.length === 0 && <p className={styles.summary}>Bài học này chưa có nội dung được xuất bản.</p>}
      <AssessmentEntry lessonSlug={lesson.slug} pathSlug={pathSlug} placementId={nav.lesson.placementId}
        completedAt={entryCompletedAt(completion.completion)} refreshKey={completion.entryRefresh} />
      <LessonCompletionSection state={completion} />
      <nav className={styles.footer} aria-label="Điều hướng bài học">
        {nav.prev && <Link className={styles.navLink} href={readerHref(pathSlug, nav.prev.placementId)}><ArrowLeft size={16} aria-hidden="true" />Bài trước: {nav.prev.title}</Link>}
        {nav.next && (nextUnlocked
          ? <Link className={`${styles.navLink} ${styles.navNext}`} href={readerHref(pathSlug, nav.next.placementId)}>Học tiếp: {nav.next.title}<ArrowRight size={16} aria-hidden="true" /></Link>
          : <button type="button" className={`${styles.navButton} ${styles.navNext}`} disabled={start.pendingId !== null || nextLoading} onClick={() => start.start(nav.next!.placementId)}>{start.pendingId === nav.next.placementId ? "Đang mở…" : `${START_LABEL}: ${nav.next.title}`}</button>)}
      </nav>
      <StartStatus message={start.message} />
    </div>
  );
}
