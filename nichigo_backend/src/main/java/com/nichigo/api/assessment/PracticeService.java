package com.nichigo.api.assessment;

import com.nichigo.api.assessment.AttemptQuestions.InvalidAnswerException;
import com.nichigo.api.assessment.AttemptQuestions.PublicQuestion;
import com.nichigo.api.content.PublicContentRepository;
import com.nichigo.api.guest.GuestService;
import com.nichigo.api.guest.LessonAccessService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.random.RandomGenerator;

/**
 * JPN-032 Practice: immediate-feedback exercises over the Lesson's pinned assessment bank. Nothing is written:
 * no attempt, score, completion or activity. Questions are identified by stateless signed tokens
 * (see {@link PracticeTokens}).
 */
@Service
public class PracticeService {
    public record PracticeQuestions(String lessonSlug, List<PublicQuestion> questions) {}
    public record CheckResult(boolean correct, JsonNode correctAnswer, String explanationVi) {}

    private record BankQuestion(UUID questionId, int revision, String kind, JsonNode payload) {}

    private final JdbcTemplate jdbc;
    private final GuestService guest;
    private final LessonAccessService access;
    private final PublicContentRepository content;
    private final RandomGenerator random;
    private final ObjectMapper json;
    private final AssessmentGrader grader;
    private final PracticeTokens tokens;

    public PracticeService(JdbcTemplate jdbc, GuestService guest, LessonAccessService access, PublicContentRepository content,
                           RandomGenerator random, ObjectMapper json, AssessmentGrader grader,
                           @Value("${nichigo.assessment.practice-secret:}") String secret) {
        this.jdbc = jdbc;
        this.guest = guest;
        this.access = access;
        this.content = content;
        this.random = random;
        this.json = json;
        this.grader = grader;
        byte[] key;
        if (secret == null || secret.isBlank()) {
            // No configured secret: a per-process secret. Tokens then only work on this instance until restart.
            key = new byte[32];
            new SecureRandom().nextBytes(key);
        } else {
            key = secret.getBytes(StandardCharsets.UTF_8);
        }
        this.tokens = new PracticeTokens(key);
    }

    @Transactional(readOnly = true)
    public PracticeQuestions practice(String slug, HttpServletRequest request) {
        guest.actor(request);
        PublicContentRepository.LessonHead lesson = content.publishedLesson(slug).orElseThrow(PracticeService::notFound);
        access.requireFullLesson(lesson, request);
        if (!available(lesson)) throw notFound();
        List<BankQuestion> bank = new ArrayList<>(bank(lesson));
        Collections.shuffle(bank, random);
        List<PublicQuestion> out = new ArrayList<>();
        int position = 1;
        for (BankQuestion q : bank) {
            long nonce = random.nextLong();
            UUID token = tokens.issue(lesson.id(), q.questionId(), q.revision(), nonce);
            JsonNode layout = AttemptQuestions.buildLayout(json, q.kind(), q.payload(),
                    tokens.layoutRandom(lesson.id(), q.questionId(), q.revision(), nonce));
            out.add(AttemptQuestions.publicView(token, q.revision(), q.kind(), position++, q.payload(), layout));
        }
        return new PracticeQuestions(slug, out);
    }

    @Transactional(readOnly = true)
    public CheckResult check(String slug, JsonNode body, HttpServletRequest request) {
        guest.actor(request);
        PublicContentRepository.LessonHead lesson = content.publishedLesson(slug).orElseThrow(PracticeService::notFound);
        access.requireFullLesson(lesson, request);
        if (!hasAssessment(lesson)) throw notFound();
        if (!available(lesson))
            throw new AssessmentException(HttpStatus.CONFLICT, "assessment_unavailable", "The assessment is no longer available.");
        if (body == null || !body.isObject() || !body.path("questionId").isTextual() || !body.path("revision").isIntegralNumber()
                || !body.path("revision").canConvertToInt() || !body.has("answer"))
            throw new AssessmentException(HttpStatus.BAD_REQUEST, "invalid_request",
                    "questionId, revision and answer are required.");
        UUID token = parse(body.path("questionId").asText());
        int revision = body.path("revision").asInt();
        BankQuestion question = null;
        if (token != null) {
            for (BankQuestion q : bank(lesson))
                if (q.revision() == revision && tokens.matches(token, lesson.id(), q.questionId(), q.revision())) question = q;
        }
        if (question == null)
            throw new AssessmentException(HttpStatus.NOT_FOUND, "question_not_in_lesson", "Question was not found in this Lesson.");
        JsonNode layout = AttemptQuestions.buildLayout(json, question.kind(), question.payload(),
                tokens.layoutRandom(lesson.id(), question.questionId(), question.revision(), token.getMostSignificantBits()));
        JsonNode answer;
        try {
            answer = AttemptQuestions.normalizeAnswer(json, question.kind(), question.payload(), layout, body.path("answer"));
        } catch (InvalidAnswerException ex) {
            throw new AssessmentException(HttpStatus.BAD_REQUEST, "invalid_answer", "Invalid answer: " + ex.getMessage());
        }
        return new CheckResult(grader.isCorrect(question.kind(), question.payload(), layout, answer),
                grader.correctAnswer(question.kind(), question.payload(), layout),
                question.payload().path("explanationVi").asText());
    }

    private static UUID parse(String raw) {
        try { return UUID.fromString(raw); } catch (IllegalArgumentException ex) { return null; }
    }

    private static AssessmentException notFound() {
        return new AssessmentException(HttpStatus.NOT_FOUND, "content_not_found", "Published content was not found.");
    }

    private boolean hasAssessment(PublicContentRepository.LessonHead lesson) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM lesson_revision_assessments "
                + "WHERE lesson_id = ? AND lesson_revision = ?)", Boolean.class, lesson.id(), lesson.revision()));
    }

    private boolean available(PublicContentRepository.LessonHead lesson) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT lesson_assessment_available(?, ?)",
                Boolean.class, lesson.id(), lesson.revision()));
    }

    private List<BankQuestion> bank(PublicContentRepository.LessonHead lesson) {
        return jdbc.query("""
                SELECT aq.question_id, aq.question_revision, qr.kind, qr.payload::text
                FROM lesson_revision_assessment_questions aq
                JOIN question_revisions qr ON qr.question_id = aq.question_id AND qr.revision = aq.question_revision
                WHERE aq.lesson_id = ? AND aq.lesson_revision = ? ORDER BY aq.position
                """, (rs, n) -> new BankQuestion(rs.getObject(1, UUID.class), rs.getInt(2), rs.getString(3),
                json.readTree(rs.getString(4))), lesson.id(), lesson.revision());
    }
}
