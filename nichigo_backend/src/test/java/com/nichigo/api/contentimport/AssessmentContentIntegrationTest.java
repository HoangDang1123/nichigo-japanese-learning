package com.nichigo.api.contentimport;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * JPN-032 BE-1: Questions and Lesson assessment configuration through import, review and publication.
 * Requires PostgreSQL (DB_URL pointing at an isolated jpn021_ schema, as for the other pipeline tests).
 */
@SpringBootTest
@AutoConfigureMockMvc
@WithMockUser
class AssessmentContentIntegrationTest {
    private static final List<String> QUESTIONS = List.of("q-choice-a", "q-match-kana", "q-fill-text",
            "q-fill-choice", "q-order-kana", "q-typed-ai");
    private static final List<String> KEYS = List.of("original-assessment-sample", "original-sample", "kana-a", "kana-i",
            "q-choice-a", "q-match-kana", "q-fill-text", "q-fill-choice", "q-order-kana", "q-typed-ai",
            "intro-kana-a", "intro-path");

    @Autowired ContentImportService importer;
    @Autowired ContentReviewService reviews;
    @Autowired ContentPublicationService publisher;
    @Autowired ContentPackageValidator validator;
    @Autowired JdbcContentReferenceResolver resolver;
    @Autowired JdbcTemplate db;
    @Autowired MockMvc mvc;
    private final ObjectMapper mapper = new ObjectMapper();

    // ---------------------------------------------------------------- import

    @Test void importStoresQuestionsAndAssessmentConfigAndIsIdempotent() throws Exception {
        String s = suffix();
        Map<String, byte[]> files = pkg(s);
        var principal = operator();
        var report = validator.dryRun(files, resolver);
        assertTrue(report.valid(), report.toString());
        assertEquals("applied", importer.apply(files, principal).status());
        assertEquals("already_applied", importer.apply(files, principal).status());
        assertThrows(IllegalStateException.class, () -> importer.apply(changedRights(files, s), principal));

        assertEquals(6, count("SELECT count(*) FROM questions WHERE stable_key LIKE ?", "%-" + s));
        assertEquals(Set.of("single_choice", "matching_pairs", "fill_blank", "ordering", "typed_answer"),
                new TreeSet<>(db.queryForList("SELECT DISTINCT kind FROM questions WHERE stable_key LIKE ?", String.class, "%-" + s)));
        assertEquals(6, count("SELECT count(*) FROM questions WHERE stable_key LIKE ? AND edit_version=1 AND editorial_status='draft' AND published_revision IS NULL", "%-" + s));
        assertEquals(6, count("SELECT count(*) FROM content_editorial_ownership o JOIN questions q ON q.id=o.entity_id WHERE o.entity_kind='question' AND q.stable_key LIKE ?", "%-" + s));
        assertEquals(6, db.queryForObject("SELECT (entity_counts->>'questions')::int FROM content_import_batches WHERE package_key=?", Integer.class, "original-assessment-sample-" + s));
        assertEquals(1, count("SELECT count(*) FROM lesson_assessments a JOIN lessons l ON l.id=a.lesson_id WHERE l.stable_key=? AND a.size=5 AND a.pass_percent=80", key("intro-kana-a", s)));
        assertEquals(QUESTIONS.stream().map(q -> key(q, s)).toList(), db.queryForList(
                "SELECT q.stable_key FROM lesson_assessment_questions aq JOIN lessons l ON l.id=aq.lesson_id JOIN questions q ON q.id=aq.question_id WHERE l.stable_key=? ORDER BY aq.position",
                String.class, key("intro-kana-a", s)));
        // Item edges and payload are stored verbatim, answers included (private editorial draft only).
        assertTrue(db.queryForObject("SELECT payload::text FROM questions WHERE stable_key=?", String.class, key("q-typed-ai", s)).contains("あい"));
    }

    @Test void lessonPackageCanReferenceExistingQuestionsWithoutRedeclaringThem() throws Exception {
        String s = suffix(), other = suffix();
        importer.apply(pkg(s), operator());
        Map<String, byte[]> files = new LinkedHashMap<>(pkg(other));
        files.remove("questions.json");
        files.remove("items.csv");
        files.remove("paths.json");
        ObjectNode manifest = (ObjectNode) mapper.readTree(files.get("manifest.json"));
        ArrayNode declared = (ArrayNode) manifest.path("files");
        for (int i = declared.size() - 1; i >= 0; i--)
            if (!Set.of("rights", "lessons").contains(declared.get(i).path("type").asText())) declared.remove(i);
        files.put("manifest.json", mapper.writeValueAsBytes(manifest));
        files.put("lessons.json", new String(files.get("lessons.json"), StandardCharsets.UTF_8)
                .replace("\"kana-a-" + other + "\"", "\"kana-a-" + s + "\"").replace("\"kana-i-" + other + "\"", "\"kana-i-" + s + "\"")
                .replaceAll("\"q-([a-z-]+)-" + other + "\"", "\"q-$1-" + s + "\"").getBytes(StandardCharsets.UTF_8));
        var report = validator.dryRun(files, resolver);
        assertTrue(report.valid(), report.toString());
        importer.apply(files, operator());
        assertEquals(0, count("SELECT count(*) FROM questions WHERE stable_key LIKE ?", "%-" + other));
        assertEquals(6, count("SELECT count(*) FROM lesson_assessment_questions aq JOIN lessons l ON l.id=aq.lesson_id WHERE l.stable_key=?", key("intro-kana-a", other)));
        // A reference to a Question that exists nowhere is still rejected against the database.
        Map<String, byte[]> broken = new LinkedHashMap<>(files);
        broken.put("lessons.json", new String(files.get("lessons.json"), StandardCharsets.UTF_8)
                .replace("q-typed-ai-" + s, "q-ghost-" + s).getBytes(StandardCharsets.UTF_8));
        assertTrue(validator.dryRun(broken, resolver).errors().stream().anyMatch(d -> d.code().equals("CONTENT_REFERENCE_MISSING")));
        assertThrows(IllegalArgumentException.class, () -> importer.apply(broken, operator()));
    }

    @Test void invalidAssessmentPackageLeavesNoQuestionsBehind() throws Exception {
        String s = suffix();
        Map<String, byte[]> files = pkg(s);
        files.put("lessons.json", new String(files.get("lessons.json"), StandardCharsets.UTF_8)
                .replace("\"passPercent\": 80", "\"passPercent\": 60").getBytes(StandardCharsets.UTF_8));
        assertFalse(validator.dryRun(files, resolver).valid());
        assertThrows(IllegalArgumentException.class, () -> importer.apply(files, operator()));
        assertEquals(0, count("SELECT count(*) FROM questions WHERE stable_key LIKE ?", "%-" + s));
        assertEquals(0, count("SELECT count(*) FROM content_import_batches WHERE package_key=?", "original-assessment-sample-" + s));
    }

    @Test void olderPackageVersionsDoNotWipeAnAssessmentButSchema12CanRemoveIt() throws Exception {
        String s = suffix();
        var principal = operator();
        importer.apply(pkg(s), principal);
        String lesson = key("intro-kana-a", s);
        assertEquals(6, bankSize(lesson));

        Map<String, byte[]> v11 = lessonOnlyPackage(s, "1.1", "1.0.1", false);
        var report = validator.dryRun(v11, resolver);
        assertTrue(report.valid(), report.toString());
        assertEquals("applied", importer.apply(v11, principal).status());
        assertEquals(6, bankSize(lesson), "a 1.1 package cannot express assessments and must leave them alone");
        assertEquals(2L, db.queryForObject("SELECT edit_version FROM lessons WHERE stable_key=?", Long.class, lesson));

        Map<String, byte[]> v12 = lessonOnlyPackage(s, "1.2", "1.0.2", false);
        assertTrue(validator.dryRun(v12, resolver).valid());
        assertEquals("applied", importer.apply(v12, principal).status());
        assertEquals(0, bankSize(lesson), "a 1.2 lesson without an assessment block removes it");
        assertEquals(0, count("SELECT count(*) FROM lesson_assessments a JOIN lessons l ON l.id=a.lesson_id WHERE l.stable_key=?", lesson));
        assertEquals(6, count("SELECT count(*) FROM questions WHERE stable_key LIKE ?", "%-" + s), "Questions themselves are retained");
    }

    // ---------------------------------------------------------------- review and publication gates

    @Test void lessonPublicationPinsReviewedPublishedRightsEligibleQuestionsOnly() throws Exception {
        String s = suffix();
        var principal = operator();
        importer.apply(pkg(s), principal);
        String lesson = key("intro-kana-a", s);
        reviews.reviewRights(key("original-sample", s), "cleared", principal);

        // Required pins name every Item and every Question of the bank.
        Set<String> required = publisher.preview("lesson", lesson).requiredPins().keySet();
        Set<String> expected = new TreeSet<>(List.of(key("kana-a", s), key("kana-i", s)));
        QUESTIONS.forEach(q -> expected.add("question:" + key(q, s)));
        assertEquals(expected, required);

        // A Question is not publishable before its current draft is language-reviewed.
        assertThrows(IllegalStateException.class, () -> publisher.publish("question", key("q-choice-a", s), 1, Map.of(), principal));
        assertEquals(0, count("SELECT count(*) FROM question_revisions WHERE question_id=(SELECT id FROM questions WHERE stable_key=?)", key("q-choice-a", s)));
        assertThrows(SecurityException.class, () -> reviews.reviewLanguage("question", key("q-choice-a", s), 1, null));
        assertThrows(IllegalStateException.class, () -> reviews.reviewLanguage("question", key("q-choice-a", s), 7, principal), "stale version");

        for (String item : List.of("kana-a", "kana-i")) {
            reviews.reviewLanguage("item", key(item, s), 1, principal);
            assertEquals(1, publisher.publish("item", key(item, s), 1, Map.of(), principal).revision());
        }
        reviews.reviewLanguage("lesson", lesson, 1, principal);

        // Lesson pins must cover the whole bank.
        assertThrows(IllegalArgumentException.class, () -> publisher.publish("lesson", lesson, 1, itemPins(s), principal));

        // Questions that were never published cannot be pinned.
        assertThrows(IllegalStateException.class, () -> publisher.publish("lesson", lesson, 1, allPins(s), principal));
        assertEquals(0, count("SELECT count(*) FROM lesson_revisions WHERE lesson_id=(SELECT id FROM lessons WHERE stable_key=?)", lesson));

        // Reviewed but unpublished: still rejected. Publish five of six: still rejected.
        for (String q : QUESTIONS.subList(0, 5)) {
            assertEquals(1L, reviews.reviewLanguage("question", key(q, s), 1, principal));
            assertEquals(1, publisher.publish("question", key(q, s), 1, Map.of(), principal).revision());
        }
        assertThrows(IllegalStateException.class, () -> publisher.publish("lesson", lesson, 1, allPins(s), principal));
        assertEquals(0, count("SELECT count(*) FROM lesson_revision_assessments WHERE lesson_id=(SELECT id FROM lessons WHERE stable_key=?)", lesson));
        // A pin to a revision that does not exist yet is also rejected.
        Map<String, Integer> future = allPins(s);
        future.put("question:" + key("q-choice-a", s), 2);
        reviews.reviewLanguage("question", key("q-typed-ai", s), 1, principal);
        assertEquals(1, publisher.publish("question", key("q-typed-ai", s), 1, Map.of(), principal).revision());
        assertThrows(IllegalStateException.class, () -> publisher.publish("lesson", lesson, 1, future, principal));

        // With every Question published the Lesson publishes and records exact pins in bank order.
        var published = publisher.publish("lesson", lesson, 1, allPins(s), principal);
        assertEquals(1, published.revision());
        UUID lessonId = db.queryForObject("SELECT id FROM lessons WHERE stable_key=?", UUID.class, lesson);
        assertEquals(1, count("SELECT count(*) FROM lesson_revision_assessments WHERE lesson_id=? AND lesson_revision=1 AND size=5 AND pass_percent=80", lessonId));
        assertEquals(QUESTIONS.stream().map(q -> key(q, s)).toList(), db.queryForList(
                "SELECT q.stable_key FROM lesson_revision_assessment_questions aq JOIN questions q ON q.id=aq.question_id WHERE aq.lesson_id=? AND aq.lesson_revision=1 ORDER BY aq.position",
                String.class, lessonId));
        assertEquals(6, count("SELECT count(*) FROM lesson_revision_assessment_questions WHERE lesson_id=? AND lesson_revision=1 AND question_revision=1", lessonId));
        assertTrue(db.queryForObject("SELECT lesson_assessment_available(?,1)", Boolean.class, lessonId));
        assertTrue(db.queryForObject("SELECT selected_pins::text FROM content_publication_audit WHERE entity_kind='lesson' AND entity_id=?", String.class, lessonId)
                .contains("question:" + key("q-choice-a", s)));
        assertEquals(1, count("SELECT published_revision FROM lessons WHERE id=?", lessonId));
    }

    @Test void aLessonWithoutAssessmentPublishesExactlyAsBefore() throws Exception {
        String s = suffix();
        var principal = operator();
        importer.apply(lessonOnlyFullPackage(s), principal);
        String lesson = key("intro-kana-a", s);
        reviews.reviewRights(key("original-sample", s), "cleared", principal);
        for (String item : List.of("kana-a", "kana-i")) {
            reviews.reviewLanguage("item", key(item, s), 1, principal);
            publisher.publish("item", key(item, s), 1, Map.of(), principal);
        }
        reviews.reviewLanguage("lesson", lesson, 1, principal);
        assertEquals(Set.of(key("kana-a", s), key("kana-i", s)), publisher.preview("lesson", lesson).requiredPins().keySet());
        assertEquals(1, publisher.publish("lesson", lesson, 1, itemPins(s), principal).revision());
        assertEquals(0, count("SELECT count(*) FROM lesson_revision_assessments WHERE lesson_id=(SELECT id FROM lessons WHERE stable_key=?)", lesson));
        assertFalse(db.queryForObject("SELECT lesson_assessment_available(id,1) FROM lessons WHERE stable_key=?", Boolean.class, lesson));
    }

    @Test void questionRightsMustBeClearedToPublishAndToBePinned() throws Exception {
        String s = suffix();
        var principal = operator();
        importer.apply(packageWithSeparateQuestionRights(s), principal);
        String lesson = key("intro-kana-a", s), typed = key("q-typed-ai", s), rightsB = key("original-sample-b", s);
        reviews.reviewRights(key("original-sample", s), "cleared", principal);
        for (String item : List.of("kana-a", "kana-i")) {
            reviews.reviewLanguage("item", key(item, s), 1, principal);
            publisher.publish("item", key(item, s), 1, Map.of(), principal);
        }
        for (String q : QUESTIONS) reviews.reviewLanguage("question", key(q, s), 1, principal);
        reviews.reviewLanguage("lesson", lesson, 1, principal);

        // The typed Question's own Rights are not cleared yet: it cannot be published.
        for (String q : QUESTIONS.subList(0, 5)) publisher.publish("question", key(q, s), 1, Map.of(), principal);
        assertThrows(IllegalStateException.class, () -> publisher.publish("question", typed, 1, Map.of(), principal));
        assertThrows(IllegalStateException.class, () -> publisher.publish("lesson", lesson, 1, allPins(s), principal));

        // Clear, publish, then lose the Rights before the Lesson is published: the pin is no longer eligible.
        reviews.reviewRights(rightsB, "cleared", principal);
        assertEquals(1, publisher.publish("question", typed, 1, Map.of(), principal).revision());
        reviews.reviewRights(rightsB, "revoked", principal);
        assertFalse(db.queryForObject("SELECT question_revision_public(id,1) FROM questions WHERE stable_key=?", Boolean.class, typed));
        assertThrows(IllegalStateException.class, () -> publisher.publish("lesson", lesson, 1, allPins(s), principal));
        assertEquals(0, count("SELECT count(*) FROM lesson_revisions WHERE lesson_id=(SELECT id FROM lessons WHERE stable_key=?)", lesson));
    }

    @Test void rightsLossAfterPublicationHidesAssessmentButNotTheLesson() throws Exception {
        String s = suffix();
        var principal = operator();
        importer.apply(packageWithSeparateQuestionRights(s), principal);
        String lesson = key("intro-kana-a", s), typed = key("q-typed-ai", s), rightsB = key("original-sample-b", s);
        publishEverything(s, true, principal);
        UUID lessonId = db.queryForObject("SELECT id FROM lessons WHERE stable_key=?", UUID.class, lesson);
        assertTrue(db.queryForObject("SELECT lesson_assessment_available(?,1)", Boolean.class, lessonId));
        reviews.reviewRights(rightsB, "revoked", principal);
        assertFalse(db.queryForObject("SELECT question_revision_public(id,1) FROM questions WHERE stable_key=?", Boolean.class, typed));
        assertTrue(db.queryForObject("SELECT question_revision_public(id,1) FROM questions WHERE stable_key=?", Boolean.class, key("q-choice-a", s)));
        assertFalse(db.queryForObject("SELECT lesson_assessment_available(?,1)", Boolean.class, lessonId));
        // The Lesson content itself stays public (DELEGATED decision, see implementation note).
        assertTrue(db.queryForObject("SELECT lesson_revision_public(?,1)", Boolean.class, lessonId));
    }

    @Test void publishedRevisionsAreSealedAndPinsSurviveReimport() throws Exception {
        String s = suffix();
        var principal = operator();
        importer.apply(pkg(s), principal);
        String lesson = key("intro-kana-a", s), choice = key("q-choice-a", s);
        publishEverything(s, false, principal);
        UUID lessonId = db.queryForObject("SELECT id FROM lessons WHERE stable_key=?", UUID.class, lesson);
        UUID choiceId = db.queryForObject("SELECT id FROM questions WHERE stable_key=?", UUID.class, choice);
        String before = db.queryForObject("SELECT payload::text FROM question_revisions WHERE question_id=? AND revision=1", String.class, choiceId);

        // Sealed history cannot be edited, deleted or extended.
        assertThrows(DataAccessException.class, () -> db.update("UPDATE question_revisions SET payload='{}'::jsonb WHERE question_id=?", choiceId));
        assertThrows(DataAccessException.class, () -> db.update("DELETE FROM question_revisions WHERE question_id=?", choiceId));
        assertThrows(DataAccessException.class, () -> db.update("DELETE FROM lesson_revision_assessment_questions WHERE lesson_id=?", lessonId));
        assertThrows(DataAccessException.class, () -> db.update("UPDATE lesson_revision_assessment_questions SET question_revision=1 WHERE lesson_id=?", lessonId));
        assertThrows(DataAccessException.class, () -> db.update("UPDATE lesson_revision_assessments SET size=1 WHERE lesson_id=?", lessonId));
        assertThrows(DataAccessException.class, () -> db.update(
                "INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES (?,1,99,?,1)", lessonId, choiceId));

        // Re-import a changed Question: the draft moves on, review expires, the pin does not move.
        Map<String, byte[]> update = pkg(s);
        update.put("manifest.json", new String(update.get("manifest.json"), StandardCharsets.UTF_8).replace("1.0.0", "1.0.1").getBytes(StandardCharsets.UTF_8));
        update.put("questions.json", new String(update.get("questions.json"), StandardCharsets.UTF_8)
                .replace("Chữ nào đọc là", "Chữ nào được đọc là").getBytes(StandardCharsets.UTF_8));
        assertTrue(validator.dryRun(update, resolver).valid());
        assertEquals("applied", importer.apply(update, principal).status());
        assertEquals(2L, db.queryForObject("SELECT edit_version FROM questions WHERE id=?", Long.class, choiceId));
        assertEquals("draft", db.queryForObject("SELECT editorial_status FROM questions WHERE id=?", String.class, choiceId));
        assertEquals(before, db.queryForObject("SELECT payload::text FROM question_revisions WHERE question_id=? AND revision=1", String.class, choiceId));
        assertEquals(1, count("SELECT question_revision FROM lesson_revision_assessment_questions WHERE lesson_id=? AND lesson_revision=1 AND question_id=?", lessonId, choiceId));
        assertThrows(IllegalStateException.class, () -> publisher.publish("question", choice, 2, Map.of(), principal), "review expired with the edit");
        reviews.reviewLanguage("question", choice, 2, principal);
        assertEquals(2, publisher.publish("question", choice, 2, Map.of(), principal).revision());
        assertThrows(IllegalStateException.class, () -> publisher.publish("question", choice, 2, Map.of(), principal), "already published draft");
        // The Lesson draft changed too (re-imported), so it needs its own review and a fresh pin of revision 2.
        reviews.reviewLanguage("lesson", lesson, 2, principal);
        Map<String, Integer> pins = allPins(s);
        pins.put("question:" + choice, 2);
        assertEquals(2, publisher.publish("lesson", lesson, 2, pins, principal).revision());
        assertEquals(2, count("SELECT question_revision FROM lesson_revision_assessment_questions WHERE lesson_id=? AND lesson_revision=2 AND question_id=?", lessonId, choiceId));
        assertEquals(1, count("SELECT question_revision FROM lesson_revision_assessment_questions WHERE lesson_id=? AND lesson_revision=1 AND question_id=?", lessonId, choiceId));
    }

    @Test void kindCannotChangeAndOperatorAuthIsRequired() throws Exception {
        String s = suffix();
        var principal = operator();
        importer.apply(pkg(s), principal);
        assertThrows(SecurityException.class, () -> importer.apply(pkg(suffix()), null));
        Map<String, byte[]> update = pkg(s);
        update.put("manifest.json", new String(update.get("manifest.json"), StandardCharsets.UTF_8).replace("1.0.0", "1.0.1").getBytes(StandardCharsets.UTF_8));
        JsonNode root = mapper.readTree(update.get("questions.json"));
        ObjectNode typed = (ObjectNode) root.path("questions").get(5);
        typed.put("kind", "fill_blank");
        ObjectNode payload = (ObjectNode) typed.path("payload");
        payload.put("textJa", "あ［＿］");
        update.put("questions.json", mapper.writeValueAsBytes(root));
        // The importer resolves the existing kind from the database and rejects the change.
        var report = validator.dryRun(update, resolver);
        assertTrue(report.errors().stream().anyMatch(d -> d.code().equals("CONTENT_KIND_CONFLICT")), report.toString());
        assertThrows(IllegalArgumentException.class, () -> importer.apply(update, principal));
        assertThrows(IllegalArgumentException.class, () -> reviews.reviewLanguage("quiz", key("q-typed-ai", s), 1, principal));
    }

    // ---------------------------------------------------------------- public reads

    @Test void publicReadsNeverExposeAnswersExplanationsOrQuestionKeys() throws Exception {
        String s = suffix();
        var principal = operator();
        importer.apply(pkg(s), principal);
        publishEverything(s, false, principal);
        reviews.reviewLanguage("path", key("intro-path", s), 1, principal);
        assertEquals(1, publisher.publish("path", key("intro-path", s), 1, Map.of(key("intro-kana-a", s), 1), principal).revision());
        UUID placement = db.queryForObject("SELECT placement_id FROM path_revision_lessons WHERE path_id=(SELECT id FROM learning_paths WHERE slug=?)", UUID.class, key("intro-path", s));

        List<String> bodies = List.of(
                body("/api/v1/lessons/" + key("intro-kana-a", s)),
                body("/api/v1/learning-paths/" + key("intro-path", s)),
                body("/api/v1/learning-paths/" + key("intro-path", s) + "/placements/" + placement + "/lesson"),
                body("/api/v1/learning-paths"),
                body("/api/v1/skills"),
                body("/api/v1/skills/kana/items"));
        assertTrue(bodies.get(0).contains(key("intro-kana-a", s)), "the Lesson itself is public");
        for (String response : bodies) {
            for (String forbidden : List.of("acceptedAnswers", "correctOptionKey", "explanationVi", "promptVi",
                    "questionKeys", "assessment", "passPercent", "Thứ tự trong bảng hiragana", "Từ あい gồm"))
                assertFalse(response.contains(forbidden), forbidden + " leaked in " + response);
            for (String q : QUESTIONS) assertFalse(response.contains(key(q, s)), q + " leaked");
        }
    }

    // ---------------------------------------------------------------- helpers

    private String body(String path) throws Exception {
        return mvc.perform(get(path)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private int count(String sql, Object... args) {
        return db.queryForObject(sql, Integer.class, args);
    }

    private int bankSize(String lesson) {
        return count("SELECT count(*) FROM lesson_assessment_questions aq JOIN lessons l ON l.id=aq.lesson_id WHERE l.stable_key=?", lesson);
    }

    private static String suffix() { return UUID.randomUUID().toString().substring(0, 8); }

    private static String key(String base, String suffix) { return base + "-" + suffix; }

    private Map<String, Integer> itemPins(String s) {
        Map<String, Integer> pins = new LinkedHashMap<>();
        pins.put(key("kana-a", s), 1);
        pins.put(key("kana-i", s), 1);
        return pins;
    }

    private Map<String, Integer> allPins(String s) {
        Map<String, Integer> pins = itemPins(s);
        for (String q : QUESTIONS) pins.put("question:" + key(q, s), 1);
        return pins;
    }

    /** Clears Rights, reviews and publishes every Item, Question and the Lesson (not the Path). */
    private void publishEverything(String s, boolean separateRights, ContentOperatorAuth.Principal principal) {
        reviews.reviewRights(key("original-sample", s), "cleared", principal);
        if (separateRights) reviews.reviewRights(key("original-sample-b", s), "cleared", principal);
        for (String item : List.of("kana-a", "kana-i")) {
            reviews.reviewLanguage("item", key(item, s), 1, principal);
            publisher.publish("item", key(item, s), 1, Map.of(), principal);
        }
        for (String q : QUESTIONS) {
            reviews.reviewLanguage("question", key(q, s), 1, principal);
            publisher.publish("question", key(q, s), 1, Map.of(), principal);
        }
        reviews.reviewLanguage("lesson", key("intro-kana-a", s), 1, principal);
        assertEquals(1, publisher.publish("lesson", key("intro-kana-a", s), 1, allPins(s), principal).revision());
    }

    /** The checked-in 1.2 example with every stable key made unique for this test. */
    private Map<String, byte[]> pkg(String suffix) {
        Map<String, byte[]> files = new LinkedHashMap<>();
        Path root = Path.of("..", "content", "examples", "v1_2", "valid");
        try (var entries = Files.list(root)) {
            for (Path entry : entries.sorted().toList()) {
                String text = Files.readString(entry, StandardCharsets.UTF_8);
                for (String key : KEYS)
                    text = text.replaceAll("(?<![a-z0-9-])" + java.util.regex.Pattern.quote(key) + "(?![a-z0-9-])", key + "-" + suffix);
                files.put(entry.getFileName().toString(), text.getBytes(StandardCharsets.UTF_8));
            }
        } catch (IOException ex) { throw new AssertionError(ex); }
        return files;
    }

    private Map<String, byte[]> changedRights(Map<String, byte[]> files, String s) {
        Map<String, byte[]> copy = new LinkedHashMap<>(files);
        copy.put("rights.csv", new String(files.get("rights.csv"), StandardCharsets.UTF_8)
                .replace("NichiGo original sample", "NichiGo revised sample").getBytes(StandardCharsets.UTF_8));
        return copy;
    }

    /** Same package, but the typed Question carries its own, still unverified Rights record. */
    private Map<String, byte[]> packageWithSeparateQuestionRights(String s) throws Exception {
        Map<String, byte[]> files = pkg(s);
        String rights = new String(files.get("rights.csv"), StandardCharsets.UTF_8).stripTrailing();
        String[] lines = rights.split("\\R");
        files.put("rights.csv", (rights + "\n" + lines[1].replace(key("original-sample", s), key("original-sample-b", s)) + "\n")
                .getBytes(StandardCharsets.UTF_8));
        JsonNode root = mapper.readTree(files.get("questions.json"));
        for (JsonNode q : root.path("questions"))
            if (key("q-typed-ai", s).equals(q.path("key").asText())) ((ObjectNode) q).put("rightsKey", key("original-sample-b", s));
        files.put("questions.json", mapper.writeValueAsBytes(root));
        return files;
    }

    /** The 1.2 example without questions and without an assessment block. */
    private Map<String, byte[]> lessonOnlyFullPackage(String s) throws Exception {
        Map<String, byte[]> files = pkg(s);
        files.remove("questions.json");
        ObjectNode manifest = (ObjectNode) mapper.readTree(files.get("manifest.json"));
        ArrayNode declared = (ArrayNode) manifest.path("files");
        for (int i = declared.size() - 1; i >= 0; i--)
            if ("questions".equals(declared.get(i).path("type").asText())) declared.remove(i);
        files.put("manifest.json", mapper.writeValueAsBytes(manifest));
        JsonNode lessons = mapper.readTree(files.get("lessons.json"));
        ((ObjectNode) lessons.path("lessons").get(0)).remove("assessment");
        files.put("lessons.json", mapper.writeValueAsBytes(lessons));
        return files;
    }

    /** A follow-up package (same package key) that only re-declares the Lesson, without an assessment. */
    private Map<String, byte[]> lessonOnlyPackage(String s, String schemaVersion, String packageVersion, boolean withAssessment) throws Exception {
        Map<String, byte[]> source = pkg(s);
        ObjectNode manifest = (ObjectNode) mapper.readTree(source.get("manifest.json"));
        manifest.put("schemaVersion", schemaVersion).put("packageVersion", packageVersion);
        ArrayNode declared = (ArrayNode) manifest.path("files");
        for (int i = declared.size() - 1; i >= 0; i--)
            if (!"lessons".equals(declared.get(i).path("type").asText())) declared.remove(i);
        ObjectNode lessons = (ObjectNode) mapper.readTree(source.get("lessons.json"));
        lessons.put("schemaVersion", schemaVersion);
        if (!withAssessment) ((ObjectNode) lessons.path("lessons").get(0)).remove("assessment");
        Map<String, byte[]> files = new LinkedHashMap<>();
        files.put("manifest.json", mapper.writeValueAsBytes(manifest));
        files.put("lessons.json", mapper.writeValueAsBytes(lessons));
        return files;
    }

    private static ContentOperatorAuth.Principal operator() throws Exception {
        char[] token = "test-content-operator-token-1234567890123456".toCharArray();
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(new String(token).getBytes(StandardCharsets.UTF_8));
        return new ContentOperatorAuth("test-operator", java.util.HexFormat.of().formatHex(hash)).authenticate(token);
    }
}
