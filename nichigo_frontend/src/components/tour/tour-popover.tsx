import * as React from "react";
import { progressText, tourButtons, type TourSide } from "./tour-logic";
import styles from "./spotlight-tour.module.css";

export interface TourPopoverViewProps {
  title: string;
  body: string;
  index: number;
  total: number;
  /** Null until the step has been measured; the popover stays transparent and inert until then. */
  placement: { side: TourSide; left: number; top: number; arrowOffset: number } | null;
  panelRef?: React.Ref<HTMLDivElement>;
  onBack: () => void;
  onNext: () => void;
  onFinish: () => void;
  onSkip: () => void;
}

/** Presentational popover: step number, progress, copy and Back/Next/Skip/Finish. Behaviour lives in spotlight-tour.tsx. */
export function TourPopoverView({ title, body, index, total, placement, panelRef, onBack, onNext, onFinish, onSkip }: TourPopoverViewProps) {
  const titleId = React.useId();
  const bodyId = React.useId();
  const buttons = tourButtons(index, total);
  const style = placement
    ? ({ left: placement.left, top: placement.top, "--tour-arrow-offset": `${placement.arrowOffset}px` } as React.CSSProperties)
    : undefined;
  return (
    <div ref={panelRef} className={`${styles.popover} ${placement ? styles.popoverReady : ""}`} style={style} data-side={placement?.side}
      role="dialog" aria-labelledby={titleId} aria-describedby={bodyId} tabIndex={-1}>
      <span className={styles.arrow} aria-hidden="true" />
      <p className={styles.progress} aria-live="polite">{progressText(index, total)}</p>
      <h2 className={styles.title} id={titleId}>{title}</h2>
      <p className={styles.body} id={bodyId}>{body}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.skip} onClick={onSkip}>Bỏ qua</button>
        <span className={styles.spacer} />
        {buttons.showBack && <button type="button" className={styles.secondary} onClick={onBack}>Quay lại</button>}
        {buttons.primary === "finish"
          ? <button type="button" className={styles.primary} onClick={onFinish}>Hoàn tất</button>
          : <button type="button" className={styles.primary} onClick={onNext}>Tiếp theo</button>}
      </div>
    </div>
  );
}
