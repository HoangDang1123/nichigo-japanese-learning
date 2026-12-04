import { Skeleton, SkeletonRegion } from "../ui/skeleton";
import styles from "./assessment.module.css";

/** Initial-load skeleton of the question screen: header, progress dots, prompt and four option cards. */
export function AssessmentSkeleton() {
  return <SkeletonRegion label="Đang tải bài kiểm tra…" className={styles.skeletonPage}>
    <div className={styles.skeletonHead} aria-hidden="true">
      <Skeleton variant="line" width="min(60%, 16rem)" height="1.5rem" />
      <Skeleton variant="line" width="5rem" />
      <Skeleton variant="line" width="min(70%, 14rem)" height="0.75rem" />
    </div>
    <div className={styles.skeletonCard} aria-hidden="true">
      <Skeleton variant="line" width="min(85%, 24rem)" height="1.75rem" />
      {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} variant="block" height="3.5rem" />)}
    </div>
  </SkeletonRegion>;
}
