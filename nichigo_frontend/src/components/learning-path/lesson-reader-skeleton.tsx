import { Skeleton, SkeletonRegion } from "../ui/skeleton";
import styles from "./lesson-reader.module.css";

/** Initial-load skeleton of the Lesson reader: header with objectives, then a few content cards. */
export function LessonReaderSkeleton() {
  return <SkeletonRegion label="Đang tải bài học…" className={styles.skeletonPage}>
    <Skeleton variant="line" width="9rem" height="1rem" />
    <div className={styles.skeletonHead} aria-hidden="true">
      <Skeleton variant="line" width="5rem" height="1rem" />
      <Skeleton variant="line" width="min(80%, 26rem)" height="2.25rem" />
      <Skeleton variant="line" width="min(65%, 22rem)" />
      <Skeleton variant="block" height="4rem" />
    </div>
    {Array.from({ length: 3 }, (_, index) => <div className={styles.skeletonCard} key={index} aria-hidden="true">
      <Skeleton variant="line" width="40%" height="1.75rem" />
      <Skeleton variant="line" width="55%" />
      <Skeleton variant="line" width="70%" />
    </div>)}
  </SkeletonRegion>;
}
