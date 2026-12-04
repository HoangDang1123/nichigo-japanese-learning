package com.nichigo.api.content;

import com.nichigo.api.content.dto.PublicContentDtos;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class PublicContentController {
    private final PublicContentService content;

    private final com.nichigo.api.progress.ProgressService progress;
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(PublicContentController.class);

    public PublicContentController(PublicContentService content, com.nichigo.api.progress.ProgressService progress) {
        this.content = content;
        this.progress = progress;
    }

    /** Last-opened tracking must never break a Lesson read. */
    private PublicContentDtos.Lesson opened(PublicContentDtos.Lesson lesson, HttpServletRequest request) {
        try { progress.recordOpened(lesson.id(), request); }
        catch (RuntimeException ex) { LOG.warn("Could not record last opened Lesson: {}", ex.toString()); }
        return lesson;
    }

    @GetMapping("/learning-paths")
    public ResponseEntity<PublicContentDtos.PathList> paths(@RequestParam(defaultValue = "20") int limit,
                                            @RequestParam(required = false) String after) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(content.paths(limit, after));
    }

    @GetMapping("/learning-paths/{slug}")
    public ResponseEntity<PublicContentDtos.Path> path(@PathVariable String slug) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(content.path(slug));
    }

    @GetMapping("/learning-paths/{pathSlug}/placements/{placementId}/lesson")
    public ResponseEntity<PublicContentDtos.Lesson> lessonAtPlacement(@PathVariable String pathSlug,
            @PathVariable String placementId, HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(opened(content.lessonAtPlacement(pathSlug, placementId, request), request));
    }

    @GetMapping("/lessons/{slug}")
    public ResponseEntity<PublicContentDtos.Lesson> lesson(@PathVariable String slug, HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(opened(content.lesson(slug, request), request));
    }

    @GetMapping("/skills/{type}/items")
    public ResponseEntity<PublicContentDtos.SkillItems> skills(@PathVariable String type,
            @RequestParam(defaultValue = "20") int limit,
            @RequestParam(required = false) String after) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(content.skills(type, limit, after));
    }
}
