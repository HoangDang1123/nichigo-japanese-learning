package com.nichigo.api.auth;

import com.nichigo.api.auth.dto.RegisterRequest;
import com.nichigo.api.auth.user.AuthUser;
import com.nichigo.api.guest.GuestClaimService;
import com.nichigo.api.guest.GuestClaimService.ClaimedGuestData;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Account creation and the JPN-012 Guest claim in one transaction: a failed claim rolls the account back. */
@Service
public class RegistrationService {
    public record Registration(AuthUser user, ClaimedGuestData claimedGuestData) {}

    private final AuthService auth;
    private final GuestClaimService claims;

    public RegistrationService(AuthService auth, GuestClaimService claims) {
        this.auth = auth;
        this.claims = claims;
    }

    @Transactional
    public Registration register(RegisterRequest request, String guestToken) {
        AuthUser user = auth.register(request);
        return new Registration(user, claims.claim(guestToken, user.id()));
    }
}
