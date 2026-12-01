package com.nichigo.api.assessment;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.text.Normalizer;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;

/**
 * Server-side grading of one question, shared by the official Assessment and (later) Practice.
 *
 * <p>Inputs are the sealed Question revision payload (authored keys and answers), the attempt layout
 * (opaque key to authored key mapping) and an answer already validated by {@link AttemptQuestions}.
 * Answers and correct answers use the attempt's opaque keys. A question is either fully correct or wrong.
 */
public final class AssessmentGrader {
    private final ObjectMapper json;

    public AssessmentGrader(ObjectMapper json) { this.json = json; }

    /** NFKC, trim, collapse whitespace, drop one trailing "。" or ".", case-insensitive for Latin letters. */
    public static String normalize(String text) {
        String value = Normalizer.normalize(text, Normalizer.Form.NFKC).strip().replaceAll("\\s+", " ");
        if (value.endsWith("。") || value.endsWith(".")) value = value.substring(0, value.length() - 1).strip();
        return value.toLowerCase(Locale.ROOT);
    }

    public boolean isCorrect(String kind, JsonNode payload, JsonNode layout, JsonNode answer) {
        switch (kind) {
            case "single_choice" -> {
                return payload.path("correctOptionKey").asText().equals(source(layout.path("options"), answer.path("optionKey").asText()));
            }
            case "fill_blank" -> {
                if (layout.path("options").isArray())
                    return payload.path("correctOptionKey").asText().equals(source(layout.path("options"), answer.path("optionKey").asText()));
                return accepted(payload).contains(normalize(answer.path("text").asText()));
            }
            case "typed_answer" -> {
                return accepted(payload).contains(normalize(answer.path("text").asText()));
            }
            case "ordering" -> {
                JsonNode segments = payload.path("segments");
                JsonNode order = answer.path("order");
                if (order.size() != segments.size()) return false;
                for (int i = 0; i < segments.size(); i++)
                    if (!segments.get(i).path("key").asText().equals(source(layout.path("segments"), order.get(i).asText()))) return false;
                return true;
            }
            case "matching_pairs" -> {
                JsonNode pairs = answer.path("pairs");
                if (pairs.size() != payload.path("pairs").size()) return false;
                for (JsonNode pair : pairs)
                    if (!java.util.Objects.equals(source(layout.path("left"), pair.path("leftKey").asText()),
                            source(layout.path("right"), pair.path("rightKey").asText()))
                            || source(layout.path("left"), pair.path("leftKey").asText()) == null) return false;
                return true;
            }
            default -> throw new IllegalStateException("Unsupported question kind " + kind);
        }
    }

    /** The reference answer in the same shape as an Answer, using the attempt's opaque keys. */
    public ObjectNode correctAnswer(String kind, JsonNode payload, JsonNode layout) {
        ObjectNode out = json.createObjectNode();
        switch (kind) {
            case "single_choice" -> out.put("optionKey", opaque(layout.path("options"), payload.path("correctOptionKey").asText()));
            case "fill_blank" -> {
                if (layout.path("options").isArray())
                    out.put("optionKey", opaque(layout.path("options"), payload.path("correctOptionKey").asText()));
                else out.put("text", payload.path("acceptedAnswers").get(0).asText());
            }
            case "typed_answer" -> out.put("text", payload.path("acceptedAnswers").get(0).asText());
            case "ordering" -> {
                ArrayNode order = out.putArray("order");
                for (JsonNode segment : payload.path("segments")) order.add(opaque(layout.path("segments"), segment.path("key").asText()));
            }
            case "matching_pairs" -> {
                ArrayNode pairs = out.putArray("pairs");
                for (JsonNode pair : payload.path("pairs")) {
                    String key = pair.path("key").asText();
                    pairs.addObject().put("leftKey", opaque(layout.path("left"), key)).put("rightKey", opaque(layout.path("right"), key));
                }
            }
            default -> throw new IllegalStateException("Unsupported question kind " + kind);
        }
        return out;
    }

    private static Set<String> accepted(JsonNode payload) {
        return StreamSupport.stream(payload.path("acceptedAnswers").spliterator(), false)
                .map(n -> normalize(n.asText())).collect(Collectors.toSet());
    }

    private static String source(JsonNode layoutEntries, String opaqueKey) {
        Map<String, String> map = new HashMap<>();
        for (JsonNode entry : layoutEntries) map.put(entry.path("key").asText(), entry.path("source").asText());
        return map.get(opaqueKey);
    }

    private static String opaque(JsonNode layoutEntries, String sourceKey) {
        for (JsonNode entry : layoutEntries)
            if (entry.path("source").asText().equals(sourceKey)) return entry.path("key").asText();
        throw new IllegalStateException("Layout does not contain the authored key.");
    }
}
