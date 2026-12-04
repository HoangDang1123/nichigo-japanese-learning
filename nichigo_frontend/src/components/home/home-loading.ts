import type { AuthStatus } from "../../store/slices/auth-slice";
import type { BundleLoad } from "../progress/progress-data";
import { buildHomeProgress, type HomeProgress } from "../progress/progress-model";

/** The auth check gates the whole Home skeleton; the progress read has its own inline skeletons. */
export function isHomeLoading(status: AuthStatus): boolean {
  return status === "checking";
}

/** Progress is requested for a signed-in User or a visitor who may hold a Guest cookie; not while checking or when auth is unavailable. */
export function homeDataEnabled(status: AuthStatus): boolean {
  return status === "authenticated" || status === "guest";
}

export type HomeDataView = { dataStatus: "loading" | "error" | "ready"; progress: HomeProgress | null };

/** `none` (no actor, 401) and an empty published path both render the existing empty states: never zeros or demo data. */
export function resolveHomeData(load: BundleLoad): HomeDataView {
  switch (load.status) {
    case "loading": return { dataStatus: "loading", progress: null };
    case "error": return { dataStatus: "error", progress: null };
    case "none": return { dataStatus: "ready", progress: null };
    case "ready":
      return { dataStatus: "ready", progress: load.path ? buildHomeProgress(load.path.slug, load.stations, load.progress) : null };
  }
}
