package com.nichigo.api.assessment;

import com.nichigo.api.guest.GuestService;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.random.RandomGenerator;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * JPN-032 BE-2 attempts API. Requires PostgreSQL (DB_URL pointing at an isolated jpn021_ schema).
 * Content is inserted directly as sealed, published, Rights-cleared revisions so each test controls its own bank.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(AssessmentAttemptsIntegrationTest.TestBeans.class)
class AssessmentAttemptsIntegrationTest {
    static final Instant T0 = Instant.parse("2026-12-01T03:00:00Z");
    static final List<AssessmentPassListener.PassedAssessment> PASSES = new CopyOnWriteArrayList<>();
    static final AtomicBoolean FAIL = new AtomicBoolean();
    final List<AssessmentPassListener.PassedAssessment> passes = PASSES;
    final AtomicBoolean failListener = FAIL;

    @TestConfiguration
    static class TestBeans {
        @Bean @Primary AdjustableClock adjustableClock() { return new AdjustableClock(); }
        @Bean @Primary RandomGenerator seededRandom() { return new Random(20261202L); }
        @Bean AssessmentPassListener recordingListener() {
            return event -> {
                if (FAIL.get()) throw new IllegalStateException("listener failure");
                PASSES.add(event);
            };
        }
    }

    static class AdjustableClock extends Clock {
        private final AtomicReference<Instant> now = new AtomicReference<>(T0);
        void set(Instant value) { now.set(value); }
        Instant get() { return now.get(); }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now.get(); }
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate db;
    @Autowired AdjustableClock clock;
    @Autowired ObjectMapper json;
    @Autowired GuestService guests;
    @Autowired AssessmentAttemptService service;

    @BeforeEach void resetClock() { clock.set(T0); }

    // ------------------------------------------------------------------ fixtures

    record Fx(String slug, UUID lessonId, List<UUID> questionIds, List<UUID> questionRights, UUID lessonRights) {}
    record Who(Cookie guest, String email) {}


    private String payload(String kind) {
        return switch (kind) {
            case "single_choice" -> """
                    {"promptVi":"Chon chu a","promptJa":"あ","explanationVi":"EXPL-SECRET-choice",
                     "options":[{"key":"ans-a","text":"あ"},{"key":"ans-b","text":"い"},{"key":"ans-c","text":"う"}],
                     "correctOptionKey":"ans-a"}""";
            case "matching_pairs" -> """
                    {"promptVi":"Noi cac chu","explanationVi":"EXPL-SECRET-match",
                     "pairs":[{"key":"pair-1","left":"あ","right":"a"},{"key":"pair-2","left":"い","right":"i"},
                              {"key":"pair-3","left":"う","right":"u"}]}""";
            case "fill_text" -> """
                    {"promptVi":"Dien chu","explanationVi":"EXPL-SECRET-filltext","textJa":"あ［＿］",
                     "acceptedAnswers":["ゆう"]}""";
            case "fill_choice" -> """
                    {"promptVi":"Chon chu dien","explanationVi":"EXPL-SECRET-fillchoice","textJa":"［＿］え",
                     "options":[{"key":"ans-x","text":"い"},{"key":"ans-y","text":"う"}],"correctOptionKey":"ans-x"}""";
            case "ordering" -> """
                    {"promptVi":"Sap xep","explanationVi":"EXPL-SECRET-order",
                     "segments":[{"key":"seg-1","text":"あ"},{"key":"seg-2","text":"い"},{"key":"seg-3","text":"う"}]}""";
            case "typed_answer" -> """
                    {"promptVi":"Go cach doc","explanationVi":"EXPL-SECRET-typed","acceptedAnswers":["ひみつ"]}""";
            default -> throw new IllegalArgumentException(kind);
        };
    }

    private static String kindOf(String variant) {
        return switch (variant) { case "fill_text", "fill_choice" -> "fill_blank"; default -> variant; };
    }

    private UUID rights(String status) {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO content_rights(id,origin_kind,source_label,attribution,permission_basis,evidence_ref,clearance_status) "
                + "VALUES(?,'original','Nichigo','Nichigo','original work','private-evidence',?)", id, status);
        return id;
    }

    private static final List<String> SIX = List.of("single_choice", "matching_pairs", "fill_text", "fill_choice",
            "ordering", "typed_answer");

    /** A published Lesson whose assessment draws {@code size} questions from a bank of the given variants. */
    private Fx lesson(int size, List<String> variants) {
        UUID lessonRights = rights("cleared");
        UUID lessonId = UUID.randomUUID();
        String slug = "assess-" + lessonId;
        db.update("INSERT INTO lessons(id,stable_key,slug,title_vi,rights_id) VALUES(?,?,?,?,?)", lessonId, slug, slug, "Lesson", lessonRights);
        db.update("INSERT INTO lesson_revisions(lesson_id,revision,title_vi,rights_id) VALUES(?,1,'Lesson',?)", lessonId, lessonRights);
        List<UUID> questionIds = new ArrayList<>(), questionRights = new ArrayList<>();
        if (!variants.isEmpty()) {
            db.update("INSERT INTO lesson_revision_assessments(lesson_id,lesson_revision,size,pass_percent) VALUES(?,1,?,80)", lessonId, size);
        }
        int position = 1;
        for (String variant : variants) {
            UUID q = UUID.randomUUID(), r = rights("cleared");
            String kind = kindOf(variant);
            db.update("INSERT INTO questions(id,stable_key,kind,payload,rights_id) VALUES(?,?,?,?::jsonb,?)", q, "q-" + q, kind, payload(variant), r);
            db.update("INSERT INTO question_revisions(question_id,revision,kind,payload,rights_id) VALUES(?,1,?,?::jsonb,?)", q, kind, payload(variant), r);
            db.update("UPDATE question_revisions SET sealed_at=now() WHERE question_id=? AND revision=1", q);
            db.update("UPDATE questions SET published_revision=1 WHERE id=?", q);
            db.update("INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES(?,1,?,?,1)",
                    lessonId, position++, q);
            questionIds.add(q);
            questionRights.add(r);
        }
        db.update("UPDATE lesson_revisions SET sealed_at=now() WHERE lesson_id=? AND revision=1", lessonId);
        db.update("UPDATE lessons SET published_revision=1 WHERE id=?", lessonId);
        return new Fx(slug, lessonId, questionIds, questionRights, lessonRights);
    }

    private Cookie newGuest() throws Exception {
        MvcResult result = mvc.perform(post("/api/v1/guest/session").with(csrf())).andExpect(status().isCreated()).andReturn();
        String raw = result.getResponse().getHeader("Set-Cookie");
        return new Cookie(GuestService.COOKIE, raw.split(";", 2)[0].split("=", 2)[1]);
    }

    private Who unlockedGuest(Fx fx) throws Exception {
        Cookie cookie = newGuest();
        mvc.perform(post("/api/v1/lessons/" + fx.slug() + "/unlock").with(csrf()).cookie(cookie)).andExpect(status().isOk());
        return new Who(cookie, null);
    }

    private Who newUser() {
        String email = "assess-" + UUID.randomUUID() + "@example.test";
        db.update("INSERT INTO users(id,email,password_hash) VALUES(?,?,'unused')", UUID.randomUUID(), email);
        return new Who(null, email);
    }

    private MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder builder, Who who, boolean withCsrf) {
        if (who.guest() != null) builder.cookie(who.guest());
        if (who.email() != null) builder.with(user(who.email()));
        if (withCsrf) builder.with(csrf());
        return builder;
    }

    private MvcResult start(Fx fx, Who who, int expectedStatus) throws Exception {
        return mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/assessment/attempts"), who, true))
                .andExpect(status().is(expectedStatus)).andReturn();
    }

    private JsonNode view(Fx fx, Who who, int expectedStatus) throws Exception {
        return body(start(fx, who, expectedStatus));
    }

    private JsonNode body(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private MvcResult getAttempt(String id, Who who, int expectedStatus) throws Exception {
        return mvc.perform(as(get("/api/v1/assessment-attempts/" + id), who, false)).andExpect(status().is(expectedStatus)).andReturn();
    }

    private MvcResult putAnswers(String id, Who who, String content, int expectedStatus) throws Exception {
        return mvc.perform(as(put("/api/v1/assessment-attempts/" + id + "/answers"), who, true)
                .contentType("application/json").content(content)).andExpect(status().is(expectedStatus)).andReturn();
    }

    private MvcResult restart(String id, Who who, String content, int expectedStatus) throws Exception {
        return mvc.perform(as(post("/api/v1/assessment-attempts/" + id + "/restart"), who, true)
                .contentType("application/json").content(content)).andExpect(status().is(expectedStatus)).andReturn();
    }

    private String save(int version, String questionId, ObjectNode answer) {
        ObjectNode root = json.createObjectNode().put("version", version);
        root.putObject("answers").set(questionId, answer);
        return root.toString();
    }

    /** A well-formed answer for the question as the client sees it. */
    private ObjectNode validAnswer(JsonNode q) {
        ObjectNode a = json.createObjectNode();
        switch (q.path("kind").asText()) {
            case "single_choice" -> a.put("optionKey", q.path("options").get(0).path("key").asText());
            case "fill_blank" -> {
                if (q.has("options")) a.put("optionKey", q.path("options").get(0).path("key").asText());
                else a.put("text", "い");
            }
            case "typed_answer" -> a.put("text", "あい");
            case "ordering" -> {
                var order = a.putArray("order");
                q.path("segments").forEach(s -> order.add(s.path("key").asText()));
            }
            case "matching_pairs" -> {
                var pairs = a.putArray("pairs");
                for (int i = 0; i < q.path("pairsLeft").size(); i++)
                    pairs.addObject().put("leftKey", q.path("pairsLeft").get(i).path("key").asText())
                            .put("rightKey", q.path("pairsRight").get(i).path("key").asText());
            }
            default -> fail();
        }
        return a;
    }

    private JsonNode questionOfKind(JsonNode view, String kind, boolean withOptions) {
        for (JsonNode q : view.path("questions"))
            if (q.path("kind").asText().equals(kind) && (!kind.equals("fill_blank") || q.has("options") == withOptions)) return q;
        throw new AssertionError("no question of kind " + kind);
    }

    private int count(String sql, Object... args) { return db.queryForObject(sql, Integer.class, args); }

    private String statusOf(String attemptId) {
        return db.queryForObject("SELECT status FROM assessment_attempts WHERE id=?", String.class, UUID.fromString(attemptId));
    }

    // ------------------------------------------------------------------ start / resume / access

    @Test void startCreatesThenResumesAndRequiresCsrfAndAnActor() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/assessment/attempts"), user, false)).andExpect(status().isForbidden());
        JsonNode created = view(fx, user, 201);
        assertEquals("in_progress", created.path("status").asText());
        assertEquals(1, created.path("version").asInt());
        assertEquals(fx.slug(), created.path("lessonSlug").asText());
        assertEquals(T0.toString(), created.path("startedAt").asText());
        assertEquals(T0.plus(Duration.ofDays(7)).toString(), created.path("expiresAt").asText());
        assertEquals(5, created.path("questions").size());
        assertEquals(0, created.path("answers").size());
        for (int i = 0; i < 5; i++) assertEquals(i + 1, created.path("questions").get(i).path("position").asInt());
        // Starting again resumes the same attempt with 200.
        JsonNode resumed = view(fx, user, 200);
        assertEquals(created.path("attemptId").asText(), resumed.path("attemptId").asText());
        assertEquals(created.path("questions"), resumed.path("questions"));
        assertEquals(1, count("SELECT count(*) FROM assessment_attempts WHERE lesson_id=?", fx.lessonId()));
        // No actor at all.
        mvc.perform(post("/api/v1/lessons/" + fx.slug() + "/assessment/attempts").with(csrf())).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/lessons/" + fx.slug() + "/assessment/summary")).andExpect(status().isUnauthorized());
    }

    @Test void guestNeedsTheLessonUnlockButAUserDoesNot() throws Exception {
        Fx fx = lesson(5, SIX);
        Who locked = new Who(newGuest(), null);
        MvcResult denied = start(fx, locked, 403);
        assertEquals("lesson_not_unlocked", body(denied).path("code").asText());
        assertEquals(0, count("SELECT count(*) FROM assessment_attempts WHERE lesson_id=?", fx.lessonId()));
        mvc.perform(get("/api/v1/lessons/" + fx.slug() + "/assessment/summary").cookie(locked.guest())).andExpect(status().isForbidden());
        view(fx, unlockedGuest(fx), 201);
        view(fx, newUser(), 201);
    }

    @Test void missingLessonLessonWithoutAssessmentAndUnavailableAssessmentAreNotFound() throws Exception {
        Who user = newUser();
        mvc.perform(as(post("/api/v1/lessons/no-such-lesson/assessment/attempts"), user, true)).andExpect(status().isNotFound())
                .andExpect(r -> assertEquals("content_not_found", body(r).path("code").asText()));
        Fx none = lesson(5, List.of());
        assertEquals("content_not_found", body(start(none, user, 404)).path("code").asText());
        Fx fx = lesson(5, SIX);
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", fx.questionRights().get(2));
        assertEquals("content_not_found", body(start(fx, user, 404)).path("code").asText());
        assertEquals(0, count("SELECT count(*) FROM assessment_attempts WHERE lesson_id=?", fx.lessonId()));
    }

    @Test void concurrentStartsCreateExactlyOneInProgressAttempt() throws Exception {
        Fx fx = lesson(5, SIX);
        Who who = unlockedGuest(fx);
        int threads = 6;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads), go = new CountDownLatch(1);
        List<Future<Integer>> results = new ArrayList<>();
        for (int i = 0; i < threads; i++) {
            results.add(pool.submit(() -> {
                ready.countDown();
                go.await();
                MvcResult r = mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/assessment/attempts"), who, true)).andReturn();
                return r.getResponse().getStatus();
            }));
        }
        ready.await();
        go.countDown();
        int created = 0, resumed = 0;
        for (Future<Integer> f : results) {
            int s = f.get(30, TimeUnit.SECONDS);
            if (s == 201) created++; else if (s == 200) resumed++; else fail("unexpected status " + s);
        }
        pool.shutdownNow();
        assertEquals(1, created);
        assertEquals(threads - 1, resumed);
        assertEquals(1, count("SELECT count(*) FROM assessment_attempts WHERE lesson_id=? AND status='in_progress'", fx.lessonId()));
    }

    @Test void theDatabaseRefusesASecondOpenAttemptForTheSameActorAndLesson() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        view(fx, user, 201);
        UUID userId = db.queryForObject("SELECT user_id FROM assessment_attempts WHERE lesson_id=?", UUID.class, fx.lessonId());
        assertThrows(DataAccessException.class, () -> db.update(
                "INSERT INTO assessment_attempts(id,user_id,lesson_id,lesson_revision,started_at,expires_at) VALUES(?,?,?,1,now(),now()+interval '7 days')",
                UUID.randomUUID(), userId, fx.lessonId()));
        // Neither actor column, nor both, is refused as well.
        assertThrows(DataAccessException.class, () -> db.update(
                "INSERT INTO assessment_attempts(id,lesson_id,lesson_revision,started_at,expires_at) VALUES(?,?,1,now(),now()+interval '7 days')",
                UUID.randomUUID(), fx.lessonId()));
    }

    // ------------------------------------------------------------------ selection

    @Test void selectionDrawsDistinctQuestionsAndIsStoredOnTheAttempt() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        List<UUID> drawn = db.queryForList("SELECT question_id FROM assessment_attempt_questions WHERE attempt_id=? ORDER BY position",
                UUID.class, UUID.fromString(id));
        assertEquals(5, drawn.size());
        assertEquals(5, new HashSet<>(drawn).size(), "no repeats while the bank is large enough");
        assertTrue(fx.questionIds().containsAll(drawn));
        Set<String> clientIds = new HashSet<>();
        for (JsonNode q : view.path("questions")) {
            assertEquals(1, q.path("revision").asInt());
            clientIds.add(q.path("questionId").asText());
        }
        assertEquals(5, clientIds.size());
        // The client-visible identity is the attempt-scoped id, never the canonical Question id.
        for (UUID canonical : fx.questionIds()) assertFalse(clientIds.contains(canonical.toString()));
        assertEquals(view.path("questions"), body(getAttempt(id, user, 200)).path("questions"), "the layout never changes");
        assertEquals(1, count("SELECT count(DISTINCT lesson_revision) FROM assessment_attempts WHERE id=?", UUID.fromString(id)));
    }

    @Test void aBankSmallerThanTheSizeReusesQuestions() throws Exception {
        Fx fx = lesson(5, List.of("single_choice", "typed_answer"));
        JsonNode view = view(fx, newUser(), 201);
        assertEquals(5, view.path("questions").size());
        Set<String> ids = new HashSet<>();
        view.path("questions").forEach(q -> ids.add(q.path("questionId").asText()));
        assertEquals(5, ids.size(), "each slot has its own identity even when a Question repeats");
        var perQuestion = db.queryForList("SELECT count(*) FROM assessment_attempt_questions WHERE attempt_id=? GROUP BY question_id ORDER BY 1",
                Integer.class, UUID.fromString(view.path("attemptId").asText()));
        assertEquals(List.of(2, 3), perQuestion);
    }

    // ------------------------------------------------------------------ no leakage

    @Test void noResponseRevealsKeysAnswersOrExplanations() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        List<String> bodies = new ArrayList<>();
        MvcResult started = start(fx, user, 201);
        bodies.add(started.getResponse().getContentAsString(StandardCharsets.UTF_8));
        JsonNode view = body(started);
        String id = view.path("attemptId").asText();
        MvcResult saved = putAnswers(id, user, save(1, view.path("questions").get(0).path("questionId").asText(),
                validAnswer(view.path("questions").get(0))), 200);
        bodies.add(saved.getResponse().getContentAsString(StandardCharsets.UTF_8));
        bodies.add(getAttempt(id, user, 200).getResponse().getContentAsString(StandardCharsets.UTF_8));
        MvcResult conflict = putAnswers(id, user, save(1, view.path("questions").get(0).path("questionId").asText(),
                validAnswer(view.path("questions").get(0))), 409);
        bodies.add(conflict.getResponse().getContentAsString(StandardCharsets.UTF_8));
        bodies.add(mvc.perform(as(get("/api/v1/lessons/" + fx.slug() + "/assessment/summary"), user, false))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));
        bodies.add(restart(id, user, "{\"version\":2}", 201).getResponse().getContentAsString(StandardCharsets.UTF_8));
        for (String text : bodies) {
            for (String forbidden : List.of("correctOptionKey", "acceptedAnswers", "explanationVi", "EXPL-SECRET", "ans-",
                    "pair-", "seg-", "ゆう", "ひみつ", "correctAnswer", "\"correct\""))
                assertFalse(text.contains(forbidden), forbidden + " leaked in " + text);
            for (UUID q : fx.questionIds()) assertFalse(text.contains(q.toString()), "canonical question id leaked");
        }
        // Every key a client may use is an opaque per-attempt key.
        for (JsonNode q : view.path("questions"))
            for (String field : List.of("options", "pairsLeft", "pairsRight", "segments"))
                for (JsonNode choice : q.path(field)) assertTrue(choice.path("key").asText().matches("k[0-9a-f]{8}"), choice.toString());
        JsonNode matching = questionOfKind(view, "matching_pairs", false);
        Set<String> all = new HashSet<>();
        matching.path("pairsLeft").forEach(c -> all.add(c.path("key").asText()));
        matching.path("pairsRight").forEach(c -> all.add(c.path("key").asText()));
        assertEquals(6, all.size(), "left and right keys are independent opaque keys");
        // Kind specific shapes.
        assertEquals("あ［＿］", questionOfKind(view, "fill_blank", false).path("textJa").asText());
        assertFalse(questionOfKind(view, "fill_blank", false).has("options"));
        assertEquals(2, questionOfKind(view, "fill_blank", true).path("options").size());
        assertEquals("あ", questionOfKind(view, "single_choice", false).path("promptJa").asText());
        assertEquals(3, questionOfKind(view, "ordering", false).path("segments").size());
        assertFalse(questionOfKind(view, "typed_answer", false).has("options"));
    }

    // ------------------------------------------------------------------ read isolation

    @Test void anotherActorOrAnUnknownIdSeesNotFound() throws Exception {
        Fx fx = lesson(5, SIX);
        Who owner = newUser(), other = newUser();
        JsonNode view = view(fx, owner, 201);
        String id = view.path("attemptId").asText();
        assertEquals("attempt_not_found", body(getAttempt(id, other, 404)).path("code").asText());
        assertEquals("attempt_not_found", body(getAttempt(id, new Who(newGuest(), null), 404)).path("code").asText());
        assertEquals("attempt_not_found", body(getAttempt(UUID.randomUUID().toString(), owner, 404)).path("code").asText());
        assertEquals("attempt_not_found", body(getAttempt("not-a-uuid", owner, 404)).path("code").asText());
        String q = view.path("questions").get(0).path("questionId").asText();
        assertEquals("attempt_not_found", body(putAnswers(id, other, save(1, q, validAnswer(view.path("questions").get(0))), 404)).path("code").asText());
        assertEquals("attempt_not_found", body(restart(id, other, "{\"version\":1}", 404)).path("code").asText());
        mvc.perform(get("/api/v1/assessment-attempts/" + id)).andExpect(status().isUnauthorized());
        assertEquals("in_progress", statusOf(id));
    }

    // ------------------------------------------------------------------ autosave

    @Test void autosaveMergesBumpsTheVersionAndSlidesTheExpiry() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        JsonNode q0 = view.path("questions").get(0), q1 = view.path("questions").get(1);

        clock.set(T0.plus(Duration.ofDays(2)));
        JsonNode first = body(putAnswers(id, user, save(1, q0.path("questionId").asText(), validAnswer(q0)), 200));
        assertEquals(2, first.path("version").asInt());
        assertEquals(clock.get().toString(), first.path("savedAt").asText());
        clock.set(T0.plus(Duration.ofDays(3)));
        JsonNode second = body(putAnswers(id, user, save(2, q1.path("questionId").asText(), validAnswer(q1)), 200));
        assertEquals(3, second.path("version").asInt());

        JsonNode current = body(getAttempt(id, user, 200));
        assertEquals(3, current.path("version").asInt());
        assertEquals(2, current.path("answers").size(), "partial saves merge");
        assertEquals(validAnswer(q0), current.path("answers").path(q0.path("questionId").asText()));
        assertEquals(T0.plus(Duration.ofDays(10)).toString(), current.path("expiresAt").asText(), "7 days after the last save");

        // Re-answering replaces only that answer.
        ObjectNode replacement = validAnswer(q0);
        if (replacement.has("optionKey")) replacement.put("optionKey", q0.path("options").get(1).path("key").asText());
        else if (replacement.has("text")) replacement.put("text", "う");
        else if (replacement.has("order")) { var rev = json.createArrayNode(); for (int i = replacement.path("order").size() - 1; i >= 0; i--) rev.add(replacement.path("order").get(i)); replacement.set("order", rev); }
        else { var pairs = json.createArrayNode(); var l = q0.path("pairsLeft"); var r = q0.path("pairsRight"); for (int i = 0; i < l.size(); i++) pairs.addObject().put("leftKey", l.get(i).path("key").asText()).put("rightKey", r.get((i + 1) % r.size()).path("key").asText()); replacement.set("pairs", pairs); }
        putAnswers(id, user, save(3, q0.path("questionId").asText(), replacement), 200);
        current = body(getAttempt(id, user, 200));
        assertEquals(4, current.path("version").asInt());
        assertEquals(2, current.path("answers").size());
        assertEquals(replacement, current.path("answers").path(q0.path("questionId").asText()));
        assertEquals(validAnswer(q1), current.path("answers").path(q1.path("questionId").asText()));
        assertEquals(2, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=?", UUID.fromString(id)));
    }

    @Test void aStaleVersionIsRejectedWithTheServerState() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        JsonNode q0 = view.path("questions").get(0), q1 = view.path("questions").get(1);
        putAnswers(id, user, save(1, q0.path("questionId").asText(), validAnswer(q0)), 200);
        JsonNode conflict = body(putAnswers(id, user, save(1, q1.path("questionId").asText(), validAnswer(q1)), 409));
        assertEquals("attempt_version_conflict", conflict.path("code").asText());
        assertTrue(conflict.path("message").isTextual());
        assertEquals(id, conflict.path("attempt").path("attemptId").asText());
        assertEquals(2, conflict.path("attempt").path("version").asInt());
        assertEquals(1, conflict.path("attempt").path("answers").size());
        assertEquals(6, conflict.path("attempt").path("questions").size());
        assertEquals(1, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=?", UUID.fromString(id)), "nothing was written");
        putAnswers(id, user, save(99, q1.path("questionId").asText(), validAnswer(q1)), 409);
        assertEquals(2, body(getAttempt(id, user, 200)).path("version").asInt());
    }

    @Test void invalidAnswersAreRejectedPerKindWithoutWritingAnything() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        JsonNode choice = questionOfKind(view, "single_choice", false), match = questionOfKind(view, "matching_pairs", false),
                text = questionOfKind(view, "fill_blank", false), pick = questionOfKind(view, "fill_blank", true),
                order = questionOfKind(view, "ordering", false), typed = questionOfKind(view, "typed_answer", false);
        List<String[]> bad = List.of(
                new String[]{choice.path("questionId").asText(), "{\"optionKey\":\"ans-a\"}"},          // authored key, not an attempt key
                new String[]{choice.path("questionId").asText(), "{\"optionKey\":\"nope\"}"},
                new String[]{choice.path("questionId").asText(), "{\"text\":\"あ\"}"},
                new String[]{choice.path("questionId").asText(), "{\"optionKey\":\"" + choice.path("options").get(0).path("key").asText() + "\",\"extra\":1}"},
                new String[]{choice.path("questionId").asText(), "{\"optionKey\":7}"},
                new String[]{choice.path("questionId").asText(), "\"text\""},
                new String[]{pick.path("questionId").asText(), "{\"text\":\"い\"}"},                       // choice variant needs optionKey
                new String[]{text.path("questionId").asText(), "{\"optionKey\":\"x\"}"},                 // text variant needs text
                new String[]{text.path("questionId").asText(), "{\"text\":\"   \"}"},
                new String[]{text.path("questionId").asText(), "{\"text\":\"" + "あ".repeat(201) + "\"}"},
                new String[]{typed.path("questionId").asText(), "{\"text\":\"a\\u0000b\"}"},
                new String[]{typed.path("questionId").asText(), "{\"text\":null}"},
                new String[]{order.path("questionId").asText(), "{\"order\":[]}"},
                new String[]{order.path("questionId").asText(), "{\"order\":[\"" + order.path("segments").get(0).path("key").asText() + "\"]}"},
                new String[]{order.path("questionId").asText(), "{\"order\":[\"" + order.path("segments").get(0).path("key").asText() + "\",\""
                        + order.path("segments").get(0).path("key").asText() + "\",\"" + order.path("segments").get(1).path("key").asText() + "\"]}"},
                new String[]{order.path("questionId").asText(), "{\"order\":[\"seg-1\",\"seg-2\",\"seg-3\"]}"},
                new String[]{match.path("questionId").asText(), "{\"pairs\":[]}"},
                new String[]{match.path("questionId").asText(), "{\"pairs\":[{\"leftKey\":\"" + match.path("pairsLeft").get(0).path("key").asText()
                        + "\",\"rightKey\":\"" + match.path("pairsLeft").get(1).path("key").asText() + "\"}]}"},  // right side must use right keys
                new String[]{match.path("questionId").asText(), duplicatedPairs(match)},
                new String[]{match.path("questionId").asText(), "{\"pairs\":[{\"leftKey\":\"p1\",\"rightKey\":\"p1\"}]}"});
        for (String[] attempt : bad) {
            MvcResult result = putAnswers(id, user, "{\"version\":1,\"answers\":{\"" + attempt[0] + "\":" + attempt[1] + "}}", 400);
            assertEquals("invalid_answer", body(result).path("code").asText(), attempt[1]);
        }
        // Unknown question, canonical id, non-object answers, malformed bodies and a missing or bad version.
        putAnswers(id, user, "{\"version\":1,\"answers\":{\"" + UUID.randomUUID() + "\":{\"text\":\"a\"}}}", 400);
        putAnswers(id, user, "{\"version\":1,\"answers\":{\"" + fx.questionIds().get(0) + "\":{\"text\":\"a\"}}}", 400);
        putAnswers(id, user, "{\"version\":1,\"answers\":{\"nope\":{\"text\":\"a\"}}}", 400);
        assertEquals("invalid_request", body(putAnswers(id, user, "{\"version\":1,\"answers\":{}}", 400)).path("code").asText());
        assertEquals("invalid_request", body(putAnswers(id, user, "{\"version\":1}", 400)).path("code").asText());
        assertEquals("invalid_request", body(putAnswers(id, user, "{\"answers\":{\"" + typed.path("questionId").asText() + "\":{\"text\":\"a\"}}}", 400)).path("code").asText());
        assertEquals("invalid_request", body(putAnswers(id, user, "{\"version\":\"1\",\"answers\":{}}", 400)).path("code").asText());
        assertEquals("invalid_request", body(putAnswers(id, user, "{not json", 400)).path("code").asText());
        // One bad answer in a batch rejects the whole batch.
        ObjectNode batch = json.createObjectNode().put("version", 1);
        batch.putObject("answers").set(typed.path("questionId").asText(), json.createObjectNode().put("text", "あい"));
        ((ObjectNode) batch.path("answers")).set(choice.path("questionId").asText(), json.createObjectNode().put("optionKey", "nope"));
        putAnswers(id, user, batch.toString(), 400);
        assertEquals(0, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=?", UUID.fromString(id)));
        assertEquals(1, body(getAttempt(id, user, 200)).path("version").asInt());
        // And each kind accepts its well-formed answer.
        for (JsonNode q : view.path("questions")) {
            int version = body(getAttempt(id, user, 200)).path("version").asInt();
            putAnswers(id, user, save(version, q.path("questionId").asText(), validAnswer(q)), 200);
        }
        assertEquals(7, body(getAttempt(id, user, 200)).path("version").asInt());
        assertEquals(6, body(getAttempt(id, user, 200)).path("answers").size());
    }

    private String duplicatedPairs(JsonNode match) {
        String l0 = match.path("pairsLeft").get(0).path("key").asText();
        String l1 = match.path("pairsLeft").get(1).path("key").asText();
        String l2 = match.path("pairsLeft").get(2).path("key").asText();
        String r0 = match.path("pairsRight").get(0).path("key").asText();
        String r1 = match.path("pairsRight").get(1).path("key").asText();
        return "{\"pairs\":[{\"leftKey\":\"" + l0 + "\",\"rightKey\":\"" + r0 + "\"},{\"leftKey\":\"" + l1 + "\",\"rightKey\":\"" + r0
                + "\"},{\"leftKey\":\"" + l2 + "\",\"rightKey\":\"" + r1 + "\"}]}";
    }

    // ------------------------------------------------------------------ restart

    @Test void restartAbandonsTheOldAttemptAndStartsAFreshOne() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        JsonNode first = view(fx, user, 201);
        String firstId = first.path("attemptId").asText();
        JsonNode q0 = first.path("questions").get(0);
        putAnswers(firstId, user, save(1, q0.path("questionId").asText(), validAnswer(q0)), 200);

        JsonNode stale = body(restart(firstId, user, "{\"version\":1}", 409));
        assertEquals("attempt_version_conflict", stale.path("code").asText());
        assertEquals(2, stale.path("attempt").path("version").asInt());
        assertEquals("in_progress", statusOf(firstId));
        restart(firstId, user, "{}", 400);
        restart(firstId, user, "{\"version\":0}", 400);

        JsonNode second = body(restart(firstId, user, "{\"version\":2}", 201));
        assertNotEquals(firstId, second.path("attemptId").asText());
        assertEquals(1, second.path("version").asInt());
        assertEquals(0, second.path("answers").size());
        assertEquals(5, second.path("questions").size());
        assertEquals("abandoned", statusOf(firstId));
        assertEquals("in_progress", statusOf(second.path("attemptId").asText()));
        assertEquals("attempt_not_in_progress", body(getAttempt(firstId, user, 409)).path("code").asText());
        assertEquals("attempt_not_in_progress", body(restart(firstId, user, "{\"version\":2}", 409)).path("code").asText());
        assertEquals("attempt_not_in_progress", body(putAnswers(firstId, user, save(2, q0.path("questionId").asText(), validAnswer(q0)), 409)).path("code").asText());
        // The old attempt is still there, unchanged, and start now resumes the new one.
        assertEquals(1, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=?", UUID.fromString(firstId)));
        assertEquals(second.path("attemptId").asText(), view(fx, user, 200).path("attemptId").asText());
        assertEquals(1, count("SELECT count(*) FROM assessment_attempts WHERE lesson_id=? AND status='in_progress'", fx.lessonId()));
    }

    // ------------------------------------------------------------------ expiry

    @Test void anAttemptExpiresSevenDaysAfterStartWhenNothingWasSaved() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        String id = view(fx, user, 201).path("attemptId").asText();
        clock.set(T0.plus(Duration.ofDays(7)).minusSeconds(1));
        getAttempt(id, user, 200);
        clock.set(T0.plus(Duration.ofDays(7)));
        MvcResult gone = getAttempt(id, user, 410);
        assertEquals("attempt_expired", body(gone).path("code").asText());
        assertEquals("expired", statusOf(id));
        assertEquals("attempt_expired", body(getAttempt(id, user, 410)).path("code").asText());
        putAnswers(id, user, "{\"version\":1,\"answers\":{\"" + UUID.randomUUID() + "\":{}}}", 410);
        restart(id, user, "{\"version\":1}", 410);
        // Starting again creates a fresh attempt.
        JsonNode fresh = view(fx, user, 201);
        assertNotEquals(id, fresh.path("attemptId").asText());
        assertEquals(clock.get().plus(Duration.ofDays(7)).toString(), fresh.path("expiresAt").asText());
    }

    @Test void aSaveExtendsTheLifetimeAndAnExpiredWriteIsRefused() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        JsonNode q0 = view.path("questions").get(0);
        clock.set(T0.plus(Duration.ofDays(6)));
        putAnswers(id, user, save(1, q0.path("questionId").asText(), validAnswer(q0)), 200);
        clock.set(T0.plus(Duration.ofDays(12)));
        getAttempt(id, user, 200);
        clock.set(T0.plus(Duration.ofDays(13)));
        assertEquals("attempt_expired", body(putAnswers(id, user, save(2, q0.path("questionId").asText(), validAnswer(q0)), 410)).path("code").asText());
        assertEquals("expired", statusOf(id));
        assertEquals(1, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=?", UUID.fromString(id)));
    }

    @Test void theSweepMarksStaleAttemptsExpiredAndLeavesFreshOnes() throws Exception {
        Fx fx = lesson(5, SIX);
        Who stale = newUser(), fresh = newUser();
        String staleId = view(fx, stale, 201).path("attemptId").asText();
        clock.set(T0.plus(Duration.ofDays(6)));
        String freshId = view(fx, fresh, 201).path("attemptId").asText();
        clock.set(T0.plus(Duration.ofDays(7)).plusSeconds(1));
        assertTrue(service.expireStale() >= 1);
        assertEquals("expired", statusOf(staleId));
        assertEquals("in_progress", statusOf(freshId));
        assertNotNull(db.queryForObject("SELECT ended_at FROM assessment_attempts WHERE id=?", java.sql.Timestamp.class, UUID.fromString(staleId)));
        assertEquals(0, service.expireStale(), "a second sweep finds nothing new");
        getAttempt(staleId, stale, 410);
        getAttempt(freshId, fresh, 200);
    }

    // ------------------------------------------------------------------ Rights and publication loss

    @Test void rightsLossOfAPinnedQuestionStopsTheAttemptOnEveryAccess() throws Exception {
        Fx fx = lesson(5, SIX);
        Who reader = newUser(), writer = newUser(), restarter = newUser(), summarizer = newUser();
        String readId = view(fx, reader, 201).path("attemptId").asText();
        JsonNode writerView = view(fx, writer, 201);
        String writeId = writerView.path("attemptId").asText();
        String restartId = view(fx, restarter, 201).path("attemptId").asText();
        view(fx, summarizer, 201);
        // A Question drawn by all four attempts (each attempt omits only one of the six).
        UUID drawn = db.queryForObject("""
                SELECT question_id FROM assessment_attempt_questions q JOIN assessment_attempts a ON a.id = q.attempt_id
                WHERE a.lesson_id = ? GROUP BY question_id HAVING count(*) = 4 ORDER BY question_id LIMIT 1
                """, UUID.class, fx.lessonId());
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", fx.questionRights().get(fx.questionIds().indexOf(drawn)));

        assertEquals("assessment_unavailable", body(getAttempt(readId, reader, 409)).path("code").asText());
        assertEquals("stopped", statusOf(readId));
        assertEquals("assessment_unavailable", body(getAttempt(readId, reader, 409)).path("code").asText(), "stays stopped");
        assertNull(db.queryForObject("SELECT score_percent FROM assessment_attempts WHERE id=?", Integer.class, UUID.fromString(readId)), "no failure is recorded");
        assertEquals(0, count("SELECT count(*) FROM assessment_attempts WHERE lesson_id=? AND status='submitted'", fx.lessonId()));
        assertNotNull(db.queryForObject("SELECT ended_at FROM assessment_attempts WHERE id=?", java.sql.Timestamp.class, UUID.fromString(readId)));

        JsonNode q = writerView.path("questions").get(0);
        assertEquals("assessment_unavailable", body(putAnswers(writeId, writer, save(1, q.path("questionId").asText(), validAnswer(q)), 409)).path("code").asText());
        assertEquals("stopped", statusOf(writeId));
        assertEquals(0, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=?", UUID.fromString(writeId)));

        assertEquals("assessment_unavailable", body(restart(restartId, restarter, "{\"version\":1}", 409)).path("code").asText());
        assertEquals("stopped", statusOf(restartId));
        assertEquals("assessment_unavailable", body(putAnswers(restartId, restarter, "{\"version\":1,\"answers\":{\"" + UUID.randomUUID() + "\":{}}}", 409)).path("code").asText());
        // The Lesson keeps its content but the assessment is unavailable: no new attempt and an honest summary.
        assertEquals("content_not_found", body(start(fx, reader, 404)).path("code").asText());
        JsonNode summary = body(mvc.perform(as(get("/api/v1/lessons/" + fx.slug() + "/assessment/summary"), summarizer, false))
                .andExpect(status().isOk()).andReturn());
        assertFalse(summary.path("hasAssessment").asBoolean());
        assertTrue(summary.path("inProgressAttemptId").isNull());
    }

    @Test void lessonRightsLossStopsTheAttemptToo() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        String id = view(fx, user, 201).path("attemptId").asText();
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", fx.lessonRights());
        assertEquals("assessment_unavailable", body(getAttempt(id, user, 409)).path("code").asText());
        assertEquals("stopped", statusOf(id));
        // The Lesson itself is gone from public reads, so starting is a plain not-found.
        assertEquals("content_not_found", body(start(fx, user, 404)).path("code").asText());
    }

    @Test void aBankQuestionThatWasNotDrawnDoesNotStopTheAttempt() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        String id = view(fx, user, 201).path("attemptId").asText();
        List<UUID> drawn = db.queryForList("SELECT question_id FROM assessment_attempt_questions WHERE attempt_id=?", UUID.class, UUID.fromString(id));
        UUID spare = fx.questionIds().stream().filter(q -> !drawn.contains(q)).findFirst().orElseThrow();
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", fx.questionRights().get(fx.questionIds().indexOf(spare)));
        getAttempt(id, user, 200);
        assertEquals("in_progress", statusOf(id));
        // The bank as a whole is no longer fully available, so a new attempt cannot start.
        assertEquals("content_not_found", body(start(fx, newUser(), 404)).path("code").asText());
    }

    // ------------------------------------------------------------------ summary

    @Test void summaryReportsAssessmentPresenceAndTheOpenAttempt() throws Exception {
        Fx fx = lesson(5, SIX);
        Fx none = lesson(5, List.of());
        Who guest = unlockedGuest(fx);
        mvc.perform(post("/api/v1/lessons/" + none.slug() + "/unlock").with(csrf()).cookie(guest.guest())).andExpect(status().isOk());

        JsonNode before = body(mvc.perform(as(get("/api/v1/lessons/" + fx.slug() + "/assessment/summary"), guest, false))
                .andExpect(status().isOk()).andReturn());
        assertTrue(before.path("hasAssessment").asBoolean());
        assertFalse(before.path("passed").asBoolean());
        assertTrue(before.has("best") && before.path("best").isNull());
        assertTrue(before.has("latest") && before.path("latest").isNull());
        assertTrue(before.has("inProgressAttemptId") && before.path("inProgressAttemptId").isNull());

        String id = view(fx, guest, 201).path("attemptId").asText();
        JsonNode during = body(mvc.perform(as(get("/api/v1/lessons/" + fx.slug() + "/assessment/summary"), guest, false))
                .andExpect(status().isOk()).andReturn());
        assertEquals(id, during.path("inProgressAttemptId").asText());

        clock.set(T0.plus(Duration.ofDays(8)));
        JsonNode after = body(mvc.perform(as(get("/api/v1/lessons/" + fx.slug() + "/assessment/summary"), guest, false))
                .andExpect(status().isOk()).andReturn());
        assertTrue(after.path("inProgressAttemptId").isNull());
        assertEquals("expired", statusOf(id));

        JsonNode noAssessment = body(mvc.perform(as(get("/api/v1/lessons/" + none.slug() + "/assessment/summary"), guest, false))
                .andExpect(status().isOk()).andReturn());
        assertFalse(noAssessment.path("hasAssessment").asBoolean());
        assertFalse(noAssessment.path("passed").asBoolean());
        assertTrue(noAssessment.path("inProgressAttemptId").isNull());

        mvc.perform(as(get("/api/v1/lessons/missing-lesson/assessment/summary"), guest, false)).andExpect(status().isNotFound());
        // A Lesson without an assessment still follows the unlock rule.
        mvc.perform(get("/api/v1/lessons/" + none.slug() + "/assessment/summary").cookie(newGuest())).andExpect(status().isForbidden());
    }

    // ------------------------------------------------------------------ csrf, integrity, cleanup

    @Test void everyStateChangingRouteRequiresCsrf() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        JsonNode q0 = view.path("questions").get(0);
        mvc.perform(as(put("/api/v1/assessment-attempts/" + id + "/answers"), user, false).contentType("application/json")
                .content(save(1, q0.path("questionId").asText(), validAnswer(q0)))).andExpect(status().isForbidden());
        mvc.perform(as(post("/api/v1/assessment-attempts/" + id + "/restart"), user, false).contentType("application/json")
                .content("{\"version\":1}")).andExpect(status().isForbidden());
        assertEquals(1, body(getAttempt(id, user, 200)).path("version").asInt());
        assertEquals("in_progress", statusOf(id));
    }

    @Test void drawnQuestionsAndFinishedAttemptsAreImmutableInTheDatabase() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        UUID id = UUID.fromString(view.path("attemptId").asText());
        JsonNode q0 = view.path("questions").get(0);
        putAnswers(id.toString(), user, save(1, q0.path("questionId").asText(), validAnswer(q0)), 200);
        assertThrows(DataAccessException.class, () -> db.update("UPDATE assessment_attempt_questions SET layout='{}'::jsonb WHERE attempt_id=?", id));
        assertThrows(DataAccessException.class, () -> db.update("UPDATE assessment_attempt_questions SET question_revision=1 WHERE attempt_id=?", id));
        assertThrows(DataAccessException.class, () -> db.update("DELETE FROM assessment_attempt_questions WHERE attempt_id=?", id));
        assertThrows(DataAccessException.class, () -> db.update("DELETE FROM assessment_attempt_answers WHERE attempt_id=?", id));
        assertThrows(DataAccessException.class, () -> db.update("UPDATE assessment_attempts SET lesson_revision=2 WHERE id=?", id));
        assertThrows(DataAccessException.class, () -> db.update("UPDATE assessment_attempts SET status='submitted' WHERE id=?", id),
                "submission needs its submitted_at and grading columns");
        restart(id.toString(), user, "{\"version\":2}", 201);
        assertEquals("abandoned", statusOf(id.toString()));
        assertThrows(DataAccessException.class, () -> db.update("UPDATE assessment_attempts SET status='in_progress', ended_at=NULL WHERE id=?", id));
        assertThrows(DataAccessException.class, () -> db.update("UPDATE assessment_attempt_answers SET answer='{\"text\":\"x\"}'::jsonb WHERE attempt_id=?", id));
    }

    @Test void removingAGuestRemovesItsAttemptsQuestionsAndAnswers() throws Exception {
        Fx fx = lesson(5, SIX);
        Who guest = unlockedGuest(fx);
        JsonNode view = view(fx, guest, 201);
        UUID id = UUID.fromString(view.path("attemptId").asText());
        JsonNode q0 = view.path("questions").get(0);
        putAnswers(id.toString(), guest, save(1, q0.path("questionId").asText(), validAnswer(q0)), 200);
        // A User's attempt must survive the Guest cleanup.
        Who user = newUser();
        UUID userAttempt = UUID.fromString(view(fx, user, 201).path("attemptId").asText());
        assertEquals(5, count("SELECT count(*) FROM assessment_attempt_questions WHERE attempt_id=?", id));
        assertEquals(1, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=?", id));

        clock.set(T0.plus(Duration.ofDays(91)));
        guests.cleanupExpired();
        assertEquals(0, count("SELECT count(*) FROM assessment_attempts WHERE id=?", id));
        assertEquals(0, count("SELECT count(*) FROM assessment_attempt_questions WHERE attempt_id=?", id));
        assertEquals(0, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=?", id));
        assertEquals(1, count("SELECT count(*) FROM assessment_attempts WHERE id=?", userAttempt));
    }

    @Test void removingAUserRemovesItsAttempts() throws Exception {
        Fx fx = lesson(5, SIX);
        Who user = newUser();
        UUID id = UUID.fromString(view(fx, user, 201).path("attemptId").asText());
        db.update("DELETE FROM users WHERE lower(email)=lower(?)", user.email());
        assertEquals(0, count("SELECT count(*) FROM assessment_attempts WHERE id=?", id));
        assertEquals(0, count("SELECT count(*) FROM assessment_attempt_questions WHERE attempt_id=?", id));
    }

    // ================================================================== BE-3: grading, submission, results

    private static final List<String> TEXTS_ORDER = List.of("あ", "い", "う");

    private static String textOf(JsonNode choices, String key) {
        for (JsonNode c : choices) if (c.path("key").asText().equals(key)) return c.path("text").asText();
        throw new AssertionError("no choice " + key);
    }

    private static String keyOfText(JsonNode choices, String text) {
        for (JsonNode c : choices) if (c.path("text").asText().equals(text)) return c.path("key").asText();
        throw new AssertionError("no choice with text " + text);
    }

    /** An answer built only from what the client sees plus the fixture's authored facts. */
    private ObjectNode answerFor(JsonNode q, boolean correct) {
        ObjectNode a = json.createObjectNode();
        switch (q.path("kind").asText()) {
            case "single_choice" -> a.put("optionKey", keyOfText(q.path("options"), correct ? "あ" : "い"));
            case "fill_blank" -> {
                if (q.has("options")) a.put("optionKey", keyOfText(q.path("options"), correct ? "い" : "う"));
                else a.put("text", correct ? "ゆう" : "いう");
            }
            case "typed_answer" -> a.put("text", correct ? "ひみつ" : "ヒミツ");
            case "ordering" -> {
                var order = a.putArray("order");
                var texts = new ArrayList<>(TEXTS_ORDER);
                if (!correct) java.util.Collections.reverse(texts);
                for (String t : texts) order.add(keyOfText(q.path("segments"), t));
            }
            case "matching_pairs" -> {
                var pairs = a.putArray("pairs");
                String[] lefts = {"あ", "い", "う"}, rights = {"a", "i", "u"};
                for (int i = 0; i < 3; i++)
                    pairs.addObject().put("leftKey", keyOfText(q.path("pairsLeft"), lefts[i]))
                            .put("rightKey", keyOfText(q.path("pairsRight"), rights[correct ? i : (i + 1) % 3]));
            }
            default -> fail();
        }
        return a;
    }

    /** Saves an answer for every question; kinds listed in {@code wrong} get a wrong answer. Returns the version. */
    private int answerAll(String id, Who who, JsonNode view, Set<String> wrong) throws Exception {
        int version = view.path("version").asInt();
        for (JsonNode q : view.path("questions")) {
            String variant = q.path("kind").asText().equals("fill_blank") ? (q.has("options") ? "fill_choice" : "fill_text") : q.path("kind").asText();
            putAnswers(id, who, save(version, q.path("questionId").asText(), answerFor(q, !wrong.contains(variant))), 200);
            version++;
        }
        return version;
    }

    private MvcResult submit(String id, Who who, String content, int expectedStatus) throws Exception {
        return mvc.perform(as(post("/api/v1/assessment-attempts/" + id + "/submit"), who, true)
                .contentType("application/json").content(content)).andExpect(status().is(expectedStatus)).andReturn();
    }

    private JsonNode summary(Fx fx, Who who) throws Exception {
        return body(mvc.perform(as(get("/api/v1/lessons/" + fx.slug() + "/assessment/summary"), who, false))
                .andExpect(status().isOk()).andReturn());
    }

    @Test void aFullyCorrectSubmissionPassesAndReturnsTheResultWithoutAuthoredKeys() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        int version = answerAll(id, user, view, Set.of());
        clock.set(T0.plusSeconds(90));
        MvcResult submitted = submit(id, user, "{\"version\":" + version + "}", 200);
        String raw = submitted.getResponse().getContentAsString(StandardCharsets.UTF_8);
        JsonNode result = json.readTree(raw);
        assertEquals("submitted", result.path("status").asText());
        assertEquals(id, result.path("attemptId").asText());
        assertEquals(100, result.path("scorePercent").asInt());
        assertEquals(6, result.path("correctCount").asInt());
        assertEquals(6, result.path("total").asInt());
        assertTrue(result.path("passed").asBoolean());
        assertEquals(clock.get().toString(), result.path("submittedAt").asText());
        assertEquals(6, result.path("questions").size());
        for (JsonNode q : result.path("questions")) {
            assertTrue(q.path("correct").asBoolean());
            assertTrue(q.path("explanationVi").asText().startsWith("EXPL-SECRET"), "explanations are part of the result");
            assertEquals(q.path("yourAnswer"), q.path("correctAnswer"));
            assertTrue(q.has("promptVi") && q.has("position") && q.has("revision") && q.has("kind"));
        }
        // The result repeats the question content the client already had, in the attempt's opaque keys.
        for (int i = 0; i < 6; i++) {
            JsonNode before = view.path("questions").get(i), after = result.path("questions").get(i);
            for (String field : List.of("questionId", "kind", "position", "promptVi", "options", "pairsLeft", "pairsRight", "segments", "textJa"))
                assertEquals(before.path(field), after.path(field), field);
        }
        for (String forbidden : List.of("correctOptionKey", "acceptedAnswers", "ans-", "pair-", "seg-"))
            assertFalse(raw.contains(forbidden), forbidden + " leaked");
        for (UUID q : fx.questionIds()) assertFalse(raw.contains(q.toString()), "canonical question id leaked");
        // The typed correct answer is the first authored variant.
        JsonNode typed = null;
        for (JsonNode q : result.path("questions")) if (q.path("kind").asText().equals("typed_answer")) typed = q;
        assertEquals("ひみつ", typed.path("correctAnswer").path("text").asText());

        UUID attemptId = UUID.fromString(id);
        assertEquals("submitted", statusOf(id));
        assertEquals(6, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=? AND correct", attemptId));
        assertEquals(1, count("SELECT count(*) FROM assessment_attempts WHERE id=? AND score_percent=100 AND correct_count=6 AND total_count=6 AND passed AND submitted_at IS NOT NULL", attemptId));
        // GET of a submitted attempt returns the same result.
        assertEquals(result, body(getAttempt(id, user, 200)));
        assertEquals(1, passes.stream().filter(p -> p.attemptId().equals(attemptId)).count());
        var event = passes.stream().filter(p -> p.attemptId().equals(attemptId)).findFirst().orElseThrow();
        assertEquals(fx.lessonId(), event.lessonId());
        assertFalse(event.actor().guest());
        assertEquals(clock.get(), event.submittedAt());
    }

    @Test void aMixedSubmissionIsGradedPerQuestionAndFailsBelowEightyPercent() throws Exception {
        Fx fx = lesson(6, SIX);
        Who guest = unlockedGuest(fx);
        JsonNode view = view(fx, guest, 201);
        String id = view.path("attemptId").asText();
        int version = answerAll(id, guest, view, Set.of("single_choice", "ordering")); // 4 of 6 = 66%
        JsonNode result = body(submit(id, guest, "{\"version\":" + version + "}", 200));
        assertEquals(66, result.path("scorePercent").asInt());
        assertEquals(4, result.path("correctCount").asInt());
        assertFalse(result.path("passed").asBoolean());
        for (JsonNode q : result.path("questions")) {
            boolean shouldBeWrong = q.path("kind").asText().equals("single_choice") || q.path("kind").asText().equals("ordering");
            assertEquals(!shouldBeWrong, q.path("correct").asBoolean(), q.path("kind").asText());
            if (shouldBeWrong) assertNotEquals(q.path("yourAnswer"), q.path("correctAnswer"));
        }
        assertEquals(0, passes.stream().filter(p -> p.attemptId().toString().equals(id)).count(), "no pass event for a failure");
        assertTrue(db.queryForObject("SELECT passed FROM assessment_attempts WHERE id=?", Boolean.class, UUID.fromString(id)) == Boolean.FALSE);
    }

    @Test void theEightyPercentBoundaryPasses() throws Exception {
        Fx fx = lesson(5, SIX.subList(0, 5));
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        int version = answerAll(id, user, view, Set.of("ordering")); // 4 of 5 = 80%
        JsonNode result = body(submit(id, user, "{\"version\":" + version + "}", 200));
        assertEquals(80, result.path("scorePercent").asInt());
        assertTrue(result.path("passed").asBoolean());
    }

    @Test void incompleteStaleExpiredAndForeignSubmissionsAreRefused() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser(), other = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        JsonNode q0 = view.path("questions").get(0);
        putAnswers(id, user, save(1, q0.path("questionId").asText(), answerFor(q0, true)), 200);
        assertEquals("attempt_incomplete", body(submit(id, user, "{\"version\":2}", 422)).path("code").asText());
        assertEquals("in_progress", statusOf(id));
        JsonNode stale = body(submit(id, user, "{\"version\":1}", 409));
        assertEquals("attempt_version_conflict", stale.path("code").asText());
        assertEquals(id, stale.path("attempt").path("attemptId").asText());
        assertEquals(2, stale.path("attempt").path("version").asInt());
        submit(id, user, "{}", 400);
        submit(id, user, "{\"version\":\"2\"}", 400);
        assertEquals("attempt_not_found", body(submit(id, other, "{\"version\":2}", 404)).path("code").asText());
        mvc.perform(as(post("/api/v1/assessment-attempts/" + id + "/submit"), user, false)
                .contentType("application/json").content("{\"version\":2}")).andExpect(status().isForbidden());
        assertEquals("in_progress", statusOf(id));
        clock.set(T0.plus(Duration.ofDays(8)));
        assertEquals("attempt_expired", body(submit(id, user, "{\"version\":2}", 410)).path("code").asText());
        assertEquals("expired", statusOf(id));
        assertEquals(0, count("SELECT count(*) FROM assessment_attempts WHERE lesson_id=? AND status='submitted'", fx.lessonId()));
    }

    @Test void submittingTwiceReturnsTheSameResultAndLaterWritesAreRefused() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        int version = answerAll(id, user, view, Set.of("typed_answer"));
        String first = submit(id, user, "{\"version\":" + version + "}", 200).getResponse().getContentAsString(StandardCharsets.UTF_8);
        clock.set(T0.plus(Duration.ofHours(5)));
        // Repeats, even with an outdated version, return exactly the stored result.
        assertEquals(first, submit(id, user, "{\"version\":" + version + "}", 200).getResponse().getContentAsString(StandardCharsets.UTF_8));
        assertEquals(first, submit(id, user, "{\"version\":1}", 200).getResponse().getContentAsString(StandardCharsets.UTF_8));
        assertEquals(first, getAttempt(id, user, 200).getResponse().getContentAsString(StandardCharsets.UTF_8));
        assertEquals(1, count("SELECT count(*) FROM assessment_attempts WHERE lesson_id=? AND status='submitted'", fx.lessonId()));
        assertEquals("attempt_not_in_progress", body(restart(id, user, "{\"version\":" + version + "}", 409)).path("code").asText());
        JsonNode q0 = view.path("questions").get(0);
        assertEquals("attempt_not_in_progress", body(putAnswers(id, user, save(version, q0.path("questionId").asText(), answerFor(q0, true)), 409)).path("code").asText());
        // Even long after the retention window the result stays readable.
        clock.set(T0.plus(Duration.ofDays(30)));
        assertEquals(first, getAttempt(id, user, 200).getResponse().getContentAsString(StandardCharsets.UTF_8));
        // A new attempt can start after submission.
        JsonNode next = view(fx, user, 201);
        assertNotEquals(id, next.path("attemptId").asText());
        assertEquals(0, next.path("answers").size());
    }

    @Test void concurrentSubmissionsProduceOneResult() throws Exception {
        Fx fx = lesson(6, SIX);
        Who guest = unlockedGuest(fx);
        JsonNode view = view(fx, guest, 201);
        String id = view.path("attemptId").asText();
        int version = answerAll(id, guest, view, Set.of());
        int threads = 5;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads), go = new CountDownLatch(1);
        List<Future<String>> results = new ArrayList<>();
        for (int i = 0; i < threads; i++) {
            results.add(pool.submit(() -> {
                ready.countDown();
                go.await();
                MvcResult r = mvc.perform(as(post("/api/v1/assessment-attempts/" + id + "/submit"), guest, true)
                        .contentType("application/json").content("{\"version\":" + version + "}")).andReturn();
                return r.getResponse().getStatus() + ":" + r.getResponse().getContentAsString(StandardCharsets.UTF_8);
            }));
        }
        ready.await();
        go.countDown();
        Set<String> distinct = new HashSet<>();
        for (Future<String> f : results) distinct.add(f.get(30, TimeUnit.SECONDS));
        pool.shutdownNow();
        assertEquals(1, distinct.size(), distinct.toString());
        assertTrue(distinct.iterator().next().startsWith("200:"));
        assertEquals(1, count("SELECT count(*) FROM assessment_attempts WHERE id=? AND status='submitted'", UUID.fromString(id)));
        assertEquals(1, passes.stream().filter(p -> p.attemptId().toString().equals(id)).count());
    }

    @Test void rightsLossBeforeSubmissionStopsTheAttemptWithoutAScore() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        int version = answerAll(id, user, view, Set.of());
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", fx.questionRights().get(3));
        assertEquals("assessment_unavailable", body(submit(id, user, "{\"version\":" + version + "}", 409)).path("code").asText());
        assertEquals("stopped", statusOf(id));
        assertEquals(1, count("SELECT count(*) FROM assessment_attempts WHERE id=? AND score_percent IS NULL AND passed IS NULL AND submitted_at IS NULL", UUID.fromString(id)));
        assertEquals(0, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=? AND correct IS NOT NULL", UUID.fromString(id)));
        assertEquals(0, passes.stream().filter(p -> p.attemptId().toString().equals(id)).count());
        assertFalse(summary(fx, user).path("passed").asBoolean());
    }

    @Test void aSubmittedResultIsWithheldAfterRightsLossButTheScoreRemainsInTheSummary() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        int version = answerAll(id, user, view, Set.of());
        submit(id, user, "{\"version\":" + version + "}", 200);
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", fx.questionRights().get(0));
        assertEquals("assessment_unavailable", body(getAttempt(id, user, 409)).path("code").asText());
        assertEquals("assessment_unavailable", body(submit(id, user, "{\"version\":" + version + "}", 409)).path("code").asText());
        JsonNode summary = summary(fx, user);
        assertFalse(summary.path("hasAssessment").asBoolean());
        assertTrue(summary.path("passed").asBoolean(), "an earned pass is never revoked");
        assertEquals(100, summary.path("best").path("scorePercent").asInt());
        assertEquals("submitted", statusOf(id));
    }

    @Test void summaryTracksBestLatestAndPassAcrossAttempts() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        // 1: fails at t+1m (66%)
        clock.set(T0.plusSeconds(60));
        String first = runAttempt(fx, user, Set.of("ordering", "typed_answer"));
        JsonNode s1 = summary(fx, user);
        assertFalse(s1.path("passed").asBoolean());
        assertEquals(first, s1.path("best").path("attemptId").asText());
        assertEquals(first, s1.path("latest").path("attemptId").asText());
        assertEquals(66, s1.path("best").path("scorePercent").asInt());
        assertTrue(s1.path("inProgressAttemptId").isNull());
        // 2: passes with 100% at t+2m
        clock.set(T0.plusSeconds(120));
        String second = runAttempt(fx, user, Set.of());
        // 3: passes with 100% too at t+3m: the earlier one stays best
        clock.set(T0.plusSeconds(180));
        String third = runAttempt(fx, user, Set.of());
        // 4: fails at t+4m: pass is not revoked, latest moves on
        clock.set(T0.plusSeconds(240));
        String fourth = runAttempt(fx, user, Set.of("single_choice", "matching_pairs", "fill_text"));
        JsonNode s = summary(fx, user);
        assertTrue(s.path("passed").asBoolean());
        assertEquals(second, s.path("best").path("attemptId").asText());
        assertEquals(100, s.path("best").path("scorePercent").asInt());
        assertTrue(s.path("best").path("passed").asBoolean());
        assertEquals(fourth, s.path("latest").path("attemptId").asText());
        assertEquals(50, s.path("latest").path("scorePercent").asInt());
        assertFalse(s.path("latest").path("passed").asBoolean());
        assertEquals(T0.plusSeconds(240).toString(), s.path("latest").path("submittedAt").asText());
        assertNotEquals(third, s.path("best").path("attemptId").asText());
        // Another actor's history is separate.
        assertFalse(summary(fx, newUser()).path("passed").asBoolean());
        assertTrue(summary(fx, newUser()).path("best").isNull());
    }

    private String runAttempt(Fx fx, Who who, Set<String> wrong) throws Exception {
        JsonNode view = view(fx, who, 201);
        String id = view.path("attemptId").asText();
        int version = answerAll(id, who, view, wrong);
        submit(id, who, "{\"version\":" + version + "}", 200);
        return id;
    }

    @Test void aFailingPassListenerRollsTheWholeSubmissionBack() throws Exception {
        Fx fx = lesson(6, SIX);
        Who user = newUser();
        JsonNode view = view(fx, user, 201);
        String id = view.path("attemptId").asText();
        int version = answerAll(id, user, view, Set.of());
        failListener.set(true);
        try {
            // JPN-051: an unexpected failure is now a generic 500 body (it used to surface as a thrown exception in MockMvc).
            String failed = submit(id, user, "{\"version\":" + version + "}", 500).getResponse().getContentAsString();
            assertTrue(failed.contains("internal_error"));
        } finally { failListener.set(false); }
        assertEquals("in_progress", statusOf(id));
        assertEquals(0, count("SELECT count(*) FROM assessment_attempt_answers WHERE attempt_id=? AND correct IS NOT NULL", UUID.fromString(id)));
        assertEquals(200, submit(id, user, "{\"version\":" + version + "}", 200).getResponse().getStatus());
        assertEquals(1, passes.stream().filter(p -> p.attemptId().toString().equals(id)).count());
    }
}
