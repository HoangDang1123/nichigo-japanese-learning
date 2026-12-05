package com.nichigo.api.account;

import org.springframework.http.HttpStatus;

public class AccountException extends RuntimeException {
    private final HttpStatus status;
    private final String code;
    private final long retryAfterSeconds;

    AccountException(HttpStatus status, String code, String message, long retryAfterSeconds) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }

    static AccountException invalidToken() {
        return new AccountException(HttpStatus.BAD_REQUEST, "invalid_or_expired_token",
                "The link is invalid or has expired.", 0);
    }

    public static AccountException rateLimited(long retryAfterSeconds) {
        return new AccountException(HttpStatus.TOO_MANY_REQUESTS, "rate_limited",
                "Too many requests. Try again later.", retryAfterSeconds);
    }

    public HttpStatus status() { return status; }
    public String code() { return code; }
    public long retryAfterSeconds() { return retryAfterSeconds; }
}
