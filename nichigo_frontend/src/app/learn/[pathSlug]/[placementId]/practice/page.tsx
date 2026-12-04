import { AppShell } from "@/components/layout/app-shell";
import { PracticeScreen } from "@/components/practice/practice-screen";

export default async function PracticePage({ params }: { params: Promise<{ pathSlug: string; placementId: string }> }) {
  const { pathSlug, placementId } = await params;
  return <AppShell title="Luyện tập" hideSidebar><PracticeScreen pathSlug={pathSlug} placementId={placementId} /></AppShell>;
}
