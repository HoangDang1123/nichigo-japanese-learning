"use client";

import Link from "next/link";
import { BookOpen, CalendarDays, Flame, TrainFront } from "lucide-react";
import { CompletedMark } from "../progress/progress-parts";
import { chapterCount, chapterCountText, type ChapterCount } from "../progress/progress-model";
import type { GuestQuotaDto } from "@/api/guest";
import type { PathDto } from "@/api/learning-path";
import { Skeleton } from "../ui/skeleton";
import {
  CONTINUE_LABEL, MORE_CHAPTERS_NOTE, START_LABEL, quotaExceededMessage, quotaLine, readerHref, showQuotaExceeded,
  type AccessMap, type Station,
} from "./learning-path-data";
import styles from "./learning-path-journey.module.css";

/** Every station node sits at the centre of an equal grid column and on this curve. */
function railwayPath(stationCount: number): string {
  let path = "M0 74 C20 74 20 38 50 38";
  for (let index = 0; index < stationCount - 1; index += 1) {
    const midpoint = (index + 1) * 100;
    path += ` C${midpoint - 20} 38 ${midpoint - 20} 74 ${midpoint} 74`;
    path += ` C${midpoint + 20} 74 ${midpoint + 20} 38 ${midpoint + 50} 38`;
  }
  const end = stationCount * 100;
  return `${path} C${end - 20} 38 ${end - 20} 74 ${end} 74`;
}

const stationLabel = (station: Station) => `Chặng ${String(station.number).padStart(2, "0")}`;

function RailwayStation({ station, selected, onSelect, count }: { station: Station; selected: boolean; onSelect: () => void; count: ChapterCount | null }) {
  return (
    <li className={styles.station}>
      <button type="button" className={styles.stationButton} onClick={onSelect} aria-pressed={selected} aria-label={`${stationLabel(station)}: ${station.title}${count ? `. ${chapterCountText(count)}` : ""}`}>
        <span className={styles.stationNode}>{selected ? <TrainFront size={23} strokeWidth={2} aria-hidden="true" /> : <BookOpen size={23} strokeWidth={2} aria-hidden="true" />}</span>
        <span className={styles.stationNumber}>{stationLabel(station)}</span>
        <span className={styles.stationName}>{station.title}</span>
        {count && <span className={styles.stationProgress} aria-hidden="true">{chapterCountText(count)}</span>}
      </button>
    </li>
  );
}

export interface LearningPathJourneyProps {
  path: PathDto;
  stations: readonly Station[];
  selectedId: string | null;
  onSelect: (stationId: string) => void;
  /** Access per placement; a missing key is treated as locked. */
  access: AccessMap;
  /** Access of the selected chapter is being read: the action area shows a skeleton, not a guess. */
  accessLoading: boolean;
  /** Some access reads failed: the safe "Bắt đầu học" is offered and a short note says so. */
  accessFailed: boolean;
  isUser: boolean;
  quota: GuestQuotaDto | null;
  pendingId: string | null;
  /** Polite live-region text (unlocking, quota exceeded, error). */
  statusMessage: string | null;
  onStart: (placementId: string) => void;
  /** Slugs of completed Lessons from GET /progress; null when progress is absent or failed (nothing is shown, never zeros). */
  completed?: ReadonlySet<string> | null;
}

export function LearningPathJourney({
  path, stations, selectedId, onSelect, access, accessLoading, accessFailed, isUser, quota, pendingId, statusMessage, onStart, completed = null,
}: LearningPathJourneyProps) {
  const selected = stations.find((station) => station.id === selectedId) ?? stations[0];
  const stageName = selected?.stageTitle ?? path.stages[0]?.title;
  const lessons = selected?.lessons ?? [];
  const anyLocked = lessons.some((lesson) => access[lesson.placementId] !== "unlocked");
  const line = quotaLine(quota, isUser);
  const exceeded = showQuotaExceeded(quota, anyLocked, isUser);

  return (
    <div className={styles.page}>
      <section className={styles.hero} aria-labelledby="learning-path-heading">
        <div className={styles.heroTop}>
          <div>
            <p className={styles.eyebrow} lang="ja">学びの道</p>
            <h1 id="learning-path-heading">Lộ trình học</h1>
            <p className={styles.pathIdentity}>{path.title}</p>
          </div>
          {stageName && <span className={styles.levelBadge}>{stageName}</span>}
        </div>
        <div className={styles.landscape} aria-hidden="true"><span className={styles.sun} /><span className={styles.mountainBack} /><span className={styles.mountainFront} /><span className={styles.landscapeText} lang="ja">一歩ずつ</span></div>
        <div className={styles.railViewport} role="region" aria-label="Các chặng trên lộ trình học" tabIndex={0}>
          <div className={styles.railCanvas} style={{ minWidth: `${Math.max(4, stations.length) * 10.5}rem` }}>
            {stations.length ? <>
              <svg className={styles.railLine} viewBox={`0 0 ${stations.length * 100} 96`} preserveAspectRatio="none" aria-hidden="true"><path d={railwayPath(stations.length)} /></svg>
              <ol className={styles.stations} style={{ gridTemplateColumns: `repeat(${stations.length}, minmax(0, 1fr))` }}>{stations.map((station) => <RailwayStation key={station.id} station={station} selected={selected?.id === station.id} onSelect={() => onSelect(station.id)} count={completed && station.lessons.length ? chapterCount(station, completed) : null} />)}</ol>
            </> : <p className={styles.noStations}>Chưa có chặng học nào được xuất bản.</p>}
          </div>
        </div>
        <p className={styles.railHint}>Chọn một chặng để xem các bài học. Trên màn hình hẹp, cuộn ngang để xem thêm.</p>
        {stations.length > 0 && <p className={styles.moreNote}>{MORE_CHAPTERS_NOTE}</p>}
      </section>
      <div className={styles.detailGrid}>
        <section className={styles.lessonPanel} aria-labelledby="selected-lesson-heading">
          <div className={styles.panelTopline}><span className={styles.sectionTag}><TrainFront size={16} aria-hidden="true" /> Chặng đã chọn</span><span className={styles.lessonNumber}>{selected ? stationLabel(selected) : "Chưa có chặng"}</span></div>
          <h2 id="selected-lesson-heading">{selected?.title ?? "Chưa có bài học"}</h2>
          <p className={styles.lessonDescription}>{selected ? selected.description ?? `${lessons.length} bài học trong chặng này.` : "Chưa có chặng nào được xuất bản."}</p>
          <div className={styles.sectionDivider} />
          <h3>Bài học trong chặng</h3>
          {line && <p className={styles.quotaLine}>{line}</p>}
          {/* One persistent live region: unlock progress, a spent allowance, or an error. */}
          <p className={`${styles.statusLine} ${statusMessage ? "" : styles.statusEmpty}`} role="status" aria-live="polite">{statusMessage ?? ""}</p>
          {exceeded && !statusMessage && <p className={styles.noticeLine}>{quotaExceededMessage(quota?.dailyLimit)}</p>}
          {accessFailed && <p className={styles.noticeLine}>Chưa kiểm tra được trạng thái một số bài. Bấm “{START_LABEL}” vẫn an toàn: bài đã mở sẽ không tốn thêm lượt.</p>}
          {lessons.length ? (
            <ol className={styles.lessonList}>
              {lessons.map((lesson, index) => {
                const unlocked = access[lesson.placementId] === "unlocked";
                const pending = pendingId === lesson.placementId;
                return (
                  <li key={lesson.placementId} className={styles.lessonRow}>
                    <span className={styles.lessonIndex} aria-hidden="true">{index + 1}</span>
                    <div className={styles.lessonText}>
                      <h4>{lesson.title}</h4>
                      {completed?.has(lesson.slug) && <CompletedMark />}
                      {lesson.summary && <p>{lesson.summary}</p>}
                    </div>
                    <div className={styles.lessonAction}>
                      {accessLoading ? <Skeleton variant="block" width="8.5rem" height="2.5rem" />
                        : unlocked ? <Link className={styles.actionLink} href={readerHref(path.slug, lesson.placementId)}>{CONTINUE_LABEL}</Link>
                        : <button type="button" className={styles.actionButton} onClick={() => onStart(lesson.placementId)} disabled={pendingId !== null} aria-busy={pending}>{pending ? "Đang mở…" : START_LABEL}</button>}
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : <div className={styles.lessonEmpty}><BookOpen size={22} aria-hidden="true" /><p>Chặng này chưa có bài học nào được xuất bản.</p></div>}
        </section>
        <aside className={styles.sidePanels} aria-label="Hoạt động học tập">
          <section className={styles.smallPanel} aria-labelledby="streak-heading"><div className={styles.sideTitle}><Flame size={24} aria-hidden="true" /><h2 id="streak-heading">Chuỗi học tập</h2></div><p className={styles.sideEmpty}>Chưa có dữ liệu chuỗi học tập.</p><span className={styles.panelDecoration} aria-hidden="true">✿</span></section>
          <section className={styles.smallPanel} aria-labelledby="review-heading"><div className={styles.sideTitle}><CalendarDays size={24} aria-hidden="true" /><h2 id="review-heading">Ôn tập hôm nay</h2></div><p className={styles.sideEmpty}>Chưa có nội dung ôn tập được xác nhận.</p></section>
        </aside>
      </div>
    </div>
  );
}
