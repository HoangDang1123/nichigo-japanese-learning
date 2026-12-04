package com.nichigo.api.auth.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.nichigo.api.auth.user.AuthUser;
import com.nichigo.api.guest.GuestClaimService.ClaimedGuestData;

import java.time.Instant;
import java.util.UUID;

/** The register body: the existing safe User fields plus the JPN-012 claim summary ({@code null} when nothing was claimed). */
@JsonInclude(JsonInclude.Include.ALWAYS)
public record RegisterResponse(UUID id, String email, Instant createdAt, Instant updatedAt,
                               ClaimedGuestData claimedGuestData) {
    public static RegisterResponse from(AuthUser user, ClaimedGuestData claimed) {
        return new RegisterResponse(user.id(), user.email(), user.createdAt(), user.updatedAt(), claimed);
    }
}
