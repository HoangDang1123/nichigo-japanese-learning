/**
 * explore-demo.ts: development-only demo fallback for Vocabulary Explore (JPN-036).
 *
 * Shown ONLY when NEXT_PUBLIC_SKILLS_DEMO_FALLBACK=true (default off) AND the API returned no published vocabulary
 * for an unsearched list. The words come from the prototype demo catalogue, are not published content and are always
 * rendered under the "Dữ liệu minh họa" label. Demo ids use a prefix so they can never be mistaken for item UUIDs.
 */
import { getDiscoveryWords } from "./vocabulary-data";
import type { ExploreEntry, ExploreListState } from "./explore-data";

export const DEMO_VOCAB_ID_PREFIX = "demo-vocab-";
export const DEMO_LABEL = "Dữ liệu minh họa";

/** The flag is on only for the exact string "true"; anything else keeps it off. */
export function demoFallbackEnabled(value: string | undefined): boolean {
  return value === "true";
}

export function demoExploreEntries(): ExploreEntry[] {
  return getDiscoveryWords().map((w) => ({
    id: `${DEMO_VOCAB_ID_PREFIX}${w.id}`,
    surface: w.surface,
    reading: w.reading !== w.surface ? w.reading : null,
    meaningVi: w.meaningVi,
    usageNoteVi: null,
  }));
}

/**
 * Swaps in the demo list only for a confirmed empty, unsearched API result with the flag on.
 * Loading, error and searched-empty states are never replaced.
 */
export function withDemoFallback(state: ExploreListState, enabled: boolean): { state: ExploreListState; demo: boolean } {
  if (enabled && state.status === "ready" && state.items.length === 0 && state.query === "" && state.nextCursor === null) {
    return { state: { ...state, items: demoExploreEntries() }, demo: true };
  }
  return { state, demo: false };
}
