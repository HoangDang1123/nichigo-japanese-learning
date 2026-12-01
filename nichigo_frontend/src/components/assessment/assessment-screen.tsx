"use client";

import * as React from "react";
import Link from "next/link";
import { assessmentApi, toAssessmentError, type AttemptResult, type AttemptView, type PublicQuestion } from "../../api/assessment";
import { learningPathApi } from "../../api/learning-path";
import { readerHref } from "../learning-path/learning-path-data";
import { EmptyState } from "../states/empty-state";
import { ErrorState } from "../states/error-state";
import { assessmentHref } from "./assessment-model";
import { AssessmentSkeleton } from "./assessment-skeleton";
import { SCREEN_LOADING, loadScreen, stateForError, type ScreenState } from "./assessment-data";
import { AttemptRunner, browserDraftStore, EXPIRED_NOTICE } from "./attempt-runner";
import { ResultView } from "./result-view";
import type { LessonNav } from "../learning-path/lesson-reader-data";
import styles from "./assessment.module.css";

const setQuery = (base: string, attemptId: string | null) => {
  try { window.history.replaceState(null, "", attemptId ? `${base}?attempt=${encodeURIComponent(attemptId)}` : base); } catch { /* history unavailable */ }
};

export function AssessmentScreen({ pathSlug, placementId, attemptId }: { pathSlug: string; placementId: string; attemptId: string | null }) {
  const [reload, setReload] = React.useState(0);
  const key = `${pathSlug}|${placementId}|${attemptId ?? ""}|${reload}`;
  const [loaded, setLoaded] = React.useState<{ key: string; state: ScreenState } | null>(null);
  const [override, setOverride] = React.useState<{ key: string; state: ScreenState } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const store = React.useMemo(() => browserDraftStore(), []);
  const base = assessmentHref(pathSlug, placementId);

  React.useEffect(() => {
    const controller = new AbortController();
    loadScreen({ path: learningPathApi.path, start: assessmentApi.start, get: assessmentApi.get, questionsFor: store.loadQuestions }, pathSlug, placementId, attemptId, controller.signal).then(
      (state) => {
        if (controller.signal.aborted) return;
        if (state.status === "attempt" && attemptId === null) setQuery(base, null);
        setLoaded({ key, state });
      },
      () => { /* cancelled */ },
    );
    return () => controller.abort();
  }, [key, pathSlug, placementId, attemptId, store, base]);

  const state: ScreenState = override?.key === key ? override.state : loaded?.key === key ? loaded.state : SCREEN_LOADING;
  const set = (next: ScreenState) => setOverride({ key, state: next });
  const retry = () => { setOverride(null); setLoaded(null); setReload((n) => n + 1); };
  const lessonHref = (nav: LessonNav) => readerHref(pathSlug, nav.lesson.placementId);

  const startNew = async (nav: LessonNav) => {
    setBusy(true);
    try {
      const attempt = await assessmentApi.start(nav.lesson.slug);
      setQuery(base, null);
      set({ status: "attempt", nav, attempt, resumePrompt: false });
    } catch (raw) {
      try { set(stateForError(toAssessmentError(raw), nav)); } catch { /* cancelled */ }
    } finally { setBusy(false); }
  };

  if (state.status === "loading") return <div className={styles.page}><AssessmentSkeleton /></div>;
  if (state.status === "error") return <div className={styles.page}><ErrorState title="Không thể tải bài kiểm tra" description={state.message} onRetry={retry} /></div>;
  if (state.status === "not-found") {
    return <div className={styles.page}><EmptyState title="Không có bài kiểm tra" description={state.message} action={<Link href="/learn" className={styles.secondaryAction}>Về lộ trình học</Link>} /></div>;
  }
  const { nav } = state;
  const back = <Link href={lessonHref(nav)} className={styles.secondaryAction}>Về bài học</Link>;
  if (state.status === "locked") {
    return <div className={styles.page}><EmptyState title="Bạn chưa mở bài học này" description="Hãy mở bài học trước khi làm bài kiểm tra." action={back} /></div>;
  }
  if (state.status === "unavailable") {
    return <div className={styles.page}><EmptyState title="Bài kiểm tra tạm thời chưa dùng được" description="Nội dung bài kiểm tra đang được cập nhật. Tiến độ của bạn được giữ nguyên, hãy quay lại sau." action={back} /></div>;
  }
  if (state.status === "expired") {
    return <div className={styles.page}><EmptyState title={EXPIRED_NOTICE} description="Bài làm dang dở đã quá thời hạn lưu. Bạn có thể bắt đầu một bài mới."
      action={<div className={styles.actions}><button type="button" className={styles.primaryAction} disabled={busy} onClick={() => void startNew(nav)}>{busy ? "Đang tạo bài mới…" : "Bắt đầu bài mới"}</button>{back}</div>} /></div>;
  }
  if (state.status === "result") {
    return <ResultView result={state.result} questions={state.questions} lessonTitle={nav.lesson.title} lessonHref={lessonHref(nav)}
      nextHref={nav.next ? readerHref(pathSlug, nav.next.placementId) : null} nextTitle={nav.next?.title ?? null} busy={busy} onRetry={() => void startNew(nav)} />;
  }
  const onResult = (result: AttemptResult, questions: PublicQuestion[]) => { setQuery(base, result.attemptId); set({ status: "result", nav, result, questions }); };
  const onRestarted = (attempt: AttemptView) => set({ status: "attempt", nav, attempt, resumePrompt: false });
  return <AttemptRunner key={state.attempt.attemptId} attempt={state.attempt} lessonTitle={nav.lesson.title} lessonHref={lessonHref(nav)} resumePrompt={state.resumePrompt}
    onResult={onResult} onExpired={() => set({ status: "expired", nav })} onUnavailable={() => set({ status: "unavailable", nav })} onRestarted={onRestarted} />;
}
