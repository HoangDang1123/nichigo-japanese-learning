package com.nichigo.api.assessment;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api/v1")
public class AssessmentController {
    private final AssessmentAttemptService attempts;
    public AssessmentController(AssessmentAttemptService attempts) { this.attempts = attempts; }

    @PostMapping("/lessons/{slug}/assessment/attempts")
    public ResponseEntity<AssessmentAttemptService.AttemptView> start(@PathVariable String slug,
            HttpServletRequest request) {
        AssessmentAttemptService.Started started = attempts.start(slug, request);
        return ResponseEntity.status(started.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .cacheControl(CacheControl.noStore()).body(started.attempt());
    }

    @GetMapping("/assessment-attempts/{attemptId}")
    public ResponseEntity<Object> get(@PathVariable String attemptId,
            HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(attempts.get(attemptId, request));
    }

    @PutMapping("/assessment-attempts/{attemptId}/answers")
    public ResponseEntity<AssessmentAttemptService.SaveResult> save(@PathVariable String attemptId,
            @RequestBody JsonNode body, HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(attempts.save(attemptId, body, request));
    }

    @PostMapping("/assessment-attempts/{attemptId}/submit")
    public ResponseEntity<AssessmentAttemptService.AttemptResult> submit(@PathVariable String attemptId,
            @RequestBody JsonNode body, HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(attempts.submit(attemptId, body, request));
    }

    @PostMapping("/assessment-attempts/{attemptId}/restart")
    public ResponseEntity<AssessmentAttemptService.AttemptView> restart(@PathVariable String attemptId,
            @RequestBody JsonNode body, HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                .body(attempts.restart(attemptId, body, request));
    }

    @GetMapping("/lessons/{slug}/assessment/summary")
    public ResponseEntity<AssessmentAttemptService.Summary> summary(@PathVariable String slug,
            HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(attempts.summary(slug, request));
    }
}
