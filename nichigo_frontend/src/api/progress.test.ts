import assert from "node:assert/strict";
import { test } from "node:test";
import { AxiosError, type AxiosAdapter } from "axios";

type Config = Parameters<AxiosAdapter>[0];
const reply = (status: number, data: unknown, config: Config) => ({ status, statusText: "OK", data, headers: {}, config });
const fail = (status: number, data: unknown, config: Config): never => {
  throw new AxiosError("Request failed", "ERR_BAD_REQUEST", config, undefined, reply(status, data, config));
};

// FIXTURES (test data only, mocked responses, not backend data).
const completionBody = { lessonSlug: "fixture-lesson", completed: true, completedAt: "2026-12-02T08:00:00Z", source: "explicit", hasAssessment: false };
const progressBody = {
  completedLessons: [{ lessonSlug: "a", completedAt: "2026-12-01T00:00:00Z", source: "assessment", bestScorePercent: 90 }, { lessonSlug: "b", completedAt: "2026-12-02T00:00:00Z", source: "explicit", bestScorePercent: null }],
  recentLessons: [{ lessonSlug: "b", lastOpenedAt: "2026-12-02T01:00:00Z", completed: true }],
  inProgressAssessments: [{ lessonSlug: "c", attemptId: "att-1", answeredCount: 2, total: 5, expiresAt: "2026-12-09T00:00:00Z" }],
};

test("Progress client: endpoints, CSRF on POST only, credentials, validation and typed errors", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://api.test";
  const [{ apiClient }, { clearCsrfCache }, api] = await Promise.all([import("./index"), import("./auth"), import("./progress")]);
  const original = apiClient.defaults.adapter;
  const seen: Array<{ method?: string; url?: string; csrf?: string; credentials?: boolean; data?: unknown }> = [];
  let handler: (config: Config) => unknown = (config) => reply(200, {}, config);
  apiClient.defaults.adapter = async (config) => {
    seen.push({ method: config.method, url: config.url, csrf: config.headers.get("X-CSRF-TOKEN") as string | undefined, credentials: config.withCredentials, data: config.data });
    if (config.url?.endsWith("/auth/csrf")) return reply(200, { headerName: "X-CSRF-TOKEN", token: "tok" }, config);
    return handler(config) as ReturnType<typeof reply>;
  };
  const kindOf = async (p: Promise<unknown>) => { try { await p; return "no-error"; } catch (e) { return e instanceof api.ProgressError ? e.kind : `other:${String(e)}`; } };
  try {
    clearCsrfCache();
    // POST completion: CSRF + credentials, empty body, slug encoded; a repeat returns the same row.
    handler = (config) => reply(200, { lessonSlug: "fixture lesson", completed: true, completedAt: "2026-12-02T08:00:00Z", source: "explicit" }, config);
    const first = await api.progressApi.complete("fixture lesson");
    const second = await api.progressApi.complete("fixture lesson");
    const posts = seen.filter((c) => c.method === "post" && c.url?.includes("/completion"));
    assert.equal(posts.length, 2);
    assert.equal(posts[0].url, "/api/v1/lessons/fixture%20lesson/completion");
    assert.ok(posts.every((c) => c.csrf === "tok" && c.credentials === true && c.data === undefined));
    assert.deepEqual(first, second);
    assert.deepEqual([first.completed, first.source, first.hasAssessment, first.completedAt], [true, "explicit", false, "2026-12-02T08:00:00Z"]);

    // GET completion: no CSRF header needed, credentials sent; the three shapes of the contract.
    seen.length = 0;
    handler = (config) => reply(200, completionBody, config);
    assert.equal((await api.progressApi.completion("fixture-lesson")).completedAt, "2026-12-02T08:00:00Z");
    assert.ok(seen.every((c) => c.method === "get" && c.credentials === true && c.csrf === undefined));
    handler = (config) => reply(200, { lessonSlug: "x", completed: false, completedAt: null, source: null, hasAssessment: true }, config);
    const open = await api.progressApi.completion("x");
    assert.deepEqual([open.completed, open.completedAt, open.source, open.hasAssessment], [false, null, null, true]);
    handler = (config) => reply(200, { lessonSlug: "x", completed: true, completedAt: "t", source: "assessment", hasAssessment: true }, config);
    assert.equal((await api.progressApi.completion("x")).source, "assessment");

    // GET progress: GET /api/v1/progress, best score may be null.
    seen.length = 0;
    handler = (config) => reply(200, progressBody, config);
    const progress = await api.progressApi.progress();
    assert.equal(seen[0].url, "/api/v1/progress");
    assert.deepEqual(progress.completedLessons.map((c) => [c.lessonSlug, c.source, c.bestScorePercent]), [["a", "assessment", 90], ["b", "explicit", null]]);
    assert.deepEqual(progress.recentLessons, [{ lessonSlug: "b", lastOpenedAt: "2026-12-02T01:00:00Z", completed: true }]);
    assert.deepEqual(progress.inProgressAssessments[0], { lessonSlug: "c", attemptId: "att-1", answeredCount: 2, total: 5, expiresAt: "2026-12-09T00:00:00Z" });
    handler = (config) => reply(200, { completedLessons: [], recentLessons: [], inProgressAssessments: [] }, config);
    assert.deepEqual(await api.progressApi.progress(), { completedLessons: [], recentLessons: [], inProgressAssessments: [] });

    // Invalid bodies never reach the UI.
    const bad: Array<[() => Promise<unknown>, unknown]> = [
      [() => api.progressApi.progress(), { ...progressBody, completedLessons: "x" }],
      [() => api.progressApi.progress(), { ...progressBody, completedLessons: [{ lessonSlug: "a", completedAt: "t", source: "magic", bestScorePercent: null }] }],
      [() => api.progressApi.progress(), { ...progressBody, inProgressAssessments: [{ lessonSlug: "c", attemptId: "a", answeredCount: -1, total: 5, expiresAt: "t" }] }],
      [() => api.progressApi.progress(), { recentLessons: [] }],
      [() => api.progressApi.completion("x"), { lessonSlug: "x", completed: true, completedAt: null, source: "explicit", hasAssessment: false }],
      [() => api.progressApi.completion("x"), { lessonSlug: "x", completed: "yes", hasAssessment: false }],
      [() => api.progressApi.complete("x"), { lessonSlug: "x", completed: false, completedAt: "t", source: "explicit" }],
      [() => api.progressApi.complete("x"), { lessonSlug: "x", completed: true, completedAt: "t", source: "assessment" }],
    ];
    for (const [call, body] of bad) {
      handler = (config) => reply(200, body, config);
      assert.equal(await kindOf(call()), "invalid_response", JSON.stringify(body));
    }

    // Contract errors map to typed kinds.
    const cases: Array<[number, unknown, string]> = [
      [409, { code: "completion_requires_assessment" }, "requires_assessment"],
      [403, { code: "lesson_not_unlocked" }, "lesson_not_unlocked"],
      [404, { code: "content_not_found" }, "content_not_found"],
      [401, { code: "unauthorized" }, "unauthorized"],
      [401, {}, "unauthorized"],
      [500, { code: "boom" }, "unknown"],
    ];
    for (const [status, body, kind] of cases) {
      handler = (config) => fail(status, body, config);
      assert.equal(await kindOf(api.progressApi.complete("x")), kind, `POST ${status} ${JSON.stringify(body)}`);
      assert.equal(await kindOf(api.progressApi.completion("x")), kind === "requires_assessment" ? "requires_assessment" : kind, `GET ${status}`);
    }
    handler = (config) => fail(401, { code: "unauthorized" }, config);
    assert.equal(await kindOf(api.progressApi.progress()), "unauthorized");

    // Network failure.
    apiClient.defaults.adapter = async (config) => {
      if (config.url?.endsWith("/auth/csrf")) return reply(200, { headerName: "X-CSRF-TOKEN", token: "tok" }, config);
      throw new AxiosError("Network Error", "ERR_NETWORK", config);
    };
    assert.equal(await kindOf(api.progressApi.progress()), "network");
  } finally {
    apiClient.defaults.adapter = original;
    clearCsrfCache();
  }
});

test("Progress client: a CSRF rejection is retried once for the idempotent completion POST", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://api.test";
  const [{ apiClient }, { clearCsrfCache }, api] = await Promise.all([import("./index"), import("./auth"), import("./progress")]);
  const original = apiClient.defaults.adapter;
  let tokens = 0;
  let posts = 0;
  apiClient.defaults.adapter = async (config) => {
    if (config.url?.endsWith("/auth/csrf")) { tokens += 1; return reply(200, { headerName: "X-CSRF-TOKEN", token: `tok${tokens}` }, config); }
    posts += 1;
    if (config.headers.get("X-CSRF-TOKEN") === "tok1") return fail(403, { code: "csrf_invalid" }, config);
    return reply(200, { lessonSlug: "l", completed: true, completedAt: "t", source: "explicit" }, config);
  };
  try {
    clearCsrfCache();
    assert.equal((await api.progressApi.complete("l")).completed, true);
    assert.equal(posts, 2);
    assert.equal(tokens, 2);
  } finally {
    apiClient.defaults.adapter = original;
    clearCsrfCache();
  }
});
