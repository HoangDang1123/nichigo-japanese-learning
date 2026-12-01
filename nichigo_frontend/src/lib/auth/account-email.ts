import { ApiError } from "../../api";
import type { AuthUser } from "../../api/auth";
import { validateAuthFields, type AuthFieldErrors } from "./auth-validation";

/** ADR-028: shown for every accepted request so the page never reveals whether an account exists. */
export const NEUTRAL_RESET_MESSAGE = "Nếu email này có tài khoản, chúng tôi đã gửi hướng dẫn đặt lại mật khẩu.";
export const VERIFY_BANNER_TEXT = "Hãy xác minh email để bảo vệ tài khoản.";
export const VERIFY_BANNER_DISMISS_KEY = "nichigo-verify-banner-dismissed";

export type AccountEmailAction = "forgot" | "reset" | "verify" | "resend";
export type AccountEmailFailure = "invalid_token" | "rate_limited" | "validation" | "network" | "server" | "unauthenticated" | "other";

export function classifyAccountEmailError(error: unknown): AccountEmailFailure {
  if (!(error instanceof ApiError)) return "other";
  if (error.category === "network_error" || error.category === "configuration_error") return "network";
  if (error.status === 400 && error.code === "invalid_or_expired_token") return "invalid_token";
  if (error.status === 400) return "validation";
  if (error.status === 401) return "unauthenticated";
  if (error.status === 429) return "rate_limited";
  if (error.status >= 500) return "server";
  return "other";
}

export function accountEmailErrorMessage(error: unknown, action: AccountEmailAction): string {
  switch (classifyAccountEmailError(error)) {
    case "invalid_token":
      return action === "verify" ? "Liên kết xác minh không hợp lệ hoặc đã hết hạn." : "Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.";
    case "rate_limited": return "Bạn thao tác quá nhanh. Vui lòng đợi một lúc rồi thử lại.";
    case "validation": return "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.";
    case "network": return "Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.";
    case "server": return "Máy chủ đang gặp sự cố. Vui lòng thử lại sau.";
    case "unauthenticated": return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
    default: return "Yêu cầu chưa thể hoàn tất. Vui lòng thử lại.";
  }
}

/** Result of a forgot-password submit. Success carries only the neutral message. */
export function forgotPasswordOutcome(error: unknown): { ok: boolean; message: string } {
  return error == null ? { ok: true, message: NEUTRAL_RESET_MESSAGE } : { ok: false, message: accountEmailErrorMessage(error, "forgot") };
}

export function validateForgotEmail(email: string): AuthFieldErrors {
  const { email: message } = validateAuthFields("login", email, "x");
  return message ? { email: message } : {};
}

/** Same rules as registration for the new password and its confirmation. */
export function validateNewPassword(password: string, confirmation: string): AuthFieldErrors {
  const { password: p, confirmation: c } = validateAuthFields("register", "valid@example.com", password, confirmation);
  return { ...(p ? { password: p } : {}), ...(c ? { confirmation: c } : {}) };
}

/** Reads the `token` query value. Returns null when absent or blank. */
export function readTokenFromSearch(search: string): string | null {
  const token = new URLSearchParams(search).get("token")?.trim();
  return token ? token : null;
}

/** Path to put in the address bar once the token has been read: keeps path and hash, drops the query. */
export function urlWithoutToken(pathname: string, hash = ""): string {
  return `${pathname}${hash}`;
}

/** Reads the token and immediately removes the query from the address bar. The token is for in-memory use only. */
export function takeTokenFromLocation(
  loc: Pick<Location, "search" | "pathname" | "hash">,
  history: Pick<History, "replaceState">,
): string | null {
  const token = readTokenFromSearch(loc.search);
  if (loc.search) history.replaceState(null, "", urlWithoutToken(loc.pathname, loc.hash));
  return token;
}

/** Banner only for an explicit `false`; a missing field means unknown and shows nothing. */
export function shouldShowVerifyBanner(user: Pick<AuthUser, "emailVerified"> | null, dismissed: boolean): boolean {
  return user !== null && user.emailVerified === false && !dismissed;
}
