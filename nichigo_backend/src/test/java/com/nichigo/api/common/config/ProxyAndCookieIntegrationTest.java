package com.nichigo.api.common.config;

import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Import;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import com.nichigo.api.guest.GuestCookies;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * JPN-051: a real embedded Tomcat configured like the prod profile (native forwarded headers, Secure and
 * SameSite=None cookies) behind a simulated proxy. Requires PostgreSQL (isolated jpn021_ schema).
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.forward-headers-strategy=native",
        "server.servlet.session.cookie.secure=true",
        "server.servlet.session.cookie.same-site=None"})
@Import(ProxyAndCookieIntegrationTest.Echo.class)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class ProxyAndCookieIntegrationTest {
    @Value("${local.server.port}") int port;

    @TestConfiguration
    @RestController
    static class Echo {
        @GetMapping("/api/v1/guest/_test/remote")
        String remote(HttpServletRequest request) { return request.getRemoteAddr() + "|" + request.isSecure(); }
    }

    private HttpResponse<String> get(String path, String... headers) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(20));
        for (int i = 0; i < headers.length; i += 2) builder.header(headers[i], headers[i + 1]);
        return HttpClient.newHttpClient().send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void forwardedHeadersFromTheProxyDefineTheClientAddressAndScheme() throws Exception {
        // The test client connects from 127.0.0.1, which Tomcat treats as an internal (trusted) proxy.
        assertEquals("203.0.113.9|true", get("/api/v1/guest/_test/remote",
                "X-Forwarded-For", "203.0.113.9", "X-Forwarded-Proto", "https").body());
        assertEquals("127.0.0.1|false", get("/api/v1/guest/_test/remote").body());
    }

    @Test
    void hstsIsSentOnlyWhenTheProxyReportsHttps() throws Exception {
        assertTrue(get("/api/v1/health", "X-Forwarded-Proto", "https").headers()
                .firstValue("Strict-Transport-Security").isPresent());
        assertTrue(get("/api/v1/health").headers().firstValue("Strict-Transport-Security").isEmpty());
    }

    @Test
    void sessionCookieIsHttpOnlySecureAndSameSiteNone() throws Exception {
        List<String> cookies = get("/api/v1/auth/csrf", "X-Forwarded-Proto", "https").headers().allValues("Set-Cookie");
        String session = cookies.stream().filter(c -> c.startsWith("SESSION=")).findFirst().orElseThrow();
        assertTrue(session.contains("HttpOnly"), session);
        assertTrue(session.contains("Secure"), session);
        assertTrue(session.contains("SameSite=None"), session);
    }

    @Test
    void guestCookieCarriesTheSameCrossSiteAttributes() {
        String cookie = new GuestCookies(true, "None", "").cookie("token-value", Duration.ofDays(1));
        assertTrue(cookie.contains("HttpOnly") && cookie.contains("Secure") && cookie.contains("SameSite=None"), cookie);
        assertTrue(cookie.contains("Path=/api/v1"), cookie);
        String cleared = new GuestCookies(true, "None", "").clear();
        assertTrue(cleared.contains("Max-Age=0") && cleared.contains("Secure") && cleared.contains("SameSite=None"), cleared);
    }
}
