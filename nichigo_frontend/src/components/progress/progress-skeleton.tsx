import { Skeleton, SkeletonRegion } from "../ui/skeleton";
import styles from "./progress.module.css";

/** Initial-load skeleton of /progress: page heading, then the completed-by-Chapter panel and two short panels. */
export function ProgressSkeleton() {
  return <SkeletonRegion label="Đang tải tiến độ học tập…" className={styles.skeletonPage}>
    <div aria-hidden="true" className={styles.skeletonPanel}>
      <Skeleton variant="line" width="min(60%, 16rem)" height="2rem" />
      <Skeleton variant="line" width="min(75%, 22rem)" />
    </div>
    <div aria-hidden="true" className={styles.skeletonPanel}>
      <Skeleton variant="line" width="40%" height="1.5rem" />
      {Array.from({ length: 3 }, (_, index) => <Skeleton key={index} variant="line" width={`${90 - index * 12}%`} height="1.25rem" />)}
    </div>
    {Array.from({ length: 2 }, (_, index) => <div aria-hidden="true" className={styles.skeletonPanel} key={index}>
      <Skeleton variant="line" width="35%" height="1.5rem" />
      <Skeleton variant="line" width="80%" />
    </div>)}
  </SkeletonRegion>;
}
