"use client";

import * as React from "react";
import { useAppSelector } from "@/store/hooks";
import { guestSession } from "./guest-client";
import type { GuestSnapshot } from "./guest-session";

export interface GuestContext extends GuestSnapshot {
  /** Auth check finished with a definite answer (signed in or anonymous). */
  authReady: boolean;
  isUser: boolean;
  /** The auth check failed (backend unreachable): identity cannot be known, so callers must not wait for it. */
  authUnavailable: boolean;
  /** Identity is settled enough to decide between "call the API" and "no Guest yet". */
  settled: boolean;
  /** Runs a stateful operation: signed-in users call it directly; anonymous visitors get a lazily created Guest first. */
  run: <T>(operation: () => Promise<T>) => Promise<T>;
}

const serverSnapshot: GuestSnapshot = { identity: "unknown", summary: null };

export function useGuest(): GuestContext {
  const snapshot = React.useSyncExternalStore(guestSession.subscribe, guestSession.getSnapshot, () => serverSnapshot);
  const status = useAppSelector((state) => state.auth.status);
  const isUser = status === "authenticated";
  const authReady = isUser || status === "guest";
  const run = React.useCallback(<T,>(operation: () => Promise<T>) => (isUser ? operation() : guestSession.run(operation)), [isUser]);
  return { ...snapshot, authReady, isUser, authUnavailable: status === "unavailable", settled: authReady && (isUser || snapshot.identity !== "unknown"), run };
}
