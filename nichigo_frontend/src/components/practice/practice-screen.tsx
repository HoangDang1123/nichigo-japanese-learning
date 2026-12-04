"use client";

import * as React from "react";
import Link from "next/link";
import { learningPathApi } from "../../api/learning-path";
import { practiceApi } from "../../api/practice";
import { readerHref } from "../learning-path/learning-path-data";
import { assessmentHref } from "../assessment/assessment-model";
import { AssessmentSkeleton } from "../assessment/assessment-skeleton";
import { EmptyState } from "../states/empty-state";
import { ErrorState } from "../states/error-state";
import { PRACTICE_LOADING, loadPractice, type PracticeScreenState } from "./practice-data";
import { EMPTY_PRACTICE_MESSAGE } from "./practice-model";
import { PracticeRunner } from "./practice-runner";
import assessmentStyles from "../assessment/assessment.module.css";

export function PracticeScreen({ pathSlug, placementId }: { pathSlug: string; placementId: string }) {
  const [reload, setReload] = React.useState(0);
  const key = `${pathSlug}|${placementId}|${reload}`;
  const [loaded, setLoaded] = React.useState<{ key: string; state: PracticeScreenState } | null>(null);
  const [override, setOverride] = React.useState<{ key: string; state: PracticeScreenState } | null>(null);

  React.useEffect(() => {
    const controller = new AbortController();
    loadPractice({ path: learningPathApi.path, practice: practiceApi.get }, pathSlug, placementId, controller.signal).then(
      (state) => { if (!controller.signal.aborted) setLoaded({ key, state }); },
      () => { /* cancelled */ },
    );
    return () => controller.abort();
  }, [key, pathSlug, placementId]);

  const state: PracticeScreenState = override?.key === key ? override.state : loaded?.key === key ? loaded.state : PRACTICE_LOADING;
  // "Luyện tập lại": refetch the set (a new shuffle) and show the skeleton while it loads.
  const again = () => { setOverride(null); setLoaded(null); setReload((n) => n + 1); };

  if (state.status === "loading") return <div className={assessmentStyles.page}><AssessmentSkeleton /></div>;
  if (state.status === "error") return <div className={assessmentStyles.page}><ErrorState title="Không thể tải phần luyện tập" description={state.message} onRetry={again} /></div>;
  if (state.status === "not-found") {
    return <div className={assessmentStyles.page}><EmptyState title="Không tìm thấy bài học" description={state.message} action={<Link href="/learn" className={assessmentStyles.secondaryAction}>Về lộ trình học</Link>} /></div>;
  }
  const { nav } = state;
  const lessonHref = readerHref(pathSlug, nav.lesson.placementId);
  const back = <Link href={lessonHref} className={assessmentStyles.secondaryAction}>Về bài học</Link>;
  if (state.status === "empty") {
    return <div className={assessmentStyles.page}><EmptyState title={EMPTY_PRACTICE_MESSAGE} description="Bài học này chưa có câu hỏi để luyện tập." action={back} /></div>;
  }
  if (state.status === "locked") {
    return <div className={assessmentStyles.page}><EmptyState title="Bạn chưa mở bài học này" description="Hãy mở bài học trước khi luyện tập." action={back} /></div>;
  }
  if (state.status === "unavailable") {
    return <div className={assessmentStyles.page}><EmptyState title="Phần luyện tập tạm thời chưa dùng được" description="Nội dung đang được cập nhật. Hãy quay lại sau." action={back} /></div>;
  }
  return <PracticeRunner key={`${key}:${state.set.questions.map((q) => q.questionId).join(",")}`} set={state.set} lessonTitle={nav.lesson.title} lessonHref={lessonHref}
    assessmentHref={assessmentHref(pathSlug, placementId)} busy={false} onAgain={again}
    onLocked={() => setOverride({ key, state: { status: "locked", nav } })} onUnavailable={() => setOverride({ key, state: { status: "unavailable", nav } })} />;
}
