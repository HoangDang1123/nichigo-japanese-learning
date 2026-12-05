import assert from "node:assert/strict";
import { test } from "node:test";
import { AxiosError, type AxiosAdapter } from "axios";
import { guestClaimMessage } from "./guest-claim";

test("claim message: null, all zero, partial and full", () => {
  assert.equal(guestClaimMessage(null), null);
  assert.equal(guestClaimMessage({ bookmarks: 0, completedLessons: 0, attempts: 0 }), null);
  assert.equal(guestClaimMessage({ bookmarks: 2, completedLessons: 0, attempts: 0 }), "Đã chuyển tiến độ học của bạn vào tài khoản: 2 mục đã lưu.");
  assert.equal(guestClaimMessage({ bookmarks: 0, completedLessons: 3, attempts: 1 }), "Đã chuyển tiến độ học của bạn vào tài khoản: 3 bài đã hoàn thành, 1 bài kiểm tra.");
  assert.equal(guestClaimMessage({ bookmarks: 2, completedLessons: 3, attempts: 1 }), "Đã chuyển tiến độ học của bạn vào tài khoản: 3 bài đã hoàn thành, 2 mục đã lưu, 1 bài kiểm tra.");
});

test("register parses claimedGuestData and the Guest state is cleared afterwards", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://api.test";
  const [{ apiClient }, { authApi, clearCsrfCache, parseClaimedGuestData }, { makeStore }, { register }, { guestSession }] = await Promise.all([
    import("../../api/index"), import("../../api/auth"), import("../../store"), import("../../store/slices/auth-slice"), import("./guest-client"),
  ]);
  const original = apiClient.defaults.adapter;
  const user = { id: "u1", email: "a@example.com", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
  let registerBody: unknown = { ...user, claimedGuestData: { bookmarks: 2, completedLessons: 3, attempts: 1 } };
  let guestCalls = 0;
  const adapter: AxiosAdapter = async (config) => {
    if (config.url?.includes("/guest/")) guestCalls += 1;
    if (config.url?.endsWith("/csrf")) return { status: 200, statusText: "OK", data: { headerName: "X-CSRF-TOKEN", token: "t" }, headers: {}, config };
    if (config.url?.endsWith("/register")) return { status: 201, statusText: "OK", data: registerBody, headers: {}, config };
    throw new AxiosError("unexpected", "ERR_BAD_REQUEST", config);
  };
  apiClient.defaults.adapter = adapter;
  try {
    clearCsrfCache();
    assert.deepEqual(parseClaimedGuestData(undefined), null);
    assert.deepEqual(parseClaimedGuestData({ bookmarks: -1, completedLessons: "x", attempts: 2.7 }), { bookmarks: 0, completedLessons: 0, attempts: 2 });

    const parsed = await authApi.register(user.email, "password-123");
    assert.deepEqual(parsed.claimedGuestData, { bookmarks: 2, completedLessons: 3, attempts: 1 });
    assert.equal(parsed.email, user.email);

    registerBody = { ...user, claimedGuestData: null };
    assert.equal((await authApi.register(user.email, "password-123")).claimedGuestData, null);
    registerBody = user;
    assert.equal((await authApi.register(user.email, "password-123")).claimedGuestData, null);

    // Pretend a Guest is known with a cached quota summary, then register through the Redux thunk.
    guestSession.setSummary({ savedCount: 2, maxSaved: 10, remaining: 8 });
    guestSession.markLost();
    registerBody = { ...user, claimedGuestData: { bookmarks: 2, completedLessons: 0, attempts: 0 } };
    const store = makeStore();
    const created = await store.dispatch(register({ email: user.email, password: "password-123" })).unwrap();
    assert.equal(created.claimedGuestData?.bookmarks, 2);
    const snapshot = guestSession.getSnapshot();
    assert.equal(snapshot.identity, "none");
    assert.equal(snapshot.summary, null);
    guestCalls = 0;
    guestSession.touchActivity();
    assert.equal(guestCalls, 0, "no Guest call after sign-up");
  } finally {
    apiClient.defaults.adapter = original;
    clearCsrfCache();
  }
});
