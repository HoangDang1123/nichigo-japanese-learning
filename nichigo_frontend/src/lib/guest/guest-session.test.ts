import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../api";
import { isGuestIdentityLost } from "../../api/guest";
import { ACTIVITY_THROTTLE_MS, createGuestSession, type GuestSessionApi } from "./guest-session";

const lost = () => new ApiError("http_error", 401, "guest_identity_invalid", "Guest identity is missing or expired.");

/** Fake transport recording every call; `session` answers whether a Guest cookie "exists". */
function fakeApi(options: { exists?: boolean } = {}) {
  const calls: string[] = [];
  const failures = { create: [] as unknown[], activity: [] as unknown[], session: [] as unknown[] };
  const api: GuestSessionApi = {
    async session() { calls.push("GET session"); const f = failures.session.shift(); if (f) throw f; return options.exists === true; },
    async create() { calls.push("POST session"); const f = failures.create.shift(); if (f) throw f; },
    async activity() { calls.push("POST activity"); const f = failures.activity.shift(); if (f) throw f; },
  };
  return { api, calls, failures };
}
function make(options: { exists?: boolean } = {}) {
  const fake = fakeApi(options);
  let clock = 1_000_000;
  const session = createGuestSession(fake.api, { now: () => clock, isIdentityLost: isGuestIdentityLost });
  return { ...fake, session, tick: (ms: number) => { clock += ms; } };
}

test("detect only reads: 401 means no Guest yet and creates nothing", async () => {
  const { session, calls } = make({ exists: false });
  session.setSignedIn(false);
  await session.detect();
  assert.deepEqual(calls, ["GET session"]);
  assert.equal(session.getSnapshot().identity, "none");
  await session.detect(); // settled: no second request
  assert.deepEqual(calls, ["GET session"]);
});

test("detect finds an existing Guest without a POST", async () => {
  const { session, calls } = make({ exists: true });
  await session.detect();
  assert.equal(session.getSnapshot().identity, "present");
  assert.deepEqual(calls, ["GET session"]);
});

test("a failed detect is silent and never blocks the page", async () => {
  const { session, failures } = make({ exists: true });
  failures.session.push(new ApiError("network_error", 0, "network_error", "offline"));
  await session.detect();
  assert.equal(session.getSnapshot().identity, "none");
});

test("lazy creation: viewing never POSTs; the first stateful run creates the Guest before the action, exactly once", async () => {
  const { session, calls } = make({ exists: false });
  await session.detect();
  session.touchActivity(); // no Guest: nothing is sent
  assert.deepEqual(calls, ["GET session"], "viewing does not create a Guest");
  const results = await Promise.all([session.run(async () => { calls.push("PUT bookmark"); return 1; }), session.run(async () => { calls.push("PUT bookmark 2"); return 2; })]);
  assert.deepEqual(results, [1, 2]);
  assert.deepEqual(calls, ["GET session", "POST session", "PUT bookmark", "PUT bookmark 2"], "one shared POST, before the first action");
  assert.equal(session.getSnapshot().identity, "present");
  await session.run(async () => 3);
  assert.equal(calls.filter((c) => c === "POST session").length, 1, "an existing Guest is not re-created");
});

test("a lost identity during an action re-creates once and retries once", async () => {
  const { session, calls } = make({ exists: true });
  await session.detect();
  let attempts = 0;
  const value = await session.run(async () => { attempts += 1; calls.push(`op ${attempts}`); if (attempts === 1) throw lost(); return "ok"; });
  assert.equal(value, "ok");
  assert.deepEqual(calls, ["GET session", "op 1", "POST session", "op 2"]);
  // a second loss is not retried again
  await assert.rejects(session.run(async () => { throw lost(); }), (e: unknown) => isGuestIdentityLost(e));
  assert.equal(calls.filter((c) => c === "POST session").length, 2);
});

test("the actor-route 401 'unauthorized' (cookie gone) is also treated as a lost Guest", async () => {
  const { session } = make({ exists: true });
  await session.detect();
  let attempts = 0;
  const result = await session.run(async () => { attempts += 1; if (attempts === 1) throw new ApiError("http_error", 401, "unauthorized", "x"); return "ok"; });
  assert.equal(result, "ok");
});

test("creation retries once when the server clears an invalid credential, and surfaces other failures", async () => {
  const a = make();
  a.failures.create.push(lost());
  await a.session.ensure();
  assert.equal(a.calls.filter((c) => c === "POST session").length, 2);
  assert.equal(a.session.getSnapshot().identity, "present");

  const b = make();
  b.failures.create.push(new ApiError("http_error", 503, "content_unavailable", "x"));
  await assert.rejects(b.session.ensure());
  assert.equal(b.session.getSnapshot().identity, "unknown", "no Guest is assumed after a failed creation");
});

test("activity: needs a Guest, sent once per 5 minutes, silent on failure", async () => {
  const { session, calls, failures, tick } = make({ exists: true });
  session.touchActivity();
  assert.deepEqual(calls, [], "unknown identity: nothing");
  await session.detect();
  session.touchActivity();
  session.touchActivity();
  assert.equal(calls.filter((c) => c === "POST activity").length, 1, "second call inside the window is throttled");
  tick(ACTIVITY_THROTTLE_MS - 1);
  session.touchActivity();
  assert.equal(calls.filter((c) => c === "POST activity").length, 1);
  tick(1);
  failures.activity.push(new ApiError("network_error", 0, "network_error", "offline"));
  session.touchActivity(); // failure must not throw or surface
  await Promise.resolve();
  assert.equal(calls.filter((c) => c === "POST activity").length, 2);
  assert.equal(session.getSnapshot().identity, "present");
});

test("activity answering 401 quietly forgets the Guest", async () => {
  const { session, failures } = make({ exists: true });
  await session.detect();
  failures.activity.push(lost());
  session.touchActivity();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(session.getSnapshot().identity, "none");
});

test("signed-in users: no Guest call of any kind", async () => {
  const { session, calls } = make({ exists: true });
  session.setSignedIn(true);
  await session.detect();
  session.touchActivity();
  await assert.rejects(session.ensure());
  await assert.rejects(session.run(async () => 1));
  assert.deepEqual(calls, []);
  assert.equal(session.getSnapshot().identity, "disabled");
  session.setSignedIn(false); // logout: back to detection
  assert.equal(session.getSnapshot().identity, "unknown");
});

test("subscribers are notified with a stable snapshot between changes", async () => {
  const { session } = make({ exists: true });
  let notified = 0;
  const unsubscribe = session.subscribe(() => { notified += 1; });
  const before = session.getSnapshot();
  assert.equal(session.getSnapshot(), before);
  await session.detect();
  session.setSummary({ savedCount: 3, maxSaved: 20, remaining: 17 });
  assert.equal(notified, 2);
  unsubscribe();
  session.setSummary(null);
  assert.equal(notified, 2);
});
