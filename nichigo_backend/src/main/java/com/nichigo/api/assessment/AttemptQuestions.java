package com.nichigo.api.assessment;

import com.fasterxml.jackson.annotation.JsonInclude;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.random.RandomGenerator;

/**
 * Per-attempt question layout (shuffle plus opaque keys), the public projection of a drawn question and
 * answer validation. Pure functions over the sealed Question revision payload, so they are unit-testable.
 *
 * <p>The layout is stored once when the attempt starts and never changes. Every key a client sees or sends
 * is an opaque per-attempt key; the mapping back to the authored keys ("source") stays on the server and is
 * used by grading (BE-3). Authored keys, correct option keys, accepted answers and explanations are never
 * part of a public projection.
 */
public final class AttemptQuestions {
    static final int MAX_TEXT_LENGTH = 200;

    private AttemptQuestions() {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Choice(String key, String text) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record PublicQuestion(UUID questionId, int revision, String kind, int position, String promptVi,
                                 String promptJa, List<Choice> options, List<Choice> pairsLeft,
                                 List<Choice> pairsRight, List<Choice> segments, String textJa) {}

    /** Thrown for a malformed answer; the message never contains authored answer data. */
    static final class InvalidAnswerException extends RuntimeException {
        InvalidAnswerException(String message) { super(message); }
    }

    // ------------------------------------------------------------------ layout

    static ObjectNode buildLayout(ObjectMapper json, String kind, JsonNode payload, RandomGenerator random) {
        ObjectNode layout = json.createObjectNode();
        Set<String> used = new HashSet<>();
        switch (kind) {
            case "single_choice" -> layout.set("options", shuffled(json, payload.path("options"), used, random, false));
            case "fill_blank" -> {
                if (payload.path("options").isArray())
                    layout.set("options", shuffled(json, payload.path("options"), used, random, false));
            }
            case "matching_pairs" -> {
                layout.set("left", shuffled(json, payload.path("pairs"), used, random, false));
                layout.set("right", shuffled(json, payload.path("pairs"), used, random, false));
            }
            case "ordering" -> layout.set("segments", shuffled(json, payload.path("segments"), used, random, true));
            case "typed_answer" -> { /* nothing to shuffle */ }
            default -> throw new IllegalStateException("Unsupported question kind " + kind);
        }
        return layout;
    }

    /** Shuffles the authored entries and gives each an opaque key unique within the question. */
    private static ArrayNode shuffled(ObjectMapper json, JsonNode entries, Set<String> used, RandomGenerator random,
                                      boolean avoidAuthoredOrder) {
        List<String> sources = new ArrayList<>();
        for (JsonNode entry : entries) sources.add(entry.path("key").asText());
        List<String> order = new ArrayList<>(sources);
        Collections.shuffle(order, random);
        if (avoidAuthoredOrder && order.size() > 1) {
            for (int attempt = 0; attempt < 10 && order.equals(sources); attempt++) Collections.shuffle(order, random);
        }
        ArrayNode array = json.createArrayNode();
        for (String source : order) {
            String key;
            do { key = String.format("k%08x", random.nextInt()); } while (!used.add(key));
            array.add(json.createObjectNode().put("key", key).put("source", source));
        }
        return array;
    }

    // ------------------------------------------------------------------ public projection

    static PublicQuestion publicView(UUID questionId, int revision, String kind, int position,
                                     JsonNode payload, JsonNode layout) {
        String promptJa = payload.path("promptJa").isTextual() ? payload.path("promptJa").asText() : null;
        String promptVi = payload.path("promptVi").asText();
        return switch (kind) {
            case "single_choice" -> new PublicQuestion(questionId, revision, kind, position, promptVi, promptJa,
                    choices(layout.path("options"), texts(payload.path("options"), "text")), null, null, null, null);
            case "fill_blank" -> new PublicQuestion(questionId, revision, kind, position, promptVi, promptJa,
                    layout.path("options").isArray()
                            ? choices(layout.path("options"), texts(payload.path("options"), "text")) : null,
                    null, null, null, payload.path("textJa").asText());
            case "matching_pairs" -> new PublicQuestion(questionId, revision, kind, position, promptVi, promptJa, null,
                    choices(layout.path("left"), texts(payload.path("pairs"), "left")),
                    choices(layout.path("right"), texts(payload.path("pairs"), "right")), null, null);
            case "ordering" -> new PublicQuestion(questionId, revision, kind, position, promptVi, promptJa, null,
                    null, null, choices(layout.path("segments"), texts(payload.path("segments"), "text")), null);
            case "typed_answer" -> new PublicQuestion(questionId, revision, kind, position, promptVi, promptJa,
                    null, null, null, null, null);
            default -> throw new IllegalStateException("Unsupported question kind " + kind);
        };
    }

    private static Map<String, String> texts(JsonNode entries, String field) {
        Map<String, String> map = new HashMap<>();
        for (JsonNode entry : entries) map.put(entry.path("key").asText(), entry.path(field).asText());
        return map;
    }

    private static List<Choice> choices(JsonNode layoutEntries, Map<String, String> textBySource) {
        List<Choice> list = new ArrayList<>();
        for (JsonNode entry : layoutEntries)
            list.add(new Choice(entry.path("key").asText(), textBySource.get(entry.path("source").asText())));
        return list;
    }

    // ------------------------------------------------------------------ answer validation

    /**
     * Validates one answer against the question's layout and returns its canonical form (only the known fields).
     * A stored answer is always a complete answer: matching needs every pair and ordering every segment.
     */
    static ObjectNode normalizeAnswer(ObjectMapper json, String kind, JsonNode payload, JsonNode layout, JsonNode answer) {
        ObjectNode out = json.createObjectNode();
        switch (kind) {
            case "single_choice" -> out.put("optionKey", optionKey(answer, keys(layout.path("options"))));
            case "fill_blank" -> {
                if (layout.path("options").isArray()) out.put("optionKey", optionKey(answer, keys(layout.path("options"))));
                else out.put("text", text(answer));
            }
            case "typed_answer" -> out.put("text", text(answer));
            case "ordering" -> {
                closed(answer, "order");
                Set<String> allowed = keys(layout.path("segments"));
                JsonNode order = answer.path("order");
                if (!order.isArray() || order.size() != allowed.size()) throw bad("The order must list every segment once.");
                Set<String> seen = new HashSet<>();
                ArrayNode result = json.createArrayNode();
                for (JsonNode key : order) {
                    if (!key.isTextual() || !allowed.contains(key.asText()) || !seen.add(key.asText()))
                        throw bad("The order must list every segment once.");
                    result.add(key.asText());
                }
                out.set("order", result);
            }
            case "matching_pairs" -> {
                closed(answer, "pairs");
                Set<String> left = keys(layout.path("left")), right = keys(layout.path("right"));
                JsonNode pairs = answer.path("pairs");
                if (!pairs.isArray() || pairs.size() != left.size()) throw bad("Every item must be matched exactly once.");
                Set<String> seenLeft = new HashSet<>(), seenRight = new HashSet<>();
                ArrayNode result = json.createArrayNode();
                for (JsonNode pair : pairs) {
                    closed(pair, "leftKey", "rightKey");
                    JsonNode l = pair.path("leftKey"), r = pair.path("rightKey");
                    if (!l.isTextual() || !r.isTextual() || !left.contains(l.asText()) || !right.contains(r.asText())
                            || !seenLeft.add(l.asText()) || !seenRight.add(r.asText()))
                        throw bad("Every item must be matched exactly once.");
                    result.add(json.createObjectNode().put("leftKey", l.asText()).put("rightKey", r.asText()));
                }
                out.set("pairs", result);
            }
            default -> throw new IllegalStateException("Unsupported question kind " + kind);
        }
        return out;
    }

    private static String optionKey(JsonNode answer, Set<String> allowed) {
        closed(answer, "optionKey");
        JsonNode key = answer.path("optionKey");
        if (!key.isTextual() || !allowed.contains(key.asText())) throw bad("Unknown option.");
        return key.asText();
    }

    private static String text(JsonNode answer) {
        closed(answer, "text");
        JsonNode text = answer.path("text");
        if (!text.isTextual() || text.asText().isBlank()) throw bad("The answer text must not be empty.");
        String value = text.asText();
        if (value.length() > MAX_TEXT_LENGTH) throw bad("The answer text is too long.");
        for (int i = 0; i < value.length(); i++)
            if (Character.isISOControl(value.charAt(i))) throw bad("The answer text contains control characters.");
        return value;
    }

    /** The answer must be an object with exactly the given fields. */
    private static void closed(JsonNode node, String... fields) {
        if (node == null || !node.isObject() || node.size() != fields.length) throw bad("The answer has the wrong shape.");
        for (String field : fields) if (!node.has(field)) throw bad("The answer has the wrong shape.");
    }

    private static Set<String> keys(JsonNode layoutEntries) {
        Set<String> set = new HashSet<>();
        for (JsonNode entry : layoutEntries) set.add(entry.path("key").asText());
        return set;
    }

    private static InvalidAnswerException bad(String message) { return new InvalidAnswerException(message); }
}
