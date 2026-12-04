package com.nichigo.api.account;

import com.nichigo.api.auth.AuthService;
import com.nichigo.api.auth.user.AuthUser;
import com.nichigo.api.auth.user.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.util.Optional;

/** ADR-028 orchestration: rate limits, token issue, mail dispatch. Mail failures never reach the caller. */
@Service
public class AccountEmailService {
    private static final Logger log = LoggerFactory.getLogger(AccountEmailService.class);

    private final AccountCredentialService credentials;
    private final MailDispatcher mail;
    private final UserRepository users;
    private final String baseUrl;
    private final RateLimiter resendPerUser;
    private final RateLimiter resendPerIp;
    private final RateLimiter resetPerEmail;
    private final RateLimiter resetPerIp;

    AccountEmailService(AccountCredentialService credentials, MailDispatcher mail, UserRepository users, Clock clock,
                        @Value("${nichigo.app.base-url:http://localhost:3000}") String baseUrl,
                        @Value("${nichigo.account.rate-limit.window-minutes:60}") int windowMinutes,
                        @Value("${nichigo.account.rate-limit.resend-per-user:5}") int resendPerUser,
                        @Value("${nichigo.account.rate-limit.resend-per-ip:20}") int resendPerIp,
                        @Value("${nichigo.account.rate-limit.reset-per-email:3}") int resetPerEmail,
                        @Value("${nichigo.account.rate-limit.reset-per-ip:10}") int resetPerIp) {
        this.credentials = credentials;
        this.mail = mail;
        this.users = users;
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        Duration window = Duration.ofMinutes(windowMinutes);
        this.resendPerUser = new RateLimiter(clock, resendPerUser, window);
        this.resendPerIp = new RateLimiter(clock, resendPerIp, window);
        this.resetPerEmail = new RateLimiter(clock, resetPerEmail, window);
        this.resetPerIp = new RateLimiter(clock, resetPerIp, window);
    }

    /** Called right after the registration transaction has committed; a failure here never undoes the sign-up. */
    public void sendVerificationAfterRegistration(AuthUser user) {
        try {
            sendVerification(user);
        } catch (RuntimeException exception) {
            log.warn("Could not prepare the verification mail after registration: {}",
                    exception.getClass().getSimpleName());
        }
    }

    public void resendVerification(String email, String clientIp) {
        AuthUser user = users.findByEmail(AuthService.normalizeEmail(email)).orElseThrow();
        if (!resendPerUser.tryAcquire(user.id().toString()) || !resendPerIp.tryAcquire(clientIp)) {
            throw AccountException.rateLimited(resendPerUser.retryAfterSeconds());
        }
        if (user.emailVerified()) return;
        sendVerification(user);
    }

    public AuthUser confirmVerification(String token) {
        return credentials.confirmEmail(token);
    }

    /** Always completes silently for unknown addresses; only the limits can reject (they count unknown addresses too). */
    public void requestPasswordReset(String rawEmail, String clientIp) {
        String email = AuthService.normalizeEmail(rawEmail);
        if (!resetPerEmail.tryAcquire(email) || !resetPerIp.tryAcquire(clientIp)) {
            throw AccountException.rateLimited(resetPerEmail.retryAfterSeconds());
        }
        Optional<AuthUser> user = users.findByEmail(email);
        if (user.isPresent()) {
            String token = credentials.issue(user.get().id(), AccountTokenRepository.PASSWORD_RESET,
                    AccountCredentialService.RESET_TTL);
            mail.dispatch("password-reset", AccountMailTemplates.passwordReset(
                    user.get().email(), link("/reset-password", token)));
        } else {
            // Same shape of work (random token and hash) so the unknown-address path is not obviously cheaper.
            AccountTokens.hash(AccountTokens.newToken());
        }
    }

    public void confirmPasswordReset(String token, String newPassword) {
        credentials.resetPassword(token, newPassword);
    }

    private void sendVerification(AuthUser user) {
        String token = credentials.issue(user.id(), AccountTokenRepository.EMAIL_VERIFICATION,
                AccountCredentialService.VERIFICATION_TTL);
        mail.dispatch("verification", AccountMailTemplates.verification(user.email(), link("/verify-email", token)));
    }

    private String link(String path, String token) {
        return baseUrl + path + "?token=" + token;
    }
}
