package com.nichigo.api.progress;

import com.nichigo.api.content.PublicContentRepository;
import com.nichigo.api.guest.GuestException;
import com.nichigo.api.guest.GuestService;
import com.nichigo.api.guest.LessonAccessService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

/**
 * JPN-040: Lesson completion and progress reads. Completion is per actor and Lesson (not per revision),
 * is never revoked, and is listed only while the Lesson is eligible and published.
 */
@Service
public class ProgressService {
    public record Completion(String lessonSlug, boolean completed, Instant completedAt, String source) {}
    public record CompletionStatus(String lessonSlug, boolean completed, Instant completedAt, String source,
                                   boolean hasAssessment) {}
    public record CompletedLesson(String lessonSlug, Instant completedAt, String source, Integer bestScorePercent) {}
    public record RecentLesson(String lessonSlug, Instant lastOpenedAt, boolean completed) {}
    public record InProgressAssessment(String lessonSlug, UUID attemptId, int answeredCount, int total, Instant expiresAt) {}
    public record Progress(List<CompletedLesson> completedLessons, List<RecentLesson> recentLessons,
                           List<InProgressAssessment> inProgressAssessments) {}

    private static final int RECENT_LIMIT = 5;
    private static final String ELIGIBLE = "l.published_revision IS NOT NULL AND lesson_revision_public(l.id, l.published_revision)";

    private final JdbcTemplate jdbc;
    private final GuestService guest;
    private final LessonAccessService access;
    private final PublicContentRepository content;
    private final Clock clock;

    public ProgressService(JdbcTemplate jdbc, GuestService guest, LessonAccessService access,
                           PublicContentRepository content, Clock clock) {
        this.jdbc = jdbc;
        this.guest = guest;
        this.access = access;
        this.content = content;
        this.clock = clock;
    }

    private static String column(GuestService.Actor actor) { return actor.guest() ? "guest_id" : "user_id"; }
    private Instant now() { return clock.instant().truncatedTo(ChronoUnit.MICROS); }

    private static GuestException notFound() {
        return new GuestException(HttpStatus.NOT_FOUND, "content_not_found", "Published content was not found.");
    }

    private boolean hasAssessment(PublicContentRepository.LessonHead lesson) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM lesson_revision_assessments "
                + "WHERE lesson_id = ? AND lesson_revision = ?)", Boolean.class, lesson.id(), lesson.revision()));
    }

    private Completion find(GuestService.Actor actor, UUID lessonId, String slug) {
        return jdbc.query("SELECT completed_at, source FROM lesson_completions WHERE " + column(actor)
                + " = ? AND lesson_id = ?", (rs, n) -> new Completion(slug, true, rs.getTimestamp(1).toInstant(),
                rs.getString(2)), actor.id(), lessonId).stream().findFirst().orElse(null);
    }

    // ------------------------------------------------------------------ completion

    /** Explicit completion for a Lesson without an Assessment. Repeating returns the original row. */
    @Transactional
    public Completion complete(String slug, HttpServletRequest request) {
        GuestService.Actor actor = guest.actor(request);
        PublicContentRepository.LessonHead lesson = content.publishedLesson(slug).orElseThrow(ProgressService::notFound);
        access.requireFullLesson(lesson, request);
        Completion existing = find(actor, lesson.id(), slug);
        if (existing != null) return existing;
        if (hasAssessment(lesson))
            throw new GuestException(HttpStatus.CONFLICT, "completion_requires_assessment",
                    "This Lesson is completed by passing its Assessment.");
        jdbc.update("INSERT INTO lesson_completions (id, " + column(actor) + ", lesson_id, completed_at, source) "
                + "VALUES (?, ?, ?, ?, 'explicit') ON CONFLICT DO NOTHING", UUID.randomUUID(), actor.id(), lesson.id(),
                Timestamp.from(now()));
        return find(actor, lesson.id(), slug);
    }

    @Transactional(readOnly = true)
    public CompletionStatus status(String slug, HttpServletRequest request) {
        GuestService.Actor actor = guest.actor(request);
        PublicContentRepository.LessonHead lesson = content.publishedLesson(slug).orElseThrow(ProgressService::notFound);
        access.requireFullLesson(lesson, request);
        Completion c = find(actor, lesson.id(), slug);
        return new CompletionStatus(slug, c != null, c == null ? null : c.completedAt(), c == null ? null : c.source(),
                hasAssessment(lesson));
    }

    /** Called inside the submission transaction when an attempt passes; keeps the first completion. */
    public void completeByAssessment(GuestService.Actor actor, UUID lessonId, UUID attemptId, Instant submittedAt) {
        jdbc.update("INSERT INTO lesson_completions (id, " + column(actor) + ", lesson_id, completed_at, source, assessment_attempt_id) "
                + "VALUES (?, ?, ?, ?, 'assessment', ?) ON CONFLICT DO NOTHING", UUID.randomUUID(), actor.id(), lessonId,
                Timestamp.from(submittedAt), attemptId);
    }

    // ------------------------------------------------------------------ last opened

    /** Upserts last_opened_at after a successful full Lesson read. */
    @Transactional
    public void recordOpened(UUID lessonId, HttpServletRequest request) {
        GuestService.Actor actor = guest.actor(request);
        String col = column(actor);
        jdbc.update("INSERT INTO lesson_activity (" + col + ", lesson_id, last_opened_at) VALUES (?, ?, ?) "
                + "ON CONFLICT (" + col + ", lesson_id) WHERE " + col + " IS NOT NULL "
                + "DO UPDATE SET last_opened_at = EXCLUDED.last_opened_at", actor.id(), lessonId, Timestamp.from(now()));
    }

    // ------------------------------------------------------------------ progress

    @Transactional(readOnly = true)
    public Progress progress(HttpServletRequest request) {
        GuestService.Actor actor = guest.actor(request);
        String col = column(actor);
        List<CompletedLesson> completed = jdbc.query("""
                SELECT l.slug, lc.completed_at, lc.source,
                       (SELECT max(a.score_percent) FROM assessment_attempts a
                         WHERE a.%1$s = lc.%1$s AND a.lesson_id = lc.lesson_id AND a.status = 'submitted')
                FROM lesson_completions lc JOIN lessons l ON l.id = lc.lesson_id
                WHERE lc.%1$s = ? AND %2$s
                ORDER BY lc.completed_at DESC, l.slug LIMIT 1000
                """.formatted(col, ELIGIBLE), (rs, n) -> new CompletedLesson(rs.getString(1),
                rs.getTimestamp(2).toInstant(), rs.getString(3), (Integer) rs.getObject(4)), actor.id());
        List<RecentLesson> recent = jdbc.query("""
                SELECT l.slug, la.last_opened_at,
                       EXISTS (SELECT 1 FROM lesson_completions lc WHERE lc.%1$s = la.%1$s AND lc.lesson_id = la.lesson_id)
                FROM lesson_activity la JOIN lessons l ON l.id = la.lesson_id
                WHERE la.%1$s = ? AND %2$s
                ORDER BY la.last_opened_at DESC, l.slug LIMIT %3$d
                """.formatted(col, ELIGIBLE, RECENT_LIMIT), (rs, n) -> new RecentLesson(rs.getString(1),
                rs.getTimestamp(2).toInstant(), rs.getBoolean(3)), actor.id());
        List<InProgressAssessment> open = jdbc.query("""
                SELECT l.slug, a.id, a.expires_at,
                       (SELECT count(*) FROM assessment_attempt_answers x WHERE x.attempt_id = a.id),
                       (SELECT count(*) FROM assessment_attempt_questions q WHERE q.attempt_id = a.id)
                FROM assessment_attempts a JOIN lessons l ON l.id = a.lesson_id
                WHERE a.%1$s = ? AND a.status = 'in_progress' AND a.expires_at > ? AND %2$s
                  AND lesson_revision_public(a.lesson_id, a.lesson_revision)
                  AND NOT EXISTS (SELECT 1 FROM assessment_attempt_questions q
                                  WHERE q.attempt_id = a.id AND NOT question_revision_public(q.question_id, q.question_revision))
                ORDER BY COALESCE(a.last_saved_at, a.started_at) DESC, a.id LIMIT 100
                """.formatted(col, ELIGIBLE), (rs, n) -> new InProgressAssessment(rs.getString(1),
                rs.getObject(2, UUID.class), rs.getInt(4), rs.getInt(5), rs.getTimestamp(3).toInstant()),
                actor.id(), Timestamp.from(now()));
        return new Progress(completed, recent, open);
    }
}
