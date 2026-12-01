package com.nichigo.api.assessment;

import com.nichigo.api.guest.GuestService;
import jakarta.servlet.http.Cookie;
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
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import java.util.random.RandomGenerator;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** JPN-032 Practice. Requires PostgreSQL (DB_URL pointing at an isolated jpn021_ schema). */
@SpringBootTest
@AutoConfigureMockMvc
@Import(PracticeIntegrationTest.TestBeans.class)
class PracticeIntegrationTest {
    @TestConfiguration
    static class TestBeans {
        @Bean @Primary RandomGenerator practiceRandom() { return new Random(424242L); }
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper json;

    record Fx(String slug, UUID lessonId, List<UUID> questionIds, List<UUID> questionRights) {}
    record Who(Cookie guest, String email) {}

    private static final List<String> SIX = List.of("single_choice", "matching_pairs", "fill_text", "fill_choice",
            "ordering", "typed_answer");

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

    private UUID rights() {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO content_rights(id,origin_kind,source_label,attribution,permission_basis,evidence_ref,clearance_status) "
                + "VALUES(?,'original','Nichigo','Nichigo','original work','private-evidence','cleared')", id);
        return id;
    }

    private Fx lesson(List<String> variants) {
        UUID lessonRights = rights(), lessonId = UUID.randomUUID();
        String slug = "practice-" + lessonId;
        db.update("INSERT INTO lessons(id,stable_key,slug,title_vi,rights_id) VALUES(?,?,?,?,?)", lessonId, slug, slug, "Lesson", lessonRights);
        db.update("INSERT INTO lesson_revisions(lesson_id,revision,title_vi,rights_id) VALUES(?,1,'Lesson',?)", lessonId, lessonRights);
        if (!variants.isEmpty())
            db.update("INSERT INTO lesson_revision_assessments(lesson_id,lesson_revision,size,pass_percent) VALUES(?,1,?,80)", lessonId, Math.min(5, variants.size()));
        List<UUID> questionIds = new ArrayList<>(), questionRights = new ArrayList<>();
        int position = 1;
        for (String variant : variants) {
            UUID q = UUID.randomUUID(), r = rights();
            db.update("INSERT INTO questions(id,stable_key,kind,payload,rights_id) VALUES(?,?,?,?::jsonb,?)", q, "q-" + q, kindOf(variant), payload(variant), r);
            db.update("INSERT INTO question_revisions(question_id,revision,kind,payload,rights_id) VALUES(?,1,?,?::jsonb,?)", q, kindOf(variant), payload(variant), r);
            db.update("UPDATE question_revisions SET sealed_at=now() WHERE question_id=? AND revision=1", q);
            db.update("UPDATE questions SET published_revision=1 WHERE id=?", q);
            db.update("INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES(?,1,?,?,1)", lessonId, position++, q);
            questionIds.add(q);
            questionRights.add(r);
        }
        db.update("UPDATE lesson_revisions SET sealed_at=now() WHERE lesson_id=? AND revision=1", lessonId);
        db.update("UPDATE lessons SET published_revision=1 WHERE id=?", lessonId);
        return new Fx(slug, lessonId, questionIds, questionRights);
    }

    private Cookie newGuest() throws Exception {
        MvcResult result = mvc.perform(post("/api/v1/guest/session").with(csrf())).andExpect(status().isCreated()).andReturn();
        String raw = result.getResponse().getHeader("Set-Cookie");
        return new Cookie(GuestService.COOKIE, raw.split(";", 2)[0].split("=", 2)[1]);
    }

    private Who newUser() {
        String email = "practice-" + UUID.randomUUID() + "@example.test";
        db.update("INSERT INTO users(id,email,password_hash) VALUES(?,?,'unused')", UUID.randomUUID(), email);
        return new Who(null, email);
    }

    private MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder builder, Who who, boolean withCsrf) {
        if (who.guest() != null) builder.cookie(who.guest());
        if (who.email() != null) builder.with(user(who.email()));
        if (withCsrf) builder.with(csrf());
        return builder;
    }

    private String raw(MvcResult r) throws Exception { return r.getResponse().getContentAsString(StandardCharsets.UTF_8); }

    private JsonNode send(MockHttpServletRequestBuilder builder, int expected) throws Exception {
        MvcResult r = mvc.perform(builder).andExpect(status().is(expected)).andReturn();
        return json.readTree(raw(r));
    }

    private JsonNode practice(Fx fx, Who who, int expected) throws Exception {
        return send(as(get("/api/v1/lessons/" + fx.slug() + "/practice"), who, false), expected);
    }

    private JsonNode check(Fx fx, Who who, String content, int expected) throws Exception {
        return send(as(post("/api/v1/lessons/" + fx.slug() + "/practice/check"), who, true).contentType("application/json").content(content), expected);
    }

    private String checkBody(String questionId, int revision, JsonNode answer) {
        ObjectNode body = json.createObjectNode().put("questionId", questionId).put("revision", revision);
        body.set("answer", answer);
        return body.toString();
    }

    private static String keyOfText(JsonNode choices, String text) {
        for (JsonNode c : choices) if (c.path("text").asText().equals(text)) return c.path("key").asText();
        throw new AssertionError(text);
    }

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
                List<String> texts = new ArrayList<>(List.of("あ", "い", "う"));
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

    private int tableRows() {
        return db.queryForObject("SELECT (SELECT count(*) FROM assessment_attempts) + (SELECT count(*) FROM assessment_attempt_questions)"
                + " + (SELECT count(*) FROM assessment_attempt_answers) + (SELECT count(*) FROM guest_lesson_unlocks)"
                + " + (SELECT count(*) FROM guest_identities)", Integer.class);
    }

    // ------------------------------------------------------------------ GET practice

    @Test void practiceReturnsEveryBankQuestionOnceShuffledWithoutKeysOrAnswers() throws Exception {
        Fx fx = lesson(SIX);
        Who user = newUser();
        MvcResult r = mvc.perform(as(get("/api/v1/lessons/" + fx.slug() + "/practice"), user, false)).andExpect(status().isOk()).andReturn();
        String text = raw(r);
        JsonNode view = json.readTree(text);
        assertEquals(fx.slug(), view.path("lessonSlug").asText());
        JsonNode questions = view.path("questions");
        assertEquals(6, questions.size(), "the whole bank, not a sample of five");
        Set<String> tokens = new HashSet<>(), kinds = new HashSet<>();
        for (int i = 0; i < 6; i++) {
            JsonNode q = questions.get(i);
            assertEquals(i + 1, q.path("position").asInt());
            assertEquals(1, q.path("revision").asInt());
            tokens.add(q.path("questionId").asText());
            kinds.add(q.path("kind").asText() + (q.has("options") && q.path("kind").asText().equals("fill_blank") ? "+" : ""));
            assertTrue(q.has("promptVi"));
        }
        assertEquals(6, tokens.size());
        assertEquals(Set.of("single_choice", "matching_pairs", "fill_blank", "fill_blank+", "ordering", "typed_answer"), kinds);
        for (String forbidden : List.of("correctOptionKey", "acceptedAnswers", "explanationVi", "EXPL-SECRET", "ans-", "pair-", "seg-",
                "ゆう", "ひみつ", "correct"))
            assertFalse(text.contains(forbidden), forbidden + " leaked");
        for (UUID q : fx.questionIds()) assertFalse(text.contains(q.toString()), "canonical question id leaked");
        for (JsonNode q : questions)
            for (String field : List.of("options", "pairsLeft", "pairsRight", "segments"))
                for (JsonNode c : q.path(field)) assertTrue(c.path("key").asText().matches("k[0-9a-f]{8}"));
        assertEquals("あ［＿］", findKind(questions, "fill_blank", false).path("textJa").asText());
        assertEquals(3, findKind(questions, "ordering", false).path("segments").size());

        // Every request reshuffles and reissues tokens; the same Question never has the same token twice.
        JsonNode again = practice(fx, user, 200).path("questions");
        Set<String> secondTokens = new HashSet<>();
        again.forEach(q -> secondTokens.add(q.path("questionId").asText()));
        assertTrue(java.util.Collections.disjoint(tokens, secondTokens));
        List<String> order1 = new ArrayList<>(), order2 = new ArrayList<>();
        questions.forEach(q -> order1.add(q.path("kind").asText() + q.path("promptVi").asText()));
        again.forEach(q -> order2.add(q.path("kind").asText() + q.path("promptVi").asText()));
        boolean differentOrderSomewhere = false;
        for (int i = 0; i < 6 && !differentOrderSomewhere; i++) {
            List<String> next = new ArrayList<>();
            practice(fx, user, 200).path("questions").forEach(q -> next.add(q.path("kind").asText() + q.path("promptVi").asText()));
            differentOrderSomewhere = !next.equals(order1) || !order2.equals(order1);
        }
        assertTrue(differentOrderSomewhere, "the question order is shuffled");
    }

    private JsonNode findKind(JsonNode questions, String kind, boolean withOptions) {
        for (JsonNode q : questions)
            if (q.path("kind").asText().equals(kind) && (!kind.equals("fill_blank") || q.has("options") == withOptions)) return q;
        throw new AssertionError(kind);
    }

    @Test void practiceNeedsAnActorTheUnlockAndAnAvailableAssessment() throws Exception {
        Fx fx = lesson(SIX), none = lesson(List.of());
        mvc.perform(get("/api/v1/lessons/" + fx.slug() + "/practice")).andExpect(status().isUnauthorized());
        Who guest = new Who(newGuest(), null);
        assertEquals("lesson_not_unlocked", practice(fx, guest, 403).path("code").asText());
        mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/unlock"), guest, true)).andExpect(status().isOk());
        int unlocks = db.queryForObject("SELECT count(*) FROM guest_lesson_unlocks", Integer.class);
        assertEquals(6, practice(fx, guest, 200).path("questions").size());
        assertEquals(unlocks, db.queryForObject("SELECT count(*) FROM guest_lesson_unlocks", Integer.class), "Practice never spends an unlock");
        Who user = newUser();
        assertEquals("content_not_found", practice(none, user, 404).path("code").asText());
        send(as(get("/api/v1/lessons/missing-lesson/practice"), user, false), 404);
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", fx.questionRights().get(2));
        assertEquals("content_not_found", practice(fx, user, 404).path("code").asText());
    }

    // ------------------------------------------------------------------ POST check

    @Test void checkGradesEveryKindRightAndWrongWithoutRevealingAnythingBeforeTheCall() throws Exception {
        Fx fx = lesson(SIX);
        Who user = newUser();
        JsonNode questions = practice(fx, user, 200).path("questions");
        for (JsonNode q : questions) {
            String id = q.path("questionId").asText();
            JsonNode good = check(fx, user, checkBody(id, 1, answerFor(q, true)), 200);
            assertTrue(good.path("correct").asBoolean(), q.path("kind").asText());
            assertEquals(answerFor(q, true), good.path("correctAnswer"), "correctAnswer uses the token's opaque keys");
            assertTrue(good.path("explanationVi").asText().startsWith("EXPL-SECRET"));
            JsonNode bad = check(fx, user, checkBody(id, 1, answerFor(q, false)), 200);
            assertFalse(bad.path("correct").asBoolean(), q.path("kind").asText());
            assertEquals(answerFor(q, true), bad.path("correctAnswer"));
            assertTrue(bad.path("explanationVi").asText().startsWith("EXPL-SECRET"));
        }
        // Stateless: the same token can be checked again, and typed answers use the Assessment normalization.
        JsonNode typed = findKind(questions, "typed_answer", false);
        ObjectNode withStop = json.createObjectNode().put("text", " ひみつ。 ");
        assertTrue(check(fx, user, checkBody(typed.path("questionId").asText(), 1, withStop), 200).path("correct").asBoolean());
        assertFalse(check(fx, user, checkBody(typed.path("questionId").asText(), 1, json.createObjectNode().put("text", "秘密")), 200).path("correct").asBoolean());
    }

    @Test void malformedAnswersAndRequestsAreRejected() throws Exception {
        Fx fx = lesson(SIX);
        Who user = newUser();
        JsonNode questions = practice(fx, user, 200).path("questions");
        JsonNode choice = findKind(questions, "single_choice", false), order = findKind(questions, "ordering", false);
        String id = choice.path("questionId").asText();
        for (String bad : List.of("{\"optionKey\":\"ans-a\"}", "{\"optionKey\":\"nope\"}", "{\"text\":\"あ\"}", "{}", "\"x\"", "null"))
            assertEquals("invalid_answer", check(fx, user, "{\"questionId\":\"" + id + "\",\"revision\":1,\"answer\":" + bad + "}", 400).path("code").asText(), bad);
        assertEquals("invalid_answer", check(fx, user, "{\"questionId\":\"" + order.path("questionId").asText()
                + "\",\"revision\":1,\"answer\":{\"order\":[\"seg-1\",\"seg-2\",\"seg-3\"]}}", 400).path("code").asText());
        for (String bad : List.of("{}", "{\"questionId\":\"" + id + "\",\"revision\":1}", "{\"revision\":1,\"answer\":{}}",
                "{\"questionId\":\"" + id + "\",\"revision\":\"1\",\"answer\":{}}", "{\"questionId\":5,\"revision\":1,\"answer\":{}}"))
            assertEquals("invalid_request", check(fx, user, bad, 400).path("code").asText(), bad);
        check(fx, user, "not json", 400);
    }

    @Test void forgedModifiedForeignAndStaleTokensAreNotFound() throws Exception {
        Fx fx = lesson(SIX), other = lesson(SIX);
        Who user = newUser();
        JsonNode q = practice(fx, user, 200).path("questions").get(0);
        JsonNode foreign = practice(other, user, 200).path("questions").get(0);
        String token = q.path("questionId").asText();
        ObjectNode answer = answerFor(q, true);
        assertTrue(check(fx, user, checkBody(token, 1, answer), 200).path("correct").asBoolean());

        char last = token.charAt(token.length() - 1);
        String tampered = token.substring(0, token.length() - 1) + (last == '0' ? '1' : '0');
        char first = token.charAt(0);
        String otherNonce = (first == '0' ? '1' : '0') + token.substring(1);
        List<String> bad = List.of(tampered, otherNonce, UUID.randomUUID().toString(), "not-a-uuid", "", fx.questionIds().get(0).toString(),
                new UUID(0, 0).toString(), foreign.path("questionId").asText());
        for (String t : bad)
            assertEquals("question_not_in_lesson", check(fx, user, checkBody(t, 1, answer), 404).path("code").asText(), t);
        // The right token with a different revision, and the token on another Lesson, are rejected too.
        assertEquals("question_not_in_lesson", check(fx, user, checkBody(token, 2, answer), 404).path("code").asText());
        assertEquals("question_not_in_lesson", check(other, user, checkBody(token, 1, answer), 404).path("code").asText());
        assertEquals("question_not_in_lesson", check(other, user, checkBody(foreign.path("questionId").asText(), 2, answerFor(foreign, true)), 404).path("code").asText());
        assertTrue(check(other, user, checkBody(foreign.path("questionId").asText(), 1, answerFor(foreign, true)), 200).path("correct").asBoolean());
    }

    @Test void rightsLossMakesCheckConflictAndLeavesNoGradingBehind() throws Exception {
        Fx fx = lesson(SIX);
        Who user = newUser();
        JsonNode q = practice(fx, user, 200).path("questions").get(0);
        db.update("UPDATE content_rights SET clearance_status='revoked' WHERE id=?", fx.questionRights().get(4));
        assertEquals("assessment_unavailable", check(fx, user, checkBody(q.path("questionId").asText(), 1, answerFor(q, true)), 409).path("code").asText());
        db.update("UPDATE lessons SET published_revision=NULL WHERE id=?", fx.lessonId());
        check(fx, user, checkBody(q.path("questionId").asText(), 1, answerFor(q, true)), 404);
    }

    @Test void checkFollowsTheUnlockCsrfAndActorRules() throws Exception {
        Fx fx = lesson(SIX), none = lesson(List.of());
        Who user = newUser();
        JsonNode q = practice(fx, user, 200).path("questions").get(0);
        String body = checkBody(q.path("questionId").asText(), 1, answerFor(q, true));
        mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/practice/check"), user, false).contentType("application/json").content(body))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/lessons/" + fx.slug() + "/practice/check").with(csrf()).contentType("application/json").content(body))
                .andExpect(status().isUnauthorized());
        Who guest = new Who(newGuest(), null);
        assertEquals("lesson_not_unlocked", check(fx, guest, body, 403).path("code").asText());
        mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/unlock"), guest, true)).andExpect(status().isOk());
        assertTrue(check(fx, guest, body, 200).path("correct").asBoolean(), "tokens are not tied to the actor, only to the Lesson");
        assertEquals("content_not_found", check(none, user, body, 404).path("code").asText());
        send(as(post("/api/v1/lessons/missing-lesson/practice/check"), user, true).contentType("application/json").content(body), 404);
    }

    @Test void practiceWritesNothing() throws Exception {
        Fx fx = lesson(SIX);
        Who user = newUser();
        Who guest = new Who(newGuest(), null);
        mvc.perform(as(post("/api/v1/lessons/" + fx.slug() + "/unlock"), guest, true)).andExpect(status().isOk());
        int before = tableRows();
        for (Who who : List.of(user, guest)) {
            JsonNode questions = practice(fx, who, 200).path("questions");
            for (JsonNode q : questions) {
                check(fx, who, checkBody(q.path("questionId").asText(), 1, answerFor(q, true)), 200);
                check(fx, who, checkBody(q.path("questionId").asText(), 1, answerFor(q, false)), 200);
            }
        }
        assertEquals(before, tableRows());
        assertEquals(0, db.queryForObject("SELECT count(*) FROM assessment_attempts WHERE lesson_id=?", Integer.class, fx.lessonId()));
    }
}
