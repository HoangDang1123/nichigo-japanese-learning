package com.nichigo.api.assessment;

import com.nichigo.api.common.web.ApiError;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice(assignableTypes = {AssessmentController.class, PracticeController.class})
public class AssessmentExceptionHandler {
    @ExceptionHandler(AssessmentException.class)
    ResponseEntity<Object> assessment(AssessmentException exception) {
        Object body = exception.body() != null ? exception.body() : new ApiError(exception.code(), exception.getMessage());
        return ResponseEntity.status(exception.status()).cacheControl(CacheControl.noStore()).body(body);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ApiError> unreadable() {
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore())
                .body(new ApiError("invalid_request", "Request body is invalid."));
    }
}
