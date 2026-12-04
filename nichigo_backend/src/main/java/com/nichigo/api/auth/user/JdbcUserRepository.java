package com.nichigo.api.auth.user;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Repository
public class JdbcUserRepository implements UserRepository {
    private static final String COLUMNS = "id, email, password_hash, created_at, updated_at, email_verified_at";

    private final JdbcTemplate jdbcTemplate;

    public JdbcUserRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public AuthUser create(String email, String passwordHash) {
        UUID id = UUID.randomUUID();
        jdbcTemplate.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)",
                id, email, passwordHash);
        return findByEmail(email).orElseThrow();
    }

    @Override
    public Optional<AuthUser> findByEmail(String normalizedEmail) {
        return jdbcTemplate.query("SELECT " + COLUMNS + " FROM users WHERE LOWER(email) = ?",
                        (rs, rowNum) -> mapUser(rs), normalizedEmail)
                .stream().findFirst();
    }

    @Override
    public Optional<AuthUser> findById(UUID id) {
        return jdbcTemplate.query("SELECT " + COLUMNS + " FROM users WHERE id = ?",
                        (rs, rowNum) -> mapUser(rs), id)
                .stream().findFirst();
    }

    @Override
    public void markEmailVerified(UUID id, Instant at) {
        jdbcTemplate.update("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), " +
                "updated_at = CURRENT_TIMESTAMP WHERE id = ?", Timestamp.from(at), id);
    }

    @Override
    public void updatePasswordHash(UUID id, String passwordHash) {
        jdbcTemplate.update("UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                passwordHash, id);
    }

    private AuthUser mapUser(ResultSet rs) throws SQLException {
        Timestamp created = rs.getTimestamp("created_at");
        Timestamp updated = rs.getTimestamp("updated_at");
        Timestamp verified = rs.getTimestamp("email_verified_at");
        return new AuthUser(rs.getObject("id", UUID.class), rs.getString("email"),
                rs.getString("password_hash"), created.toInstant(), updated.toInstant(),
                verified == null ? null : verified.toInstant());
    }
}
