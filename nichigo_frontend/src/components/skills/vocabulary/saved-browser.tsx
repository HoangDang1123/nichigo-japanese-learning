"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { bookmarksApi } from "@/api/guest";
import { useGuest } from "@/lib/guest/use-guest";
import { EmptyState } from "../../states/empty-state";
import { ErrorState } from "../../states/error-state";
import { savedCountText } from "./bookmark-data";
import { useBookmarkDeps } from "./bookmark-control";
import { demoFallbackEnabled } from "./explore-demo";
import { exploreItemHref } from "./explore-data";
import {
  INITIAL_SAVED_STATE,
  UNAVAILABLE_TEXT,
  loadSavedPage,
  savedErrorMessage,
  savedReducer,
  unsaveRow,
  type SavedListState,
  type SavedRow,
} from "./saved-data";
import { SavedSkeleton } from "./saved-skeleton";
import { WordBrowser } from "./word-browser";
import styles from "./vocabulary.module.css";

/**
 * "Từ đã lưu" on the bookmarks API. With no Guest and no signed-in user nothing is requested (empty state): viewing never
 * creates a Guest. The labelled demo prototype appears only behind the dev flag and only when the real list is empty.
 */
export function SavedBrowser() {
  const guest = useGuest();
  const deps = useBookmarkDeps(guest.run);
  const [state, dispatch] = React.useReducer(savedReducer, INITIAL_SAVED_STATE);
  const [attempt, setAttempt] = React.useState(0);
  const controllerRef = React.useRef<AbortController | null>(null);
  const hasActor = guest.isUser || guest.identity === "present";

  React.useEffect(() => {
    if (guest.authUnavailable) { dispatch({ type: "failed", append: false, message: savedErrorMessage(null) }); return; }
    if (!guest.settled) return;
    if (!hasActor) { dispatch({ type: "noGuest" }); return; }
    const controller = new AbortController();
    controllerRef.current = controller;
    dispatch({ type: "reload" });
    void loadSavedPage({ ...deps, list: bookmarksApi.list }, null, false, dispatch, controller.signal);
    return () => controller.abort();
  }, [guest.settled, guest.authUnavailable, hasActor, deps, attempt]);

  const loadMore = () => {
    const controller = controllerRef.current;
    if (state.nextCursor === null || state.loadingMore || !controller || controller.signal.aborted) return;
    dispatch({ type: "more" });
    void loadSavedPage({ ...deps, list: bookmarksApi.list }, state.nextCursor, true, dispatch, controller.signal);
  };

  if (demoFallbackEnabled(process.env.NEXT_PUBLIC_SKILLS_DEMO_FALLBACK) && state.status === "ready" && state.rows.length === 0) {
    return <WordBrowser />;
  }
  return (
    <SavedBrowserView
      state={state}
      onRetry={() => setAttempt((n) => n + 1)}
      onLoadMore={loadMore}
      onUnsave={(row) => { void unsaveRow(deps, row.itemId, row.surface ? `từ ${row.surface}` : "nội dung không còn khả dụng", dispatch); }}
    />
  );
}

export interface SavedBrowserViewProps {
  state: SavedListState;
  onRetry: () => void;
  onLoadMore: () => void;
  onUnsave: (row: SavedRow) => void;
}

export function SavedBrowserView({ state, onRetry, onLoadMore, onUnsave }: SavedBrowserViewProps) {
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => { headingRef.current?.focus(); }, []);

  return (
    <div className={styles.page}>
      <Link href="/skills/vocabulary" className={styles.backLink}>
        <ArrowLeft size={15} aria-hidden="true" />
        Từ vựng
      </Link>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle} ref={headingRef} tabIndex={-1}>Từ đã lưu</h1>
        <p className={styles.pageDescription}>Từ bạn đã đánh dấu. Lưu từ không có nghĩa là đã học từ đó.</p>
        {state.status === "ready" && state.summary && <p className={styles.savedCount}>{savedCountText(state.summary)}</p>}
      </header>

      <p className="sr-only" role="status">{state.notice?.kind === "status" ? state.notice.text : ""}</p>
      {state.notice?.kind === "error" && <p className={styles.inlineError} role="alert">{state.notice.text}</p>}

      {state.status === "loading" && <SavedSkeleton />}

      {state.status === "error" && <ErrorState title="Không thể tải từ đã lưu" description={state.error ?? ""} onRetry={onRetry} />}

      {state.status === "ready" && state.rows.length === 0 && (
        <EmptyState
          title="Chưa có từ nào được lưu"
          description="Mở một từ trong phần Khám phá và nhấn “Lưu từ” để xem lại tại đây."
          action={<Link href="/skills/vocabulary/explore" className={styles.linkButton}>Khám phá từ vựng</Link>}
        />
      )}

      {state.status === "ready" && state.rows.length > 0 && (
        <div>
          <ul className={`${styles.resultList} ${styles.savedList}`} aria-label="Từ đã lưu">
            {state.rows.map((row) => <SavedRowItem key={row.itemId} row={row} pending={state.pending.includes(row.itemId)} onUnsave={onUnsave} />)}
          </ul>
          {(state.nextCursor !== null || state.moreError) && (
            <div className={styles.loadMore}>
              {state.moreError && <p className={styles.inlineError} role="alert">{state.moreError}</p>}
              <button type="button" className={styles.linkButton} onClick={onLoadMore} disabled={state.loadingMore} aria-busy={state.loadingMore}>
                {state.loadingMore ? "Đang tải…" : state.moreError ? "Thử tải lại" : "Tải thêm"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function rowHref(row: SavedRow): string | null {
  if (!row.available) return null;
  if (row.kind === "vocabulary") return exploreItemHref(row.itemId);
  if (row.kind === "kanji") return `/skills/kanji/${encodeURIComponent(row.itemId)}`;
  return null;
}

function SavedRowItem({ row, pending, onUnsave }: { row: SavedRow; pending: boolean; onUnsave: (row: SavedRow) => void }) {
  const href = rowHref(row);
  const body = row.available ? (
    <>
      <span className={styles.resultJa} lang="ja">{row.surface}</span>
      <span className={styles.resultMeta}>
        {row.meaningVi
          ? <span className={styles.resultMeaning}>{row.meaningVi}</span>
          : <span className={styles.resultMeaningMissing}>Chưa có nghĩa tiếng Việt</span>}
      </span>
    </>
  ) : <span className={styles.savedUnavailable}>{UNAVAILABLE_TEXT}</span>;
  return (
    <li className={styles.savedRow}>
      {href
        ? <Link href={href} className={styles.resultItem}>{body}</Link>
        : <div className={`${styles.resultItem} ${styles.savedRowStatic}`}>{body}</div>}
      <button
        type="button"
        className={styles.unsaveButton}
        aria-label={row.available && row.surface ? `Bỏ lưu từ ${row.surface}` : "Bỏ lưu nội dung không còn khả dụng"}
        disabled={pending}
        aria-busy={pending}
        onClick={() => onUnsave(row)}
      >
        Bỏ lưu
      </button>
    </li>
  );
}
