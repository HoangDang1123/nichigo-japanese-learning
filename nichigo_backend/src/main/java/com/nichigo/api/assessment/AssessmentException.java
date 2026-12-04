package com.nichigo.api.assessment;

import org.springframework.http.HttpStatus;

/** An Assessment API error with its public code and an optional structured body (version conflicts). */
public class AssessmentException extends RuntimeException {
    private final HttpStatus status;
    private final String code;
    private final transient Object body;

    public AssessmentException(HttpStatus status, String code, String message) {
        this(status, code, message, null);
    }

    public AssessmentException(HttpStatus status, String code, String message, Object body) {
        super(message);
        this.status = status;
        this.code = code;
        this.body = body;
    }

    public HttpStatus status() { return status; }
    public String code() { return code; }
    public Object body() { return body; }
}
