import assert from "node:assert/strict";
import { test } from "node:test";
import { AxiosError, type AxiosAdapter } from "axios";

type Config = Parameters<AxiosAdapter>[0];
const reply = (status: number, data: unknown, config: Config) => ({ status, statusText: "OK", data, headers: {}, config });
const fail = (status: number, data: unknown, config: Config): never => {
  throw new AxiosError("Request failed", "ERR_BAD_REQUEST", config, undefined, reply(status, data, config));
};

// FIXTURES (test data only, not backend data and not learning content).
const setBody = {
  lessonSlug: "fixture-lesson",
  questions: [
    { questionId: "q9", revision: 2, kind: "typed_answer", position: 9, promptVi: "Gõ từ" },
    { questionId: "q1", revision: 1, kind: "single_choice", position: 1, promptVi: "Chọn", options: [{ key: "a", text: "A" }, { key: "b", text: "B" }] },
  ],
};

test("Practice client: validation, endpoints, CSRF, no persistence calls and typed errors", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://api.test";
  const [{ apiClient }, { clearCsrfCache }, api] = await Promise.all([import("./index"), import("./auth"), import("./practice")]);
  const original = apiClient.defaults.adapter;
  const seen: Array<{ method?: string; url?: string; csrf?: string; credentials?: boolean; data?: unknown }> = [];
  let handler: (config: Config) => unknown = (config) => reply(200, {}, config);
  apiClient.defaults.adapter = async (config) => {
    seen.push({ method: config.method, url: config.url, csrf: config.headers.get("X-CSRF-TOKEN") as string | undefined, credentials: config.withCredentials, data: config.data });
    if (config.url?.endsWith("/auth/csrf")) return reply(200, { headerName: "X-CSRF-TOKEN", token: "tok" }, config);
    return handler(config) as ReturnType<typeof reply>;
  };
  const kindOf = async (p: Promise<unknown>) => { try { await p; return "no-error"; } catch (e) { return e instanceof api.PracticeError ? e.kind : `other:${String(e)}`; } };
  const q = { questionId: "q1", revision: 1 };
  try {
    clearCsrfCache();
    // GET keeps the server (shuffled) order and never re-sorts by position.
    handler = (config) => reply(200, setBody, config);
    const set = await api.practiceApi.get("fixture lesson");
    const get = seen.find((c) => c.method === "get" && c.url?.includes("/practice"));
    assert.equal(get?.url, "/api/v1/lessons/fixture%20lesson/practice");
    assert.ok(get?.credentials === true);
    assert.deepEqual(set.questions.map((x) => x.questionId), ["q9", "q1"]);

    // POST check: body, CSRF, credentials and parsed result.
    handler = (config) => reply(200, { correct: false, correctAnswer: { optionKey: "b" }, explanationVi: "Vì sao" }, config);
    const checked = await api.practiceApi.check("fixture-lesson", q, { optionKey: "a" });
    const post = seen.find((c) => c.method === "post" && c.url?.endsWith("/practice/check"));
    assert.equal(post?.url, "/api/v1/lessons/fixture-lesson/practice/check");
    assert.ok(post?.csrf === "tok" && post.credentials === true);
    assert.deepEqual(JSON.parse(String(post?.data)), { questionId: "q1", revision: 1, answer: { optionKey: "a" } });
    assert.deepEqual(checked, { correct: false, correctAnswer: { optionKey: "b" }, explanationVi: "Vì sao" });
    handler = (config) => reply(200, { correct: true, correctAnswer: { text: "ねこ" } }, config);
    assert.deepEqual(await api.practiceApi.check("fixture-lesson", q, { text: "ねこ" }), { correct: true, correctAnswer: { text: "ねこ" }, explanationVi: null });

    // Local request validation: nothing is sent.
    const before = seen.length;
    assert.equal(await kindOf(api.practiceApi.check("fixture-lesson", { questionId: "", revision: 1 }, { optionKey: "a" })), "invalid_answer");
    assert.equal(await kindOf(api.practiceApi.check("fixture-lesson", { questionId: "q1", revision: 1.5 }, { optionKey: "a" })), "invalid_answer");
    assert.equal(await kindOf(api.practiceApi.check("fixture-lesson", q, { text: "   " })), "invalid_answer");
    assert.equal(await kindOf(api.practiceApi.check("fixture-lesson", q, { nope: 1 } as never)), "invalid_answer");
    assert.equal(seen.length, before, "invalid requests never reach the network");

    // Response validation.
    handler = (config) => reply(200, { questions: [] }, config);
    assert.equal(await kindOf(api.practiceApi.get("fixture-lesson")), "invalid_response");
    handler = (config) => reply(200, { lessonSlug: "x", questions: [{ questionId: "q1", kind: "mystery" }] }, config);
    assert.equal(await kindOf(api.practiceApi.get("fixture-lesson")), "invalid_response");
    handler = (config) => reply(200, { correct: "yes" }, config);
    assert.equal(await kindOf(api.practiceApi.check("fixture-lesson", q, { optionKey: "a" })), "invalid_response");
    handler = (config) => reply(200, { correct: true, correctAnswer: { weird: 1 } }, config);
    assert.equal(await kindOf(api.practiceApi.check("fixture-lesson", q, { optionKey: "a" })), "invalid_response");

    // Typed errors by code and by status.
    const cases: Array<[number, string | undefined, string]> = [
      [400, "invalid_answer", "invalid_answer"], [404, "content_not_found", "content_not_found"], [404, "question_not_in_lesson", "question_not_in_lesson"],
      [409, "assessment_unavailable", "unavailable"], [403, "lesson_not_unlocked", "lesson_not_unlocked"], [401, undefined, "unauthorized"],
      [403, undefined, "lesson_not_unlocked"], [404, undefined, "content_not_found"], [500, undefined, "unknown"],
    ];
    for (const [status, code, kind] of cases) {
      handler = (config) => fail(status, code ? { code, message: "m" } : {}, config);
      assert.equal(await kindOf(api.practiceApi.check("fixture-lesson", q, { optionKey: "a" })), kind, `${status} ${code ?? ""}`);
      assert.equal(await kindOf(api.practiceApi.get("fixture-lesson")), kind, `get ${status} ${code ?? ""}`);
    }
    handler = () => { throw new AxiosError("Network Error", "ERR_NETWORK"); };
    assert.equal(await kindOf(api.practiceApi.get("fixture-lesson")), "network");

    // Nothing but the GET and the single check POST is ever used: no attempt, save or submit route.
    const urls = seen.filter((c) => !c.url?.endsWith("/auth/csrf")).map((c) => `${c.method} ${c.url}`);
    assert.ok(urls.every((u) => /^(get \/api\/v1\/lessons\/[^/]+\/practice|post \/api\/v1\/lessons\/[^/]+\/practice\/check)$/.test(u)), urls.join("\n"));
  } finally {
    apiClient.defaults.adapter = original;
    clearCsrfCache();
  }
});
