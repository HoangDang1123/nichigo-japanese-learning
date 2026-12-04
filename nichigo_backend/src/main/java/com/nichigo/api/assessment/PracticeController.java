package com.nichigo.api.assessment;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api/v1/lessons/{slug}/practice")
public class PracticeController {
    private final PracticeService practice;
    public PracticeController(PracticeService practice) { this.practice = practice; }

    @GetMapping
    public ResponseEntity<PracticeService.PracticeQuestions> questions(@PathVariable String slug, HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(practice.practice(slug, request));
    }

    @PostMapping("/check")
    public ResponseEntity<PracticeService.CheckResult> check(@PathVariable String slug, @RequestBody JsonNode body,
            HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(practice.check(slug, body, request));
    }
}
