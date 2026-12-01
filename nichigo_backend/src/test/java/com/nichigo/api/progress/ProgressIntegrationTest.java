package com.nichigo.api.progress;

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
import java.util.List;
import java.util.Random;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.random.RandomGenerator;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** JPN-040 completion and progress. Requires PostgreSQL (DB_URL pointing at an isolated jpn021_ schema). */
@SpringBootTest
@AutoConfigureMockMvc
@Import(ProgressIntegrationTest.TestBeans.class)
class ProgressIntegrationTest {
    static final Instant T0 = Instant.parse("2026-12-01T03:00:00Z");

    @TestConfiguration
    static class TestBeans {
        @Bean @Primary AdjustableClock progressClock() { return new AdjustableClock(); }
        @Bean @Primary RandomGenerator progressRandom() { return new Random(7L); }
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

    record Fx(String slug, UUID lessonId, UUID lessonRights, List<UUID> questionRights) {}
    record Who(Cookie guest, String email) {}

    @BeforeEach void resetClock() { clock.set(T0); }

    // ------------------------------------------------------------------ fixtures

    private static final String CHOICE = """
            {"promptVi":"Chon chu a","explanationVi":"e",
             "options":[{"key":"ans-a","text":"あ"},{"key":"ans-b","text":"い"}],"correctOptionKey":"ans-a"}""";

    private UUID rights() {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO content_rights(id,origin_kind,source_label,attribution,permission_basis,evidence_ref,clearance_status) "
                + "VALUES(?,'original','Nichigo','Nichigo','original work','private-evidence','cleared')", id);
        return id;
    }

    /** A published Lesson; {@code questions} = 0 means no assessment, otherwise a bank of that size drawn in full. */
    private Fx lesson(int questions) {
        UUID lessonRights = rights(), lessonId = UUID.randomUUID();
        String slug = "progress-" + lessonId;
        db.update("INSERT INTO lessons(id,stable_key,slug,title_vi,rights_id) VALUES(?,?,?,?,?)", lessonId, slug, slug, "Lesson", lessonRights);
        db.update("INSERT INTO lesson_revisions(lesson_id,revision,title_vi,rights_id) VALUES(?,1,'Lesson',?)", lessonId, lessonRights);
        List<UUID> questionRights = new ArrayList<>();
        if (questions > 0)
            db.update("INSERT INTO lesson_revision_assessments(lesson_id,lesson_revision,size,pass_percent) VALUES(?,1,?,80)", lessonId, questions);
        for (int i = 1; i <= questions; i++) {
            UUID q = UUID.randomUUID(), r = rights();
            db.update("INSERT INTO questions(id,stable_key,kind,payload,rights_id) VALUES(?,?,'single_choice',?::jsonb,?)", q, "q-" + q, CHOICE, r);
            db.update("INSERT INTO question_revisions(question_id,revision,kind,payload,rights_id) VALUES(?,1,'single_choice',?::jsonb,?)", q, CHOICE, r);
            db.update("UPDATE question_revisions SET sealed_at=now() WHERE question_id=? AND revision=1", q);
            db.update("UPDATE questions SET published_revision=1 WHERE id=?", q);
            db.update("INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES(?,1,?,?,1)", lessonId, i, q);
            questionRights.add(r);
        }
        db.update("UPDATE lesson_revisions SET sealed_at=now() WHERE lesson_id=? AND revision=1", lessonId);
        db.update("UPDATE lessons SET published_revision=1 WHERE id=?", lessonId);
        return new Fx(slug, lessonId, lessonRights, questionRights);
    }

    private Cookie newGuest() throws Exception {
        MvcResult result = mvc.perform(post("/api/v1/guest/session").with(csrf())).andExpect(status().isCreated()).andReturn();
        String raw = result.getResponse().getHeader("Set-Cookie");
        return new Cookie(GuestService.COOKIE, raw.split(";", 2)[0].split("=", 2)[1]);
    }

    private Who unlockedGuest(Fx... lessons) throws Exception {
        Cookie cookie = newGuest();
        for (Fx fx : lessons)
            mvc.perform(post("/api/v1/lessons/" + fx.slug() + "/unlock").with(csrf()).cookie(cookie)).andExpect(status().isOk());
        return new Who(cookie, null);
    }

    private Who newUser() {
        String email = "progress-" + UUID.randomUUID() + "@example.test";
        db.update("INSERT INTO users(id,email,password_hash) VALUES(?,?,'unused')", UUID.randomUUID(), email);
        return new Who(null, email);
    }

    private MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder builder, Who who, boolean withCsrf) {
        if (who.guest() != null) builder.cookie(who.guest());
        if (who.email() != null) builder.with(user(who.email()));
        if (withCsrf) builder.with(csrf());
        return builder;
    }

    private JsonNode body(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private JsonNode send(MockHttpServletRequestBuilder builder, int expected) throws Exception {
        return body(mvc.perform(builder).andExpect(status().is(expected)).andReturn());
    }

    private JsonNode complete(Fx fx, Who who, int expected) throws Exception {
        return send(as(post("/api/v1/lessons/" + fx.slug() + "/completion"), who, true), expected);
    }

    private JsonNode completionStatus(Fx fx, Who who, int expected) throws Exception {
        return send(as(get("/api/v1/lessons/" + fx.slug() + "/completion"), who, false), expected);
    }

    private JsonNode progress(Who who) throws Exception {
        return send(as(get("/api/v1/progress"), who, false), 200);
    }

    private JsonNode startAttempt(Fx fx, Who who) throws Exception {
        MvcResult r = mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/assessment/attempts"), who, true)).andReturn();
        assertTrue(r.getResponse().getStatus() == 201 || r.getResponse().getStatus() == 200);
        return body(r);
    }

    private static String keyOfText(JsonNode choices, String text) {
        for (JsonNode c : choices) if (c.path("text").asText().equals(text)) return c.path("key").asText();
        throw new AssertionError(text);
    }

    /** Starts (or resumes) an attempt, answers every question and submits it; returns the result. */
    private JsonNode attempt(Fx fx, Who who, boolean correct) throws Exception {
        JsonNode view = startAttempt(fx, who);
        String id = view.path("attemptId").asText();
        int version = view.path("version").asInt();
        for (JsonNode q : view.path("questions")) {
            ObjectNode answers = json.createObjectNode().put("version", version);
            answers.putObject("answers").set(q.path("questionId").asText(),
                    json.createObjectNode().put("optionKey", keyOfText(q.path("options"), correct ? "あ" : "い")));
            send(as(put("/api/v1/assessment-attempts/" + id + "/answers"), who, true).contentType("application/json").content(answers.toString()), 200);
            version++;
        }
        return send(as(post("/api/v1/assessment-attempts/" + id + "/submit"), who, true).contentType("application/json")
                .content("{\"version\":" + version + "}"), 200);
    }

    private int count(String sql, Object... args) { return db.queryForObject(sql, Integer.class, args); }

    // ------------------------------------------------------------------ completion by assessment

    @Test void theFirstPassCompletesTheLessonOnceAndLaterPassesAndFailuresChangeNothing() throws Exception {
        Fx fx = lesson(2);
        Who user = newUser();
        UUID userId = db.queryForObject("SELECT id FROM users WHERE lower(email)=lower(?)", UUID.class, user.email());

        clock.set(T0.plusSeconds(10));
        assertFalse(attempt(fx, user, false).path("passed").asBoolean());
        assertEquals(0, count("SELECT count(*) FROM lesson_completions WHERE user_id=?", userId), "a failure writes nothing");
        assertFalse(completionStatus(fx, user, 200).path("completed").asBoolean());

        clock.set(T0.plusSeconds(100));
        JsonNode pass = attempt(fx, user, true);
        assertTrue(pass.path("passed").asBoolean());
        JsonNode first = completionStatus(fx, user, 200);
        assertTrue(first.path("completed").asBoolean());
        assertEquals("assessment", first.path("source").asText());
        assertEquals(T0.plusSeconds(100).toString(), first.path("completedAt").asText());
        assertTrue(first.path("hasAssessment").asBoolean());
        assertEquals(pass.path("attemptId").asText(), db.queryForObject(
                "SELECT assessment_attempt_id::text FROM lesson_completions WHERE user_id=?", String.class, userId));

        clock.set(T0.plusSeconds(500));
        attempt(fx, user, true);
        clock.set(T0.plusSeconds(900));
        attempt(fx, user, false);
        assertEquals(1, count("SELECT count(*) FROM lesson_completions WHERE user_id=?", userId));
        assertEquals(first, completionStatus(fx, user, 200), "completed_at is the first pass and never revoked");
    }

    @Test void aGuestPassCompletesForTheGuestOnly() throws Exception {
        Fx fx = lesson(1);
        Who guest = unlockedGuest(fx), other = unlockedGuest(fx);
        attempt(fx, guest, true);
        assertTrue(completionStatus(fx, guest, 200).path("completed").asBoolean());
        assertFalse(completionStatus(fx, other, 200).path("completed").asBoolean(), "actors are isolated");
        assertFalse(completionStatus(fx, newUser(), 200).path("completed").asBoolean());
        assertEquals(1, count("SELECT count(*) FROM lesson_completions WHERE guest_id IS NOT NULL AND lesson_id=?", fx.lessonId()));
    }

    // ------------------------------------------------------------------ explicit completion

    @Test void explicitCompletionForALessonWithoutAnAssessmentIsIdempotent() throws Exception {
        Fx fx = lesson(0);
        Who user = newUser();
        assertFalse(completionStatus(fx, user, 200).path("hasAssessment").asBoolean());
        clock.set(T0.plusSeconds(30));
        JsonNode first = complete(fx, user, 200);
        assertTrue(first.path("completed").asBoolean());
        assertEquals("explicit", first.path("source").asText());
        assertEquals(fx.slug(), first.path("lessonSlug").asText());
        assertEquals(T0.plusSeconds(30).toString(), first.path("completedAt").asText());
        clock.set(T0.plus(Duration.ofDays(2)));
        assertEquals(first, complete(fx, user, 200), "repeating returns the original row");
        JsonNode status = completionStatus(fx, user, 200);
        assertTrue(status.path("completed").asBoolean());
        assertEquals("explicit", status.path("source").asText());
        assertEquals(first.path("completedAt"), status.path("completedAt"));
        assertEquals(1, count("SELECT count(*) FROM lesson_completions WHERE lesson_id=?", fx.lessonId()));
    }

    @Test void aLessonWithAnAssessmentCannotBeCompletedExplicitly() throws Exception {
        Fx fx = lesson(1);
        Who user = newUser();
        assertEquals("completion_requires_assessment", complete(fx, user, 409).path("code").asText());
        assertEquals(0, count("SELECT count(*) FROM lesson_completions WHERE lesson_id=?", fx.lessonId()));
        JsonNode status = completionStatus(fx, user, 200);
        assertTrue(status.path("hasAssessment").asBoolean());
        assertFalse(status.path("completed").asBoolean());
        assertTrue(status.path("completedAt").isNull());
        assertTrue(status.path("source").isNull());
    }

    @Test void completionRequestsFollowTheActorUnlockCsrfAndExistenceRules() throws Exception {
        Fx fx = lesson(0), other = lesson(0);
        Who locked = new Who(newGuest(), null);
        assertEquals("lesson_not_unlocked", complete(fx, locked, 403).path("code").asText());
        assertEquals("lesson_not_unlocked", completionStatus(fx, locked, 403).path("code").asText());
        assertEquals(0, count("SELECT count(*) FROM lesson_completions WHERE lesson_id=?", fx.lessonId()));
        Who guest = unlockedGuest(fx);
        complete(fx, guest, 200);
        assertEquals("lesson_not_unlocked", complete(other, guest, 403).path("code").asText(), "an unlock is per Lesson");
        mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/completion"), newUser(), false)).andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/lessons/" + fx.slug() + "/completion").with(csrf())).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/lessons/" + fx.slug() + "/completion")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/progress")).andExpect(status().isUnauthorized());
        assertEquals("content_not_found", send(as(post("/api/v1/lessons/missing-lesson/completion"), newUser(), true), 404).path("code").asText());
        send(as(get("/api/v1/lessons/missing-lesson/completion"), newUser(), false), 404);
        // Completion does not spend a Guest unlock.
        assertEquals(1, count("SELECT count(*) FROM guest_lesson_unlocks gu JOIN guest_identities g ON g.id=gu.guest_id WHERE gu.lesson_id=?", fx.lessonId()));
    }

    @Test void removingAGuestRemovesItsCompletionsAndActivity() throws Exception {
        Fx fx = lesson(0);
        Who guest = unlockedGuest(fx);
        complete(fx, guest, 200);
        send(as(get("/api/v1/lessons/" + fx.slug()), guest, false), 200);
        assertEquals(1, count("SELECT count(*) FROM lesson_completions WHERE lesson_id=?", fx.lessonId()));
        assertEquals(1, count("SELECT count(*) FROM lesson_activity WHERE lesson_id=?", fx.lessonId()));
        Who user = newUser();
        complete(fx, user, 200);
        clock.set(T0.plus(Duration.ofDays(91)));
        guests.cleanupExpired();
        assertEquals(1, count("SELECT count(*) FROM lesson_completions WHERE lesson_id=?", fx.lessonId()), "only the User row remains");
        assertEquals(0, count("SELECT count(*) FROM lesson_activity WHERE lesson_id=?", fx.lessonId()));
        assertEquals(1, count("SELECT count(*) FROM lesson_completions WHERE lesson_id=? AND user_id IS NOT NULL", fx.lessonId()));
    }

    // ------------------------------------------------------------------ last opened

    @Test void readingALessonRecordsLastOpenedAndLockedReadsDoNot() throws Exception {
        Fx fx = lesson(0);
        Who user = newUser();
        clock.set(T0.plusSeconds(5));
        send(as(get("/api/v1/lessons/" + fx.slug()), user, false), 200);
        assertEquals(T0.plusSeconds(5), db.queryForObject("SELECT last_opened_at FROM lesson_activity WHERE lesson_id=?", java.sql.Timestamp.class, fx.lessonId()).toInstant());
        clock.set(T0.plusSeconds(65));
        send(as(get("/api/v1/lessons/" + fx.slug()), user, false), 200);
        assertEquals(1, count("SELECT count(*) FROM lesson_activity WHERE lesson_id=?", fx.lessonId()), "upsert, not a second row");
        assertEquals(T0.plusSeconds(65), db.queryForObject("SELECT last_opened_at FROM lesson_activity WHERE lesson_id=?", java.sql.Timestamp.class, fx.lessonId()).toInstant());
        // A Guest without the unlock gets 403 and nothing is recorded.
        send(as(get("/api/v1/lessons/" + fx.slug()), new Who(newGuest(), null), false), 403);
        assertEquals(1, count("SELECT count(*) FROM lesson_activity WHERE lesson_id=?", fx.lessonId()));
        // Reading through a Path placement records it as well.
        assertEquals(0, count("SELECT count(*) FROM lesson_activity WHERE guest_id IS NOT NULL AND lesson_id=?", fx.lessonId()));
    }

    @Test void aFailureToRecordLastOpenedNeverBreaksTheLessonRead() throws Exception {
        Fx fx = lesson(0);
        Who user = newUser();
        db.execute("ALTER TABLE lesson_activity RENAME TO lesson_activity_hidden");
        try {
            JsonNode lesson = send(as(get("/api/v1/lessons/" + fx.slug()), user, false), 200);
            assertEquals(fx.slug(), lesson.path("slug").asText());
        } finally {
            db.execute("ALTER TABLE lesson_activity_hidden RENAME TO lesson_activity");
        }
        assertEquals(0, count("SELECT count(*) FROM lesson_activity WHERE lesson_id=?", fx.lessonId()));
    }

    // ------------------------------------------------------------------ progress

    @Test void progressListsCompletedRecentAndInProgressForEligibleLessonsOnly() throws Exception {
        Fx passed = lesson(1), explicit = lesson(0), openAttempt = lesson(2), expired = lesson(1);
        Who user = newUser();
        JsonNode empty = progress(user);
        assertEquals(0, empty.path("completedLessons").size());
        assertEquals(0, empty.path("recentLessons").size());
        assertEquals(0, empty.path("inProgressAssessments").size());

        clock.set(T0.plusSeconds(10));
        send(as(get("/api/v1/lessons/" + passed.slug()), user, false), 200);
        attempt(passed, user, true);                       // 100
        clock.set(T0.plusSeconds(20));
        attempt(passed, user, false);                      // later failure, best stays 100
        clock.set(T0.plusSeconds(30));
        send(as(get("/api/v1/lessons/" + explicit.slug()), user, false), 200);
        complete(explicit, user, 200);
        clock.set(T0.plusSeconds(35));
        startAttempt(expired, user);                       // never saved: expires 7 days after its start
        clock.set(T0.plusSeconds(40));
        JsonNode started = startAttempt(openAttempt, user);
        JsonNode q0 = started.path("questions").get(0);
        send(as(put("/api/v1/assessment-attempts/" + started.path("attemptId").asText() + "/answers"), user, true).contentType("application/json")
                .content("{\"version\":1,\"answers\":{\"" + q0.path("questionId").asText() + "\":{\"optionKey\":\"" + keyOfText(q0.path("options"), "あ") + "\"}}}"), 200);

        clock.set(T0.plusSeconds(60));
        JsonNode p = progress(user);
        JsonNode completed = p.path("completedLessons");
        assertEquals(2, completed.size());
        assertEquals(explicit.slug(), completed.get(0).path("lessonSlug").asText(), "newest completion first");
        assertEquals("explicit", completed.get(0).path("source").asText());
        assertTrue(completed.get(0).path("bestScorePercent").isNull());
        assertEquals(passed.slug(), completed.get(1).path("lessonSlug").asText());
        assertEquals("assessment", completed.get(1).path("source").asText());
        assertEquals(100, completed.get(1).path("bestScorePercent").asInt());
        assertEquals(T0.plusSeconds(10).toString(), completed.get(1).path("completedAt").asText());

        JsonNode recent = p.path("recentLessons");
        assertEquals(List.of(explicit.slug(), passed.slug()), List.of(recent.get(0).path("lessonSlug").asText(), recent.get(1).path("lessonSlug").asText()));
        assertTrue(recent.get(0).path("completed").asBoolean());
        assertEquals(T0.plusSeconds(30).toString(), recent.get(0).path("lastOpenedAt").asText());

        JsonNode open = p.path("inProgressAssessments");
        assertEquals(2, open.size());
        JsonNode mine = null;
        for (JsonNode o : open) if (o.path("lessonSlug").asText().equals(openAttempt.slug())) mine = o;
        assertNotNull(mine);
        assertEquals(started.path("attemptId").asText(), mine.path("attemptId").asText());
        assertEquals(1, mine.path("answeredCount").asInt());
        assertEquals(2, mine.path("total").asInt());
        assertEquals(T0.plusSeconds(40).plus(Duration.ofDays(7)).toString(), mine.path("expiresAt").asText());

        // The unsaved attempt expires 7 days after its start; the saved one 7 days after its save.
        clock.set(T0.plusSeconds(35).plus(Duration.ofDays(7)));
        JsonNode later = progress(user);
        assertEquals(1, later.path("inProgressAssessments").size());
        assertEquals(openAttempt.slug(), later.path("inProgressAssessments").get(0).path("lessonSlug").asText());

        // Withdrawal or Rights loss hides the Lesson everywhere but keeps the stored rows.
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", passed.lessonRights());
        db.update("UPDATE lessons SET withdrawn_at=now() WHERE id=?", explicit.lessonId());
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", openAttempt.questionRights().get(1));
        JsonNode hidden = progress(user);
        assertEquals(0, hidden.path("completedLessons").size());
        assertEquals(0, hidden.path("recentLessons").size());
        assertEquals(0, hidden.path("inProgressAssessments").size());
        assertEquals(2, count("SELECT count(*) FROM lesson_completions WHERE lesson_id IN (?,?)", passed.lessonId(), explicit.lessonId()));
        assertEquals(2, count("SELECT count(*) FROM lesson_activity WHERE lesson_id IN (?,?)", passed.lessonId(), explicit.lessonId()));
    }

    @Test void recentLessonsAreLimitedToFiveNewestFirstAndProgressIsPerActor() throws Exception {
        List<Fx> lessons = new ArrayList<>();
        for (int i = 0; i < 7; i++) lessons.add(lesson(0));
        Who user = newUser();
        for (int i = 0; i < 7; i++) {
            clock.set(T0.plusSeconds(10L * (i + 1)));
            send(as(get("/api/v1/lessons/" + lessons.get(i).slug()), user, false), 200);
        }
        JsonNode recent = progress(user).path("recentLessons");
        assertEquals(5, recent.size());
        for (int i = 0; i < 5; i++) assertEquals(lessons.get(6 - i).slug(), recent.get(i).path("lessonSlug").asText());
        assertFalse(recent.get(0).path("completed").asBoolean());
        // Re-opening an older Lesson moves it to the front.
        clock.set(T0.plusSeconds(500));
        send(as(get("/api/v1/lessons/" + lessons.get(0).slug()), user, false), 200);
        assertEquals(lessons.get(0).slug(), progress(user).path("recentLessons").get(0).path("lessonSlug").asText());
        assertEquals(0, progress(newUser()).path("recentLessons").size());
        assertEquals(0, progress(new Who(newGuest(), null)).path("recentLessons").size());
    }
}
