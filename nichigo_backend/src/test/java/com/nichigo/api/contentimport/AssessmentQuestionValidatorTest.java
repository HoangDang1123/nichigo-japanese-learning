package com.nichigo.api.contentimport;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.*;

/** JPN-032 BE-1: package schema 1.2 (questions.json and the Lesson assessment block). No database needed. */
class AssessmentQuestionValidatorTest {
    private static final Path EXAMPLES = Path.of("..", "content", "examples");
    private final ContentPackageValidator validator = new ContentPackageValidator();
    private final ObjectMapper mapper = new ObjectMapper();

    private static Map<String, byte[]> load(Path directory) {
        Map<String, byte[]> files = new LinkedHashMap<>();
        try (var entries = Files.list(directory)) {
            for (Path entry : entries.sorted().toList()) files.put(entry.getFileName().toString(), Files.readAllBytes(entry));
        } catch (IOException ex) { throw new AssertionError(ex); }
        return files;
    }

    private Map<String, byte[]> valid() { return load(EXAMPLES.resolve("v1_2").resolve("valid")); }

    private JsonNode json(Map<String, byte[]> files, String name) {
        return mapper.readTree(new String(files.get(name), StandardCharsets.UTF_8));
    }

    private Map<String, byte[]> put(Map<String, byte[]> files, String name, JsonNode value) {
        files.put(name, mapper.writeValueAsBytes(value));
        return files;
    }

    /** Edits the payload of one Question of the valid package. */
    private Map<String, byte[]> question(String key, Consumer<ObjectNode> edit) {
        Map<String, byte[]> files = valid();
        JsonNode root = json(files, "questions.json");
        for (JsonNode question : root.path("questions"))
            if (key.equals(question.path("key").asText())) edit.accept((ObjectNode) question.path("payload"));
        return put(files, "questions.json", root);
    }

    private Map<String, byte[]> lesson(Consumer<ObjectNode> editAssessment) {
        Map<String, byte[]> files = valid();
        JsonNode root = json(files, "lessons.json");
        editAssessment.accept((ObjectNode) root.path("lessons").get(0).path("assessment"));
        return put(files, "lessons.json", root);
    }

    private static ObjectNode object(JsonNode node) { return (ObjectNode) node; }

    private void expect(String code, Map<String, byte[]> files) {
        ValidationReport report = validator.dryRun(files, null);
        assertFalse(report.valid(), report.toString());
        assertTrue(report.errors().stream().anyMatch(d -> d.code().equals(code)), () -> code + " expected in " + report);
    }

    private void expectAt(String code, String pointerPart, Map<String, byte[]> files) {
        ValidationReport report = validator.dryRun(files, null);
        assertTrue(report.errors().stream().anyMatch(d -> d.code().equals(code) && d.pointer().contains(pointerPart)),
                () -> code + " at " + pointerPart + " expected in " + report);
    }

    @Test void validPackageHasEveryQuestionKindAndNoClearanceClaim() {
        Map<String, byte[]> files = valid();
        ValidationReport report = validator.dryRun(files, null);
        assertTrue(report.valid(), report.toString());
        assertFalse(report.publicationReady());
        Set<String> kinds = new java.util.TreeSet<>();
        for (JsonNode question : json(files, "questions.json").path("questions")) kinds.add(question.path("kind").asText());
        assertEquals(Set.of("single_choice", "matching_pairs", "fill_blank", "ordering", "typed_answer"), kinds);
        assertEquals(report, validator.dryRun(files, null), "dry-run must be deterministic");
    }

    @Test void invalidFixturesFailWithTheDocumentedCodes() {
        Map<String, String> expected = Map.of(
                "missing-explanation", "CONTENT_REQUIRED_FIELD",
                "answer-not-kana", "QUESTION_ANSWER_NOT_KANA",
                "blank-slot-count", "QUESTION_BLANK_SLOT_COUNT",
                "correct-option-missing", "QUESTION_CORRECT_OPTION_MISSING",
                "pass-percent-not-80", "CONTENT_NUMBER_RANGE");
        for (var fixture : expected.entrySet())
            expect(fixture.getValue(), load(EXAMPLES.resolve("v1_2").resolve("invalid").resolve(fixture.getKey())));
    }

    @Test void commonFieldsAreRequiredAndUnknownFieldsRejected() {
        expectAt("CONTENT_REQUIRED_FIELD", "/payload/explanationVi", question("q-choice-a", p -> p.remove("explanationVi")));
        expectAt("CONTENT_REQUIRED_FIELD", "/payload/promptVi", question("q-choice-a", p -> p.remove("promptVi")));
        expectAt("CONTENT_UNKNOWN_FIELD", "/payload/hint", question("q-typed-ai", p -> p.put("hint", "x")));
        expectAt("CONTENT_UNKNOWN_FIELD", "/payload/acceptedAnswers", question("q-choice-a", p -> p.putArray("acceptedAnswers").add("あ")));
        expectAt("CONTENT_BLANK_FIELD", "/payload/explanationVi", question("q-choice-a", p -> p.put("explanationVi", "  ")));
        Map<String, byte[]> files = valid();
        JsonNode root = json(files, "questions.json");
        object(root.path("questions").get(0)).put("extra", true);
        expectAt("CONTENT_UNKNOWN_FIELD", "/extra", put(files, "questions.json", root));
        files = valid();
        root = json(files, "questions.json");
        object(root.path("questions").get(0)).put("kind", "essay");
        expect("CONTENT_UNSUPPORTED_VALUE", put(files, "questions.json", root));
        files = valid();
        root = json(files, "questions.json");
        object(root.path("questions").get(0)).remove("rightsKey");
        expect("CONTENT_REQUIRED_FIELD", put(files, "questions.json", root));
        files = valid();
        root = json(files, "questions.json");
        object(root.path("questions").get(1)).put("key", "q-choice-a");
        expect("CONTENT_DUPLICATE_KEY", put(files, "questions.json", root));
    }

    @Test void singleChoiceRules() {
        expect("CONTENT_ARRAY_LENGTH", question("q-choice-a", p -> p.putArray("options").addObject().put("key", "a").put("text", "あ")));
        expect("CONTENT_ARRAY_LENGTH", question("q-choice-a", p -> {
            ArrayNode options = p.putArray("options");
            for (int i = 0; i < 7; i++) options.addObject().put("key", "o" + i).put("text", "x" + i);
        }));
        assertTrue(validator.dryRun(question("q-choice-a", p -> {
            ArrayNode options = p.putArray("options");
            for (int i = 0; i < 6; i++) options.addObject().put("key", "a" + (i == 0 ? "" : "" + i)).put("text", "x" + i);
        }), null).valid());
        expectAt("QUESTION_CORRECT_OPTION_MISSING", "/payload/correctOptionKey", question("q-choice-a", p -> p.put("correctOptionKey", "zzz")));
        expect("CONTENT_REQUIRED_FIELD", question("q-choice-a", p -> p.remove("correctOptionKey")));
        expect("CONTENT_DUPLICATE_KEY", question("q-choice-a", p -> object(p.path("options").get(1)).put("key", "a")));
        expect("CONTENT_REQUIRED_FIELD", question("q-choice-a", p -> object(p.path("options").get(1)).remove("text")));
    }

    @Test void matchingPairsRules() {
        expect("CONTENT_ARRAY_LENGTH", question("q-match-kana", p -> p.putArray("pairs").addObject().put("key", "p1").put("left", "あ").put("right", "a")));
        expect("CONTENT_ARRAY_LENGTH", question("q-match-kana", p -> {
            ArrayNode pairs = p.putArray("pairs");
            for (int i = 0; i < 7; i++) pairs.addObject().put("key", "p" + i).put("left", "l" + i).put("right", "r" + i);
        }));
        expect("CONTENT_DUPLICATE_KEY", question("q-match-kana", p -> object(p.path("pairs").get(1)).put("key", "p1")));
        expect("CONTENT_REQUIRED_FIELD", question("q-match-kana", p -> object(p.path("pairs").get(0)).remove("right")));
        expectAt("CONTENT_UNKNOWN_FIELD", "/payload/options", question("q-match-kana", p -> p.putArray("options")));
    }

    @Test void fillBlankRules() {
        expectAt("QUESTION_BLANK_SLOT_COUNT", "/payload/textJa", question("q-fill-text", p -> p.put("textJa", "あい")));
        expectAt("QUESTION_BLANK_SLOT_COUNT", "/payload/textJa", question("q-fill-text", p -> p.put("textJa", "［＿］［＿］")));
        expectAt("QUESTION_BLANK_SLOT_COUNT", "/payload/textJa", question("q-fill-text", p -> p.put("textJa", "あ[_]")));
        expect("QUESTION_FILL_BLANK_MODE_CONFLICT", question("q-fill-text", p -> {
            ArrayNode options = p.putArray("options");
            options.addObject().put("key", "a").put("text", "い");
            options.addObject().put("key", "b").put("text", "う");
            p.put("correctOptionKey", "a");
        }));
        expect("QUESTION_FILL_BLANK_ANSWER_REQUIRED", question("q-fill-text", p -> p.remove("acceptedAnswers")));
        expect("QUESTION_FILL_BLANK_OPTIONS_INCOMPLETE", question("q-fill-choice", p -> p.remove("correctOptionKey")));
        expect("QUESTION_FILL_BLANK_OPTIONS_INCOMPLETE", question("q-fill-choice", p -> p.remove("options")));
        expect("QUESTION_CORRECT_OPTION_MISSING", question("q-fill-choice", p -> p.put("correctOptionKey", "zzz")));
        expect("CONTENT_DUPLICATE_KEY", question("q-fill-choice", p -> object(p.path("options").get(1)).put("key", "a")));
        expect("CONTENT_ARRAY_LENGTH", question("q-fill-choice", p -> p.putArray("options").addObject().put("key", "a").put("text", "い")));
        expect("CONTENT_ARRAY_LENGTH", question("q-fill-text", p -> p.putArray("acceptedAnswers")));
    }

    @Test void orderingRules() {
        expect("CONTENT_ARRAY_LENGTH", question("q-order-kana", p -> p.putArray("segments").addObject().put("key", "s1").put("text", "あ")));
        expect("CONTENT_ARRAY_LENGTH", question("q-order-kana", p -> {
            ArrayNode segments = p.putArray("segments");
            for (int i = 0; i < 9; i++) segments.addObject().put("key", "s" + i).put("text", "x" + i);
        }));
        assertTrue(validator.dryRun(question("q-order-kana", p -> {
            ArrayNode segments = p.putArray("segments");
            for (int i = 0; i < 8; i++) segments.addObject().put("key", "s" + i).put("text", "x" + i);
        }), null).valid());
        expect("CONTENT_DUPLICATE_KEY", question("q-order-kana", p -> object(p.path("segments").get(2)).put("key", "s1")));
        expect("CONTENT_REQUIRED_FIELD", question("q-order-kana", p -> p.remove("segments")));
    }

    @Test void typedAnswerAndKanaOnlyAcceptedAnswers() {
        expect("CONTENT_REQUIRED_FIELD", question("q-typed-ai", p -> p.remove("acceptedAnswers")));
        expect("CONTENT_ARRAY_LENGTH", question("q-typed-ai", p -> p.putArray("acceptedAnswers")));
        expect("CONTENT_DUPLICATE_VALUE", question("q-typed-ai", p -> p.putArray("acceptedAnswers").add("あい").add("あい")));
        for (String accepted : new String[]{"あい", "アイ", "コーヒー", "あい。", "あ、い", "あ・い", "あ い", "あ　い", "がっこう", "ゔ"}) {
            ValidationReport report = validator.dryRun(question("q-typed-ai", p -> p.putArray("acceptedAnswers").add(accepted)), null);
            assertTrue(report.valid(), accepted + " " + report);
        }
        // ADR-030: Kanji, Romaji, digits, Latin, ASCII punctuation, half-width kana and kana-less text are rejected.
        for (String rejected : new String[]{"愛", "ai", "あい1", "あい.", "あいA", "ｱｲ", "。", "ー", " ", "あい!", "あい？"}) {
            ValidationReport report = validator.dryRun(question("q-typed-ai", p -> p.putArray("acceptedAnswers").add(rejected)), null);
            if (rejected.isBlank()) assertFalse(report.valid(), rejected);
            else assertTrue(report.errors().stream().anyMatch(d -> d.code().equals("QUESTION_ANSWER_NOT_KANA")
                    && d.pointer().endsWith("/payload/acceptedAnswers/0")), rejected + " " + report);
        }
        // The same rule applies to text Fill in the Blank.
        expectAt("QUESTION_ANSWER_NOT_KANA", "/payload/acceptedAnswers/1",
                question("q-fill-text", p -> p.putArray("acceptedAnswers").add("い").add("伊")));
    }

    @Test void itemRefsMustBeKeysAndResolve() {
        expect("CONTENT_PATTERN", question("q-choice-a", p -> p.putArray("itemRefs").add("Not A Key")));
        expect("CONTENT_DUPLICATE_VALUE", question("q-choice-a", p -> p.putArray("itemRefs").add("kana-a").add("kana-a")));
        ContentReferenceResolver empty = request -> ContentReferenceResolver.Snapshot.empty();
        Map<String, byte[]> files = question("q-choice-a", p -> p.putArray("itemRefs").add("no-such-item"));
        ValidationReport report = validator.dryRun(files, empty);
        assertTrue(report.errors().stream().anyMatch(d -> d.code().equals("CONTENT_REFERENCE_MISSING")
                && d.pointer().endsWith("/payload/itemRefs/0")), report.toString());
        assertTrue(validator.dryRun(valid(), empty).valid());
        // An existing canonical Item resolves without being redeclared.
        ContentReferenceResolver existing = request -> new ContentReferenceResolver.Snapshot(
                Map.of("no-such-item", "kana"), Set.of(), Map.of(), Map.of("original-sample", "cleared"), Map.of());
        assertTrue(validator.dryRun(files, existing).valid());
        // Offline validation cannot resolve and warns instead.
        ValidationReport offline = validator.dryRun(files, null);
        assertTrue(offline.valid());
        assertTrue(offline.warnings().stream().anyMatch(d -> d.code().equals("EXTERNAL_REFERENCE_UNRESOLVED")));
    }

    @Test void lessonAssessmentRules() {
        expectAt("CONTENT_NUMBER_RANGE", "/assessment/passPercent", lesson(a -> a.put("passPercent", 79)));
        expectAt("CONTENT_NUMBER_RANGE", "/assessment/passPercent", lesson(a -> a.put("passPercent", 100)));
        expectAt("CONTENT_NUMBER_RANGE", "/assessment/size", lesson(a -> a.put("size", 0)));
        expect("CONTENT_ARRAY_LENGTH", lesson(a -> a.putArray("questionKeys")));
        expect("CONTENT_DUPLICATE_VALUE", lesson(a -> a.putArray("questionKeys").add("q-choice-a").add("q-choice-a")));
        expect("CONTENT_REQUIRED_FIELD", lesson(a -> a.remove("size")));
        expect("CONTENT_REQUIRED_FIELD", lesson(a -> a.remove("passPercent")));
        expect("CONTENT_REQUIRED_FIELD", lesson(a -> a.remove("questionKeys")));
        expectAt("CONTENT_UNKNOWN_FIELD", "/assessment/timeLimit", lesson(a -> a.put("timeLimit", 60)));
        expect("CONTENT_PATTERN", lesson(a -> a.putArray("questionKeys").add("Bad Key")));
        // size may exceed the bank (reuse allowed) and a bank of one is valid.
        assertTrue(validator.dryRun(lesson(a -> a.put("size", 50)), null).valid());
        assertTrue(validator.dryRun(lesson(a -> { a.putArray("questionKeys").add("q-choice-a"); a.put("size", 5); }), null).valid());
    }

    @Test void assessmentBankMustResolveToDeclaredOrExistingQuestions() {
        ContentReferenceResolver empty = request -> ContentReferenceResolver.Snapshot.empty();
        Map<String, byte[]> files = lesson(a -> a.putArray("questionKeys").add("q-choice-a").add("q-ghost"));
        ValidationReport report = validator.dryRun(files, empty);
        assertTrue(report.errors().stream().anyMatch(d -> d.code().equals("CONTENT_REFERENCE_MISSING")
                && d.pointer().endsWith("/assessment/questionKeys/1")), report.toString());
        ContentReferenceResolver existing = request -> new ContentReferenceResolver.Snapshot(
                Map.of(), Set.of(), Map.of(), Map.of("original-sample", "cleared"), Map.of(),
                Map.of("q-ghost", "typed_answer"));
        assertTrue(validator.dryRun(files, existing).valid());
        ContentReferenceResolver wrongKind = request -> new ContentReferenceResolver.Snapshot(
                Map.of(), Set.of(), Map.of(), Map.of("original-sample", "cleared"), Map.of(),
                Map.of("q-choice-a", "ordering"));
        assertTrue(validator.dryRun(valid(), wrongKind).errors().stream().anyMatch(d -> d.code().equals("CONTENT_KIND_CONFLICT")));
    }

    @Test void rightsReferenceOfAQuestionIsChecked() {
        Map<String, byte[]> files = valid();
        JsonNode root = json(files, "questions.json");
        object(root.path("questions").get(0)).put("rightsKey", "unknown-rights");
        ContentReferenceResolver empty = request -> ContentReferenceResolver.Snapshot.empty();
        ValidationReport report = validator.dryRun(put(files, "questions.json", root), empty);
        assertTrue(report.errors().stream().anyMatch(d -> d.code().equals("RIGHTS_REFERENCE_MISSING")), report.toString());
    }

    @Test void olderSchemaVersionsRejectQuestionsButStayValid() {
        // 1.0 and 1.1 packages keep working unchanged.
        Map<String, byte[]> v10 = load(EXAMPLES.resolve("v1").resolve("valid"));
        assertTrue(validator.dryRun(v10, null).valid());
        Map<String, byte[]> v11 = new LinkedHashMap<>();
        for (var file : v10.entrySet())
            v11.put(file.getKey(), new String(file.getValue(), StandardCharsets.UTF_8)
                    .replace("\"schemaVersion\": \"1.0\"", "\"schemaVersion\": \"1.1\"").getBytes(StandardCharsets.UTF_8));
        assertTrue(validator.dryRun(v11, null).valid(), validator.dryRun(v11, null).toString());
        // The same package labelled 1.2 is also valid (questions are optional).
        Map<String, byte[]> v12 = new LinkedHashMap<>();
        for (var file : v10.entrySet())
            v12.put(file.getKey(), new String(file.getValue(), StandardCharsets.UTF_8)
                    .replace("\"schemaVersion\": \"1.0\"", "\"schemaVersion\": \"1.2\"").getBytes(StandardCharsets.UTF_8));
        assertTrue(validator.dryRun(v12, null).valid(), validator.dryRun(v12, null).toString());
        // An assessment block or a questions file is rejected before 1.2.
        Map<String, byte[]> withAssessment = valid();
        for (String name : new String[]{"manifest.json", "questions.json", "lessons.json", "paths.json"})
            withAssessment.put(name, new String(withAssessment.get(name), StandardCharsets.UTF_8)
                    .replace("\"schemaVersion\": \"1.2\"", "\"schemaVersion\": \"1.1\"").getBytes(StandardCharsets.UTF_8));
        ValidationReport report = validator.dryRun(withAssessment, null);
        assertFalse(report.valid());
        assertTrue(report.errors().stream().anyMatch(d -> d.code().equals("CONTENT_UNSUPPORTED_VALUE")), report.toString());
        Map<String, byte[]> onlyAssessment = valid();
        onlyAssessment.remove("questions.json");
        JsonNode manifest = json(onlyAssessment, "manifest.json");
        ArrayNode declared = (ArrayNode) manifest.path("files");
        for (int i = 0; i < declared.size(); i++) if ("questions".equals(declared.get(i).path("type").asText())) { declared.remove(i); break; }
        object(manifest).put("schemaVersion", "1.1");
        put(onlyAssessment, "manifest.json", manifest);
        for (String name : new String[]{"lessons.json", "paths.json"})
            onlyAssessment.put(name, new String(onlyAssessment.get(name), StandardCharsets.UTF_8)
                    .replace("\"schemaVersion\": \"1.2\"", "\"schemaVersion\": \"1.1\"").getBytes(StandardCharsets.UTF_8));
        expectAt("CONTENT_UNKNOWN_FIELD", "/assessment", onlyAssessment);
    }

    @Test void questionsFileNeedsMatchingVersionAndShape() {
        Map<String, byte[]> files = valid();
        files.put("questions.json", new String(files.get("questions.json"), StandardCharsets.UTF_8)
                .replace("\"schemaVersion\": \"1.2\"", "\"schemaVersion\": \"1.1\"").getBytes(StandardCharsets.UTF_8));
        expect("PACKAGE_VERSION_UNSUPPORTED", files);
        files = valid();
        files.put("questions.json", "{\"schemaVersion\":\"1.2\",\"items\":[]}".getBytes(StandardCharsets.UTF_8));
        expect("PACKAGE_JSON_SHAPE", files);
        files = valid();
        files.put("questions.json", "{\"schemaVersion\":\"1.2\",\"questions\":[{\"key\":\"a\",\"key\":\"b\"}]}".getBytes(StandardCharsets.UTF_8));
        expect("JSON_DUPLICATE_KEY", files);
        files = valid();
        files.put("extra.json", "{}".getBytes(StandardCharsets.UTF_8));
        expect("PACKAGE_UNDECLARED_FILE", files);
        files = valid();
        files.remove("questions.json");
        expect("PACKAGE_FILE_MISSING", files);
    }

    @Test void dryRunCliAcceptsTheExampleAndRejectsTheInvalidFixtures() throws Exception {
        var out = new java.io.ByteArrayOutputStream();
        assertEquals(0, ContentDryRunCli.run(new String[]{EXAMPLES.resolve("v1_2/valid").toString()},
                new java.io.PrintStream(out, true, StandardCharsets.UTF_8)));
        assertTrue(out.toString(StandardCharsets.UTF_8).contains("\"valid\":true"));
        try (var fixtures = Files.list(EXAMPLES.resolve("v1_2/invalid"))) {
            for (Path fixture : fixtures.toList()) {
                var bytes = new java.io.ByteArrayOutputStream();
                assertEquals(1, ContentDryRunCli.run(new String[]{fixture.toString()},
                        new java.io.PrintStream(bytes, true, StandardCharsets.UTF_8)), fixture.toString());
                assertTrue(bytes.toString(StandardCharsets.UTF_8).contains("\"valid\":false"));
            }
        }
    }
}
