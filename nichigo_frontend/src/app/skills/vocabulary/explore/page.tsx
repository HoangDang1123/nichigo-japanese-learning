import { Suspense } from "react";
import { ExploreRoute } from "@/components/skills/vocabulary/explore-route";
import { ExploreSkeleton } from "@/components/skills/vocabulary/explore-skeleton";

export default function VocabularyExplorePage() {
  return (
    <Suspense fallback={<ExploreSkeleton />}>
      <ExploreRoute />
    </Suspense>
  );
}
