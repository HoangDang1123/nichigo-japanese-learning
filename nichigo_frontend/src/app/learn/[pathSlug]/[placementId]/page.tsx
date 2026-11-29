import { AppShell } from "@/components/layout/app-shell";
import { LessonReader } from "@/components/learning-path/lesson-reader";

export default async function LessonReaderPage({ params }: { params: Promise<{ pathSlug: string; placementId: string }> }) {
  const { pathSlug, placementId } = await params;
  return <AppShell title="Bài học"><LessonReader pathSlug={pathSlug} placementId={placementId} /></AppShell>;
}
