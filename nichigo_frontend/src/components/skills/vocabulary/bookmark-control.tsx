"use client";

import * as React from "react";
import { Bookmark, BookmarkCheck } from "lucide-react";
import { bookmarksApi } from "@/api/guest";
import { guestSession } from "@/lib/guest/guest-client";
import { useGuest } from "@/lib/guest/use-guest";
import {
  INITIAL_BOOKMARK_STATE,
  bookmarkErrorMessage,
  bookmarkReducer,
  loadBookmarked,
  toggleBookmark,
  type BookmarkDeps,
  type BookmarkState,
} from "./bookmark-data";
import styles from "./vocabulary.module.css";

/** Dependencies for bookmark logic bound to the real API and the tab's Guest controller. */
export function useBookmarkDeps(run: BookmarkDeps["run"]): BookmarkDeps {
  return React.useMemo(() => ({
    api: bookmarksApi,
    run,
    setSummary: (summary) => guestSession.setSummary(summary),
    markLost: () => guestSession.markLost(),
  }), [run]);
}

export interface BookmarkToggleViewProps {
  surface: string;
  state: BookmarkState;
  onToggle: () => void;
}

/** Presentational save button plus its status/error line. The live region exists before it changes so saves are announced. */
export function BookmarkToggleView({ surface, state, onToggle }: BookmarkToggleViewProps) {
  const loading = state.phase === "loading";
  const label = state.saved ? `Đã lưu từ ${surface}. Nhấn để bỏ lưu` : `Lưu từ ${surface}`;
  return (
    <div className={styles.bookmarkControl}>
      <button
        type="button"
        className={`${styles.bookmarkToggle} ${state.saved ? styles.bookmarkToggleActive : ""}`}
        aria-label={label}
        title={state.saved ? "Bỏ lưu" : "Lưu từ"}
        disabled={loading || state.busy}
        aria-busy={loading || state.busy}
        onClick={onToggle}
      >
        {state.saved ? <BookmarkCheck size={18} aria-hidden="true" /> : <Bookmark size={18} aria-hidden="true" />}
        {state.saved ? "Đã lưu" : "Lưu từ"}
      </button>
      <p className="sr-only" role="status">{state.notice?.kind === "status" ? state.notice.text : ""}</p>
      {state.notice?.kind === "error" && (
        <p className={`${styles.bookmarkNotice} ${styles.bookmarkNoticeError}`} role="alert">{state.notice.text}</p>
      )}
    </div>
  );
}

/**
 * Container for one real Explore word (mount with `key={itemId}`). Viewing only READS the saved state, and only when a Guest
 * or a signed-in user exists; the Guest is created by the first save.
 */
export function ExploreBookmark({ itemId, surface }: { itemId: string; surface: string }) {
  const guest = useGuest();
  const deps = useBookmarkDeps(guest.run);
  const [state, dispatch] = React.useReducer(bookmarkReducer, INITIAL_BOOKMARK_STATE);
  const startedRef = React.useRef(false);

  // Read the saved state once, as soon as the actor is settled. Later identity changes (the first save creates the Guest)
  // must not trigger a second read that could overwrite the optimistic state.
  React.useEffect(() => {
    if (startedRef.current || !(guest.settled || guest.authUnavailable)) return;
    startedRef.current = true;
    if (!guest.isUser && guest.identity !== "present") { dispatch({ type: "loaded", saved: false }); return; }
    // No abort on unmount: a dispatch after unmount is a no-op, and aborting would break React Strict Mode's effect replay.
    loadBookmarked(deps, itemId).then(
      (saved) => dispatch({ type: "loaded", saved }),
      (error: unknown) => dispatch({ type: "failed", saved: false, text: bookmarkErrorMessage(error) }),
    );
  }, [guest.settled, guest.authUnavailable, guest.isUser, guest.identity, deps, itemId]);

  return <BookmarkToggleView surface={surface} state={state} onToggle={() => { void toggleBookmark(deps, itemId, surface, state.saved, dispatch); }} />;
}
