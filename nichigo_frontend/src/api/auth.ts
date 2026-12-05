import { AxiosHeaders } from "axios";
import { apiRequest, ApiError } from "./index";

/** `emailVerified` is optional: an older backend omits it, which the UI treats as unknown (ADR-028). */
export interface AuthUser { id: string; email: string; createdAt: string; updatedAt: string; emailVerified?: boolean }
/** Learning data moved from the Guest to the new account at sign-up (JPN-012). */
export interface ClaimedGuestData { bookmarks: number; completedLessons: number; attempts: number }
export interface RegisterResult extends AuthUser { claimedGuestData: ClaimedGuestData | null }
interface CsrfResponse { headerName: string; token: string }
let csrf: CsrfResponse | null = null;
let csrfRequest: Promise<CsrfResponse> | null = null;
let csrfGeneration = 0;
export function clearCsrfCache() {
  csrf = null;
  csrfGeneration += 1;
  csrfRequest = null;
}

function waitForCaller<T>(request: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return request;
  if (signal.aborted) return Promise.reject(new ApiError("cancelled", 0, "cancelled", "Request cancelled."));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new ApiError("cancelled", 0, "cancelled", "Request cancelled."));
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    request.then((value) => { cleanup(); resolve(value); }, (error: unknown) => { cleanup(); reject(error); });
  });
}

export async function bootstrapCsrf(signal?: AbortSignal): Promise<CsrfResponse> {
  if (csrf) return csrf;
  if (!csrfRequest) {
    const generation = csrfGeneration;
    const request = apiRequest<CsrfResponse>({ url: "/api/v1/auth/csrf", method: "GET" })
      .then((value) => {
        // A response started under the anonymous session must not repopulate the cache after login/logout.
        if (generation === csrfGeneration) csrf = value;
        return value;
      }).finally(() => {
        if (csrfRequest === request) csrfRequest = null;
      });
    csrfRequest = request;
  }
  return waitForCaller(csrfRequest, signal);
}
export type MutationMethod = "POST" | "PUT" | "DELETE";
/**
 * Sends a state-changing request with the session-bound CSRF header. A rejected token is discarded.
 * By default the mutation is not replayed (auth login/register/logout). Callers whose request is idempotent
 * (bookmark PUT/DELETE, Guest session/activity) pass `retryOnCsrfFailure`: on a CSRF rejection (403 without a
 * `guest_` business code) a fresh token is fetched and the same request is sent exactly once more.
 */
export async function csrfMutate<T>(
  method: MutationMethod, url: string, data?: unknown, signal?: AbortSignal, options?: { retryOnCsrfFailure?: boolean },
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const token = await bootstrapCsrf(signal);
    try {
      return await apiRequest<T>({ url, method, data, signal, headers: AxiosHeaders.from({ [token.headerName]: token.token }) });
    } catch (error) {
      // Discard a token rejected by the backend. Guest business denials (quota, bookmark limit, invalid identity)
      // say nothing about the token, so it is kept.
      const rejected = error instanceof ApiError && (error.status === 401 || error.status === 403) && !error.code.startsWith("guest_");
      if (rejected) clearCsrfCache();
      const csrfFailure = rejected && error.status === 403;
      if (!(options?.retryOnCsrfFailure && csrfFailure && attempt === 0) || signal?.aborted) throw error;
    }
  }
}
function mutate<T>(url: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  return csrfMutate<T>("POST", url, data, signal);
}
function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
/** Tolerant reader for `claimedGuestData`: anything that is not an object means nothing was claimed. */
export function parseClaimedGuestData(value: unknown): ClaimedGuestData | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  return { bookmarks: count(raw.bookmarks), completedLessons: count(raw.completedLessons), attempts: count(raw.attempts) };
}
export const authApi = {
  async currentUser(signal?: AbortSignal) {
    try { return await apiRequest<AuthUser>({ url: "/api/v1/auth/me", method: "GET", signal }); }
    catch (error) { if (error instanceof ApiError && error.status === 401) return null; throw error; }
  },
  async register(email: string, password: string, signal?: AbortSignal) {
    const body = await mutate<AuthUser & { claimedGuestData?: unknown }>("/api/v1/auth/register", { email, password }, signal);
    const { claimedGuestData, ...user } = body;
    return { ...user, claimedGuestData: parseClaimedGuestData(claimedGuestData) } as RegisterResult;
  },
  async login(email: string, password: string, signal?: AbortSignal) {
    const user = await mutate<AuthUser>("/api/v1/auth/login", { email, password }, signal);
    clearCsrfCache();
    try { await bootstrapCsrf(); } catch { /* next mutation will bootstrap again */ }
    return user;
  },
  async logout(signal?: AbortSignal) {
    try { await mutate<void>("/api/v1/auth/logout", undefined, signal); }
    catch (error) { if (!(error instanceof ApiError && error.status === 401)) throw error; }
    finally { clearCsrfCache(); }
  },
  /** ADR-028: always 202 whether or not the account exists. */
  async requestPasswordReset(email: string, signal?: AbortSignal) {
    await mutate<void>("/api/v1/auth/password-reset/request", { email }, signal);
  },
  /** ADR-028: 204; 400 `invalid_or_expired_token` or validation. The token is sent only here. */
  async confirmPasswordReset(token: string, newPassword: string, signal?: AbortSignal) {
    await mutate<void>("/api/v1/auth/password-reset/confirm", { token, newPassword }, signal);
    clearCsrfCache(); // the backend invalidates sessions; never reuse a token bound to an old one
  },
  /** ADR-028: 200 `{ emailVerified: true }`; 400 `invalid_or_expired_token`. */
  async confirmEmailVerification(token: string, signal?: AbortSignal) {
    return mutate<{ emailVerified: boolean }>("/api/v1/auth/email-verification/confirm", { token }, signal);
  },
  /** ADR-028: authenticated; 202/204; 429 when rate limited. */
  async resendEmailVerification(signal?: AbortSignal) {
    await mutate<void>("/api/v1/auth/email-verification/resend", undefined, signal);
  },
};

export { ApiError } from "./index";
export function authErrorMessage(error: unknown, action: "login" | "register" | "logout"): string {
  if (error && typeof error === "object" && "status" in error && typeof error.status === "number") {
    const status = error.status;
    if (status === 401) return action === "login" ? "Email hoặc mật khẩu chưa chính xác." : "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
    if (status === 409) return "Email này đã được đăng ký. Hãy đăng nhập hoặc dùng email khác.";
    if (status === 400) return "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.";
  }
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    if (error.message === "network" || error.message === "configuration") return "Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.";
  }
  if (!(error instanceof ApiError)) return "Đã xảy ra lỗi. Vui lòng thử lại.";
  if (error.category === "network_error" || error.category === "configuration_error") return "Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.";
  if (error.status === 400) return "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.";
  if (error.status === 401) return action === "login" ? "Email hoặc mật khẩu chưa chính xác." : "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  if (error.status === 403) return "Phiên bảo mật đã thay đổi. Vui lòng thử lại thao tác.";
  if (error.status === 409) return "Email này đã được đăng ký. Hãy đăng nhập hoặc dùng email khác.";
  if (error.status >= 500) return "Máy chủ đang gặp sự cố. Vui lòng thử lại sau.";
  return "Yêu cầu chưa thể hoàn tất. Vui lòng thử lại.";
}
