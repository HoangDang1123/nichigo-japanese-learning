import type { ProgressSnapshot } from "../../api/progress";
import type { Station } from "../learning-path/learning-path-data";
import {
  flatLessons, groupCompleted, inProgressEntries, recentEntries,
  type AssessmentEntryView, type CompletedGroup, type RecentEntry,
} from "./progress-model";

/** View model of /progress: completed Lessons by Chapter in path order, recently opened, in-progress Assessments. */
export interface ProgressView {
  groups: CompletedGroup[];
  recent: RecentEntry[];
  inProgress: AssessmentEntryView[];
  completedTotal: number;
  lessonTotal: number;
  /** Nothing to list: the empty state is shown instead. */
  isEmpty: boolean;
}

export function buildProgressView(stations: readonly Station[], progress: ProgressSnapshot, pathSlug: string): ProgressView {
  const groups = groupCompleted(stations, progress);
  const recent = recentEntries(stations, progress);
  const inProgress = inProgressEntries(stations, progress, pathSlug);
  return {
    groups, recent, inProgress,
    completedTotal: groups.reduce((sum, g) => sum + g.entries.length, 0),
    lessonTotal: flatLessons(stations).length,
    isEmpty: groups.length === 0 && recent.length === 0 && inProgress.length === 0,
  };
}
