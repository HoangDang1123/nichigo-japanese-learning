package com.nichigo.api.auth;

import com.nichigo.api.account.AccountException;
import com.nichigo.api.account.RateLimiter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;

/**
 * JPN-051 brute-force protection for {@code POST /auth/login} (DELEGATED, pending PO review).
 *
 * <p>Every attempt is counted per client IP and per normalized email, whether or not the account exists or the
 * password is right, so the 429 reveals nothing about which emails are registered. In-memory and per instance:
 * state is lost on restart and not shared across instances (same limitation as the ADR-028 limiter). A caller
 * who exhausts an email's budget also delays the real owner for the window; that trade-off is accepted for the MVP.
 */
@Component
public class LoginAttemptLimiter {
    private final RateLimiter perEmail;
    private final RateLimiter perIp;

    LoginAttemptLimiter(Clock clock,
                        @Value("${nichigo.auth.login-rate-limit.window-minutes:15}") int windowMinutes,
                        @Value("${nichigo.auth.login-rate-limit.per-email:10}") int perEmail,
                        @Value("${nichigo.auth.login-rate-limit.per-ip:40}") int perIp) {
        Duration window = Duration.ofMinutes(windowMinutes);
        this.perEmail = new RateLimiter(clock, perEmail, window);
        this.perIp = new RateLimiter(clock, perIp, window);
    }

    /** Records the attempt; throws a 429 {@code rate_limited} (with Retry-After) when a limit is exceeded. */
    public void acquire(String normalizedEmail, String clientIp) {
        boolean ipOk = perIp.tryAcquire(clientIp == null ? "unknown" : clientIp);
        boolean emailOk = perEmail.tryAcquire(normalizedEmail);
        if (!ipOk || !emailOk) throw AccountException.rateLimited(perEmail.retryAfterSeconds());
    }
}
