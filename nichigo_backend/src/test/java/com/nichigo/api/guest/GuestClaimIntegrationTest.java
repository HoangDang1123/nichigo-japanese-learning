package com.nichigo.api.guest;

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
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.random.RandomGenerator;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** JPN-012 Guest claim at sign-up. Requires PostgreSQL (DB_URL pointing at an isolated jpn021_ schema). */
@SpringBootTest
@AutoConfigureMockMvc
@Import(GuestClaimIntegrationTest.TestBeans.class)
// Its own clock makes this a separate cached context; close it afterwards so the suite stays within the
// local PostgreSQL connection limit.
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class GuestClaimIntegrationTest {
    static final Instant T0 = Instant.parse("2026-12-04T03:00:00Z");
    static final String PASSWORD = "beginner-password-123";

    @TestConfiguration
    static class TestBeans {
        @Bean @Primary AdjustableClock claimClock() { return new AdjustableClock(); }
        @Bean @Primary RandomGenerator claimRandom() { return new Random(12L); }
    }

    static class AdjustableClock extends Clock {
        private final AtomicReference<Instant> now = new AtomicReference<>(T0);
        void set(Instant value) { now.set(value); }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now.get(); }
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate db;
    @Autowired AdjustableClock clock;
    @Autowired ObjectMapper json;
    @Autowired GuestService guests;
    @Autowired GuestClaimService claims;
    @Autowired PlatformTransactionManager transactions;

    record Fx(String slug, UUID lessonId) {}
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

    /** A published Lesson; {@code questions} = 0 means no assessment, otherwise a bank drawn in full. */
    private Fx lesson(int questions) {
        UUID right = rights(), lessonId = UUID.randomUUID();
        String slug = "claim-" + lessonId;
        db.update("INSERT INTO lessons(id,stable_key,slug,title_vi,rights_id) VALUES(?,?,?,?,?)", lessonId, slug, slug, "Lesson", right);
        db.update("INSERT INTO lesson_revisions(lesson_id,revision,title_vi,rights_id) VALUES(?,1,'Lesson',?)", lessonId, right);
        if (questions > 0)
            db.update("INSERT INTO lesson_revision_assessments(lesson_id,lesson_revision,size,pass_percent) VALUES(?,1,?,80)", lessonId, questions);
        for (int i = 1; i <= questions; i++) {
            UUID q = UUID.randomUUID();
            db.update("INSERT INTO questions(id,stable_key,kind,payload,rights_id) VALUES(?,?,'single_choice',?::jsonb,?)", q, "q-" + q, CHOICE, right);
            db.update("INSERT INTO question_revisions(question_id,revision,kind,payload,rights_id) VALUES(?,1,'single_choice',?::jsonb,?)", q, CHOICE, right);
            db.update("UPDATE question_revisions SET sealed_at=now() WHERE question_id=? AND revision=1", q);
            db.update("UPDATE questions SET published_revision=1 WHERE id=?", q);
            db.update("INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES(?,1,?,?,1)", lessonId, i, q);
        }
        db.update("UPDATE lesson_revisions SET sealed_at=now() WHERE lesson_id=? AND revision=1", lessonId);
        db.update("UPDATE lessons SET published_revision=1 WHERE id=?", lessonId);
        return new Fx(slug, lessonId);
    }

    private UUID item() {
        UUID right = rights(), id = UUID.randomUUID();
        db.update("INSERT INTO content_items(id,stable_key,kind,payload,rights_id) VALUES(?,?,'kana','{}'::jsonb,?)", id, "claim-item-" + id, right);
        db.update("INSERT INTO content_item_revisions(item_id,revision,kind,display_text_ja,payload,rights_id) "
                + "VALUES(?,1,'kana','A','{}'::jsonb,?)", id, right);
        db.update("UPDATE content_item_revisions SET sealed_at=now() WHERE item_id=? AND revision=1", id);
        db.update("UPDATE content_items SET published_revision=1 WHERE id=?", id);
        return id;
    }

    private Cookie newGuest() throws Exception {
        MvcResult result = mvc.perform(post("/api/v1/guest/session").with(csrf())).andExpect(status().isCreated()).andReturn();
        String raw = result.getResponse().getHeader("Set-Cookie");
        return new Cookie(GuestService.COOKIE, raw.split(";", 2)[0].split("=", 2)[1]);
    }

    private UUID guestId(Cookie cookie) {
        return db.queryForObject("SELECT id FROM guest_identities WHERE credential_hash=?", UUID.class,
                GuestService.hash(cookie.getValue()));
    }

    private Who existingUser() {
        String email = "claim-" + UUID.randomUUID() + "@example.test";
        db.update("INSERT INTO users(id,email,password_hash) VALUES(?,?,'unused')", UUID.randomUUID(), email);
        return new Who(null, email);
    }

    private UUID userId(String email) {
        return db.queryForObject("SELECT id FROM users WHERE lower(email)=lower(?)", UUID.class, email);
    }

    private MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder builder, Who who) {
        if (who.guest() != null) builder.cookie(who.guest());
        if (who.email() != null) builder.with(user(who.email()));
        return builder.with(csrf());
    }

    private JsonNode body(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private JsonNode send(MockHttpServletRequestBuilder builder, int expected) throws Exception {
        return body(mvc.perform(builder).andExpect(status().is(expected)).andReturn());
    }

    private void unlock(Cookie guest, Fx fx) throws Exception {
        mvc.perform(post("/api/v1/lessons/" + fx.slug() + "/unlock").with(csrf()).cookie(guest)).andExpect(status().isOk());
    }

    private void bookmark(Who who, UUID item) throws Exception {
        mvc.perform(as(put("/api/v1/skills/bookmarks/" + item), who)).andExpect(status().isOk());
    }

    private JsonNode start(Fx fx, Who who) throws Exception {
        MvcResult r = mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/assessment/attempts"), who)).andReturn();
        assertTrue(r.getResponse().getStatus() == 201 || r.getResponse().getStatus() == 200);
        return body(r);
    }

    private static String keyOfText(JsonNode choices, String text) {
        for (JsonNode c : choices) if (c.path("text").asText().equals(text)) return c.path("key").asText();
        throw new AssertionError(text);
    }

    /** Starts an attempt, answers every question and submits it. */
    private JsonNode attempt(Fx fx, Who who, boolean correct) throws Exception {
        JsonNode view = start(fx, who);
        String id = view.path("attemptId").asText();
        int version = view.path("version").asInt();
        for (JsonNode q : view.path("questions")) {
            ObjectNode answers = json.createObjectNode().put("version", version);
            answers.putObject("answers").set(q.path("questionId").asText(),
                    json.createObjectNode().put("optionKey", keyOfText(q.path("options"), correct ? "あ" : "い")));
            send(as(put("/api/v1/assessment-attempts/" + id + "/answers"), who).contentType("application/json").content(answers.toString()), 200);
            version++;
        }
        return send(as(post("/api/v1/assessment-attempts/" + id + "/submit"), who).contentType("application/json")
                .content("{\"version\":" + version + "}"), 200);
    }

    private static String email() { return "claim-" + UUID.randomUUID() + "@example.test"; }

    private MvcResult register(String email, Cookie guest) throws Exception {
        MockHttpServletRequestBuilder request = post("/api/v1/auth/register").with(csrf())
                .contentType("application/json")
                .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}");
        if (guest != null) request.cookie(guest);
        return mvc.perform(request).andReturn();
    }

    private static String guestSetCookie(MvcResult result) {
        for (String header : result.getResponse().getHeaders("Set-Cookie"))
            if (header.startsWith(GuestService.COOKIE + "=")) return header;
        return null;
    }

    private static void assertGuestCookieCleared(MvcResult result) {
        String header = guestSetCookie(result);
        assertNotNull(header, "the register response clears the Guest cookie");
        assertTrue(header.startsWith(GuestService.COOKIE + "=;"), header);
        assertTrue(header.contains("Max-Age=0"), header);
        assertTrue(header.contains("Path=/api/v1"), header);
        assertTrue(header.contains("HttpOnly"), header);
    }

    private int count(String sql, Object... args) { return db.queryForObject(sql, Integer.class, args); }

    private int guestRows(UUID guestId) {
        return count("SELECT (SELECT count(*) FROM skill_bookmarks WHERE guest_id=?) + "
                + "(SELECT count(*) FROM lesson_completions WHERE guest_id=?) + "
                + "(SELECT count(*) FROM lesson_activity WHERE guest_id=?) + "
                + "(SELECT count(*) FROM assessment_attempts WHERE guest_id=?)", guestId, guestId, guestId, guestId);
    }

    // ------------------------------------------------------------------ claim through register

    @Test void signUpClaimsEveryKindOfGuestDataAndRetiresTheGuest() throws Exception {
        Fx passed = lesson(2), plain = lesson(0), open = lesson(1);
        UUID first = item(), second = item();
        Cookie cookie = newGuest();
        Who guest = new Who(cookie, null);
        UUID guestId = guestId(cookie);

        bookmark(guest, first);
        bookmark(guest, second);
        unlock(cookie, passed);
        unlock(cookie, plain);
        clock.set(T0.plusSeconds(10));
        mvc.perform(get("/api/v1/lessons/" + plain.slug()).cookie(cookie)).andExpect(status().isOk());
        send(as(post("/api/v1/lessons/" + plain.slug() + "/completion"), guest), 200);
        clock.set(T0.plusSeconds(20));
        attempt(passed, guest, false);
        clock.set(T0.plusSeconds(30));
        JsonNode pass = attempt(passed, guest, true);
        assertTrue(pass.path("passed").asBoolean());
        clock.set(T0.plus(Duration.ofDays(1)));
        unlock(cookie, open);
        JsonNode inProgress = start(open, guest);
        assertEquals(2, count("SELECT count(*) FROM lesson_completions WHERE guest_id=?", guestId));
        assertEquals(1, count("SELECT count(*) FROM lesson_activity WHERE guest_id=?", guestId));

        String email = email();
        clock.set(T0.plus(Duration.ofDays(1)).plusSeconds(60));
        MvcResult result = register(email, cookie);
        assertEquals(201, result.getResponse().getStatus());
        JsonNode body = body(result);
        assertEquals(email, body.path("email").asText());
        assertTrue(body.has("id") && body.has("createdAt") && body.has("updatedAt"), "existing body is kept");
        assertFalse(body.has("passwordHash"));
        assertEquals(2, body.path("claimedGuestData").path("bookmarks").asInt());
        assertEquals(2, body.path("claimedGuestData").path("completedLessons").asInt());
        assertEquals(3, body.path("claimedGuestData").path("attempts").asInt(), "two submitted + one in progress");
        assertGuestCookieCleared(result);

        UUID userId = userId(email);
        assertEquals(0, guestRows(guestId), "nothing learning-related stays on the Guest");
        assertEquals(userId, db.queryForObject("SELECT claimed_by_user_id FROM guest_identities WHERE id=?", UUID.class, guestId));
        assertEquals(3, count("SELECT count(*) FROM guest_lesson_unlocks WHERE guest_id=?", guestId), "unlock history is kept");
        assertEquals(2, count("SELECT count(*) FROM skill_bookmarks WHERE user_id=?", userId));
        assertEquals(3, count("SELECT count(*) FROM assessment_attempts WHERE user_id=?", userId));
        assertEquals(pass.path("attemptId").asText(), db.queryForObject(
                "SELECT assessment_attempt_id::text FROM lesson_completions WHERE user_id=? AND lesson_id=?",
                String.class, userId, passed.lessonId()), "the completion keeps its attempt link");

        // The new account sees the claimed data (results recomputed from the moved attempts).
        Who account = new Who(null, email);
        JsonNode progress = send(as(get("/api/v1/progress"), account), 200);
        assertEquals(2, progress.path("completedLessons").size());
        assertEquals(1, progress.path("recentLessons").size());
        assertEquals(1, progress.path("inProgressAssessments").size());
        JsonNode summary = send(as(get("/api/v1/lessons/" + passed.slug() + "/assessment/summary"), account), 200);
        assertTrue(summary.path("passed").asBoolean());
        assertEquals(100, summary.path("best").path("scorePercent").asInt());
        assertEquals(pass.path("attemptId").asText(), summary.path("latest").path("attemptId").asText());
        mvc.perform(as(get("/api/v1/skills/bookmarks/summary"), account)).andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.savedCount").value(2));
        // The in-progress attempt continues under the account.
        JsonNode resumed = send(as(get("/api/v1/assessment-attempts/" + inProgress.path("attemptId").asText()), account), 200);
        assertEquals("in_progress", resumed.path("status").asText());

        // The old Guest credential no longer works anywhere.
        mvc.perform(get("/api/v1/guest/session").cookie(cookie)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/skills/bookmarks/summary").cookie(cookie)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/progress").cookie(cookie)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/assessment-attempts/" + inProgress.path("attemptId").asText()).cookie(cookie))
                .andExpect(status().isUnauthorized());
        mvc.perform(put("/api/v1/skills/bookmarks/" + first).with(csrf()).cookie(cookie)).andExpect(status().isUnauthorized());
        MvcResult reinit = mvc.perform(post("/api/v1/guest/session").with(csrf()).cookie(cookie)).andReturn();
        assertEquals(401, reinit.getResponse().getStatus());
        assertGuestCookieCleared(reinit);
    }

    @Test void signUpWithoutAGuestClaimsNothingAndSetsNoGuestCookie() throws Exception {
        MvcResult result = register(email(), null);
        assertEquals(201, result.getResponse().getStatus());
        JsonNode body = body(result);
        assertTrue(body.has("claimedGuestData"));
        assertTrue(body.path("claimedGuestData").isNull());
        assertNull(guestSetCookie(result));
    }

    @Test void anEmptyGuestIsClaimedWithZeroCounts() throws Exception {
        Cookie cookie = newGuest();
        MvcResult result = register(email(), cookie);
        assertEquals(201, result.getResponse().getStatus());
        JsonNode claimed = body(result).path("claimedGuestData");
        assertEquals(0, claimed.path("bookmarks").asInt());
        assertEquals(0, claimed.path("completedLessons").asInt());
        assertEquals(0, claimed.path("attempts").asInt());
        assertNotNull(db.queryForObject("SELECT claimed_at FROM guest_identities WHERE id=?", Timestamp.class, guestId(cookie)));
    }

    @Test void anUnknownOrExpiredGuestIsIgnoredAndRegistrationProceeds() throws Exception {
        MvcResult unknown = register(email(), new Cookie(GuestService.COOKIE, "not-a-real-guest-credential"));
        assertEquals(201, unknown.getResponse().getStatus());
        assertTrue(body(unknown).path("claimedGuestData").isNull());
        assertGuestCookieCleared(unknown);

        Cookie cookie = newGuest();
        UUID item = item();
        bookmark(new Who(cookie, null), item);
        UUID guestId = guestId(cookie);
        clock.set(T0.plus(Duration.ofDays(91)));
        MvcResult expired = register(email(), cookie);
        assertEquals(201, expired.getResponse().getStatus());
        assertTrue(body(expired).path("claimedGuestData").isNull());
        assertEquals(1, count("SELECT count(*) FROM skill_bookmarks WHERE guest_id=?", guestId), "expired data is not moved");
        assertNull(db.queryForObject("SELECT claimed_at FROM guest_identities WHERE id=?", Timestamp.class, guestId));
    }

    @Test void aClaimedGuestIsNeverClaimedAgain() throws Exception {
        Cookie cookie = newGuest();
        bookmark(new Who(cookie, null), item());
        UUID guestId = guestId(cookie);
        String firstEmail = email();
        assertEquals(1, body(register(firstEmail, cookie)).path("claimedGuestData").path("bookmarks").asInt());
        Timestamp claimedAt = db.queryForObject("SELECT claimed_at FROM guest_identities WHERE id=?", Timestamp.class, guestId);

        clock.set(T0.plusSeconds(120));
        MvcResult retry = register(email(), cookie);
        assertEquals(201, retry.getResponse().getStatus());
        assertTrue(body(retry).path("claimedGuestData").isNull(), "a retried sign-up claims nothing");
        assertGuestCookieCleared(retry);
        assertEquals(claimedAt, db.queryForObject("SELECT claimed_at FROM guest_identities WHERE id=?", Timestamp.class, guestId));
        assertEquals(userId(firstEmail), db.queryForObject("SELECT claimed_by_user_id FROM guest_identities WHERE id=?", UUID.class, guestId));
        assertEquals(1, count("SELECT count(*) FROM skill_bookmarks WHERE user_id=?", userId(firstEmail)));

        // Retrying with the already-registered email is the existing 409 and changes nothing.
        MvcResult duplicate = register(firstEmail, cookie);
        assertEquals(409, duplicate.getResponse().getStatus());
    }

    @Test void concurrentSignUpsWithOneGuestClaimItOnce() throws Exception {
        Cookie cookie = newGuest();
        bookmark(new Who(cookie, null), item());
        bookmark(new Who(cookie, null), item());
        UUID guestId = guestId(cookie);
        CountDownLatch go = new CountDownLatch(1);
        List<String> emails = List.of(email(), email(), email());
        List<JsonNode> bodies = new ArrayList<>();
        try (var pool = Executors.newFixedThreadPool(emails.size())) {
            var futures = new ArrayList<java.util.concurrent.Future<MvcResult>>();
            for (String e : emails) futures.add(pool.submit(() -> { go.await(); return register(e, cookie); }));
            go.countDown();
            for (var f : futures) {
                MvcResult r = f.get(30, TimeUnit.SECONDS);
                assertEquals(201, r.getResponse().getStatus());
                bodies.add(body(r));
            }
        }
        long claimed = bodies.stream().filter(b -> !b.path("claimedGuestData").isNull()).count();
        assertEquals(1, claimed, "exactly one registration claims the Guest");
        JsonNode winner = bodies.stream().filter(b -> !b.path("claimedGuestData").isNull()).findFirst().orElseThrow();
        assertEquals(2, winner.path("claimedGuestData").path("bookmarks").asInt());
        UUID winnerId = UUID.fromString(winner.path("id").asText());
        assertEquals(winnerId, db.queryForObject("SELECT claimed_by_user_id FROM guest_identities WHERE id=?", UUID.class, guestId));
        assertEquals(2, count("SELECT count(*) FROM skill_bookmarks WHERE user_id=?", winnerId));
        for (String e : emails) assertNotNull(userId(e), "every registration still succeeds");
    }

    @Test void aFailingClaimRollsTheRegistrationBack() throws Exception {
        Cookie cookie = newGuest();
        UUID poisoned = item(), other = item();
        bookmark(new Who(cookie, null), poisoned);
        bookmark(new Who(cookie, null), other);
        UUID guestId = guestId(cookie);
        String fn = "jpn012_fail_" + UUID.randomUUID().toString().replace("-", "");
        db.execute("CREATE FUNCTION " + fn + "() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN "
                + "IF OLD.item_id = '" + poisoned + "'::uuid THEN RAISE EXCEPTION 'injected claim failure'; END IF; "
                + "RETURN OLD; END; $$");
        db.execute("CREATE TRIGGER " + fn + " BEFORE DELETE ON skill_bookmarks FOR EACH ROW EXECUTE FUNCTION " + fn + "()");
        String email = email();
        try {
            int statusCode;
            try {
                statusCode = register(email, cookie).getResponse().getStatus();
            } catch (Exception ex) {
                statusCode = 500; // unhandled exception propagated by MockMvc
            }
            assertTrue(statusCode >= 500, "the failure surfaces as a server error: " + statusCode);
        } finally {
            db.execute("DROP TRIGGER " + fn + " ON skill_bookmarks");
            db.execute("DROP FUNCTION " + fn + "()");
        }
        assertEquals(0, count("SELECT count(*) FROM users WHERE lower(email)=lower(?)", email), "no account is created");
        assertNull(db.queryForObject("SELECT claimed_at FROM guest_identities WHERE id=?", Timestamp.class, guestId));
        assertEquals(2, count("SELECT count(*) FROM skill_bookmarks WHERE guest_id=?", guestId));
        mvc.perform(get("/api/v1/guest/session").cookie(cookie)).andExpect(status().isOk());
        // The same Guest can still be claimed once the failure is gone.
        assertEquals(2, body(register(email, cookie)).path("claimedGuestData").path("bookmarks").asInt());
    }

    @Test void aDuplicateEmailLeavesTheGuestUntouched() throws Exception {
        Who existing = existingUser();
        Cookie cookie = newGuest();
        bookmark(new Who(cookie, null), item());
        MvcResult result = register(existing.email(), cookie);
        assertEquals(409, result.getResponse().getStatus());
        assertNull(guestSetCookie(result), "the Guest keeps its cookie when sign-up fails");
        assertEquals(1, count("SELECT count(*) FROM skill_bookmarks WHERE guest_id=?", guestId(cookie)));
        mvc.perform(get("/api/v1/guest/session").cookie(cookie)).andExpect(status().isOk());
    }

    @Test void signUpWithAGuestStillRequiresCsrf() throws Exception {
        Cookie cookie = newGuest();
        bookmark(new Who(cookie, null), item());
        String email = email();
        mvc.perform(post("/api/v1/auth/register").cookie(cookie).contentType("application/json")
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isForbidden());
        assertEquals(0, count("SELECT count(*) FROM users WHERE lower(email)=lower(?)", email));
        assertNull(db.queryForObject("SELECT claimed_at FROM guest_identities WHERE id=?", Timestamp.class, guestId(cookie)));
    }

    // ------------------------------------------------------------------ merge rules (existing account data)

    @Test void mergeRulesApplyWhenTheAccountAlreadyHasData() throws Exception {
        Fx shared = lesson(1), activityOnly = lesson(0), userOlder = lesson(0);
        UUID both = item(), guestOnly = item(), userOnly = item();
        Cookie cookie = newGuest();
        Who guest = new Who(cookie, null);
        Who account = existingUser();
        UUID userId = userId(account.email()), guestId = guestId(cookie);

        bookmark(guest, both);
        bookmark(guest, guestOnly);
        bookmark(account, both);
        bookmark(account, userOnly);
        unlock(cookie, shared);
        JsonNode guestOpen = start(shared, guest);
        JsonNode userOpen = start(shared, account);

        // Completions: the earliest per Lesson wins.
        Timestamp t50 = Timestamp.from(T0.plusSeconds(50)), t100 = Timestamp.from(T0.plusSeconds(100));
        db.update("INSERT INTO lesson_completions(id,user_id,lesson_id,completed_at,source) VALUES(?,?,?,?,'explicit')",
                UUID.randomUUID(), userId, activityOnly.lessonId(), t100);
        db.update("INSERT INTO lesson_completions(id,guest_id,lesson_id,completed_at,source) VALUES(?,?,?,?,'explicit')",
                UUID.randomUUID(), guestId, activityOnly.lessonId(), t50);
        db.update("INSERT INTO lesson_completions(id,user_id,lesson_id,completed_at,source) VALUES(?,?,?,?,'explicit')",
                UUID.randomUUID(), userId, userOlder.lessonId(), t50);
        db.update("INSERT INTO lesson_completions(id,guest_id,lesson_id,completed_at,source) VALUES(?,?,?,?,'explicit')",
                UUID.randomUUID(), guestId, userOlder.lessonId(), t100);
        // Activity: the latest per Lesson wins.
        Timestamp t200 = Timestamp.from(T0.plusSeconds(200)), t300 = Timestamp.from(T0.plusSeconds(300));
        db.update("INSERT INTO lesson_activity(user_id,lesson_id,last_opened_at) VALUES(?,?,?)", userId, activityOnly.lessonId(), t200);
        db.update("INSERT INTO lesson_activity(guest_id,lesson_id,last_opened_at) VALUES(?,?,?)", guestId, activityOnly.lessonId(), t300);
        db.update("INSERT INTO lesson_activity(user_id,lesson_id,last_opened_at) VALUES(?,?,?)", userId, userOlder.lessonId(), t300);
        db.update("INSERT INTO lesson_activity(guest_id,lesson_id,last_opened_at) VALUES(?,?,?)", guestId, userOlder.lessonId(), t200);

        clock.set(T0.plusSeconds(400));
        GuestClaimService.ClaimedGuestData claimed = new TransactionTemplate(transactions)
                .execute(s -> claims.claim(cookie.getValue(), userId));
        assertNotNull(claimed);
        assertEquals(1, claimed.bookmarks(), "duplicates collapse");
        assertEquals(2, claimed.completedLessons());
        assertEquals(0, claimed.attempts(), "the Guest's unfinished attempt yields to the account's");

        assertEquals(0, guestRows(guestId));
        assertEquals(3, count("SELECT count(*) FROM skill_bookmarks WHERE user_id=?", userId));
        assertEquals(t50, db.queryForObject("SELECT completed_at FROM lesson_completions WHERE user_id=? AND lesson_id=?",
                Timestamp.class, userId, activityOnly.lessonId()));
        assertEquals(t50, db.queryForObject("SELECT completed_at FROM lesson_completions WHERE user_id=? AND lesson_id=?",
                Timestamp.class, userId, userOlder.lessonId()));
        assertEquals(t300, db.queryForObject("SELECT last_opened_at FROM lesson_activity WHERE user_id=? AND lesson_id=?",
                Timestamp.class, userId, activityOnly.lessonId()));
        assertEquals(t300, db.queryForObject("SELECT last_opened_at FROM lesson_activity WHERE user_id=? AND lesson_id=?",
                Timestamp.class, userId, userOlder.lessonId()));
        assertEquals("in_progress", db.queryForObject("SELECT status FROM assessment_attempts WHERE id=?::uuid",
                String.class, userOpen.path("attemptId").asText()));
        assertEquals("abandoned", db.queryForObject("SELECT status FROM assessment_attempts WHERE id=?::uuid AND user_id=?",
                String.class, guestOpen.path("attemptId").asText(), userId));

        // Claiming the same credential again (any account) finds nothing.
        Who another = existingUser();
        assertNull(new TransactionTemplate(transactions).execute(s -> claims.claim(cookie.getValue(), userId(another.email()))));
    }

    @Test void theClaimRunsOnlyInsideATransaction() {
        assertThrows(org.springframework.transaction.IllegalTransactionStateException.class,
                () -> claims.claim("anything", UUID.randomUUID()));
    }

    // ------------------------------------------------------------------ schema guards and lifecycle

    @Test void attemptsTransferOnlyToTheClaimingUserWithNothingElseChanged() throws Exception {
        Fx fx = lesson(1);
        Cookie cookie = newGuest();
        Who guest = new Who(cookie, null);
        unlock(cookie, fx);
        String attemptId = attempt(fx, guest, true).path("attemptId").asText();
        UUID guestId = guestId(cookie), stranger = userId(existingUser().email());

        DataAccessException notClaimed = assertThrows(DataAccessException.class, () -> db.update(
                "UPDATE assessment_attempts SET user_id=?, guest_id=NULL WHERE id=?::uuid", stranger, attemptId));
        assertTrue(notClaimed.getMessage().contains("immutable"), notClaimed.getMessage());

        String email = email();
        assertEquals(1, body(register(email, cookie)).path("claimedGuestData").path("attempts").asInt());
        UUID owner = userId(email);
        assertEquals(owner, db.queryForObject("SELECT user_id FROM assessment_attempts WHERE id=?::uuid", UUID.class, attemptId));
        // Once transferred, the submitted attempt is frozen again.
        assertThrows(DataAccessException.class, () -> db.update(
                "UPDATE assessment_attempts SET user_id=? WHERE id=?::uuid", stranger, attemptId));
        assertThrows(DataAccessException.class, () -> db.update(
                "UPDATE assessment_attempts SET score_percent=0 WHERE id=?::uuid", attemptId));
        assertEquals(guestId, guestId(cookie));
    }

    @Test void claimedShellsSurviveGuestRetentionAndGoWithTheAccount() throws Exception {
        Fx fx = lesson(0);
        Cookie cookie = newGuest();
        unlock(cookie, fx);
        UUID guestId = guestId(cookie);
        String email = email();
        assertEquals(201, register(email, cookie).getResponse().getStatus());

        clock.set(T0.plus(Duration.ofDays(200)));
        guests.cleanupExpired();
        assertEquals(1, count("SELECT count(*) FROM guest_identities WHERE id=?", guestId));
        assertEquals(1, count("SELECT count(*) FROM guest_lesson_unlocks WHERE guest_id=?", guestId));

        db.update("DELETE FROM users WHERE id=?", userId(email));
        assertEquals(0, count("SELECT count(*) FROM guest_identities WHERE id=?", guestId));
        assertEquals(0, count("SELECT count(*) FROM guest_lesson_unlocks WHERE guest_id=?", guestId));
    }

    @Test void aGuestRequestThatWaitedForTheLockIsRejectedOnceClaimed() throws Exception {
        Cookie cookie = newGuest();
        UUID guestId = guestId(cookie);
        assertEquals(201, register(email(), cookie).getResponse().getStatus());
        GuestException ex = assertThrows(GuestException.class, () -> new TransactionTemplate(transactions)
                .executeWithoutResult(s -> guests.lock(new GuestService.Actor(guestId, true))));
        assertEquals("guest_identity_invalid", ex.code());
    }
}
