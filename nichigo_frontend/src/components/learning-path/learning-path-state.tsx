"use client";

import * as React from "react";
import { guestApi, isGuestIdentityLost, type GuestQuotaDto } from "@/api/guest";
import { learningPathApi } from "@/api/learning-path";
import { guestSession } from "@/lib/guest/guest-client";
import { useGuest } from "@/lib/guest/use-guest";
import { EmptyState } from "../states/empty-state";
import { ErrorState } from "../states/error-state";
import { LearningPathJourney } from "./learning-path-journey";
import { LearningPathSkeleton } from "./learning-path-skeleton";
import { PATH_LOADING, loadAccess, loadPath, type AccessMap, type PathLoadState } from "./learning-path-data";
import { useStartLesson } from "./use-start-lesson";
import { completedSlugs } from "../progress/progress-model";
import { useProgress } from "../progress/use-progress";

interface AccessResult { key: string; access: AccessMap; failed: boolean }
const NO_ACCESS: AccessMap = {};

/**
 * Container of /learn: reads the real catalog, then the access of the selected chapter's lessons once an actor exists.
 * Viewing never creates a Guest: with no Guest and no session every lesson is offered as "Bắt đầu học" and no access or quota
 * request is made.
 */
export function LearningPathState({ initialChapterId }: { initialChapterId?: string }) {
  const guest = useGuest();
  const [attempt, setAttempt] = React.useState(0);
  const [loaded, setLoaded] = React.useState<{ attempt: number; state: PathLoadState } | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(initialChapterId ?? null);
  const [accessResult, setAccessResult] = React.useState<AccessResult | null>(null);
  const [quota, setQuota] = React.useState<GuestQuotaDto | null>(null);

  React.useEffect(() => {
    const controller = new AbortController();
    loadPath({ list: learningPathApi.list, path: learningPathApi.path }, controller.signal).then(
      (state) => { if (!controller.signal.aborted) setLoaded({ attempt, state }); },
      () => { /* cancelled */ },
    );
    return () => controller.abort();
  }, [attempt]);

  const state: PathLoadState = loaded?.attempt === attempt ? loaded.state : PATH_LOADING;
  const stations = state.status === "success" ? state.stations : [];
  const selected = stations.find((s) => s.id === selectedId) ?? stations[0] ?? null;
  const pathSlug = state.status === "success" ? state.path.slug : "";

  const actor = guest.isUser ? "user" : guest.identity === "present" ? "guest" : "none";
  const actorKnown = guest.settled || guest.authUnavailable;
  const accessKey = selected ? `${pathSlug}|${selected.id}|${actor}` : null;

  React.useEffect(() => {
    if (!selected || !accessKey || !actorKnown || actor === "none") return;
    const controller = new AbortController();
    const quotaRead: Promise<GuestQuotaDto | null> = actor === "guest"
      ? guestApi.quota(controller.signal).catch((error: unknown) => { if (isGuestIdentityLost(error)) guestSession.markLost(); return null; })
      : Promise.resolve(null);
    Promise.all([loadAccess({ access: learningPathApi.access }, pathSlug, selected.lessons, controller.signal), quotaRead]).then(
      ([result, quotaValue]) => {
        if (controller.signal.aborted) return;
        setAccessResult({ key: accessKey, access: result.access, failed: result.failed });
        if (quotaValue) setQuota(quotaValue);
      },
      () => { /* cancelled */ },
    );
    return () => controller.abort();
    // `selected` is derived from `accessKey`'s inputs; the key is the identity of this request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessKey, actor, actorKnown]);

  const start = useStartLesson(pathSlug, setQuota);
  // Progress is read only once an actor exists (viewing never creates a Guest). A failed or absent read shows nothing, never zeros.
  const progress = useProgress(actorKnown && actor !== "none", actor);
  const completed = React.useMemo(() => (progress.status === "ready" ? completedSlugs(progress.progress) : null), [progress]);

  if (state.status === "loading") return <LearningPathSkeleton />;
  if (state.status === "error") return <ErrorState title="Không thể tải lộ trình học" description={state.message} onRetry={() => setAttempt((n) => n + 1)} />;
  if (state.status === "empty") return <EmptyState title="Chưa có lộ trình học" description="Lộ trình đầu tiên sẽ xuất hiện khi được duyệt và xuất bản." />;

  const current = accessResult?.key === accessKey ? accessResult : null;
  const accessLoading = !actorKnown || (actor !== "none" && current === null);
  return (
    <LearningPathJourney
      path={state.path} stations={state.stations} selectedId={selected?.id ?? null} onSelect={setSelectedId}
      access={current?.access ?? NO_ACCESS} accessLoading={accessLoading} accessFailed={current?.failed ?? false}
      isUser={guest.isUser} quota={guest.isUser ? null : quota} pendingId={start.pendingId} statusMessage={start.message}
      onStart={(placementId) => start.start(placementId)} completed={completed}
    />
  );
}
