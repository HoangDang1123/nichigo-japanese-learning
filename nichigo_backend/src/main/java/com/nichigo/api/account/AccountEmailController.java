package com.nichigo.api.account;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** ADR-028 endpoints. CSRF is enforced on every POST by the security filter chain. */
@RestController
@RequestMapping("/api/v1/auth")
public class AccountEmailController {
    public record TokenRequest(@NotBlank @Size(max = 200) String token) {}
    public record EmailVerifiedResponse(boolean emailVerified) {}
    public record PasswordResetRequest(@NotBlank @Email @Size(max = 320) String email) {}
    public record PasswordResetConfirmRequest(@NotBlank @Size(max = 200) String token,
                                              @NotBlank @Size(min = 8, max = 72) String newPassword) {}

    private final AccountEmailService service;

    AccountEmailController(AccountEmailService service) {
        this.service = service;
    }

    @PostMapping("/email-verification/resend")
    public ResponseEntity<Void> resend(Authentication authentication, HttpServletRequest request) {
        service.resendVerification(authentication.getName(), request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.ACCEPTED).build();
    }

    @PostMapping("/email-verification/confirm")
    public EmailVerifiedResponse confirm(@Valid @RequestBody TokenRequest body) {
        return new EmailVerifiedResponse(service.confirmVerification(body.token()).emailVerified());
    }

    @PostMapping("/password-reset/request")
    public ResponseEntity<Void> requestReset(@Valid @RequestBody PasswordResetRequest body, HttpServletRequest request) {
        service.requestPasswordReset(body.email(), request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.ACCEPTED).build();
    }

    @PostMapping("/password-reset/confirm")
    public ResponseEntity<Void> confirmReset(@Valid @RequestBody PasswordResetConfirmRequest body) {
        service.confirmPasswordReset(body.token(), body.newPassword());
        return ResponseEntity.noContent().build();
    }
}
