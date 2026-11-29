import assert from "node:assert/strict";
import { test } from "node:test";
import { AxiosError, type AxiosAdapter } from "axios";

type Config = Parameters<AxiosAdapter>[0];
const reply = (status: number, data: unknown, config: Config) => ({ status, statusText: "OK", data, headers: {}, config });
const fail = (status: number, data: unknown, config: Config): never => {
  throw new AxiosError("Request failed", "ERR_BAD_REQUEST", config, undefined, reply(status, data, config));
};

const ID = "11111111-1111-4111-8111-111111111111";
const summary = { savedCount: 3, maxSaved: 20, remaining: 17 };

test("Guest and bookmark clients: endpoints, CSRF, credentials, error codes and response validation", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://api.test";
  const [{ apiClient, ApiError }, { clearCsrfCache }, guest] = await Promise.all([import("./index"), import("./auth"), import("./guest")]);
  const original = apiClient.defaults.adapter;
  const seen: Array<{ method?: string; url?: string; csrf?: string; credentials?: boolean; data?: unknown; params?: unknown }> = [];
  let handler: (config: Config) => unknown = (config) => reply(200, {}, config);
  apiClient.defaults.adapter = async (config) => {
    seen.push({ method: config.method, url: config.url, csrf: config.headers.get("X-CSRF-TOKEN") as string | undefined, credentials: config.withCredentials, data: config.data, params: config.params });
    if (config.url?.endsWith("/auth/csrf")) return reply(200, { headerName: "X-CSRF-TOKEN", token: "tok" }, config);
    return handler(config) as ReturnType<typeof reply>;
  };
  try {
    clearCsrfCache();

    // GET /guest/session: 401 means "no Guest yet" (false), never an error and never a POST.
    handler = (config) => fail(401, { code: "guest_identity_invalid", message: "x" }, config);
    assert.equal(await guest.guestApi.session(), false);
    assert.deepEqual(seen.map((c) => c.method), ["get"]);
    handler = (config) => reply(200, { actorType: "guest" }, config);
    assert.equal(await guest.guestApi.session(), true);
    handler = (config) => fail(503, { code: "content_unavailable" }, config);
    await assert.rejects(guest.guestApi.session(), (e: unknown) => e instanceof ApiError && e.status === 503);

    // POST /guest/session and /guest/activity: CSRF header, credentials, no Guest ID anywhere, activity body {}.
    seen.length = 0;
    handler = (config) => reply(201, { actorType: "guest", restored: false }, config);
    await guest.guestApi.create();
    handler = (config) => reply(200, { lastActiveAt: "a", retentionEligibleAt: "b" }, config);
    await guest.guestApi.activity();
    const posts = seen.filter((c) => c.method === "post");
    assert.deepEqual(posts.map((c) => c.url), ["/api/v1/guest/session", "/api/v1/guest/activity"]);
    assert.ok(posts.every((c) => c.csrf === "tok" && c.credentials === true));
    assert.equal(posts[0].data, undefined);
    assert.equal(posts[1].data, "{}");
    assert.equal(seen.filter((c) => c.url?.endsWith("/auth/csrf")).length, 1, "one CSRF bootstrap shared by both calls");

    // Bookmarks: PUT/DELETE with CSRF, GET without.
    seen.length = 0;
    handler = (config) => reply(200, { itemId: ID, saved: config.method === "put", summary }, config);
    assert.deepEqual(await guest.bookmarksApi.save(ID), { itemId: ID, saved: true, summary });
    assert.deepEqual(await guest.bookmarksApi.remove(ID), { itemId: ID, saved: false, summary });
    const writes = seen.filter((c) => c.method === "put" || c.method === "delete");
    assert.deepEqual(writes.map((c) => [c.method, c.url, c.csrf]), [["put", `/api/v1/skills/bookmarks/${ID}`, "tok"], ["delete", `/api/v1/skills/bookmarks/${ID}`, "tok"]]);
    seen.length = 0;
    handler = (config) => reply(200, config.url?.endsWith("/summary") ? summary : { itemId: ID, saved: true, availability: "available", summary }, config);
    assert.deepEqual(await guest.bookmarksApi.summary(), summary);
    assert.equal((await guest.bookmarksApi.status(ID)).saved, true);
    assert.ok(seen.every((c) => c.csrf === undefined && c.method === "get"));

    // User summary: limit fields stay null, never invented.
    handler = (config) => reply(200, { savedCount: 5, maxSaved: null, remaining: null }, config);
    assert.deepEqual(await guest.bookmarksApi.summary(), { savedCount: 5, maxSaved: null, remaining: null });

    // Saved list: keyset `after`, available and unavailable entries.
    seen.length = 0;
    handler = (config) => reply(200, {
      items: [
        { itemId: ID, saved: true, availability: "available", item: { id: ID, key: "vo-1", revision: 1, kind: "vocabulary", displayTextJa: "水", displayTextVi: "nước" } },
        { itemId: "22222222-2222-4222-8222-222222222222", saved: true, availability: "unavailable" },
      ],
      nextCursor: "cur", summary,
    }, config);
    const page = await guest.bookmarksApi.list("abc", 20);
    assert.deepEqual(seen[0].params, { limit: 20, after: "abc" });
    assert.equal(page.items[1].availability, "unavailable");
    assert.equal(page.nextCursor, "cur");
    assert.deepEqual(Object.keys(page.items[1]).sort(), ["availability", "itemId", "saved"], "an unavailable entry carries no content");

    // Quota.
    handler = (config) => reply(200, { localDate: "2026-11-29", timeZone: "Asia/Ho_Chi_Minh", dailyLimit: 2, used: 1, remaining: 1, resetsAt: "2026-11-29T17:00:00Z" }, config);
    assert.equal((await guest.guestApi.quota()).remaining, 1);

    // Contract bodies that do not match are rejected, not guessed.
    handler = (config) => reply(200, { itemId: ID, saved: "yes" }, config);
    await assert.rejects(guest.bookmarksApi.save(ID), (e: unknown) => e instanceof ApiError && e.code === "invalid_response");
    handler = (config) => reply(200, { items: [{ itemId: ID, saved: true, availability: "available" }], nextCursor: null, summary }, config);
    await assert.rejects(guest.bookmarksApi.list(), (e: unknown) => e instanceof ApiError && e.code === "invalid_response");

    // Error codes pass through; a Guest business denial keeps the CSRF token, a CSRF 403 discards it (no replay).
    clearCsrfCache(); seen.length = 0;
    handler = (config) => fail(403, { code: "guest_bookmark_limit_reached", message: "x" }, config);
    await assert.rejects(guest.bookmarksApi.save(ID), (e: unknown) => e instanceof ApiError && e.status === 403 && e.code === "guest_bookmark_limit_reached");
    await assert.rejects(guest.bookmarksApi.save(ID));
    assert.equal(seen.filter((c) => c.url?.endsWith("/auth/csrf")).length, 1, "limit denial does not invalidate the token");
    assert.equal(seen.filter((c) => c.method === "put").length, 2, "a guest business denial is never retried");

    // CSRF rejection on an idempotent call: fresh token, exactly one retry; a second failure surfaces the error.
    clearCsrfCache(); seen.length = 0;
    let puts = 0;
    handler = (config) => {
      puts += 1;
      return puts === 1 ? fail(403, { code: "forbidden", message: "x" }, config) : reply(200, { itemId: ID, saved: true, summary }, config);
    };
    assert.equal((await guest.bookmarksApi.save(ID)).saved, true);
    assert.equal(seen.filter((c) => c.url?.endsWith("/auth/csrf")).length, 2, "token refreshed after the rejection");
    assert.equal(seen.filter((c) => c.method === "put").length, 2, "retried exactly once");
    handler = (config) => reply(200, { itemId: ID, saved: false, summary }, config);
    assert.equal((await guest.bookmarksApi.remove(ID)).saved, false);
    assert.equal(seen.filter((c) => c.url?.endsWith("/auth/csrf")).length, 2, "refreshed token is reused");

    clearCsrfCache(); seen.length = 0;
    handler = (config) => fail(403, { code: "forbidden", message: "x" }, config);
    await assert.rejects(guest.bookmarksApi.save(ID), (e: unknown) => e instanceof ApiError && e.status === 403);
    assert.equal(seen.filter((c) => c.method === "put").length, 2, "retry failure is not retried again");
    assert.equal(seen.filter((c) => c.url?.endsWith("/auth/csrf")).length, 2);
    seen.length = 0;
    await assert.rejects(guest.bookmarksApi.remove(ID));
    assert.equal(seen.filter((c) => c.method === "delete").length, 2, "DELETE retries once too");
    seen.length = 0;
    await assert.rejects(guest.guestApi.activity());
    assert.equal(seen.filter((c) => c.url === "/api/v1/guest/activity").length, 2, "activity retries once");
    seen.length = 0;
    await assert.rejects(guest.guestApi.create());
    assert.equal(seen.filter((c) => c.url === "/api/v1/guest/session" && c.method === "post").length, 2, "session create retries once");

    // 401 is not a CSRF failure and is not retried.
    clearCsrfCache(); seen.length = 0;
    handler = (config) => fail(401, { code: "unauthorized" }, config);
    await assert.rejects(guest.bookmarksApi.save(ID));
    assert.equal(seen.filter((c) => c.method === "put").length, 1);
    handler = (config) => fail(404, { code: "content_not_found" }, config);
    await assert.rejects(guest.bookmarksApi.save(ID), (e: unknown) => e instanceof ApiError && e.code === "content_not_found");
    handler = (config) => fail(401, { code: "unauthorized" }, config);
    await assert.rejects(guest.bookmarksApi.list(), (e: unknown) => guest.isGuestIdentityLost(e));
  } finally {
    apiClient.defaults.adapter = original;
    clearCsrfCache();
  }
});
