package com.nichigo.api.common.config;

import org.junit.jupiter.api.Test;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** JPN-051: response headers, actuator exposure, CSRF on every write, CORS and generic 500s. Requires PostgreSQL. */
@SpringBootTest(properties = "app.cors.allowed-origins=https://web.example.test")
@AutoConfigureMockMvc
@Import(SecurityHardeningIntegrationTest.Boom.class)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class SecurityHardeningIntegrationTest {
    @Autowired MockMvc mockMvc;

    @TestConfiguration
    @RestController
    static class Boom {
        @GetMapping("/api/v1/_test/boom")
        String boom() { throw new IllegalStateException("secret-internal-detail jdbc:postgresql://db/n password=hunter2"); }
    }

    @Test
    void apiResponsesCarrySecurityHeaders() throws Exception {
        MvcResult result = mockMvc.perform(get("/api/v1/health").secure(true))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("X-Frame-Options", "DENY"))
                .andExpect(header().string("Referrer-Policy", "no-referrer"))
                .andExpect(header().string("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'"))
                .andExpect(header().string("Strict-Transport-Security", "max-age=31536000 ; includeSubDomains"))
                .andReturn();
        assertTrue(result.getResponse().getHeader("Cache-Control").contains("no-store"));
        // HSTS must not be sent over plain HTTP.
        assertNull(mockMvc.perform(get("/api/v1/health")).andReturn().getResponse().getHeader("Strict-Transport-Security"));
    }

    @Test
    void onlyActuatorHealthIsExposedAndItShowsNoDetails() throws Exception {
        MvcResult health = mockMvc.perform(get("/actuator/health")).andExpect(status().isOk()).andReturn();
        String body = health.getResponse().getContentAsString();
        assertTrue(body.contains("\"status\":\"UP\""), body);
        assertFalse(body.contains("components") || body.contains("details") || body.contains("postgres"), body);
        for (String path : new String[]{"/actuator", "/actuator/env", "/actuator/beans", "/actuator/info",
                "/actuator/metrics", "/actuator/heapdump", "/actuator/loggers", "/actuator/configprops"}) {
            int status = mockMvc.perform(get(path)).andReturn().getResponse().getStatus();
            assertTrue(status == 401 || status == 404, path + " returned " + status);
            if (!path.equals("/actuator")) {
                assertEquals(404, mockMvc.perform(get(path).with(user("someone"))).andReturn().getResponse().getStatus(),
                        path + " must not be exposed even to a signed-in user");
            }
        }
    }

    @Test
    void everyStateChangingEndpointRejectsRequestsWithoutACsrfToken() throws Exception {
        record Write(HttpMethod method, String path) {}
        Write[] writes = {
                new Write(HttpMethod.POST, "/api/v1/auth/register"), new Write(HttpMethod.POST, "/api/v1/auth/login"),
                new Write(HttpMethod.POST, "/api/v1/auth/logout"),
                new Write(HttpMethod.POST, "/api/v1/auth/password-reset/request"),
                new Write(HttpMethod.POST, "/api/v1/auth/password-reset/confirm"),
                new Write(HttpMethod.POST, "/api/v1/auth/email-verification/confirm"),
                new Write(HttpMethod.POST, "/api/v1/auth/email-verification/resend"),
                new Write(HttpMethod.POST, "/api/v1/guest/session"), new Write(HttpMethod.POST, "/api/v1/guest/activity"),
                new Write(HttpMethod.PUT, "/api/v1/skills/bookmarks/" + java.util.UUID.randomUUID()),
                new Write(HttpMethod.DELETE, "/api/v1/skills/bookmarks/" + java.util.UUID.randomUUID()),
                new Write(HttpMethod.POST, "/api/v1/lessons/x/unlock"),
                new Write(HttpMethod.POST, "/api/v1/learning-paths/p/placements/q/lesson/unlock"),
                new Write(HttpMethod.POST, "/api/v1/lessons/x/assessment/attempts"),
                new Write(HttpMethod.PUT, "/api/v1/assessment-attempts/" + java.util.UUID.randomUUID() + "/answers"),
                new Write(HttpMethod.POST, "/api/v1/assessment-attempts/" + java.util.UUID.randomUUID() + "/submit"),
                new Write(HttpMethod.POST, "/api/v1/assessment-attempts/" + java.util.UUID.randomUUID() + "/restart"),
                new Write(HttpMethod.POST, "/api/v1/lessons/x/practice/check"),
                new Write(HttpMethod.POST, "/api/v1/lessons/x/completion")};
        for (Write write : writes) {
            for (boolean authenticated : new boolean[]{false, true}) {
                var builder = request(write.method(), write.path()).contentType(MediaType.APPLICATION_JSON).content("{}");
                if (authenticated) builder.with(user("student@example.jp"));
                assertEquals(403, mockMvc.perform(builder).andReturn().getResponse().getStatus(),
                        write.method() + " " + write.path() + (authenticated ? " (authenticated)" : ""));
            }
        }
    }

    @Test
    void corsAllowsOnlyConfiguredOriginsWithCredentialsAndExposesRetryAfter() throws Exception {
        mockMvc.perform(options("/api/v1/auth/login").header("Origin", "https://web.example.test")
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "x-csrf-token,content-type"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "https://web.example.test"))
                .andExpect(header().string("Access-Control-Allow-Credentials", "true"));
        mockMvc.perform(options("/api/v1/auth/login").header("Origin", "https://evil.example.test")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
        mockMvc.perform(get("/api/v1/health").header("Origin", "https://web.example.test"))
                .andExpect(header().string("Access-Control-Expose-Headers", "Retry-After"));
        mockMvc.perform(get("/api/v1/health").header("Origin", "https://evil.example.test"))
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
    }

    @Test
    void unexpectedFailuresReturnAGenericJsonBodyWithoutInternalDetails() throws Exception {
        MvcResult result = mockMvc.perform(get("/api/v1/_test/boom").with(user("student@example.jp")))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("internal_error"))
                .andReturn();
        String body = result.getResponse().getContentAsString();
        assertFalse(body.contains("secret-internal-detail"));
        assertFalse(body.contains("hunter2"));
        assertFalse(body.contains("IllegalStateException"));
        assertFalse(body.contains("at com.nichigo"));
    }

    @Test
    void securityAndMvcStatusMappingsAreNotTurnedInto500() throws Exception {
        mockMvc.perform(get("/api/v1/auth/me")).andExpect(status().isUnauthorized());
        mockMvc.perform(request(HttpMethod.DELETE, "/api/v1/health").with(user("a")).with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf()))
                .andExpect(status().isMethodNotAllowed());
        mockMvc.perform(request(HttpMethod.POST, "/api/v1/auth/login").with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{not json"))
                .andExpect(status().isBadRequest());
    }
}
