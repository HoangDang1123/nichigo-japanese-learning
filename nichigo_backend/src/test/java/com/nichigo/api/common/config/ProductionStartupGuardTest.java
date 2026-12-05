package com.nichigo.api.common.config;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.mock.env.MockEnvironment;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** JPN-051 production startup guard and the prod profile defaults (no database needed). */
class ProductionStartupGuardTest {
    private static final String SECRET = "0123456789abcdef0123456789abcdef-not-a-real-secret";

    private static MockEnvironment valid() {
        return new MockEnvironment()
                .withProperty("spring.datasource.url", "jdbc:postgresql://db.example.test/nichigo?sslmode=require")
                .withProperty("spring.datasource.username", "app")
                .withProperty("spring.datasource.password", "a-long-random-db-password")
                .withProperty("nichigo.assessment.practice-secret", SECRET)
                .withProperty("nichigo.app.base-url", "https://nichigo.example.test")
                .withProperty("app.cors.allowed-origins", "https://nichigo.example.test,https://www.nichigo.example.test")
                .withProperty("server.servlet.session.cookie.secure", "true")
                .withProperty("nichigo.guest.cookie.secure", "true")
                .withProperty("server.forward-headers-strategy", "native");
    }

    @Test void validConfigurationHasNoProblems() {
        assertEquals(List.of(), ProductionStartupGuard.problems(valid()));
    }

    @Test void emptyEnvironmentReportsEveryRequiredVariable() {
        String all = String.join(" | ", ProductionStartupGuard.problems(new MockEnvironment()));
        for (String name : List.of("DB_URL", "DB_USERNAME", "DB_PASSWORD", "PRACTICE_TOKEN_SECRET", "APP_BASE_URL",
                "ALLOWED_ORIGINS", "SESSION_COOKIE_SECURE", "GUEST_COOKIE_SECURE", "forward-headers-strategy")) {
            assertTrue(all.contains(name), name + " not reported in: " + all);
        }
    }

    @Test void databaseRules() {
        assertTrue(has(valid().withProperty("spring.datasource.url", "jdbc:postgresql://localhost:5432/n?sslmode=require"), "local machine"));
        assertTrue(has(valid().withProperty("spring.datasource.url", "jdbc:postgresql://db.example.test/n"), "TLS"));
        assertTrue(has(valid().withProperty("spring.datasource.url",
                "jdbc:postgresql://db.example.test/n?sslmode=require&password=x"), "embed the password"));
        assertTrue(has(valid().withProperty("spring.datasource.password", "Postgres"), "DB_PASSWORD"));
        assertTrue(has(valid().withProperty("spring.datasource.password", ""), "DB_PASSWORD"));
    }

    @Test void practiceSecretMustBeLongEnough() {
        assertTrue(has(valid().withProperty("nichigo.assessment.practice-secret", "short"), "PRACTICE_TOKEN_SECRET"));
        assertTrue(has(valid().withProperty("nichigo.assessment.practice-secret", ""), "PRACTICE_TOKEN_SECRET"));
    }

    @Test void urlAndOriginRules() {
        assertTrue(has(valid().withProperty("nichigo.app.base-url", "http://nichigo.example.test"), "APP_BASE_URL"));
        assertTrue(has(valid().withProperty("nichigo.app.base-url", "https://localhost:3000"), "APP_BASE_URL"));
        assertTrue(has(valid().withProperty("app.cors.allowed-origins", "*"), "ALLOWED_ORIGINS"));
        assertTrue(has(valid().withProperty("app.cors.allowed-origins", "http://localhost:3000"), "ALLOWED_ORIGINS"));
        assertTrue(has(valid().withProperty("app.cors.allowed-origins", "https://a.example.test/"), "ALLOWED_ORIGINS"));
        assertTrue(has(valid().withProperty("app.cors.allowed-origins", "https://a.example.test/app"), "ALLOWED_ORIGINS"));
        assertTrue(has(valid().withProperty("app.cors.allowed-origins", "https://*.vercel.app"), "ALLOWED_ORIGINS"));
        assertTrue(has(valid().withProperty("app.cors.allowed-origins", ""), "ALLOWED_ORIGINS"));
    }

    @Test void cookieAndProxyRules() {
        assertTrue(has(valid().withProperty("server.servlet.session.cookie.secure", "false"), "SESSION_COOKIE_SECURE"));
        assertTrue(has(valid().withProperty("nichigo.guest.cookie.secure", "false"), "GUEST_COOKIE_SECURE"));
        assertTrue(has(valid().withProperty("server.forward-headers-strategy", "none"), "forward-headers-strategy"));
        assertFalse(has(valid().withProperty("server.forward-headers-strategy", "framework"), "forward-headers-strategy"));
    }

    @Test void messageNeverContainsConfiguredValues() {
        String message = String.join(" | ", ProductionStartupGuard.problems(valid()
                .withProperty("spring.datasource.password", "postgres")
                .withProperty("nichigo.assessment.practice-secret", "tiny-secret-value")
                .withProperty("app.cors.allowed-origins", "http://leaky.example.test")));
        assertFalse(message.contains("tiny-secret-value"));
        assertFalse(message.contains("leaky.example.test"));
    }

    private static boolean has(MockEnvironment env, String fragment) {
        return ProductionStartupGuard.problems(env).stream().anyMatch(p -> p.contains(fragment));
    }

    // --- wiring: profile, web-only and early failure ---

    private static final String[] GOOD = {
            "spring.datasource.url=jdbc:postgresql://db.example.test/nichigo?sslmode=require",
            "spring.datasource.username=app", "spring.datasource.password=a-long-random-db-password",
            "nichigo.assessment.practice-secret=" + SECRET,
            "nichigo.app.base-url=https://nichigo.example.test",
            "app.cors.allowed-origins=https://nichigo.example.test"};

    private WebApplicationContextRunner web() {
        return new WebApplicationContextRunner().withUserConfiguration(ProductionStartupGuard.class);
    }

    @Test void productionWebContextFailsToStartWhenMisconfigured() {
        web().withInitializer(c -> c.getEnvironment().setActiveProfiles("prod")).run(context -> {
            assertNotNull(context.getStartupFailure());
            assertTrue(root(context.getStartupFailure()).contains("Refusing to start in production"));
        });
    }

    @Test void productionWebContextStartsWithAGoodConfiguration() {
        web().withInitializer(c -> c.getEnvironment().setActiveProfiles("prod"))
                .withPropertyValues(GOOD)
                .withPropertyValues("server.servlet.session.cookie.secure=true", "nichigo.guest.cookie.secure=true",
                        "server.forward-headers-strategy=native")
                .run(context -> assertNull(context.getStartupFailure()));
    }

    @Test void guardIsInactiveOutsideProductionAndForNonWebContexts() {
        web().run(context -> assertNull(context.getStartupFailure()));
        new ApplicationContextRunner().withUserConfiguration(ProductionStartupGuard.class)
                .withInitializer(c -> c.getEnvironment().setActiveProfiles("prod"))
                .run(context -> assertNull(context.getStartupFailure()));
    }

    @Test void prodProfileFileSuppliesSafeDefaultsThatSatisfyTheGuard() {
        web().withInitializer(new ConfigDataApplicationContextInitializer())
                .withPropertyValues(GOOD).withPropertyValues("spring.profiles.active=prod")
                .run(context -> {
                    var env = context.getEnvironment();
                    assertEquals("native", env.getProperty("server.forward-headers-strategy"));
                    assertEquals("true", env.getProperty("server.servlet.session.cookie.secure"));
                    assertEquals("None", env.getProperty("server.servlet.session.cookie.same-site"));
                    assertEquals("true", env.getProperty("nichigo.guest.cookie.secure"));
                    assertEquals("None", env.getProperty("nichigo.guest.cookie.same-site"));
                    assertEquals("never", env.getProperty("server.error.include-stacktrace"));
                    assertEquals("never", env.getProperty("server.error.include-message"));
                    assertEquals("INFO", env.getProperty("logging.level.com.nichigo"));
                    assertNull(context.getStartupFailure(), String.valueOf(context.getStartupFailure()));
                });
    }

    private static String root(Throwable t) {
        while (t.getCause() != null) t = t.getCause();
        return t.getMessage() == null ? "" : t.getMessage();
    }
}
