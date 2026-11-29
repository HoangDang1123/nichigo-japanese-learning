"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { guestApi, isGuestIdentityLost, type GuestQuotaDto } from "@/api/guest";
import { learningPathApi } from "@/api/learning-path";
import { guestSession } from "@/lib/guest/guest-client";
import { useGuest } from "@/lib/guest/use-guest";
import { quotaExceededMessage, readerHref, startLesson } from "./learning-path-data";

export interface StartLessonControls {
  /** Placement being unlocked right now, or null. */
  pendingId: string | null;
  /** Result text for the polite live region (unlocking, quota exceeded or error); null when nothing to announce. */
  message: string | null;
  /** True after the backend said the daily allowance is spent. */
  quotaExceeded: boolean;
  /** Starts a lesson. Without `onUnlocked` the browser goes to the reader of that placement. */
  start: (placementId: string, onUnlocked?: () => void) => void;
}

/**
 * The "Bắt đầu học" flow shared by the path and the reader: lazy Guest creation, CSRF-protected unlock (one retry on a
 * CSRF rejection, in the API client), then navigation; a spent allowance becomes a message, never a navigation.
 */
export function useStartLesson(pathSlug: string, onQuota: (quota: GuestQuotaDto) => void): StartLessonControls {
  const guest = useGuest();
  const router = useRouter();
  const [pendingId, setPendingId] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [quotaExceeded, setQuotaExceeded] = React.useState(false);
  const busy = React.useRef(false);
  const { run, isUser } = guest;

  const start = React.useCallback((placementId: string, onUnlocked?: () => void) => {
    if (busy.current) return;
    busy.current = true;
    setPendingId(placementId);
    setMessage("Đang mở bài học…");
    setQuotaExceeded(false);
    startLesson({ run, isUser, unlock: (slug, id) => learningPathApi.unlock(slug, id) }, pathSlug, placementId).then(async (outcome) => {
      if (outcome.status === "unlocked") {
        if (outcome.result?.guestQuota) onQuota(outcome.result.guestQuota);
        setMessage(null);
        if (onUnlocked) onUnlocked(); else router.push(readerHref(pathSlug, placementId));
        return;
      }
      if (outcome.status === "quota-exceeded") {
        let limit: number | undefined;
        try {
          const quota = await guestApi.quota();
          limit = quota.dailyLimit;
          onQuota(quota);
        } catch (error) {
          if (isGuestIdentityLost(error)) guestSession.markLost();
        }
        setQuotaExceeded(true);
        setMessage(quotaExceededMessage(limit));
        return;
      }
      setMessage(outcome.message);
    }).finally(() => { busy.current = false; setPendingId(null); });
  }, [run, isUser, pathSlug, onQuota, router]);

  return { pendingId, message, quotaExceeded, start };
}
