package com.nichigo.api.account;

import com.nichigo.api.common.web.ApiError;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class AccountExceptionHandler {
    @ExceptionHandler(AccountException.class)
    ResponseEntity<ApiError> accountError(AccountException exception) {
        ResponseEntity.BodyBuilder response = ResponseEntity.status(exception.status());
        if (exception.retryAfterSeconds() > 0) response.header("Retry-After", String.valueOf(exception.retryAfterSeconds()));
        return response.body(new ApiError(exception.code(), exception.getMessage()));
    }
}
