import { Skeleton, SkeletonRegion } from "../../ui/skeleton";
import styles from "./vocabulary.module.css";

/** Initial loader for Explore: approximates the master-detail layout (result rows plus detail panel). */
export function ExploreSkeleton() {
  return <SkeletonRegion label="Đang tải từ vựng…">
    <div className={styles.masterDetail} aria-hidden="true">
      <div className={styles.resultList}>
        {Array.from({ length: 6 }, (_, i) => <div className={styles.skeletonRow} key={i}>
          <Skeleton variant="block" width="3rem" height="1.75rem" />
          <div className={styles.skeletonLines}>
            <Skeleton variant="line" width="85%" />
            <Skeleton variant="line" width="55%" />
          </div>
        </div>)}
      </div>
      <div className={styles.skeletonDetail}>
        <Skeleton variant="block" width="min(70%, 12rem)" height="3.25rem" />
        <Skeleton variant="line" width="45%" height="1.5rem" />
        <Skeleton variant="line" width="80%" />
        <Skeleton variant="line" width="65%" />
      </div>
    </div>
  </SkeletonRegion>;
}
