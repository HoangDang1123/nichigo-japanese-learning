/**
 * guest-session.ts: framework-free Guest identity controller (JPN-011 FE integration).
 *
 * - The Guest is created LAZILY: only `ensure()`/`run()` (right before a stateful action) ever POST /guest/session.
 *   `detect()` only reads GET /guest/session; viewing never creates a Guest.
 * - Identity is the HttpOnly cookie; this module stores only a coarse state, never a Guest ID or credential.
 * - Signed-in users are `disabled`: no Guest call of any kind is made for them.
 * - `touchActivity()` is a throttled, silent retention signal (at most once per 5 minutes per tab).
 */

export type GuestIdentity = "unknown" | "none" | "present" | "disabled";

export interface GuestSessionApi {
  session(signal?: AbortSignal): Promise<boolean>;
  create(signal?: AbortSignal): Promise<void>;
  activity(signal?: AbortSignal): Promise<void>;
}

export interface GuestSummary { savedCount: number; maxSaved: number | null; remaining: number | null }
export interface GuestSnapshot { identity: GuestIdentity; summary: GuestSummary | null }

export const ACTIVITY_THROTTLE_MS = 5 * 60 * 1000;

export interface GuestSessionOptions {
  now?: () => number;
  /** True for `401 guest_identity_invalid` (and the cookie-less actor `401 unauthorized`). */
  isIdentityLost: (error: unknown) => boolean;
}

export function createGuestSession(api: GuestSessionApi, options: GuestSessionOptions) {
  const now = options.now ?? Date.now;
  let snapshot: GuestSnapshot = { identity: "unknown", summary: null };
  const listeners = new Set<() => void>();
  let detecting: Promise<void> | null = null;
  let creating: Promise<void> | null = null;
  let lastActivityAt: number | null = null;

  const publish = (next: Partial<GuestSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    listeners.forEach((listener) => listener());
  };

  async function createOnce(): Promise<void> {
    try {
      await api.create();
    } catch (error) {
      // An invalid credential is cleared by the server; one more call starts a fresh Guest.
      if (!options.isIdentityLost(error)) throw error;
      await api.create();
    }
    if (snapshot.identity !== "disabled") publish({ identity: "present" });
  }

  const controller = {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,

    /** Called by the auth bootstrap: users never touch Guest endpoints; an anonymous visitor starts as `unknown`. */
    setSignedIn(signedIn: boolean) {
      if (signedIn) {
        if (snapshot.identity !== "disabled" || snapshot.summary !== null) publish({ identity: "disabled", summary: null });
        lastActivityAt = null;
      } else if (snapshot.identity === "disabled") {
        publish({ identity: "unknown", summary: null });
        lastActivityAt = null;
      }
    },

    /** Reads (never creates) the existing Guest. 401 = no Guest yet, silently. Other failures leave "none". */
    detect(): Promise<void> {
      if (snapshot.identity !== "unknown") return Promise.resolve();
      if (!detecting) {
        const run = api.session().then(
          (exists) => { if (snapshot.identity === "unknown") publish({ identity: exists ? "present" : "none" }); },
          () => { if (snapshot.identity === "unknown") publish({ identity: "none" }); },
        ).finally(() => { if (detecting === run) detecting = null; });
        detecting = run;
      }
      return detecting;
    },

    /** Creates the Guest if none is known. Concurrent callers share one POST. */
    ensure(): Promise<void> {
      if (snapshot.identity === "disabled") return Promise.reject(new Error("guest_disabled_for_user"));
      if (snapshot.identity === "present") return Promise.resolve();
      if (!creating) {
        const run = createOnce().finally(() => { if (creating === run) creating = null; });
        creating = run;
      }
      return creating;
    },

    /** Runs a stateful Guest operation: creates the Guest first, and on a lost identity re-creates once and retries once. */
    async run<T>(operation: () => Promise<T>): Promise<T> {
      await controller.ensure();
      try {
        return await operation();
      } catch (error) {
        if (!options.isIdentityLost(error) || snapshot.identity === "disabled") throw error;
        publish({ identity: "none" });
        await controller.ensure();
        return operation();
      }
    },

    /** The server says there is no usable Guest (e.g. a read returned 401). */
    markLost() {
      if (snapshot.identity === "present" || snapshot.identity === "unknown") publish({ identity: "none" });
    },

    /** Register claimed the Guest: the server cleared the cookie, so drop every cached Guest fact and make no Guest call. */
    markClaimed() {
      if (snapshot.identity !== "disabled") publish({ identity: "none", summary: null });
      lastActivityAt = null;
    },

    setSummary(summary: GuestSummary | null) { publish({ summary }); },

    /** Retention signal for an active content view. Silent on failure; never for users or without a Guest. */
    touchActivity(): void {
      if (snapshot.identity !== "present") return;
      const t = now();
      if (lastActivityAt !== null && t - lastActivityAt < ACTIVITY_THROTTLE_MS) return;
      lastActivityAt = t;
      api.activity().catch((error: unknown) => { if (options.isIdentityLost(error)) controller.markLost(); });
    },
  };
  return controller;
}

export type GuestSession = ReturnType<typeof createGuestSession>;
