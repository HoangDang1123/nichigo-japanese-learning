package com.nichigo.api.common.config;

import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * JPN-051: refuses to start the web application under the {@code prod}/{@code production} profile when required
 * configuration is missing or unsafe. It runs as a {@link BeanFactoryPostProcessor}, i.e. before any ordinary bean
 * (Flyway, the DataSource, the mail sender) is created, so a misconfigured instance never migrates or serves.
 * The message names the offending variables only, never their values. The operator CLI runs without a web
 * application and is not affected.
 */
@Configuration
@Profile({"prod", "production"})
@ConditionalOnWebApplication
public class ProductionStartupGuard {
    private static final Set<String> WEAK_DB_PASSWORDS = Set.of("postgres", "password", "changeme", "change-me",
            "admin", "root", "secret", "nichigo", "123456");

    @Bean
    static BeanFactoryPostProcessor productionConfigurationCheck(Environment environment) {
        return beanFactory -> {
            List<String> problems = problems(environment);
            if (!problems.isEmpty()) {
                throw new IllegalStateException("Refusing to start in production: " + String.join("; ", problems));
            }
        };
    }

    public static List<String> problems(Environment env) {
        List<String> problems = new ArrayList<>();

        String dbUrl = text(env, "spring.datasource.url");
        if (dbUrl.isBlank()) {
            problems.add("DB_URL is missing");
        } else {
            String lower = dbUrl.toLowerCase(Locale.ROOT);
            if (lower.contains("localhost") || lower.contains("127.0.0.1") || lower.contains("[::1]")) {
                problems.add("DB_URL points at the local machine");
            }
            if (!(lower.contains("sslmode=require") || lower.contains("sslmode=verify-ca")
                    || lower.contains("sslmode=verify-full") || lower.contains("ssl=true"))) {
                problems.add("DB_URL must require TLS (add sslmode=require)");
            }
            if (lower.contains("password=")) {
                problems.add("DB_URL must not embed the password (use DB_PASSWORD)");
            }
        }
        if (text(env, "spring.datasource.username").isBlank()) problems.add("DB_USERNAME is missing");
        String dbPassword = text(env, "spring.datasource.password");
        if (dbPassword.isBlank() || WEAK_DB_PASSWORDS.contains(dbPassword.toLowerCase(Locale.ROOT))) {
            problems.add("DB_PASSWORD is missing or a well-known default");
        }

        if (text(env, "nichigo.assessment.practice-secret").length() < 32) {
            problems.add("PRACTICE_TOKEN_SECRET must be set to at least 32 characters");
        }

        String baseUrl = text(env, "nichigo.app.base-url");
        if (!isHttpsOrigin(baseUrl, true)) {
            problems.add("APP_BASE_URL must be the public https URL of the web app (no localhost)");
        }

        String origins = text(env, "app.cors.allowed-origins");
        List<String> originList = java.util.Arrays.stream(origins.split(",")).map(String::trim)
                .filter(s -> !s.isEmpty()).toList();
        if (originList.isEmpty()) {
            problems.add("ALLOWED_ORIGINS is missing");
        } else if (originList.stream().anyMatch(o -> !isHttpsOrigin(o, false))) {
            problems.add("ALLOWED_ORIGINS must list exact https origins (no wildcard, localhost, path or trailing slash)");
        }

        if (!bool(env, "server.servlet.session.cookie.secure")) {
            problems.add("SESSION_COOKIE_SECURE must be true");
        }
        if (!bool(env, "nichigo.guest.cookie.secure")) {
            problems.add("GUEST_COOKIE_SECURE must be true");
        }
        String strategy = text(env, "server.forward-headers-strategy").toLowerCase(Locale.ROOT);
        if (!strategy.equals("native") && !strategy.equals("framework")) {
            problems.add("server.forward-headers-strategy must be native or framework behind the proxy "
                    + "(otherwise every client shares the proxy address in rate limits)");
        }
        return problems;
    }

    private static String text(Environment env, String key) {
        String value = env.getProperty(key);
        return value == null ? "" : value.trim();
    }

    private static boolean bool(Environment env, String key) {
        return Boolean.parseBoolean(text(env, key));
    }

    /** True for an https URL with a real host; origins (allowOrigin false) must also have no path or trailing slash. */
    private static boolean isHttpsOrigin(String value, boolean allowPath) {
        if (value == null || value.isBlank() || value.contains("*")) return false;
        try {
            URI uri = URI.create(value);
            String host = uri.getHost();
            if (!"https".equals(uri.getScheme()) || host == null || host.equals("localhost")
                    || host.equals("127.0.0.1") || host.endsWith(".localhost")) return false;
            if (allowPath) return true;
            return uri.getRawPath() == null || uri.getRawPath().isEmpty();
        } catch (IllegalArgumentException exception) {
            return false;
        }
    }
}
