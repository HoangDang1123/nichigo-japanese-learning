import { CheckCircle2 } from "lucide-react";
import styles from "./progress.module.css";

/** Small "Đã hoàn thành" mark of a Lesson row (visible text, decorative icon). */
export function CompletedMark() {
  return <span className={styles.mark}><CheckCircle2 size={14} aria-hidden="true" />Đã hoàn thành</span>;
}
