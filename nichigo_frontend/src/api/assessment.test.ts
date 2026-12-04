import assert from "node:assert/strict";
import { test } from "node:test";
import { AxiosError, type AxiosAdapter } from "axios";

type Config = Parameters<AxiosAdapter>[0];
const reply = (status: number, data: unknown, config: Config) => ({ status, statusText: "OK", data, headers: {}, config });
const fail = (status: number, data: unknown, config: Config): never => {
  throw new AxiosError("Request failed", "ERR_BAD_REQUEST", config, undefined, reply(status, data, config));
};

// FIXTURES (test data only, not backend data).
const AID = "11111111-1111-4111-8111-111111111111";
const attemptBody = {
  attemptId: AID, lessonSlug: "fixture-lesson", status: "in_progress", version: 3, startedAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-08T00:00:00Z",
  questions: [
    { questionId: "q2", revision: 1, kind: "typed_answer", position: 2, promptVi: "Gõ từ" },
    { questionId: "q1", revision: 1, kind: "single_choice", position: 1, promptVi: "Chọn", options: [{ key: "a", text: "A" }, { key: "b", text: "B" }] },
    { questionId: "q3", revision: 1, kind: "matching_pairs", position: 3, promptVi: "Ghép", pairsLeft: [{ key: "l1", text: "x" }], pairsRight: [{ key: "r1", text: "y" }] },
    { questionId: "q4", revision: 1, kind: "fill_blank", position: 4, promptVi: "Điền", textJa: "これは［＿］です" },
    { questionId: "q5", revision: 1, kind: "ordering", position: 5, promptVi: "Sắp xếp", segments: [{ key: "s1", text: "a" }, { key: "s2", text: "b" }] },
  ],
  answers: { q1: { optionKey: "a" } },
};
const resultBody = {
  attemptId: AID, status: "submitted", submittedAt: "2026-01-02T00:00:00Z", scorePercent: 80, correctCount: 4, total: 5, passed: true,
  questions: [{ questionId: "q1", correct: true, yourAnswer: { optionKey: "a" }, correctAnswer: { optionKey: "a" }, explanationVi: "Vì sao" }],
};

test("Assessment client: validation, endpoints, CSRF, credentials and typed errors", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://api.test";
  const [{ apiClient }, { clearCsrfCache }, api] = await Promise.all([import("./index"), import("./auth"), import("./assessment")]);
  const original = apiClient.defaults.adapter;
  const seen: Array<{ method?: string; url?: string; csrf?: string; credentials?: boolean; data?: unknown }> = [];
  let handler: (config: Config) => unknown = (config) => reply(200, {}, config);
  apiClient.defaults.adapter = async (config) => {
    seen.push({ method: config.method, url: config.url, csrf: config.headers.get("X-CSRF-TOKEN") as string | undefined, credentials: config.withCredentials, data: config.data });
    if (config.url?.endsWith("/auth/csrf")) return reply(200, { headerName: "X-CSRF-TOKEN", token: "tok" }, config);
    return handler(config) as ReturnType<typeof reply>;
  };
  const kindOf = async (p: Promise<unknown>) => { try { await p; return "no-error"; } catch (e) { return e instanceof api.AssessmentError ? e.kind : `other:${String(e)}`; } };
  try {
    clearCsrfCache();
    // start: POST with CSRF + credentials, questions sorted by position, answers parsed.
    handler = (config) => reply(201, attemptBody, config);
    const attempt = await api.assessmentApi.start("fixture lesson");
    const post = seen.find((c) => c.method === "post" && c.url?.includes("/attempts"));
    assert.equal(post?.url, "/api/v1/lessons/fixture%20lesson/assessment/attempts");
    assert.ok(post?.csrf === "tok" && post.credentials === true);
    assert.deepEqual(attempt.questions.map((q) => q.questionId), ["q1", "q2", "q3", "q4", "q5"]);
    assert.deepEqual(attempt.answers, { q1: { optionKey: "a" } });
    const fill = attempt.questions[3];
    assert.ok(fill.kind === "fill_blank" && fill.options === null);

    // GET attempt: in progress vs submitted discrimination.
    handler = (config) => reply(200, attemptBody, config);
    assert.equal((await api.assessmentApi.get(AID)).status, "in_progress");
    handler = (config) => reply(200, resultBody, config);
    const got = await api.assessmentApi.get(AID);
    assert.ok(got.status === "submitted" && got.passed && got.questions[0].explanationVi === "Vì sao");

    // PUT answers carries version + partial answers and CSRF; submit / restart carry the version.
    seen.length = 0;
    handler = (config) => reply(200, { version: 4, savedAt: "t" }, config);
    assert.equal((await api.assessmentApi.save(AID, 3, { q1: { optionKey: "b" } })).version, 4);
    handler = (config) => reply(200, resultBody, config);
    await api.assessmentApi.submit(AID, 4);
    handler = (config) => reply(201, attemptBody, config);
    await api.assessmentApi.restart(AID, 4);
    const writes = seen.filter((c) => c.method !== "get" && !c.url?.endsWith("/csrf"));
    assert.deepEqual(writes.map((c) => [c.method, c.url]), [
      ["put", `/api/v1/assessment-attempts/${AID}/answers`], ["post", `/api/v1/assessment-attempts/${AID}/submit`], ["post", `/api/v1/assessment-attempts/${AID}/restart`],
    ]);
    assert.ok(writes.every((c) => c.csrf === "tok" && c.credentials === true));
    assert.deepEqual(JSON.parse(writes[0].data as string), { version: 3, answers: { q1: { optionKey: "b" } } });
    assert.deepEqual(JSON.parse(writes[1].data as string), { version: 4 });

    // summary
    handler = (config) => reply(200, { hasAssessment: true, passed: false, best: null, latest: { attemptId: AID, scorePercent: 60, passed: false, submittedAt: "t" }, inProgressAttemptId: null }, config);
    const summary = await api.assessmentApi.summary("l");
    assert.equal(summary.latest?.scorePercent, 60);
    handler = (config) => reply(200, { hasAssessment: false, passed: false, best: null, latest: null, inProgressAttemptId: null }, config);
    assert.equal((await api.assessmentApi.summary("l")).hasAssessment, false);

    // invalid response bodies
    handler = (config) => reply(200, { ...attemptBody, questions: [{ questionId: "x", revision: 1, kind: "mystery", position: 1, promptVi: "?" }] }, config);
    assert.equal(await kindOf(api.assessmentApi.start("l")), "invalid_response");
    handler = (config) => reply(200, { version: "4" }, config);
    assert.equal(await kindOf(api.assessmentApi.save(AID, 3, {})), "invalid_response");
    handler = (config) => reply(200, { ...resultBody, scorePercent: "80" }, config);
    assert.equal(await kindOf(api.assessmentApi.submit(AID, 3)), "invalid_response");

    // every contract error code maps to a typed kind
    const cases: Array<[number, unknown, string]> = [
      [401, { code: "unauthorized" }, "unauthorized"],
      [403, { code: "lesson_not_unlocked" }, "lesson_not_unlocked"],
      [404, { code: "content_not_found" }, "content_not_found"],
      [404, { code: "attempt_not_found" }, "attempt_not_found"],
      [409, { code: "attempt_not_in_progress" }, "not_in_progress"],
      [410, { code: "attempt_expired" }, "expired"],
      [422, { code: "attempt_incomplete" }, "incomplete"],
      [400, { code: "invalid_answer" }, "invalid_answer"],
      [409, { code: "assessment_unavailable" }, "unavailable"],
      [500, { code: "boom" }, "unknown"],
    ];
    for (const [status, body, kind] of cases) {
      handler = (config) => fail(status, body, config);
      assert.equal(await kindOf(api.assessmentApi.get(AID)), kind, `${status} ${JSON.stringify(body)}`);
    }

    // version conflict carries the current AttemptView (as the body or nested); a bare AttemptView on 409 is a conflict
    for (const body of [{ code: "attempt_version_conflict", attempt: attemptBody }, { code: "attempt_version_conflict", ...attemptBody }, attemptBody]) {
      handler = (config) => fail(409, body, config);
      try { await api.assessmentApi.save(AID, 1, {}); assert.fail("expected conflict"); }
      catch (e) {
        assert.ok(e instanceof api.AssessmentError && e.kind === "version_conflict" && e.attempt?.version === 3 && e.attempt.questions.length === 5);
      }
    }
    handler = (config) => fail(409, { code: "attempt_version_conflict" }, config);
    try { await api.assessmentApi.save(AID, 1, {}); assert.fail("expected conflict"); } catch (e) { assert.ok(e instanceof api.AssessmentError && e.kind === "version_conflict" && e.attempt === null); }

    // network failure
    handler = (config) => { throw new AxiosError("offline", "ERR_NETWORK", config); };
    assert.equal(await kindOf(api.assessmentApi.get(AID)), "network");
  } finally {
    apiClient.defaults.adapter = original;
    clearCsrfCache();
  }
});
