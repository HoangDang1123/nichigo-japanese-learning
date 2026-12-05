package com.nichigo.api.auth;

import com.nichigo.api.account.AccountEmailService;
import com.nichigo.api.auth.dto.CsrfResponse;
import com.nichigo.api.auth.dto.LoginRequest;
import com.nichigo.api.auth.dto.RegisterRequest;
import com.nichigo.api.auth.dto.RegisterResponse;
import com.nichigo.api.auth.dto.UserResponse;
import com.nichigo.api.guest.GuestCookies;
import com.nichigo.api.guest.GuestService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.logout.SecurityContextLogoutHandler;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.security.web.authentication.session.SessionAuthenticationStrategy;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {
    private final AuthService authService;
    private final RegistrationService registrationService;
    private final GuestService guestService;
    private final AccountEmailService accountEmail;
    private final GuestCookies guestCookies;
    private final LoginAttemptLimiter loginLimiter;
    private final AuthenticationManager authenticationManager;
    private final HttpSessionSecurityContextRepository securityContextRepository;
    private final SessionAuthenticationStrategy sessionAuthenticationStrategy;
    private final CsrfTokenRepository csrfTokenRepository;
    private final SecurityContextLogoutHandler logoutHandler = new SecurityContextLogoutHandler();

    public AuthController(AuthService authService, RegistrationService registrationService,
                          GuestService guestService, AccountEmailService accountEmail, GuestCookies guestCookies,
                          LoginAttemptLimiter loginLimiter,
                          AuthenticationManager authenticationManager,
                          HttpSessionSecurityContextRepository securityContextRepository,
                          SessionAuthenticationStrategy sessionAuthenticationStrategy,
                          CsrfTokenRepository csrfTokenRepository) {
        this.authService = authService;
        this.registrationService = registrationService;
        this.guestService = guestService;
        this.accountEmail = accountEmail;
        this.guestCookies = guestCookies;
        this.loginLimiter = loginLimiter;
        this.authenticationManager = authenticationManager;
        this.securityContextRepository = securityContextRepository;
        this.sessionAuthenticationStrategy = sessionAuthenticationStrategy;
        this.csrfTokenRepository = csrfTokenRepository;
    }

    @GetMapping("/csrf")
    public CsrfResponse csrf(CsrfToken csrfToken) {
        return new CsrfResponse(csrfToken.getHeaderName(), csrfToken.getToken());
    }

    @PostMapping("/register")
    public ResponseEntity<RegisterResponse> register(@Valid @RequestBody RegisterRequest request,
                                                     HttpServletRequest servletRequest) {
        String guestToken = guestService.token(servletRequest);
        RegistrationService.Registration registration = registrationService.register(request, guestToken);
        // ADR-028: after the registration transaction has committed; a mail problem never undoes the sign-up.
        accountEmail.sendVerificationAfterRegistration(registration.user());
        ResponseEntity.BodyBuilder response = ResponseEntity.status(HttpStatus.CREATED);
        // JPN-012: after a successful sign-up the Guest credential is never useful again (claimed, or
        // invalid/expired), so the browser drops it in the same response.
        if (guestToken != null) response.header(HttpHeaders.SET_COOKIE, guestCookies.clear());
        return response.body(RegisterResponse.from(registration.user(), registration.claimedGuestData()));
    }

    @PostMapping("/login")
    public UserResponse login(@Valid @RequestBody LoginRequest request,
                              HttpServletRequest servletRequest,
                              HttpServletResponse servletResponse) {
        // JPN-051: counted before any credential work, whatever the outcome (no account enumeration).
        loginLimiter.acquire(AuthService.normalizeEmail(request.email()), servletRequest.getRemoteAddr());
        if (request.password().getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new BadCredentialsException("Invalid credentials.");
        }
        Authentication authentication = authenticationManager.authenticate(
                UsernamePasswordAuthenticationToken.unauthenticated(
                        AuthService.normalizeEmail(request.email()), request.password()));
        sessionAuthenticationStrategy.onAuthentication(authentication, servletRequest, servletResponse);
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
        securityContextRepository.saveContext(context, servletRequest, servletResponse);
        // A token obtained before login belongs to the anonymous context. Require a fresh one.
        csrfTokenRepository.saveToken(null, servletRequest, servletResponse);
        return UserResponse.from(authService.getByEmail(authentication.getName()));
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(HttpServletRequest request, HttpServletResponse response,
                                       Authentication authentication) {
        logoutHandler.logout(request, response, authentication);
        csrfTokenRepository.saveToken(null, request, response);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/me")
    public UserResponse me(Authentication authentication) {
        return UserResponse.from(authService.getByEmail(authentication.getName()));
    }
}
