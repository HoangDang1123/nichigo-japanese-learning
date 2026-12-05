import assert from "node:assert/strict";
import { test } from "node:test";
import { AxiosError, type AxiosAdapter } from "axios";

function reply<T>(status: number, data: T, config: Parameters<AxiosAdapter>[0]) {
  return { status, statusText: "OK", data, headers: {}, config };
}
function fail<T>(status: number, data: T, config: Parameters<AxiosAdapter>[0]): never {
  throw new AxiosError("Request failed", "ERR_BAD_REQUEST", config, undefined, reply(status, data, config));
}

test("ADR-028 client calls hit the contract paths with CSRF and map errors", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://api.test";
  const [{ apiClient, ApiError }, { authApi, clearCsrfCache }, lib] = await Promise.all([
    import("../../api/index"), import("../../api/auth"), import("./account-email"),
  ]);
  const original = apiClient.defaults.adapter;
  const seen: Array<{ url?: string; method?: string; body?: unknown; csrf?: string }> = [];
  let handler: (config: Parameters<AxiosAdapter>[0]) => ReturnType<AxiosAdapter> = async (config) => reply(204, "", config);
  apiClient.defaults.adapter = (config) => {
    if (config.url?.endsWith("/csrf")) return Promise.resolve(reply(200, { headerName: "X-CSRF-TOKEN", token: "csrf-1" }, config));
    seen.push({ url: config.url, method: config.method, body: config.data ? JSON.parse(config.data as string) : undefined, csrf: config.headers.get("X-CSRF-TOKEN") as string | undefined });
    return handler(config);
  };
  try {
    clearCsrfCache();
    handler = async (config) => reply(202, "", config);
    await authApi.requestPasswordReset("a@b.co");
    handler = async (config) => reply(204, "", config);
    await authApi.confirmPasswordReset("tok", "new-password-1");
    handler = async (config) => reply(200, { emailVerified: true }, config);
    assert.deepEqual(await authApi.confirmEmailVerification("tok2"), { emailVerified: true });
    handler = async (config) => reply(204, "", config);
    clearCsrfCache();
    await authApi.resendEmailVerification();

    assert.deepEqual(seen.map((s) => [s.method, s.url]), [
      ["post", "/api/v1/auth/password-reset/request"],
      ["post", "/api/v1/auth/password-reset/confirm"],
      ["post", "/api/v1/auth/email-verification/confirm"],
      ["post", "/api/v1/auth/email-verification/resend"],
    ]);
    assert.deepEqual(seen[0].body, { email: "a@b.co" });
    assert.deepEqual(seen[1].body, { token: "tok", newPassword: "new-password-1" });
    assert.deepEqual(seen[2].body, { token: "tok2" });
    assert.ok(seen.every((s) => s.csrf === "csrf-1"), "every mutation carries the CSRF header");

    handler = async (config) => fail(400, { code: "invalid_or_expired_token" }, config);
    clearCsrfCache();
    const tokenError = await authApi.confirmPasswordReset("bad", "new-password-1").catch((e: unknown) => e);
    assert.ok(tokenError instanceof ApiError);
    assert.equal(lib.classifyAccountEmailError(tokenError), "invalid_token");
    assert.match(lib.accountEmailErrorMessage(tokenError, "reset"), /đặt lại mật khẩu không hợp lệ hoặc đã hết hạn/);
    assert.match(lib.accountEmailErrorMessage(tokenError, "verify"), /xác minh không hợp lệ hoặc đã hết hạn/);

    handler = async (config) => fail(400, { code: "validation_failed" }, config);
    const validation = await authApi.confirmPasswordReset("t", "short").catch((e: unknown) => e);
    assert.equal(lib.classifyAccountEmailError(validation), "validation");

    handler = async (config) => fail(429, { code: "rate_limited" }, config);
    const limited = await authApi.resendEmailVerification().catch((e: unknown) => e);
    assert.equal(lib.classifyAccountEmailError(limited), "rate_limited");
    assert.match(lib.accountEmailErrorMessage(limited, "resend"), /quá nhanh/);

    handler = async (config) => { throw new AxiosError("offline", "ERR_NETWORK", config); };
    const offline = await authApi.requestPasswordReset("a@b.co").catch((e: unknown) => e);
    assert.equal(lib.classifyAccountEmailError(offline), "network");
    handler = async (config) => fail(503, {}, config);
    assert.equal(lib.classifyAccountEmailError(await authApi.requestPasswordReset("a@b.co").catch((e: unknown) => e)), "server");
    assert.equal(lib.classifyAccountEmailError(new Error("x")), "other");
  } finally {
    apiClient.defaults.adapter = original;
    clearCsrfCache();
  }
});

test("forgot-password outcome is neutral on success and never reveals account existence", async () => {
  const lib = await import("./account-email");
  const ok = lib.forgotPasswordOutcome(null);
  assert.equal(ok.ok, true);
  assert.equal(ok.message, "Nếu email này có tài khoản, chúng tôi đã gửi hướng dẫn đặt lại mật khẩu.");
  assert.deepEqual(lib.validateForgotEmail(""), { email: "Vui lòng nhập email." });
  assert.ok(lib.validateForgotEmail("not-an-email").email);
  assert.deepEqual(lib.validateForgotEmail(" a@b.co "), {});
  const { ApiError } = await import("../../api/index");
  const limited = lib.forgotPasswordOutcome(new ApiError("http_error", 429, "rate_limited", "x"));
  assert.equal(limited.ok, false);
  assert.notEqual(limited.message, ok.message);
});

test("reset form validation follows the register rules", async () => {
  const lib = await import("./account-email");
  assert.deepEqual(lib.validateNewPassword("long-enough-1", "long-enough-1"), {});
  assert.ok(lib.validateNewPassword("short", "short").password, "min 8");
  assert.ok(lib.validateNewPassword("", "").password, "required");
  assert.ok(lib.validateNewPassword("x".repeat(73), "x".repeat(73)).password, "max 72 bytes");
  assert.ok(lib.validateNewPassword("é".repeat(40), "é".repeat(40)).password, "72 bytes, not characters");
  assert.ok(lib.validateNewPassword("long-enough-1", "different-1").confirmation, "confirmation must match");
});

test("token is read then removed from the address bar", async () => {
  const lib = await import("./account-email");
  assert.equal(lib.readTokenFromSearch("?token=abc_DEF-123"), "abc_DEF-123");
  assert.equal(lib.readTokenFromSearch("?token="), null);
  assert.equal(lib.readTokenFromSearch(""), null);
  assert.equal(lib.urlWithoutToken("/reset-password", "#x"), "/reset-password#x");
  const calls: Array<[unknown, string, string | URL | null | undefined]> = [];
  const history = { replaceState: (state: unknown, title: string, url?: string | URL | null) => { calls.push([state, title, url]); } };
  const token = lib.takeTokenFromLocation({ search: "?token=secret", pathname: "/verify-email", hash: "" }, history);
  assert.equal(token, "secret");
  assert.deepEqual(calls, [[null, "", "/verify-email"]]);
  assert.ok(!String(calls[0][2]).includes("secret"));
  calls.length = 0;
  assert.equal(lib.takeTokenFromLocation({ search: "", pathname: "/verify-email", hash: "" }, history), null);
  assert.equal(calls.length, 0, "nothing to strip when there is no query");
});

test("verification banner shows only for an explicit emailVerified=false and not when dismissed", async () => {
  const lib = await import("./account-email");
  assert.equal(lib.shouldShowVerifyBanner({ emailVerified: false }, false), true);
  assert.equal(lib.shouldShowVerifyBanner({ emailVerified: false }, true), false);
  assert.equal(lib.shouldShowVerifyBanner({ emailVerified: true }, false), false);
  assert.equal(lib.shouldShowVerifyBanner({}, false), false, "missing = unknown = no banner");
  assert.equal(lib.shouldShowVerifyBanner(null, false), false, "guest");
  assert.equal(lib.VERIFY_BANNER_TEXT, "Hãy xác minh email để bảo vệ tài khoản.");
});
