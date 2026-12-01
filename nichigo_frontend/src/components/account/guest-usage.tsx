"use client";

import * as React from "react";
import { bookmarksApi, guestApi, isGuestIdentityLost, type BookmarkSummaryDto, type GuestQuotaDto } from "@/api/guest";
import { guestSession } from "@/lib/guest/guest-client";
import type { GuestIdentity } from "@/lib/guest/guest-session";
import { useGuest } from "@/lib/guest/use-guest";
import styles from "./account-menu.module.css";

export const NOT_USED_TEXT = "chưa dùng";
export const RESET_NOTE = "Lượt mở bài làm mới lúc 0:00 (giờ Việt Nam)";

export interface GuestUsageViewProps {
  identity: GuestIdentity;
  quota: GuestQuotaDto | null;
  summary: BookmarkSummaryDto | null;
  /** Reading quota or summary failed for an existing Guest. */
  failed: boolean;
}

/** Value text of one row: "chưa dùng" without a Guest, an ellipsis while loading, never an invented number. */
function valueText(identity: GuestIdentity, value: string | null, failed: boolean): string {
  if (identity === "none") return NOT_USED_TEXT;
  if (value !== null) return value;
  return failed ? "chưa tải được" : "…";
}

export function GuestUsageView({ identity, quota, summary, failed }: GuestUsageViewProps) {
  const quotaText = quota ? `${quota.remaining} / ${quota.dailyLimit}` : null;
  const savedText = summary && summary.maxSaved !== null ? `${summary.savedCount} / ${summary.maxSaved}` : null;
  return (
    <div className={styles.usage} aria-label="Mức sử dụng của khách" role="group" data-tour="guest-quota">
      <p className={styles.usageRow}>Mở bài mới hôm nay: <strong>{valueText(identity, quotaText, failed)}</strong></p>
      <p className={styles.usageRow}>Từ đã lưu: <strong>{valueText(identity, savedText, failed)}</strong></p>
      <p className={styles.usageNote}>{RESET_NOTE}</p>
    </div>
  );
}

/**
 * Guest rows of the account menu (anonymous state only; mounted while the menu is open). Reads quota and the bookmark summary
 * when a Guest exists; with no Guest nothing is requested and no Guest is created.
 */
export function GuestUsage() {
  const guest = useGuest();
  const [quota, setQuota] = React.useState<GuestQuotaDto | null>(null);
  const [failed, setFailed] = React.useState(false);
  const present = guest.identity === "present";

  React.useEffect(() => {
    if (!present) return;
    const controller = new AbortController();
    const onError = (error: unknown) => {
      if (controller.signal.aborted) return;
      if (isGuestIdentityLost(error)) guestSession.markLost();
      else setFailed(true);
    };
    guestApi.quota(controller.signal).then((value) => { if (!controller.signal.aborted) { setQuota(value); setFailed(false); } }, onError);
    bookmarksApi.summary(controller.signal).then((value) => { if (!controller.signal.aborted) guestSession.setSummary(value); }, onError);
    return () => controller.abort();
  }, [present]);

  return <GuestUsageView identity={guest.identity === "disabled" ? "unknown" : guest.identity} quota={quota} summary={guest.summary} failed={failed} />;
}
