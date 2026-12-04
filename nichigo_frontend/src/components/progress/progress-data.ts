import type { PathDto } from "../../api/learning-path";
import { ProgressError, toProgressError, type ProgressSnapshot } from "../../api/progress";
import { loadPath, type PathLoadDeps, type Station } from "../learning-path/learning-path-data";

/** Framework-free loading of learner progress (JPN-040 FE). */

export const PROGRESS_ERROR_MESSAGE = "Không thể tải tiến độ học tập. Vui lòng kiểm tra kết nối và thử lại.";

/** `none`: no User and no Guest (401), so there is honestly nothing to show; it is not an error. */
export type ProgressLoad =
  | { status: "loading" }
  | { status: "none" }
  | { status: "error"; message: string }
  | { status: "ready"; progress: ProgressSnapshot };

export const PROGRESS_LOADING: ProgressLoad = { status: "loading" };

export async function loadProgress(read: (signal?: AbortSignal) => Promise<ProgressSnapshot>, signal?: AbortSignal): Promise<ProgressLoad> {
  try {
    return { status: "ready", progress: await read(signal) };
  } catch (raw) {
    const error = raw instanceof ProgressError ? raw : toProgressError(raw);
    if (error.kind === "cancelled") throw error;
    if (error.kind === "unauthorized") return { status: "none" };
    return { status: "error", message: PROGRESS_ERROR_MESSAGE };
  }
}

/** Published path and progress read together (Home and /progress). */
export type BundleLoad =
  | { status: "loading" }
  | { status: "none" }
  | { status: "error"; message: string }
  | { status: "ready"; path: PathDto | null; stations: Station[]; progress: ProgressSnapshot };

export const BUNDLE_LOADING: BundleLoad = { status: "loading" };

export interface BundleDeps extends PathLoadDeps {
  progress: (signal?: AbortSignal) => Promise<ProgressSnapshot>;
}

/** No actor: `none`. A failing path or progress read: `error` (never zeros). An empty published path: `ready` with no stations. */
export async function loadBundle(deps: BundleDeps, signal?: AbortSignal): Promise<BundleLoad> {
  const [progress, path] = await Promise.all([loadProgress(deps.progress, signal), loadPath(deps, signal)]);
  if (progress.status === "none") return { status: "none" };
  if (progress.status === "error") return { status: "error", message: progress.message };
  if (progress.status !== "ready") return { status: "error", message: PROGRESS_ERROR_MESSAGE };
  if (path.status === "error") return { status: "error", message: path.message };
  if (path.status !== "success") return { status: "ready", path: null, stations: [], progress: progress.progress };
  return { status: "ready", path: path.path, stations: path.stations, progress: progress.progress };
}
