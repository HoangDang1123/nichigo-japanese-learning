package com.nichigo.api.auth;

import org.junit.jupiter.api.Test;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.ObjectMapper;

import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** JPN-051 login brute-force protection. Requires PostgreSQL (isolated jpn021_ schema). */
@SpringBootTest(properties = {
        "nichigo.auth.login-rate-limit.per-email=3",
        "nichigo.auth.login-rate-limit.per-ip=5"})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class LoginRateLimitIntegrationTest {
    @Autowired MockMvc mockMvc;
    @Autowired ObjectMapper objectMapper;

    private static RequestPostProcessor from(String ip) {
        return request -> { request.setRemoteAddr(ip); return request; };
    }

    private MvcResult login(String email, String password, String ip) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login").with(csrf()).with(from(ip))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("email", email, "password", password))))
                .andReturn();
    }

    private String register() throws Exception {
        String email = "limit-" + UUID.randomUUID() + "@example.jp";
        mockMvc.perform(post("/api/v1/auth/register").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("email", email, "password", "beginner-password-123"))))
                .andExpect(status().isCreated());
        return email;
    }

    @Test
    void emailBudgetIsEnforcedWithRetryAfterEvenForTheRightPassword() throws Exception {
        String email = register();
        for (int i = 0; i < 3; i++) {
            assertEquals(401, login(email, "wrong-password-" + i, "10.0.0." + i).getResponse().getStatus());
        }
        // Different IP each time: the per-email budget is what trips, and the correct password no longer gets in.
        MvcResult blocked = login(email, "beginner-password-123", "10.0.1.1");
        assertEquals(429, blocked.getResponse().getStatus());
        assertEquals("900", blocked.getResponse().getHeader("Retry-After"));
        assertTrue(blocked.getResponse().getContentAsString().contains("\"code\":\"rate_limited\""));
    }

    @Test
    void unknownAndKnownEmailsAreIndistinguishable() throws Exception {
        String known = register();
        String unknown = "nobody-" + UUID.randomUUID() + "@example.jp";
        for (int i = 0; i < 3; i++) {
            MvcResult a = login(known, "wrong-password", "10.1.0." + i);
            MvcResult b = login(unknown, "wrong-password", "10.2.0." + i);
            assertEquals(a.getResponse().getStatus(), b.getResponse().getStatus());
            assertEquals(a.getResponse().getContentAsString(), b.getResponse().getContentAsString());
        }
        MvcResult a = login(known, "wrong-password", "10.1.1.1");
        MvcResult b = login(unknown, "wrong-password", "10.2.1.1");
        assertEquals(429, a.getResponse().getStatus());
        assertEquals(429, b.getResponse().getStatus());
        assertEquals(a.getResponse().getContentAsString(), b.getResponse().getContentAsString());
    }

    @Test
    void ipBudgetIsEnforcedAcrossEmailsAndOtherIpsAreUnaffected() throws Exception {
        for (int i = 0; i < 5; i++) {
            assertEquals(401, login("spray-" + UUID.randomUUID() + "@example.jp", "wrong-password", "10.3.0.1")
                    .getResponse().getStatus());
        }
        MvcResult blocked = login("spray-" + UUID.randomUUID() + "@example.jp", "wrong-password", "10.3.0.1");
        assertEquals(429, blocked.getResponse().getStatus());
        assertNotNull(blocked.getResponse().getHeader("Retry-After"));
        assertEquals(401, login("spray-" + UUID.randomUUID() + "@example.jp", "wrong-password", "10.3.0.2")
                .getResponse().getStatus());
    }

    @Test
    void emailMatchingIgnoresCase() throws Exception {
        String email = register();
        for (int i = 0; i < 3; i++) login(email, "wrong-password", "10.4.0." + i);
        assertEquals(429, login(email.toUpperCase(), "wrong-password", "10.4.1.1").getResponse().getStatus());
    }

    @Test
    void successfulLoginStillWorksWithinBudgetAndBadBodiesAreNotCounted() throws Exception {
        String email = register();
        mockMvc.perform(post("/api/v1/auth/login").with(csrf()).with(from("10.5.0.1"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"bad\"}"))
                .andExpect(status().isBadRequest());
        assertEquals(200, login(email, "beginner-password-123", "10.5.0.1").getResponse().getStatus());
    }
}
