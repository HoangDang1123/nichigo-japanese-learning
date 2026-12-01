"use client";

import { useAppSelector } from "@/store/hooks";
import { HomeStudyDesk } from "./home-study-desk";
import { HomeSkeleton } from "./home-skeleton";
import { homeDataEnabled, isHomeLoading, resolveHomeData } from "./home-loading";
import { useProgressBundle } from "../progress/use-progress";

/** Reads GET /progress and the published path once the auth check resolved; a visitor without any actor simply has no data. */
export function HomeState() {
  const { status, user } = useAppSelector((state) => state.auth);
  const { state, retry } = useProgressBundle(homeDataEnabled(status), `${status}|${user?.id ?? ""}`);

  if (isHomeLoading(status)) return <HomeSkeleton />;
  const { dataStatus, progress } = resolveHomeData(state);
  return <HomeStudyDesk status={status} authenticated={status === "authenticated" && Boolean(user)} progress={progress}
    dataStatus={dataStatus} onRetry={retry} />;
}
