import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Metadata } from "next";
import { AppShell } from "@/components/layout/app-shell";
import { LicensesContent } from "@/components/licenses/licenses-content";

export const metadata: Metadata = { title: "Giấy phép và ghi công" };

/** Static page: the licence texts are read from public/licenses at build time (no runtime fetch). */
export default async function LicensesPage() {
  const dir = join(process.cwd(), "public", "licenses");
  const [lgpl, gpl] = await Promise.all([
    readFile(join(dir, "LGPL-3.0.txt"), "utf8"),
    readFile(join(dir, "GPL-3.0.txt"), "utf8"),
  ]);
  return (
    <AppShell title="Giấy phép và ghi công">
      <LicensesContent lgplText={lgpl} gplText={gpl} />
    </AppShell>
  );
}
