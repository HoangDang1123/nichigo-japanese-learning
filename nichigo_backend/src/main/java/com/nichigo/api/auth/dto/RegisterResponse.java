package com.nichigo.api.auth.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.nichigo.api.auth.user.AuthUser;
import com.nichigo.api.guest.GuestClaimService.ClaimedGuestData;

import java.time.Instant;
import java.util.UUID;

/**
 * The register body: the existing safe User fields, the JPN-012 claim summary ({@code null} when nothing was
 * claimed) and the ADR-028 {@code emailVerified} flag (always false right after sign-up).
 */
@JsonInclude(JsonInclude.Include.ALWAYS)
public record RegisterResponse(UUID id, String email, Instant createdAt, Instant updatedAt,
                               ClaimedGuestData claimedGuestData, boolean emailVerified) {
    public static RegisterResponse from(AuthUser user, ClaimedGuestData claimed) {
        return new RegisterResponse(user.id(), user.email(), user.createdAt(), user.updatedAt(), claimed,
                user.emailVerified());
    }
}
