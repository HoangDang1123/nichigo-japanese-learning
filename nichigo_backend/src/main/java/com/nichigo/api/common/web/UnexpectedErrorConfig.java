package com.nichigo.api.common.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.web.servlet.HandlerExceptionResolver;
import org.springframework.web.servlet.ModelAndView;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.io.IOException;
import java.util.List;

/**
 * JPN-051: last-resort resolver so an unexpected failure returns a fixed JSON body, never a stack trace, an
 * exception message or SQL text; the cause is logged server-side. It is appended after Spring MVC's own resolvers
 * (and every {@code @RestControllerAdvice}), so it only sees exceptions nothing else mapped to a status.
 * Security exceptions are left to the security filter chain.
 */
@Configuration
public class UnexpectedErrorConfig implements WebMvcConfigurer {
    private static final Logger log = LoggerFactory.getLogger(UnexpectedErrorConfig.class);
    static final String BODY = "{\"code\":\"internal_error\",\"message\":\"Something went wrong. Please try again later.\"}";

    @Override
    public void extendHandlerExceptionResolvers(List<HandlerExceptionResolver> resolvers) {
        resolvers.add(UnexpectedErrorConfig::resolve);
    }

    static ModelAndView resolve(HttpServletRequest request, HttpServletResponse response, Object handler, Exception exception) {
        if (exception instanceof AccessDeniedException || exception instanceof AuthenticationException
                || response.isCommitted()) {
            return null;
        }
        log.error("Unhandled error on {} {}", request.getMethod(), request.getRequestURI(), exception);
        try {
            response.setStatus(HttpServletResponse.SC_INTERNAL_SERVER_ERROR);
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.setCharacterEncoding("UTF-8");
            response.getWriter().write(BODY);
        } catch (IOException ignored) {
            return null;
        }
        return new ModelAndView();
    }
}
