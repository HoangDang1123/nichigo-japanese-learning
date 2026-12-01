package com.nichigo.api.assessment;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.nichigo.api.assessment.AttemptQuestions.InvalidAnswerException;
import com.nichigo.api.assessment.AttemptQuestions.PublicQuestion;
import com.nichigo.api.content.PublicContentRepository;
import com.nichigo.api.guest.GuestService;
import com.nichigo.api.guest.LessonAccessService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.random.RandomGenerator;

/**
 * JPN-032 BE-2: Assessment attempt lifecycle (start/resume, read, autosave, restart, summary, expiry,
 * Rights stop). Grading and submission belong to BE-3.
 *
 * <p>Every method that can change an attempt takes the actor row lock (start) or the attempt row lock
 * (everything else). Lazy expiry and Rights stops are written even when the request then fails, which is
 * why the transactions do not roll back on {@link AssessmentException}.
 */
@Service
public class AssessmentAttemptService {
    /** Unfinished attempts expire this long after the last accepted save (or after start when nothing was saved). */
    public static final Duration RETENTION = Duration.ofDays(7);

    private final JdbcTemplate jdbc;
    private final GuestService guest;
    private final LessonAccessService access;
    private final PublicContentRepository content;
    private final Clock clock;
    private final RandomGenerator random;
    private final ObjectMapper json;

    public AssessmentAttemptService(JdbcTemplate jdbc, GuestService guest, LessonAccessService access,
                                    PublicContentRepository content, Clock clock, RandomGenerator random,
                                    ObjectMapper json) {
        this.jdbc = jdbc;
        this.guest = guest;
        this.access = access;
        this.content = content;
        this.clock = clock;
        this.random = random;
        this.json = json;
    }

    public record AttemptView(UUID attemptId, String lessonSlug, String status, int version, Instant startedAt,
                              Instant expiresAt, List<PublicQuestion> questions, Map<String, JsonNode> answers) {}
    public record Started(AttemptView attempt, boolean created) {}
    public record SaveResult(int version, Instant savedAt) {}
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Summary(boolean hasAssessment, boolean passed, Object best, Object latest, UUID inProgressAttemptId) {}
    public record VersionConflict(String code, String message, AttemptView attempt) {}

    private record Attempt(UUID id, UUID lessonId, String slug, int lessonRevision, String status, int version,
                           Instant startedAt, Instant lastSavedAt, Instant expiresAt) {}

    private static final String SELECT_ATTEMPT = """
            SELECT a.id, a.lesson_id, l.slug, a.lesson_revision, a.status, a.version, a.started_at,
                   a.last_saved_at, a.expires_at
            FROM assessment_attempts a JOIN lessons l ON l.id = a.lesson_id
            """;

    // ------------------------------------------------------------------ start / resume

    @Transactional(noRollbackFor = AssessmentException.class)
    public Started start(String slug, HttpServletRequest request) {
        GuestService.Actor actor = guest.actor(request);
        PublicContentRepository.LessonHead lesson = content.publishedLesson(slug).orElseThrow(AssessmentAttemptService::notFound);
        access.requireFullLesson(lesson, request);
        guest.lock(actor);
        // The lock serializes starts of one actor; read the publication state again under it.
        lesson = content.publishedLesson(slug).orElseThrow(AssessmentAttemptService::notFound);
        if (!assessmentAvailable(lesson)) throw notFound();

        Optional<Attempt> open = findOpen(actor, lesson.id());
        if (open.isPresent()) {
            Attempt attempt = open.get();
            String end = endReason(attempt);
            if (end == null) return new Started(view(attempt), false);
            finish(attempt, end);
        }
        return new Started(view(create(actor, lesson)), true);
    }

    // ------------------------------------------------------------------ read

    @Transactional(noRollbackFor = AssessmentException.class)
    public AttemptView get(String rawId, HttpServletRequest request) {
        Attempt attempt = lockOwned(rawId, guest.actor(request));
        requireInProgress(attempt);
        return view(attempt);
    }

    // ------------------------------------------------------------------ autosave

    @Transactional(noRollbackFor = AssessmentException.class)
    public SaveResult save(String rawId, JsonNode body, HttpServletRequest request) {
        GuestService.Actor actor = guest.actor(request);
        Attempt attempt = lockOwned(rawId, actor);
        requireInProgress(attempt);
        int version = requestVersion(body);
        JsonNode answers = body.path("answers");
        if (!answers.isObject() || answers.size() == 0)
            throw new AssessmentException(HttpStatus.BAD_REQUEST, "invalid_request", "answers must be a non-empty object.");
        if (version != attempt.version()) throw conflict(attempt);

        Map<UUID, QuestionRow> questions = questions(attempt.id());
        Map<UUID, JsonNode> normalized = new LinkedHashMap<>();
        for (String rawQuestionId : answers.propertyNames()) {
            UUID questionId = parseUuid(rawQuestionId);
            QuestionRow question = questionId == null ? null : questions.get(questionId);
            if (question == null)
                throw new AssessmentException(HttpStatus.BAD_REQUEST, "invalid_answer", "Unknown question in this attempt.");
            try {
                normalized.put(questionId, AttemptQuestions.normalizeAnswer(json, question.kind(),
                        question.payload(), question.layout(), answers.get(rawQuestionId)));
            } catch (InvalidAnswerException ex) {
                throw new AssessmentException(HttpStatus.BAD_REQUEST, "invalid_answer",
                        "Invalid answer for question at position " + question.position() + ": " + ex.getMessage());
            }
        }

        Instant now = now();
        for (Map.Entry<UUID, JsonNode> entry : normalized.entrySet()) {
            jdbc.update("""
                    INSERT INTO assessment_attempt_answers (attempt_id, attempt_question_id, answer, saved_at)
                    VALUES (?, ?, ?::jsonb, ?)
                    ON CONFLICT (attempt_question_id)
                    DO UPDATE SET answer = EXCLUDED.answer, saved_at = EXCLUDED.saved_at, correct = NULL
                    """, attempt.id(), entry.getKey(), entry.getValue().toString(), Timestamp.from(now));
        }
        int updated = jdbc.update("""
                UPDATE assessment_attempts SET version = version + 1, last_saved_at = ?, expires_at = ?
                WHERE id = ? AND version = ? AND status = 'in_progress'
                """, Timestamp.from(now), Timestamp.from(now.plus(RETENTION)), attempt.id(), attempt.version());
        if (updated != 1) throw new IllegalStateException("Attempt changed while locked.");
        return new SaveResult(attempt.version() + 1, now);
    }

    // ------------------------------------------------------------------ restart

    @Transactional(noRollbackFor = AssessmentException.class)
    public AttemptView restart(String rawId, JsonNode body, HttpServletRequest request) {
        GuestService.Actor actor = guest.actor(request);
        Attempt attempt = lockOwned(rawId, actor);
        requireInProgress(attempt);
        if (requestVersion(body) != attempt.version()) throw conflict(attempt);
        PublicContentRepository.LessonHead lesson = content.publishedLesson(attempt.slug())
                .filter(this::assessmentAvailable)
                .orElseThrow(() -> unavailable());
        finish(attempt, "abandoned");
        return view(create(actor, lesson));
    }

    // ------------------------------------------------------------------ summary

    @Transactional(noRollbackFor = AssessmentException.class)
    public Summary summary(String slug, HttpServletRequest request) {
        GuestService.Actor actor = guest.actor(request);
        PublicContentRepository.LessonHead lesson = content.publishedLesson(slug).orElseThrow(AssessmentAttemptService::notFound);
        access.requireFullLesson(lesson, request);
        if (!assessmentAvailable(lesson)) return new Summary(false, false, null, null, null);
        UUID inProgress = null;
        Optional<Attempt> open = findOpen(actor, lesson.id());
        if (open.isPresent()) {
            String end = endReason(open.get());
            if (end == null) inProgress = open.get().id();
            else finish(open.get(), end);
        }
        // TODO(BE-3): passed, best and latest come from submitted attempts; none can exist before BE-3.
        return new Summary(true, false, null, null, inProgress);
    }

    // ------------------------------------------------------------------ expiry sweep

    /** Marks stale unfinished attempts expired. Lazy checks make the sweep an optimisation, not a requirement. */
    @Transactional
    @Scheduled(initialDelayString = "${nichigo.assessment.sweep.initial-delay-ms:600000}",
            fixedDelayString = "${nichigo.assessment.sweep.interval-ms:3600000}")
    public int expireStale() {
        Timestamp now = Timestamp.from(now());
        return jdbc.update("UPDATE assessment_attempts SET status = 'expired', ended_at = ? "
                + "WHERE status = 'in_progress' AND expires_at <= ?", now, now);
    }

    // ------------------------------------------------------------------ internals

    private Instant now() { return clock.instant().truncatedTo(ChronoUnit.MICROS); }

    private static AssessmentException notFound() {
        return new AssessmentException(HttpStatus.NOT_FOUND, "content_not_found", "Published content was not found.");
    }

    private static AssessmentException unavailable() {
        return new AssessmentException(HttpStatus.CONFLICT, "assessment_unavailable",
                "The assessment is no longer available.");
    }

    private AssessmentException conflict(Attempt attempt) {
        String message = "The attempt was updated elsewhere.";
        return new AssessmentException(HttpStatus.CONFLICT, "attempt_version_conflict", message,
                new VersionConflict("attempt_version_conflict", message, view(attempt)));
    }

    private static UUID parseUuid(String raw) {
        try { return UUID.fromString(raw); }
        catch (IllegalArgumentException ex) { return null; }
    }

    private static int requestVersion(JsonNode body) {
        JsonNode version = body == null ? null : body.path("version");
        if (version == null || !version.isIntegralNumber() || !version.canConvertToInt() || version.asInt() < 1)
            throw new AssessmentException(HttpStatus.BAD_REQUEST, "invalid_request", "version must be a positive integer.");
        return version.asInt();
    }

    private boolean assessmentAvailable(PublicContentRepository.LessonHead lesson) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT lesson_assessment_available(?, ?)",
                Boolean.class, lesson.id(), lesson.revision()));
    }

    private Attempt lockOwned(String rawId, GuestService.Actor actor) {
        UUID id = parseUuid(rawId);
        if (id != null) {
            List<Attempt> rows = jdbc.query(SELECT_ATTEMPT + " WHERE a.id = ? AND a." + column(actor)
                    + " = ? FOR UPDATE OF a", (rs, n) -> map(rs), id, actor.id());
            if (!rows.isEmpty()) return rows.getFirst();
        }
        throw new AssessmentException(HttpStatus.NOT_FOUND, "attempt_not_found", "Attempt was not found.");
    }

    private Optional<Attempt> findOpen(GuestService.Actor actor, UUID lessonId) {
        return jdbc.query(SELECT_ATTEMPT + " WHERE a." + column(actor)
                + " = ? AND a.lesson_id = ? AND a.status = 'in_progress' FOR UPDATE OF a",
                (rs, n) -> map(rs), actor.id(), lessonId).stream().findFirst();
    }

    private static String column(GuestService.Actor actor) { return actor.guest() ? "guest_id" : "user_id"; }

    private static Attempt map(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Attempt(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getString(3), rs.getInt(4),
                rs.getString(5), rs.getInt(6), rs.getTimestamp(7).toInstant(),
                rs.getTimestamp(8) == null ? null : rs.getTimestamp(8).toInstant(), rs.getTimestamp(9).toInstant());
    }

    /** Null when the in-progress attempt is still valid, otherwise the terminal status it must move to. */
    private String endReason(Attempt attempt) {
        if (!now().isBefore(attempt.expiresAt())) return "expired";
        boolean eligible = Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT lesson_revision_public(?, ?) AND NOT EXISTS (
                    SELECT 1 FROM assessment_attempt_questions q
                    WHERE q.attempt_id = ? AND NOT question_revision_public(q.question_id, q.question_revision))
                """, Boolean.class, attempt.lessonId(), attempt.lessonRevision(), attempt.id()));
        return eligible ? null : "stopped";
    }

    private void finish(Attempt attempt, String status) {
        jdbc.update("UPDATE assessment_attempts SET status = ?, ended_at = ? WHERE id = ? AND status = 'in_progress'",
                status, Timestamp.from(now()), attempt.id());
    }

    /** Applies the status rules shared by read, save and restart; writes lazy expiry and Rights stops. */
    private void requireInProgress(Attempt attempt) {
        switch (attempt.status()) {
            case "in_progress" -> {
                String end = endReason(attempt);
                if (end == null) return;
                finish(attempt, end);
                throw "expired".equals(end) ? expired() : unavailable();
            }
            case "expired" -> throw expired();
            case "stopped" -> throw unavailable();
            // TODO(BE-3): a submitted attempt is returned as its AttemptResult by GET; none can exist yet.
            default -> throw new AssessmentException(HttpStatus.CONFLICT, "attempt_not_in_progress",
                    "The attempt is not in progress.");
        }
    }

    private static AssessmentException expired() {
        return new AssessmentException(HttpStatus.GONE, "attempt_expired", "The attempt has expired.");
    }

    // ------------------------------------------------------------------ creation

    private Attempt create(GuestService.Actor actor, PublicContentRepository.LessonHead lesson) {
        Integer size = jdbc.queryForObject("SELECT size FROM lesson_revision_assessments WHERE lesson_id = ? AND lesson_revision = ?",
                Integer.class, lesson.id(), lesson.revision());
        List<BankQuestion> bank = jdbc.query("""
                SELECT aq.question_id, aq.question_revision, qr.kind, qr.payload::text
                FROM lesson_revision_assessment_questions aq
                JOIN question_revisions qr ON qr.question_id = aq.question_id AND qr.revision = aq.question_revision
                WHERE aq.lesson_id = ? AND aq.lesson_revision = ? ORDER BY aq.position
                """, (rs, n) -> new BankQuestion(rs.getObject(1, UUID.class), rs.getInt(2), rs.getString(3),
                json.readTree(rs.getString(4))), lesson.id(), lesson.revision());
        if (size == null || bank.isEmpty()) throw unavailable();

        // Each pass over the bank is shuffled, so a bank smaller than the size repeats evenly; then the order is mixed.
        List<BankQuestion> drawn = new ArrayList<>();
        while (drawn.size() < size) {
            List<BankQuestion> pass = new ArrayList<>(bank);
            Collections.shuffle(pass, random);
            drawn.addAll(pass.subList(0, Math.min(pass.size(), size - drawn.size())));
        }
        Collections.shuffle(drawn, random);

        UUID attemptId = UUID.randomUUID();
        Instant now = now();
        jdbc.update("INSERT INTO assessment_attempts (id, " + column(actor) + ", lesson_id, lesson_revision, status, version, "
                        + "started_at, expires_at) VALUES (?, ?, ?, ?, 'in_progress', 1, ?, ?)",
                attemptId, actor.id(), lesson.id(), lesson.revision(), Timestamp.from(now), Timestamp.from(now.plus(RETENTION)));
        int position = 1;
        for (BankQuestion question : drawn) {
            jdbc.update("""
                    INSERT INTO assessment_attempt_questions (id, attempt_id, position, question_id, question_revision, layout)
                    VALUES (?, ?, ?, ?, ?, ?::jsonb)
                    """, UUID.randomUUID(), attemptId, position++, question.questionId(), question.revision(),
                    AttemptQuestions.buildLayout(json, question.kind(), question.payload(), random).toString());
        }
        return new Attempt(attemptId, lesson.id(), lesson.slug(), lesson.revision(), "in_progress", 1, now, null,
                now.plus(RETENTION));
    }

    private record BankQuestion(UUID questionId, int revision, String kind, JsonNode payload) {}
    private record QuestionRow(UUID id, int position, UUID questionId, int revision, String kind, JsonNode payload,
                               JsonNode layout) {}

    private Map<UUID, QuestionRow> questions(UUID attemptId) {
        Map<UUID, QuestionRow> rows = new LinkedHashMap<>();
        jdbc.query("""
                SELECT q.id, q.position, q.question_id, q.question_revision, qr.kind, qr.payload::text, q.layout::text
                FROM assessment_attempt_questions q
                JOIN question_revisions qr ON qr.question_id = q.question_id AND qr.revision = q.question_revision
                WHERE q.attempt_id = ? ORDER BY q.position
                """, rs -> {
            rows.put(rs.getObject(1, UUID.class), new QuestionRow(rs.getObject(1, UUID.class), rs.getInt(2),
                    rs.getObject(3, UUID.class), rs.getInt(4), rs.getString(5), json.readTree(rs.getString(6)),
                    json.readTree(rs.getString(7))));
        }, attemptId);
        return rows;
    }

    private AttemptView view(Attempt attempt) {
        List<PublicQuestion> questions = new ArrayList<>();
        for (QuestionRow row : questions(attempt.id()).values())
            questions.add(AttemptQuestions.publicView(row.id(), row.revision(), row.kind(), row.position(),
                    row.payload(), row.layout()));
        Map<String, JsonNode> answers = new LinkedHashMap<>();
        jdbc.query("""
                SELECT a.attempt_question_id, a.answer::text FROM assessment_attempt_answers a
                JOIN assessment_attempt_questions q ON q.id = a.attempt_question_id
                WHERE a.attempt_id = ? ORDER BY q.position
                """, rs -> {
            answers.put(rs.getObject(1, UUID.class).toString(), json.readTree(rs.getString(2)));
        }, attempt.id());
        return new AttemptView(attempt.id(), attempt.slug(), "in_progress", attempt.version(), attempt.startedAt(),
                attempt.expiresAt(), questions, answers);
    }
}
