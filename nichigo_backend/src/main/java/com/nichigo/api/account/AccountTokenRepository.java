package com.nichigo.api.account;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Repository
class AccountTokenRepository {
    static final String EMAIL_VERIFICATION = "email_verification";
    static final String PASSWORD_RESET = "password_reset";

    private final JdbcTemplate jdbc;

    AccountTokenRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** A new token supersedes older unused ones of the same purpose. */
    void deleteUnused(UUID userId, String purpose) {
        jdbc.update("DELETE FROM account_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL", userId, purpose);
    }

    void insert(UUID userId, String purpose, String tokenHash, Instant expiresAt) {
        jdbc.update("INSERT INTO account_tokens (id, user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)",
                UUID.randomUUID(), userId, purpose, tokenHash, Timestamp.from(expiresAt));
    }

    /** Atomically spends a valid token (right purpose, unused, unexpired); empty when it is not valid. */
    Optional<UUID> consume(String tokenHash, String purpose, Instant now) {
        return jdbc.query("""
                        UPDATE account_tokens SET used_at = ?
                        WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?
                        RETURNING user_id
                        """, (rs, i) -> rs.getObject("user_id", UUID.class),
                Timestamp.from(now), tokenHash, purpose, Timestamp.from(now)).stream().findFirst();
    }

    void deleteExpiredBefore(Instant cutoff) {
        jdbc.update("DELETE FROM account_tokens WHERE expires_at < ?", Timestamp.from(cutoff));
    }
}
