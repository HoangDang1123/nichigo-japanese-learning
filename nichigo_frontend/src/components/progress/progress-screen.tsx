"use client";

import Link from "next/link";
import { useAppSelector } from "@/store/hooks";
import { EmptyState } from "../states/empty-state";
import { ErrorState } from "../states/error-state";
import { readerHref } from "../learning-path/learning-path-data";
import { CompletedMark } from "./progress-parts";
import { ProgressSkeleton } from "./progress-skeleton";
import { assessmentProgressText, formatDate, stationLabel, type AssessmentEntryView, type CompletedGroup, type RecentEntry } from "./progress-model";
import { buildProgressView, type ProgressView } from "./progress-view";
import { useProgressBundle } from "./use-progress";
import styles from "./progress.module.css";

const scoreText = (score: number) => `Điểm cao nhất: ${Math.round(score)}%`;

export function ProgressContent({ view, pathSlug }: { view: ProgressView; pathSlug: string }) {
  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <h1>Tiến độ học tập</h1>
        <p>Đã hoàn thành {view.completedTotal}/{view.lessonTotal} bài đang được xuất bản.</p>
      </header>
      {view.inProgress.length > 0 && <InProgressPanel items={view.inProgress} />}
      {view.groups.length > 0 && <CompletedPanel groups={view.groups} pathSlug={pathSlug} />}
      {view.recent.length > 0 && <RecentPanel items={view.recent} pathSlug={pathSlug} />}
    </div>
  );
}

function InProgressPanel({ items }: { items: AssessmentEntryView[] }) {
  return <section className={styles.panel} aria-labelledby="progress-assessments">
    <h2 id="progress-assessments">Bài kiểm tra đang làm dở</h2>
    <ul className={styles.list}>
      {items.map((item) => <li key={item.key} className={styles.row}>
        <span className={styles.rowMain}>
          <Link className={styles.link} href={item.href}>{item.item.lesson.title}</Link>
          <span className={styles.sub}>{stationLabel(item.item.station.number)} · {item.item.station.title}</span>
        </span>
        <span className={styles.meta}>{assessmentProgressText(item.answered, item.total)}</span>
      </li>)}
    </ul>
  </section>;
}

function CompletedPanel({ groups, pathSlug }: { groups: CompletedGroup[]; pathSlug: string }) {
  return <section className={styles.panel} aria-labelledby="progress-completed">
    <h2 id="progress-completed">Bài đã hoàn thành</h2>
    {groups.map((group) => <div className={styles.group} key={group.station.id}>
      <h3>
        <span>{stationLabel(group.station.number)} · {group.station.title}</span>
        <span className={styles.groupCount}>{group.count.done}/{group.count.total} bài</span>
      </h3>
      <ul className={styles.list}>
        {group.entries.map((entry) => {
          const date = formatDate(entry.completedAt);
          return <li key={entry.lesson.slug} className={styles.row}>
            <Link className={styles.link} href={readerHref(pathSlug, entry.lesson.placementId)}>{entry.lesson.title}</Link>
            <span className={styles.meta}>
              {date && <span>{date}</span>}
              {entry.bestScorePercent !== null && <span>{date ? " · " : ""}{scoreText(entry.bestScorePercent)}</span>}
            </span>
          </li>;
        })}
      </ul>
    </div>)}
  </section>;
}

function RecentPanel({ items, pathSlug }: { items: RecentEntry[]; pathSlug: string }) {
  return <section className={styles.panel} aria-labelledby="progress-recent">
    <h2 id="progress-recent">Mở gần đây</h2>
    <ul className={styles.list}>
      {items.map((entry) => {
        const date = formatDate(entry.lastOpenedAt);
        return <li key={entry.item.lesson.slug} className={styles.row}>
          <span className={styles.rowMain}>
            <Link className={styles.link} href={readerHref(pathSlug, entry.item.lesson.placementId)}>{entry.item.lesson.title}</Link>
            <span className={styles.sub}>{stationLabel(entry.item.station.number)} · {entry.item.station.title}</span>
            {entry.completed && <CompletedMark />}
          </span>
          {date && <span className={styles.meta}>{date}</span>}
        </li>;
      })}
    </ul>
  </section>;
}

export function ProgressEmpty() {
  return <EmptyState title="Chưa có tiến độ học tập" description="Khi bạn mở và hoàn thành bài học, tiến độ sẽ hiện ở đây."
    action={<Link href="/learn" className={styles.link}>Xem lộ trình học</Link>} />;
}

/** Container of /progress: skeleton while reading, empty (no actor or nothing yet), error with retry, or the real lists. */
export function ProgressScreen() {
  const { status, user } = useAppSelector((state) => state.auth);
  const enabled = status === "authenticated" || status === "guest";
  const { state, retry } = useProgressBundle(enabled, `${status}|${user?.id ?? ""}`);
  if (status === "checking" || (enabled && state.status === "loading")) return <ProgressSkeleton />;
  if (state.status === "error") return <ErrorState title="Không thể tải tiến độ học tập" description={state.message} onRetry={retry} />;
  if (state.status !== "ready" || !state.path) return <ProgressEmpty />;
  const view = buildProgressView(state.stations, state.progress, state.path.slug);
  if (view.isEmpty) return <ProgressEmpty />;
  return <ProgressContent view={view} pathSlug={state.path.slug} />;
}
