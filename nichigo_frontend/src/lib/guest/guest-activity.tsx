"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { guestSession } from "./guest-client";
import { useGuest } from "./use-guest";

/**
 * Sends the retention activity signal when a Guest opens a content page. Renders nothing. The controller throttles to
 * once per 5 minutes per tab and ignores users and visitors without a Guest; failures are silent.
 */
export function GuestActivity() {
  const pathname = usePathname();
  const { identity } = useGuest();
  React.useEffect(() => {
    if (identity === "present") guestSession.touchActivity();
  }, [pathname, identity]);
  return null;
}
