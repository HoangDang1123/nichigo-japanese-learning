package com.nichigo.api.account;

import com.nichigo.api.auth.InvalidRegistrationException;
import com.nichigo.api.auth.user.AuthUser;
import com.nichigo.api.auth.user.UserRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

/** Transactional token lifecycle: issue, spend, verify the email, reset the password. */
@Service
class AccountCredentialService {
    static final Duration VERIFICATION_TTL = Duration.ofHours(24);
    static final Duration RESET_TTL = Duration.ofHours(1);
    private static final Duration EXPIRED_RETENTION = Duration.ofDays(7);

    private final AccountTokenRepository tokens;
    private final UserRepository users;
    private final PasswordEncoder passwordEncoder;
    private final JdbcTemplate jdbc;
    private final Clock clock;

    AccountCredentialService(AccountTokenRepository tokens, UserRepository users, PasswordEncoder passwordEncoder,
                             JdbcTemplate jdbc, Clock clock) {
        this.tokens = tokens;
        this.users = users;
        this.passwordEncoder = passwordEncoder;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /** Issues a fresh token, invalidating older unused ones of the same purpose; returns the raw token (never stored). */
    @Transactional
    String issue(UUID userId, String purpose, Duration ttl) {
        Instant now = clock.instant();
        tokens.deleteUnused(userId, purpose);
        tokens.deleteExpiredBefore(now.minus(EXPIRED_RETENTION));
        String token = AccountTokens.newToken();
        tokens.insert(userId, purpose, AccountTokens.hash(token), now.plus(ttl));
        return token;
    }

    @Transactional
    AuthUser confirmEmail(String token) {
        Instant now = clock.instant();
        UUID userId = tokens.consume(AccountTokens.hash(token), AccountTokenRepository.EMAIL_VERIFICATION, now)
                .orElseThrow(AccountException::invalidToken);
        users.markEmailVerified(userId, now);
        return users.findById(userId).orElseThrow(AccountException::invalidToken);
    }

    /** Spends the token, sets the password and ends every existing session of that User. */
    @Transactional
    void resetPassword(String token, String newPassword) {
        // Validate first so a mistyped password does not burn the token.
        if (newPassword.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new InvalidRegistrationException("Password must be at most 72 UTF-8 bytes.");
        }
        UUID userId = tokens.consume(AccountTokens.hash(token), AccountTokenRepository.PASSWORD_RESET, clock.instant())
                .orElseThrow(AccountException::invalidToken);
        AuthUser user = users.findById(userId).orElseThrow(AccountException::invalidToken);
        users.updatePasswordHash(userId, passwordEncoder.encode(newPassword));
        tokens.deleteUnused(userId, AccountTokenRepository.PASSWORD_RESET);
        // Spring Session JDBC keys sessions by the authenticated principal (the stored email).
        jdbc.update("DELETE FROM spring_session WHERE principal_name = ?", user.email());
    }
}
