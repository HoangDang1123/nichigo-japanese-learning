"use client";

import { useSearchParams } from "next/navigation";
import { ExploreBrowser } from "./explore-browser";
import { parseFocusId } from "./explore-data";

/** Reads `?item=<uuid>` (a word opened from Saved). Wrapped in Suspense by the page, as Next requires for useSearchParams. */
export function ExploreRoute() {
  const params = useSearchParams();
  return <ExploreBrowser focusId={parseFocusId(params.get("item"))} />;
}
