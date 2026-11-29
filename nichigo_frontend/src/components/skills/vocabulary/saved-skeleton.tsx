import { Skeleton, SkeletonRegion } from "../../ui/skeleton";
import styles from "./vocabulary.module.css";

/** Initial loader for Saved: approximates the header count and a column of word rows. */
export function SavedSkeleton() {
  return <SkeletonRegion label="Đang tải từ đã lưu…">
    <div className={styles.skeletonLines} aria-hidden="true">
      <Skeleton variant="line" width="8rem" />
      {Array.from({ length: 5 }, (_, i) => <div className={styles.skeletonRow} key={i}>
        <Skeleton variant="block" width="3rem" height="1.75rem" />
        <div className={styles.skeletonLines}>
          <Skeleton variant="line" width="70%" />
        </div>
        <Skeleton variant="block" width="4.5rem" height="2.5rem" />
      </div>)}
    </div>
  </SkeletonRegion>;
}
