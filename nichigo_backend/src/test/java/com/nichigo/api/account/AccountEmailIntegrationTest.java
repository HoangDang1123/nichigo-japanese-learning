package com.nichigo.api.account;

import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** ADR-028 account email. Requires PostgreSQL (DB_URL pointing at an isolated jpn021_ schema). */
@SpringBootTest(properties = {
        "nichigo.app.base-url=https://app.example.test/",
        "nichigo.account.rate-limit.resend-per-user=3",
        "nichigo.account.rate-limit.resend-per-ip=1000",
        "nichigo.account.rate-limit.reset-per-email=3",
        "nichigo.account.rate-limit.reset-per-ip=6"})
@AutoConfigureMockMvc
@Import(AccountEmailIntegrationTest.TestBeans.class)
// Own clock and mail sender make this a separate cached context; close it so the suite stays within the
// local PostgreSQL connection limit.
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class AccountEmailIntegrationTest {
    static final Instant T0 = Instant.parse("2026-12-05T03:00:00Z");
    static final String PASSWORD = "beginner-password-123";
    static final Pattern TOKEN = Pattern.compile("token=([A-Za-z0-9_-]{43})");

    static class AdjustableClock extends Clock {
        private final AtomicReference<Instant> now = new AtomicReference<>(T0);
        void set(Instant value) { now.set(value); }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now.get(); }
    }

    static class CapturingMailSender implements MailSender {
        final List<MailMessage> sent = new CopyOnWriteArrayList<>();
        volatile boolean failing;
        @Override public void send(MailMessage message) {
            if (failing) throw new IllegalStateException("SMTP down");
            sent.add(message);
        }
        List<MailMessage> to(String email) { return sent.stream().filter(m -> m.to().equals(email)).toList(); }
    }

    @TestConfiguration
    static class TestBeans {
        @Bean @Primary AdjustableClock accountClock() { return new AdjustableClock(); }
        @Bean @Primary CapturingMailSender capturingMailSender() { return new CapturingMailSender(); }
    }

    @Autowired MockMvc mockMvc;
    @Autowired ObjectMapper objectMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired AdjustableClock clock;
    @Autowired CapturingMailSender mailbox;
    private final AtomicInteger ipCounter = new AtomicInteger();

    @BeforeEach void reset() {
        clock.set(T0);
        mailbox.failing = false;
        mailbox.sent.clear();
    }

    // --- verification ---

    @Test void registrationSendsOneVerificationMailAndStoresOnlyTheHash() throws Exception {
        String email = register();
        List<MailMessage> mails = mailbox.to(email);
        assertEquals(1, mails.size());
        MailMessage mail = mails.get(0);
        String token = tokenOf(mail);
        assertTrue(mail.text().contains("https://app.example.test/verify-email?token=" + token));
        assertTrue(mail.html().contains("https://app.example.test/verify-email?token=" + token));
        assertEquals("Xác nhận email tài khoản NichiGo", mail.subject());
        assertFalse(mail.html().contains("<img"));
        UUID userId = userId(email);
        assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM account_tokens WHERE user_id = ?", Integer.class, userId));
        assertEquals(AccountTokens.hash(token), jdbc.queryForObject(
                "SELECT token_hash FROM account_tokens WHERE user_id = ?", String.class, userId));
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM account_tokens WHERE token_hash = ?", Integer.class, token));
        assertEquals(T0.plusSeconds(24 * 3600), jdbc.queryForObject(
                "SELECT expires_at FROM account_tokens WHERE user_id = ?", java.sql.Timestamp.class, userId).toInstant());
    }

    @Test void confirmVerifiesTheEmailOnceAndMeShowsTheFlag() throws Exception {
        String email = register();
        Session session = login(email);
        me(session).andExpect(jsonPath("$.emailVerified").value(false));
        String token = tokenOf(mailbox.to(email).get(0));

        // anonymous (link opened in another browser) with a CSRF token
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.emailVerified").value(true));
        me(session).andExpect(jsonPath("$.emailVerified").value(true));
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", token))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_or_expired_token"));
    }

    @Test void verificationTokenExpiresAfter24Hours() throws Exception {
        String email = register();
        String token = tokenOf(mailbox.to(email).get(0));
        clock.set(T0.plusSeconds(24 * 3600));
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", token))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_or_expired_token"));
        clock.set(T0.plusSeconds(24 * 3600 - 1));
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", token))
                .andExpect(status().isOk());
    }

    @Test void unknownMalformedAndWrongPurposeTokensAreRejected() throws Exception {
        String email = register();
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", AccountTokens.newToken()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_or_expired_token"));
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", "not a token"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_or_expired_token"));
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", " "))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_request"));
        // a password-reset token must not verify an email
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", email), nextIp()).andExpect(status().isAccepted());
        String resetToken = tokenOf(last(mailbox.to(email)));
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", resetToken))
                .andExpect(status().isBadRequest());
        assertFalse(jdbc.queryForObject("SELECT email_verified_at IS NOT NULL FROM users WHERE id = ?", Boolean.class, userId(email)));
    }

    @Test void resendRequiresAuthenticationAndCsrf() throws Exception {
        postAnonymous("/api/v1/auth/email-verification/resend", Map.of()).andExpect(status().isUnauthorized());
        Session session = login(register());
        mockMvc.perform(post("/api/v1/auth/email-verification/resend").cookie(session.cookie))
                .andExpect(status().isForbidden());
    }

    @Test void resendSupersedesTheOlderTokenAndSendsANewMail() throws Exception {
        String email = register();
        String first = tokenOf(mailbox.to(email).get(0));
        Session session = login(email);
        session.post("/api/v1/auth/email-verification/resend", nextIp()).andExpect(status().isAccepted());
        assertEquals(2, mailbox.to(email).size());
        String second = tokenOf(last(mailbox.to(email)));
        assertNotEquals(first, second);
        assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM account_tokens WHERE user_id = ? AND used_at IS NULL",
                Integer.class, userId(email)));
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", first))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_or_expired_token"));
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", second)).andExpect(status().isOk());
    }

    @Test void resendForAVerifiedAccountSendsNothing() throws Exception {
        String email = register();
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", tokenOf(mailbox.to(email).get(0))))
                .andExpect(status().isOk());
        mailbox.sent.clear();
        login(email).post("/api/v1/auth/email-verification/resend", nextIp()).andExpect(status().isAccepted());
        assertTrue(mailbox.to(email).isEmpty());
    }

    @Test void resendIsRateLimitedPerUser() throws Exception {
        Session session = login(register());
        for (int i = 0; i < 3; i++) session.post("/api/v1/auth/email-verification/resend", nextIp()).andExpect(status().isAccepted());
        session.post("/api/v1/auth/email-verification/resend", nextIp())
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("rate_limited"))
                .andExpect(header().exists("Retry-After"));
        clock.set(T0.plusSeconds(3600));
        session.post("/api/v1/auth/email-verification/resend", nextIp()).andExpect(status().isAccepted());
    }

    @Test void aMailFailureDoesNotRollBackRegistration() throws Exception {
        mailbox.failing = true;
        String email = "student-" + UUID.randomUUID() + "@example.jp";
        mockMvc.perform(post("/api/v1/auth/register").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", email, "password", PASSWORD))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.emailVerified").value(false));
        assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, email));
        assertTrue(mailbox.sent.isEmpty());
        // the account can still log in and ask for another mail later
        mailbox.failing = false;
        login(email).post("/api/v1/auth/email-verification/resend", nextIp()).andExpect(status().isAccepted());
        assertEquals(1, mailbox.to(email).size());
    }

    // --- password reset ---

    @Test void resetRequestForAnUnknownEmailIs202AndSendsNothing() throws Exception {
        String unknown = "nobody-" + UUID.randomUUID() + "@example.jp";
        MvcResult unknownResult = postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", unknown), nextIp())
                .andExpect(status().isAccepted()).andReturn();
        assertTrue(mailbox.sent.isEmpty());
        String email = register();
        mailbox.sent.clear();
        MvcResult knownResult = postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", email.toUpperCase()), nextIp())
                .andExpect(status().isAccepted()).andReturn();
        assertEquals(1, mailbox.to(email).size());
        assertEquals(unknownResult.getResponse().getContentAsString(), knownResult.getResponse().getContentAsString());
        assertEquals(unknownResult.getResponse().getHeaderNames(), knownResult.getResponse().getHeaderNames());
        MailMessage mail = mailbox.to(email).get(0);
        assertEquals("Đặt lại mật khẩu NichiGo", mail.subject());
        assertTrue(mail.text().contains("https://app.example.test/reset-password?token="));
    }

    @Test void resetRequestRequiresCsrfAndAValidEmail() throws Exception {
        mockMvc.perform(post("/api/v1/auth/password-reset/request").contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("email", "a@example.jp")))).andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/auth/password-reset/confirm").contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("token", AccountTokens.newToken(), "newPassword", PASSWORD)))).andExpect(status().isForbidden());
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", "not-an-email"), nextIp())
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_request"));
    }

    @Test void resetRequestIsRateLimitedPerEmailEvenForUnknownAddresses() throws Exception {
        String unknown = "ghost-" + UUID.randomUUID() + "@example.jp";
        for (int i = 0; i < 3; i++) {
            postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", unknown), nextIp()).andExpect(status().isAccepted());
        }
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", unknown.toUpperCase()), nextIp())
                .andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("rate_limited"))
                .andExpect(header().exists("Retry-After"));
        clock.set(T0.plusSeconds(3600));
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", unknown), nextIp()).andExpect(status().isAccepted());
    }

    @Test void resetRequestIsRateLimitedPerIp() throws Exception {
        String ip = nextIp();
        for (int i = 0; i < 6; i++) {
            postAnonymous("/api/v1/auth/password-reset/request",
                    Map.of("email", "ip-" + UUID.randomUUID() + "@example.jp"), ip).andExpect(status().isAccepted());
        }
        postAnonymous("/api/v1/auth/password-reset/request",
                Map.of("email", "ip-" + UUID.randomUUID() + "@example.jp"), ip).andExpect(status().isTooManyRequests());
        postAnonymous("/api/v1/auth/password-reset/request",
                Map.of("email", "ip-" + UUID.randomUUID() + "@example.jp"), nextIp()).andExpect(status().isAccepted());
    }

    @Test void resetConfirmChangesThePasswordEndsAllSessionsAndIsSingleUse() throws Exception {
        String email = register();
        Session first = login(email);
        Session second = login(email);
        me(first).andExpect(status().isOk());
        me(second).andExpect(status().isOk());
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", email), nextIp()).andExpect(status().isAccepted());
        String token = tokenOf(last(mailbox.to(email)));
        String oldHash = jdbc.queryForObject("SELECT password_hash FROM users WHERE email = ?", String.class, email);

        String newPassword = "a-brand-new-password-456";
        postAnonymous("/api/v1/auth/password-reset/confirm", Map.of("token", token, "newPassword", newPassword))
                .andExpect(status().isNoContent());

        assertNotEquals(oldHash, jdbc.queryForObject("SELECT password_hash FROM users WHERE email = ?", String.class, email));
        me(first).andExpect(status().isUnauthorized());
        me(second).andExpect(status().isUnauthorized());
        loginAttempt(email, PASSWORD).andExpect(status().isUnauthorized());
        loginAttempt(email, newPassword).andExpect(status().isOk());
        postAnonymous("/api/v1/auth/password-reset/confirm", Map.of("token", token, "newPassword", "yet-another-password-789"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_or_expired_token"));
        loginAttempt(email, newPassword).andExpect(status().isOk());
    }

    @Test void resetConfirmDoesNotTouchOtherUsersSessions() throws Exception {
        String email = register();
        Session other = login(register());
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", email), nextIp()).andExpect(status().isAccepted());
        postAnonymous("/api/v1/auth/password-reset/confirm",
                Map.of("token", tokenOf(last(mailbox.to(email))), "newPassword", "a-brand-new-password-456"))
                .andExpect(status().isNoContent());
        me(other).andExpect(status().isOk());
    }

    @Test void resetConfirmValidatesThePasswordWithoutSpendingTheToken() throws Exception {
        String email = register();
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", email), nextIp()).andExpect(status().isAccepted());
        String token = tokenOf(last(mailbox.to(email)));
        postAnonymous("/api/v1/auth/password-reset/confirm", Map.of("token", token, "newPassword", "short"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_request"));
        postAnonymous("/api/v1/auth/password-reset/confirm", Map.of("token", token, "newPassword", "é".repeat(40)))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_request"));
        postAnonymous("/api/v1/auth/password-reset/confirm", Map.of("token", token, "newPassword", "a-brand-new-password-456"))
                .andExpect(status().isNoContent());
        loginAttempt(email, "a-brand-new-password-456").andExpect(status().isOk());
    }

    @Test void resetTokenExpiresAfterOneHourAndANewRequestSupersedesTheOldOne() throws Exception {
        String email = register();
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", email), nextIp()).andExpect(status().isAccepted());
        String first = tokenOf(last(mailbox.to(email)));
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", email), nextIp()).andExpect(status().isAccepted());
        String second = tokenOf(last(mailbox.to(email)));
        assertNotEquals(first, second);
        postAnonymous("/api/v1/auth/password-reset/confirm", Map.of("token", first, "newPassword", "a-brand-new-password-456"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_or_expired_token"));
        clock.set(T0.plusSeconds(3600));
        postAnonymous("/api/v1/auth/password-reset/confirm", Map.of("token", second, "newPassword", "a-brand-new-password-456"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_or_expired_token"));
        loginAttempt(email, PASSWORD).andExpect(status().isOk());
    }

    @Test void verificationAndResetTokensOfTheSameUserDoNotSupersedeEachOther() throws Exception {
        String email = register();
        String verification = tokenOf(mailbox.to(email).get(0));
        postAnonymous("/api/v1/auth/password-reset/request", Map.of("email", email), nextIp()).andExpect(status().isAccepted());
        postAnonymous("/api/v1/auth/email-verification/confirm", Map.of("token", verification)).andExpect(status().isOk());
    }

    @Test void deletingAUserRemovesItsTokens() throws Exception {
        String email = register();
        UUID id = userId(email);
        assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM account_tokens WHERE user_id = ?", Integer.class, id));
        jdbc.update("DELETE FROM users WHERE id = ?", id);
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM account_tokens WHERE user_id = ?", Integer.class, id));
    }

    // --- helpers ---

    record Session(MockMvc mvc, Cookie cookie, String header, String token) {
        ResultActions post(String url, String ip) throws Exception {
            return mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(url).cookie(cookie).header(header, token)
                    .with(r -> { r.setRemoteAddr(ip); return r; }));
        }
    }

    private ResultActions me(Session session) throws Exception {
        return mockMvc.perform(get("/api/v1/auth/me").cookie(session.cookie));
    }

    private String register() throws Exception {
        String email = "student-" + UUID.randomUUID() + "@example.jp";
        mockMvc.perform(post("/api/v1/auth/register").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", email, "password", PASSWORD))))
                .andExpect(status().isCreated());
        return email;
    }

    private ResultActions loginAttempt(String email, String password) throws Exception {
        MvcResult anonymous = mockMvc.perform(get("/api/v1/auth/csrf")).andExpect(status().isOk()).andReturn();
        JsonNode csrf = objectMapper.readTree(anonymous.getResponse().getContentAsString());
        return mockMvc.perform(post("/api/v1/auth/login").cookie(anonymous.getResponse().getCookie("SESSION"))
                .header(csrf.get("headerName").asString(), csrf.get("token").asString())
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("email", email, "password", password))));
    }

    private Session login(String email) throws Exception {
        MvcResult login = loginAttempt(email, PASSWORD).andExpect(status().isOk()).andReturn();
        Cookie cookie = login.getResponse().getCookie("SESSION");
        assertNotNull(cookie);
        MvcResult csrf = mockMvc.perform(get("/api/v1/auth/csrf").cookie(cookie)).andExpect(status().isOk()).andReturn();
        JsonNode body = objectMapper.readTree(csrf.getResponse().getContentAsString());
        return new Session(mockMvc, cookie, body.get("headerName").asString(), body.get("token").asString());
    }

    private ResultActions postAnonymous(String url, Map<String, String> body) throws Exception {
        return postAnonymous(url, body, nextIp());
    }

    private ResultActions postAnonymous(String url, Map<String, String> body, String ip) throws Exception {
        return mockMvc.perform(post(url).with(csrf()).with(r -> { r.setRemoteAddr(ip); return r; })
                .contentType(MediaType.APPLICATION_JSON).content(json(body)));
    }

    private String nextIp() {
        int n = ipCounter.incrementAndGet() + (int) (Math.abs(System.nanoTime()) % 50_000) * 7;
        return "10." + (n >> 16 & 255) + "." + (n >> 8 & 255) + "." + (n & 255);
    }

    private static String tokenOf(MailMessage mail) {
        Matcher matcher = TOKEN.matcher(mail.text());
        assertTrue(matcher.find(), mail.text());
        return matcher.group(1);
    }

    private static <T> T last(List<T> list) { return list.get(list.size() - 1); }

    private UUID userId(String email) {
        return jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID.class, email);
    }

    private String json(Object value) throws Exception { return objectMapper.writeValueAsString(value); }
}
