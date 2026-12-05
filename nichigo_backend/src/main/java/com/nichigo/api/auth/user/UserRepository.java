package com.nichigo.api.auth.user;

import java.util.Optional;

public interface UserRepository {
    AuthUser create(String email, String passwordHash);

    Optional<AuthUser> findByEmail(String normalizedEmail);

    Optional<AuthUser> findById(java.util.UUID id);

    /** Marks the email verified once (an already verified account keeps its first verification time). */
    void markEmailVerified(java.util.UUID id, java.time.Instant at);

    void updatePasswordHash(java.util.UUID id, String passwordHash);
}
