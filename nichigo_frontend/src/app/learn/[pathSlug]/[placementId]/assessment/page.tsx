import { AppShell } from "@/components/layout/app-shell";
import { AssessmentScreen } from "@/components/assessment/assessment-screen";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AssessmentPage({ params, searchParams }: {
  params: Promise<{ pathSlug: string; placementId: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { pathSlug, placementId } = await params;
  const { attempt } = await searchParams;
  const attemptId = typeof attempt === "string" && UUID.test(attempt) ? attempt : null;
  return <AppShell title="Bài kiểm tra" hideSidebar><AssessmentScreen pathSlug={pathSlug} placementId={placementId} attemptId={attemptId} /></AppShell>;
}
