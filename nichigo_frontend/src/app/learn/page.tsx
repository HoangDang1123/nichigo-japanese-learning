import { AppShell } from "@/components/layout/app-shell";
import { LearningPathState } from "@/components/learning-path/learning-path-state";

/** `?chapter=<chapterId>` preselects a chapter (the reader's back link). */
export default async function LearnPage({ searchParams }: { searchParams: Promise<{ chapter?: string | string[] }> }) {
  const { chapter } = await searchParams;
  return <AppShell title="Lộ trình học"><LearningPathState initialChapterId={typeof chapter === "string" ? chapter : undefined} /></AppShell>;
}
