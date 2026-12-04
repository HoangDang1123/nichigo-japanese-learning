package com.nichigo.api.assessment;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.util.HashSet;
import java.util.Random;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Pure tests of layout, public projection and answer validation (no database). */
class AttemptQuestionsTest {
    private final ObjectMapper json = new ObjectMapper();

    private JsonNode payload(String text) { return json.readTree(text); }

    private static final String MATCH = """
            {"promptVi":"p","explanationVi":"e","pairs":[{"key":"p1","left":"あ","right":"a"},
             {"key":"p2","left":"い","right":"i"},{"key":"p3","left":"う","right":"u"}]}""";
    private static final String ORDER = """
            {"promptVi":"p","explanationVi":"e","segments":[{"key":"s1","text":"あ"},{"key":"s2","text":"い"},
             {"key":"s3","text":"う"},{"key":"s4","text":"え"}]}""";

    @Test void sameSeedGivesTheSameLayoutAndDifferentSeedsDiffer() {
        JsonNode p = payload(MATCH);
        var a = AttemptQuestions.buildLayout(json, "matching_pairs", p, new Random(1));
        var b = AttemptQuestions.buildLayout(json, "matching_pairs", p, new Random(1));
        var c = AttemptQuestions.buildLayout(json, "matching_pairs", p, new Random(2));
        assertEquals(a, b);
        assertNotEquals(a, c);
    }

    @Test void matchingKeysAreOpaqueUniqueAndMapBackToTheAuthoredPairs() {
        JsonNode p = payload(MATCH);
        for (long seed = 0; seed < 50; seed++) {
            JsonNode layout = AttemptQuestions.buildLayout(json, "matching_pairs", p, new Random(seed));
            Set<String> keys = new HashSet<>();
            for (String side : new String[]{"left", "right"}) {
                Set<String> sources = new HashSet<>();
                for (JsonNode entry : layout.path(side)) {
                    assertTrue(entry.path("key").asText().matches("k[0-9a-f]{8}"));
                    assertTrue(keys.add(entry.path("key").asText()), "keys unique across both sides");
                    sources.add(entry.path("source").asText());
                }
                assertEquals(Set.of("p1", "p2", "p3"), sources);
            }
            var view = AttemptQuestions.publicView(UUID.randomUUID(), 1, "matching_pairs", 1, p, layout);
            assertEquals(3, view.pairsLeft().size());
            assertNull(view.options());
            // The projection never contains an authored key.
            assertFalse(json.writeValueAsString(view).contains("\"p1\""));
        }
    }

    @Test void orderingIsNeverHandedOutInTheAuthoredOrder() {
        JsonNode p = payload(ORDER);
        for (long seed = 0; seed < 200; seed++) {
            JsonNode layout = AttemptQuestions.buildLayout(json, "ordering", p, new Random(seed));
            StringBuilder sources = new StringBuilder();
            layout.path("segments").forEach(s -> sources.append(s.path("source").asText()));
            assertNotEquals("s1s2s3s4", sources.toString());
        }
    }

    @Test void answersAreValidatedAgainstTheAttemptKeysOnly() {
        JsonNode p = payload(ORDER);
        JsonNode layout = AttemptQuestions.buildLayout(json, "ordering", p, new Random(3));
        var keys = layout.path("segments");
        String k0 = keys.get(0).path("key").asText(), k1 = keys.get(1).path("key").asText(),
                k2 = keys.get(2).path("key").asText(), k3 = keys.get(3).path("key").asText();
        var ok = AttemptQuestions.normalizeAnswer(json, "ordering", p, layout,
                payload("{\"order\":[\"" + k3 + "\",\"" + k0 + "\",\"" + k1 + "\",\"" + k2 + "\"]}"));
        assertEquals(4, ok.path("order").size());
        assertThrows(AttemptQuestions.InvalidAnswerException.class, () -> AttemptQuestions.normalizeAnswer(
                json, "ordering", p, layout, payload("{\"order\":[\"s1\",\"s2\",\"s3\",\"s4\"]}")));
        assertThrows(AttemptQuestions.InvalidAnswerException.class, () -> AttemptQuestions.normalizeAnswer(
                json, "ordering", p, layout, payload("{\"order\":[\"" + k0 + "\",\"" + k0 + "\",\"" + k1 + "\",\"" + k2 + "\"]}")));
        assertThrows(AttemptQuestions.InvalidAnswerException.class, () -> AttemptQuestions.normalizeAnswer(
                json, "ordering", p, layout, payload("{\"order\":[\"" + k0 + "\"],\"x\":1}")));
    }

    @Test void typedAnswersKeepTheirTextAndRejectBlankLongOrControlInput() {
        JsonNode p = payload("{\"promptVi\":\"p\",\"explanationVi\":\"e\",\"acceptedAnswers\":[\"あい\"]}");
        JsonNode layout = AttemptQuestions.buildLayout(json, "typed_answer", p, new Random(1));
        assertEquals("あい", AttemptQuestions.normalizeAnswer(json, "typed_answer", p, layout, payload("{\"text\":\"あい\"}")).path("text").asText());
        for (String bad : new String[]{"{\"text\":\"\"}", "{\"text\":\" \"}", "{\"text\":5}", "{}", "[]", "{\"text\":\"a\\nb\"}"})
            assertThrows(AttemptQuestions.InvalidAnswerException.class,
                    () -> AttemptQuestions.normalizeAnswer(json, "typed_answer", p, layout, payload(bad)), bad);
        assertThrows(AttemptQuestions.InvalidAnswerException.class, () -> AttemptQuestions.normalizeAnswer(
                json, "typed_answer", p, layout, payload("{\"text\":\"" + "あ".repeat(AttemptQuestions.MAX_TEXT_LENGTH + 1) + "\"}")));
    }
}
