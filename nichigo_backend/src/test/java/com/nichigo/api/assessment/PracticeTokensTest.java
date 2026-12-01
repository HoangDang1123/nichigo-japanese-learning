package com.nichigo.api.assessment;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.random.RandomGenerator;

import static org.junit.jupiter.api.Assertions.*;

/** Pure tests of the stateless Practice token and its derived layout generator. */
class PracticeTokensTest {
    private final PracticeTokens tokens = new PracticeTokens("test-secret-0123456789-test-secret".getBytes(StandardCharsets.UTF_8));
    private final UUID lesson = UUID.randomUUID(), question = UUID.randomUUID();

    @Test void aTokenIsBoundToItsLessonQuestionRevisionAndSecret() {
        UUID token = tokens.issue(lesson, question, 1, 12345L);
        assertTrue(tokens.matches(token, lesson, question, 1));
        assertFalse(tokens.matches(token, UUID.randomUUID(), question, 1), "another Lesson");
        assertFalse(tokens.matches(token, lesson, UUID.randomUUID(), 1), "another Question");
        assertFalse(tokens.matches(token, lesson, question, 2), "another revision");
        assertFalse(tokens.matches(new UUID(token.getMostSignificantBits(), token.getLeastSignificantBits() ^ 1), lesson, question, 1), "tampered tag");
        assertFalse(tokens.matches(new UUID(token.getMostSignificantBits() ^ 1, token.getLeastSignificantBits()), lesson, question, 1), "tampered nonce");
        PracticeTokens other = new PracticeTokens("another-secret-0123456789-another".getBytes(StandardCharsets.UTF_8));
        assertFalse(other.matches(token, lesson, question, 1), "another secret");
        assertNotEquals(token, tokens.issue(lesson, question, 1, 12346L));
        assertEquals(12345L, token.getMostSignificantBits(), "the nonce is public, the tag is not derivable from it");
    }

    @Test void theLayoutGeneratorIsDeterministicPerNonceAndSecret() {
        RandomGenerator a = tokens.layoutRandom(lesson, question, 1, 7L), b = tokens.layoutRandom(lesson, question, 1, 7L);
        RandomGenerator c = tokens.layoutRandom(lesson, question, 1, 8L);
        boolean differs = false;
        for (int i = 0; i < 8; i++) {
            long x = a.nextLong();
            assertEquals(x, b.nextLong());
            if (x != c.nextLong()) differs = true;
        }
        assertTrue(differs);
        PracticeTokens other = new PracticeTokens("another-secret-0123456789-another".getBytes(StandardCharsets.UTF_8));
        assertNotEquals(tokens.layoutRandom(lesson, question, 1, 7L).nextLong(), other.layoutRandom(lesson, question, 1, 7L).nextLong());
    }
}
