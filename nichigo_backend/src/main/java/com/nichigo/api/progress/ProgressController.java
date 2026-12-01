package com.nichigo.api.progress;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class ProgressController {
    private final ProgressService progress;
    public ProgressController(ProgressService progress) { this.progress = progress; }

    @PostMapping("/lessons/{slug}/completion")
    public ResponseEntity<ProgressService.Completion> complete(@PathVariable String slug, HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(progress.complete(slug, request));
    }

    @GetMapping("/lessons/{slug}/completion")
    public ResponseEntity<ProgressService.CompletionStatus> status(@PathVariable String slug, HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(progress.status(slug, request));
    }

    @GetMapping("/progress")
    public ResponseEntity<ProgressService.Progress> progress(HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(progress.progress(request));
    }
}
