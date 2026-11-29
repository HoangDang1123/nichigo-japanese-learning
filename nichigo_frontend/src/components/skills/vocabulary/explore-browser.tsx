"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Search, Volume2, X } from "lucide-react";
import { skillsApi } from "../../../api/skills";
import { ExploreBookmark } from "./bookmark-control";
import { EmptyState } from "../../states/empty-state";
import { ErrorState } from "../../states/error-state";
import {
  INITIAL_EXPLORE_STATE,
  errorMessage,
  exploreQuery,
  exploreReducer,
  summaryText,
  toExploreEntry,
  type ExploreEntry,
  type ExploreListState,
} from "./explore-data";
import { DEMO_LABEL, demoFallbackEnabled, withDemoFallback } from "./explore-demo";
import { ExploreSkeleton } from "./explore-skeleton";
import styles from "./vocabulary.module.css";

const SEARCH_DEBOUNCE_MS = 350;

const PINNED_FAILED = "Không mở được từ đã chọn. Từ này có thể không còn khả dụng.";

/**
 * Container: owns search, cursor pagination and request ordering. Viewing never creates a Guest; only the first save does
 * (see `ExploreBookmark`). `focusId` (from `?item=`) opens that word's detail even when it is not in the loaded page.
 */
export function ExploreBrowser({ focusId = null }: { focusId?: string | null }) {
  const [pinned, setPinned] = React.useState<{ id: string; entry: ExploreEntry | null; failed: boolean } | null>(null);
  const [input, setInput] = React.useState("");
  const [submitted, setSubmitted] = React.useState("");
  const [attempt, setAttempt] = React.useState(0);
  const [state, dispatch] = React.useReducer(exploreReducer, INITIAL_EXPLORE_STATE);
  const seqRef = React.useRef(0);
  const controllerRef = React.useRef<AbortController | null>(null);

  // Debounce only the keystrokes; it is not a loading delay.
  React.useEffect(() => {
    const trimmed = input.trim();
    if (trimmed === submitted) return;
    const timer = setTimeout(() => setSubmitted(trimmed), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input, submitted]);

  // A new search (or retry) resets list and cursor, aborts the previous request; stale results are dropped by `seq`.
  React.useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    const seq = ++seqRef.current;
    dispatch({ type: "search", seq, query: submitted });
    skillsApi.items(exploreQuery(submitted, null), controller.signal).then(
      (page) => dispatch({ type: "loaded", seq, append: false, page }),
      (error: unknown) => { if (!controller.signal.aborted) dispatch({ type: "failed", seq, append: false, message: errorMessage(error) }); },
    );
    return () => controller.abort();
  }, [submitted, attempt]);

  const loadMore = React.useCallback(() => {
    if (state.nextCursor === null || state.loadingMore || state.status !== "ready") return;
    const controller = controllerRef.current;
    if (!controller || controller.signal.aborted) return;
    const seq = state.seq;
    dispatch({ type: "more", seq });
    skillsApi.items(exploreQuery(state.query, state.nextCursor), controller.signal).then(
      (page) => dispatch({ type: "loaded", seq, append: true, page }),
      (error: unknown) => { if (!controller.signal.aborted) dispatch({ type: "failed", seq, append: true, message: errorMessage(error) }); },
    );
  }, [state.nextCursor, state.loadingMore, state.status, state.seq, state.query]);

  // A word opened from Saved may not be on the first page: load it by id (public read, no Guest involved).
  React.useEffect(() => {
    if (!focusId) return;
    const controller = new AbortController();
    skillsApi.item(focusId, controller.signal).then(
      (dto) => { const entry = toExploreEntry(dto); setPinned({ id: focusId, entry, failed: entry === null }); },
      () => { if (!controller.signal.aborted) setPinned({ id: focusId, entry: null, failed: true }); },
    );
    return () => controller.abort();
  }, [focusId]);
  const pinnedNow = focusId && pinned?.id === focusId ? pinned : null;

  const shown = withDemoFallback(state, demoFallbackEnabled(process.env.NEXT_PUBLIC_SKILLS_DEMO_FALLBACK));
  return (
    <ExploreBrowserView
      state={shown.state}
      demo={shown.demo}
      initialSelectedId={focusId}
      pinned={pinnedNow?.entry ?? null}
      pinnedNote={pinnedNow?.failed ? PINNED_FAILED : null}
      renderBookmark={shown.demo ? undefined : (entry) => <ExploreBookmark key={entry.id} itemId={entry.id} surface={entry.surface} />}
      searchValue={input}
      onSearchChange={setInput}
      onRetry={() => setAttempt((n) => n + 1)}
      onLoadMore={loadMore}
    />
  );
}

export interface ExploreBrowserViewProps {
  state: ExploreListState;
  /** True only for the development-only demo fallback (flag on and the API returned no published vocabulary). */
  demo?: boolean;
  /** Word to select first (opened from Saved). */
  initialSelectedId?: string | null;
  /** That word loaded by id when it is not part of the loaded list. */
  pinned?: ExploreEntry | null;
  pinnedNote?: string | null;
  /** Bookmark control for a real word; omitted for demo words, which never call the API. */
  renderBookmark?: (entry: ExploreEntry) => React.ReactNode;
  searchValue: string;
  onSearchChange: (value: string) => void;
  onRetry: () => void;
  onLoadMore: () => void;
}

export function ExploreBrowserView({ state, demo = false, initialSelectedId = null, pinned = null, pinnedNote = null, renderBookmark, searchValue, onSearchChange, onRetry, onLoadMore }: ExploreBrowserViewProps) {
  const [selectedId, setSelectedId] = React.useState<string | null>(initialSelectedId);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const inputId = React.useId();
  const searching = state.query !== "";

  React.useEffect(() => { headingRef.current?.focus(); }, []);

  // A chosen word stays selected while it is loaded; otherwise the first result (also after a new search).
  const selected = state.items.find((w) => w.id === selectedId)
    ?? (pinned && pinned.id === selectedId ? pinned : null)
    ?? state.items[0] ?? null;
  const change = (value: string) => { onSearchChange(value); setSelectedId(null); };

  return (
    <div className={styles.page}>
      <Link href="/skills/vocabulary" className={styles.backLink}>
        <ArrowLeft size={15} aria-hidden="true" />
        Từ vựng
      </Link>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle} ref={headingRef} tabIndex={-1}>Khám phá từ vựng</h1>
        <p className={styles.pageDescription}>Tìm theo chữ Nhật hoặc nghĩa tiếng Việt.</p>
      </header>

      <div className={styles.searchBox}>
        <label htmlFor={inputId} className={styles.searchLabel}>Tìm từ vựng</label>
        <div className={styles.searchField}>
          <Search size={18} aria-hidden="true" className={styles.searchIcon} />
          <input
            id={inputId}
            type="search"
            className={styles.searchInput}
            value={searchValue}
            placeholder="Ví dụ: こんにちは, cảm ơn"
            autoComplete="off"
            onChange={(e) => change(e.target.value)}
          />
          {searchValue && (
            <button type="button" className={styles.searchClear} aria-label="Xóa tìm kiếm" onClick={() => change("")}>
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {state.status === "ready" && state.items.length > 0 && !demo && (
          <p className={styles.resultCount} role="status">{summaryText(state.items.length, state.nextCursor !== null, searching)}</p>
        )}
      </div>

      {demo && (
        <p className={styles.demoBanner} role="note">
          <strong>{DEMO_LABEL}</strong> — đây không phải từ vựng đã xuất bản. Chỉ hiển thị khi bật chế độ phát triển.
        </p>
      )}

      {pinnedNote && selectedId !== null && <p className={styles.pinnedNote} role="status">{pinnedNote}</p>}

      {state.status === "loading" && <ExploreSkeleton />}

      {state.status === "error" && (
        <ErrorState title="Không thể tải từ vựng" description={state.error ?? ""} onRetry={onRetry} />
      )}

      {state.status === "ready" && state.items.length === 0 && (
        searching ? (
          <EmptyState
            title="Không tìm thấy từ phù hợp"
            description="Thử chữ Nhật hoặc nghĩa tiếng Việt khác."
            action={<button type="button" className={styles.linkButton} onClick={() => change("")}>Xóa tìm kiếm</button>}
          />
        ) : (
          <EmptyState
            title="Chưa có từ vựng đã xuất bản"
            description="Nội dung từ vựng chưa được xuất bản. NichiGo không hiển thị dữ liệu giả lập thay thế."
          />
        )
      )}

      {state.status === "ready" && state.items.length > 0 && (
        <>
          <div className={styles.masterDetail}>
            <div>
              <ul className={styles.resultList} aria-label="Kết quả">
                {state.items.map((w) => {
                  const current = selected?.id === w.id;
                  return (
                    <li key={w.id}>
                      <button
                        type="button"
                        className={`${styles.resultItem} ${current ? styles.resultItemCurrent : ""}`}
                        aria-current={current ? "true" : undefined}
                        onClick={() => setSelectedId(w.id)}
                      >
                        <span className={styles.resultJa} lang="ja">{w.surface}</span>
                        <span className={styles.resultMeta}>
                          {w.reading && <span className={styles.resultReading} lang="ja">{w.reading}</span>}
                          {w.meaningVi
                            ? <span className={styles.resultMeaning}>{w.meaningVi}</span>
                            : <span className={styles.resultMeaningMissing}>Chưa có nghĩa tiếng Việt</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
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
            {selected && <ExploreDetail entry={selected} bookmark={renderBookmark?.(selected)} />}
          </div>
        </>
      )}
    </div>
  );
}

/** Detail panel: only what the public contract provides (no POS, topic, examples, relations or progress), plus the bookmark control for real words. */
function ExploreDetail({ entry, bookmark }: { entry: ExploreEntry; bookmark?: React.ReactNode }) {
  const usageId = `usage-${entry.id}`;
  return (
    <article className={styles.detail} aria-label={`Chi tiết từ ${entry.surface}`}>
      <div className={styles.wordTools}>
        {bookmark}
        <span className={styles.toolSpacer} />
        <span className={styles.muted}>Chưa có âm thanh</span>
        <button
          type="button"
          className={styles.iconButton}
          disabled
          aria-label={`Phát âm từ ${entry.surface}: chưa có âm thanh`}
          title="Chưa có âm thanh"
        >
          <Volume2 size={20} aria-hidden="true" />
        </button>
      </div>
      <div className={styles.wordHeading}>
        <span className={styles.surfaceLg} lang="ja">{entry.surface}</span>
        {entry.reading && <span className={styles.kanaReading} lang="ja">{entry.reading}</span>}
      </div>
      {entry.meaningVi
        ? <p className={styles.meaning}>{entry.meaningVi}</p>
        : <p className={styles.muted}>Chưa có nghĩa tiếng Việt.</p>}
      {entry.usageNoteVi && (
        <section className={styles.usage} aria-labelledby={usageId}>
          <h3 id={usageId} className={styles.relatedTitle}>Cách dùng</h3>
          <p className={styles.usageText}>{entry.usageNoteVi}</p>
        </section>
      )}
    </article>
  );
}
