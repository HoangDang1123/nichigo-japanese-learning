package com.nichigo.api.assessment;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.util.Random;

import static org.junit.jupiter.api.Assertions.*;

/** Pure tests of {@link AssessmentGrader} (no database). */
class AssessmentGraderTest {
    private final ObjectMapper json = new ObjectMapper();
    private final AssessmentGrader grader = new AssessmentGrader(json);

    private JsonNode j(String text) { return json.readTree(text); }

    private static final String TYPED = "{\"acceptedAnswers\":[\"あい\",\"アイ\",\"Ai\"]}";

    private boolean typed(String payload, String text) {
        JsonNode p = j(payload), layout = AttemptQuestions.buildLayout(json, "typed_answer", p, new Random(1));
        return grader.isCorrect("typed_answer", p, layout, json.createObjectNode().put("text", text));
    }

    @Test void normalizationFollowsTheContract() {
        assertEquals("abc", AssessmentGrader.normalize("  ＡＢＣ  "));
        assertEquals("a b", AssessmentGrader.normalize("a \t\n  b"));
        assertEquals("あい", AssessmentGrader.normalize("あい。"));
        assertEquals("あい", AssessmentGrader.normalize("あい."));
        assertEquals("あい", AssessmentGrader.normalize("あい ｡"));
        assertEquals("あい。", AssessmentGrader.normalize("あい。。"), "only one trailing mark is ignored");
        assertEquals("アイ", AssessmentGrader.normalize("ｱｲ"), "NFKC turns half-width kana into full-width");
        assertEquals("ガ", AssessmentGrader.normalize("ｶﾞ"));
        assertEquals("hello", AssessmentGrader.normalize("Hello"));
        assertNotEquals(AssessmentGrader.normalize("あい"), AssessmentGrader.normalize("アイ"));
    }

    @Test void typedAnswersAcceptOnlyAuthoredVariantsAfterNormalization() {
        assertTrue(typed(TYPED, "あい"));
        assertTrue(typed(TYPED, "  あい。 "));
        assertTrue(typed(TYPED, "あい."));
        assertTrue(typed(TYPED, "アイ"), "an authored katakana variant is accepted");
        assertTrue(typed(TYPED, "ｱｲ"), "half-width kana normalises to the authored katakana variant");
        assertTrue(typed(TYPED, "AI"), "Latin letters are case-insensitive");
        assertFalse(typed(TYPED, "愛"), "Kanji is not equivalent to kana");
        assertFalse(typed(TYPED, "あ い"));
        assertFalse(typed(TYPED, "あいう"));
        String hiraganaOnly = "{\"acceptedAnswers\":[\"あい\"]}";
        assertFalse(typed(hiraganaOnly, "アイ"), "katakana is not hiragana");
        assertFalse(typed(hiraganaOnly, "ｱｲ"));
        assertFalse(typed(hiraganaOnly, "ai"), "romaji is not kana");
        assertFalse(typed("{\"acceptedAnswers\":[\"愛\"]}", "あい"), "kana is not Kanji");
        assertEquals("あい", grader.correctAnswer("typed_answer", j(hiraganaOnly), json.createObjectNode()).path("text").asText());
    }

    @Test void singleAndChoiceFillCompareTheAuthoredKey() {
        JsonNode p = j("{\"options\":[{\"key\":\"x\",\"text\":\"あ\"},{\"key\":\"y\",\"text\":\"い\"}],\"correctOptionKey\":\"y\"}");
        for (String kind : new String[]{"single_choice", "fill_blank"}) {
            JsonNode layout = AttemptQuestions.buildLayout(json, kind, p, new Random(9));
            String right = null, wrong = null;
            for (JsonNode e : layout.path("options")) {
                if (e.path("source").asText().equals("y")) right = e.path("key").asText(); else wrong = e.path("key").asText();
            }
            assertTrue(grader.isCorrect(kind, p, layout, json.createObjectNode().put("optionKey", right)));
            assertFalse(grader.isCorrect(kind, p, layout, json.createObjectNode().put("optionKey", wrong)));
            assertFalse(grader.isCorrect(kind, p, layout, json.createObjectNode().put("optionKey", "y")), "authored keys never match");
            assertEquals(right, grader.correctAnswer(kind, p, layout).path("optionKey").asText());
        }
    }

    @Test void orderingNeedsTheWholeAuthoredOrder() {
        JsonNode p = j("{\"segments\":[{\"key\":\"s1\",\"text\":\"a\"},{\"key\":\"s2\",\"text\":\"b\"},{\"key\":\"s3\",\"text\":\"c\"}]}");
        JsonNode layout = AttemptQuestions.buildLayout(json, "ordering", p, new Random(4));
        ObjectNode correct = grader.correctAnswer("ordering", p, layout);
        assertTrue(grader.isCorrect("ordering", p, layout, correct));
        ObjectNode swapped = correct.deepCopy();
        var order = swapped.withArray("order");
        var first = order.get(0);
        order.set(0, order.get(1));
        order.set(1, first);
        assertFalse(grader.isCorrect("ordering", p, layout, swapped));
    }

    @Test void matchingNeedsEveryPairRight() {
        JsonNode p = j("{\"pairs\":[{\"key\":\"p1\",\"left\":\"a\",\"right\":\"1\"},{\"key\":\"p2\",\"left\":\"b\",\"right\":\"2\"},{\"key\":\"p3\",\"left\":\"c\",\"right\":\"3\"}]}");
        JsonNode layout = AttemptQuestions.buildLayout(json, "matching_pairs", p, new Random(5));
        ObjectNode correct = grader.correctAnswer("matching_pairs", p, layout);
        assertTrue(grader.isCorrect("matching_pairs", p, layout, correct));
        ObjectNode wrong = correct.deepCopy();
        var pairs = wrong.withArray("pairs");
        String right0 = pairs.get(0).path("rightKey").asText(), right1 = pairs.get(1).path("rightKey").asText();
        ((ObjectNode) pairs.get(0)).put("rightKey", right1);
        ((ObjectNode) pairs.get(1)).put("rightKey", right0);
        assertFalse(grader.isCorrect("matching_pairs", p, layout, wrong));
        assertFalse(grader.isCorrect("matching_pairs", p, layout, j("{\"pairs\":[{\"leftKey\":\"p1\",\"rightKey\":\"p1\"},{\"leftKey\":\"p2\",\"rightKey\":\"p2\"},{\"leftKey\":\"p3\",\"rightKey\":\"p3\"}]}")),
                "authored keys never match");
    }
}
