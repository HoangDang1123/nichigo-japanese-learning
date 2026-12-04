package com.nichigo.api.assessment;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.UUID;
import java.util.random.RandomGenerator;

/**
 * Stateless Practice question tokens. A token is a UUID made of a random 64-bit nonce and a 64-bit HMAC tag over
 * (Lesson, Question, revision, nonce). It carries no Question identity and no layout, so it reveals nothing; the
 * server finds the Question by recomputing the tag for each Question of the Lesson's pinned bank. The opaque
 * option/segment/pair keys and the shuffles of a Practice question are derived from the secret and the nonce
 * (HMAC-based generator), so the server can rebuild exactly the layout the client was shown without storing it.
 * A token cannot be forged without the secret and is bound to one Lesson, Question and revision.
 */
final class PracticeTokens {
    private final byte[] secret;

    PracticeTokens(byte[] secret) { this.secret = secret.clone(); }

    UUID issue(UUID lessonId, UUID questionId, int revision, long nonce) {
        return new UUID(nonce, tag(lessonId, questionId, revision, nonce));
    }

    boolean matches(UUID token, UUID lessonId, UUID questionId, int revision) {
        byte[] expected = ByteBuffer.allocate(8).putLong(tag(lessonId, questionId, revision, token.getMostSignificantBits())).array();
        byte[] given = ByteBuffer.allocate(8).putLong(token.getLeastSignificantBits()).array();
        return MessageDigest.isEqual(expected, given);
    }

    /** The deterministic generator used to shuffle and key one Practice question. */
    RandomGenerator layoutRandom(UUID lessonId, UUID questionId, int revision, long nonce) {
        return new HmacRandom(mac("layout", lessonId, questionId, revision, nonce));
    }

    private long tag(UUID lessonId, UUID questionId, int revision, long nonce) {
        return ByteBuffer.wrap(mac("token", lessonId, questionId, revision, nonce)).getLong();
    }

    private byte[] mac(String label, UUID lessonId, UUID questionId, int revision, long nonce) {
        ByteBuffer data = ByteBuffer.allocate(16 + 16 + 4 + 8);
        data.putLong(lessonId.getMostSignificantBits()).putLong(lessonId.getLeastSignificantBits())
                .putLong(questionId.getMostSignificantBits()).putLong(questionId.getLeastSignificantBits())
                .putInt(revision).putLong(nonce);
        return hmac(secret, label.getBytes(StandardCharsets.UTF_8), data.array());
    }

    private static byte[] hmac(byte[] key, byte[]... parts) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            for (byte[] part : parts) mac.update(part);
            return mac.doFinal();
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /** HMAC-SHA256 in counter mode as a RandomGenerator; unpredictable without the key. */
    private static final class HmacRandom implements RandomGenerator {
        private final byte[] key;
        private long counter;

        HmacRandom(byte[] key) { this.key = key; }

        @Override public long nextLong() {
            byte[] block = hmac(key, ByteBuffer.allocate(8).putLong(counter++).array());
            return ByteBuffer.wrap(block).getLong();
        }
    }
}
