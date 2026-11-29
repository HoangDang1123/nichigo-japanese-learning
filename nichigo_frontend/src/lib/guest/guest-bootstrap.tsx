"use client";

import * as React from "react";
import { useAppSelector } from "@/store/hooks";
import { guestSession } from "./guest-client";

/**
 * Keeps the Guest controller aligned with the auth session (mounted once under the Redux provider).
 * Signed-in: Guest disabled, no calls. Anonymous: one GET /guest/session to detect an existing Guest (no creation).
 */
export function GuestBootstrap() {
  const status = useAppSelector((state) => state.auth.status);
  React.useEffect(() => {
    if (status === "authenticated") guestSession.setSignedIn(true);
    else if (status === "guest") {
      guestSession.setSignedIn(false);
      void guestSession.detect();
    }
  }, [status]);
  return null;
}
