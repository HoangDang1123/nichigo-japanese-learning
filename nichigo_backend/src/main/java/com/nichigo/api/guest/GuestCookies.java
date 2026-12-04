package com.nichigo.api.guest;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;

import java.time.Duration;

/** Builds the Guest credential cookie with one set of attributes for setting, refreshing and clearing it. */
@Component
public class GuestCookies {
    private final boolean secure;
    private final String sameSite;
    private final String domain;

    public GuestCookies(
            @Value("${nichigo.guest.cookie.secure:${server.servlet.session.cookie.secure:false}}") boolean secure,
            @Value("${nichigo.guest.cookie.same-site:${server.servlet.session.cookie.same-site:Lax}}") String sameSite,
            @Value("${nichigo.guest.cookie.domain:}") String domain) {
        this.secure = secure;
        this.sameSite = sameSite;
        this.domain = domain;
    }

    public String cookie(String token, Duration age) {
        ResponseCookie.ResponseCookieBuilder builder = ResponseCookie.from(GuestService.COOKIE, token)
                .httpOnly(true).secure(secure).sameSite(sameSite).path("/api/v1")
                .maxAge(age.isNegative() ? Duration.ZERO : age);
        if (!domain.isBlank()) builder.domain(domain);
        return builder.build().toString();
    }

    public String clear() { return cookie("", Duration.ZERO); }
}
