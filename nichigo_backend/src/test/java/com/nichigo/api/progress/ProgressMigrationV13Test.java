package com.nichigo.api.progress;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** V13 (JPN-040) on a populated V12 database: earlier passes become completions. Own PostgreSQL schema only. */
class ProgressMigrationV13Test {
    @Test void passingAttemptsOnV12BecomeCompletionsAfterV13() throws Exception {
        String baseUrl = System.getenv("DB_URL");
        assertNotNull(baseUrl, "Use an isolated PostgreSQL test schema");
        assertTrue(baseUrl.matches("jdbc:postgresql://(?:localhost|127\\.0\\.0\\.1)(?::[0-9]+)?/[a-zA-Z0-9_]+\\?currentSchema=jpn021_[a-zA-Z0-9_]+"),
                "Refusing nonlocal or shared schema");
        String user = System.getenv("DB_USERNAME"), password = System.getenv("DB_PASSWORD");
        assertNotNull(user);
        assertNotNull(password);
        String schema = "jpn021_v13_" + UUID.randomUUID().toString().replace("-", "");
        String url = baseUrl.replaceAll("currentSchema=jpn021_[a-zA-Z0-9_]+$", "currentSchema=" + schema);
        try (Connection admin = DriverManager.getConnection(baseUrl, user, password)) {
            execute(admin, "CREATE SCHEMA " + schema);
            try {
                flyway(url, user, password, schema, "12").migrate();
                UUID rights = UUID.randomUUID(), lessonA = UUID.randomUUID(), lessonB = UUID.randomUUID(),
                        question = UUID.randomUUID(), userId = UUID.randomUUID(), otherUser = UUID.randomUUID(),
                        guestId = UUID.randomUUID();
                UUID firstPass = UUID.randomUUID();
                try (Connection db = DriverManager.getConnection(url, user, password)) {
                    execute(db, "INSERT INTO content_rights(id,origin_kind,source_label,attribution,permission_basis,evidence_ref,clearance_status) "
                            + "VALUES('" + rights + "','original','N','N','original','e','cleared')");
                    execute(db, "INSERT INTO questions(id,stable_key,kind,payload,rights_id) VALUES('" + question
                            + "','q1','typed_answer','{\"promptVi\":\"p\"}'::jsonb,'" + rights + "')");
                    execute(db, "INSERT INTO question_revisions(question_id,revision,kind,payload,rights_id) VALUES('" + question
                            + "',1,'typed_answer','{\"promptVi\":\"p\"}'::jsonb,'" + rights + "')");
                    execute(db, "UPDATE question_revisions SET sealed_at=now() WHERE question_id='" + question + "'");
                    for (UUID lesson : new UUID[]{lessonA, lessonB}) {
                        execute(db, "INSERT INTO lessons(id,stable_key,slug,title_vi,rights_id) VALUES('" + lesson + "','k-" + lesson + "','s-" + lesson + "','L','" + rights + "')");
                        execute(db, "INSERT INTO lesson_revisions(lesson_id,revision,title_vi,rights_id) VALUES('" + lesson + "',1,'L','" + rights + "')");
                        execute(db, "INSERT INTO lesson_revision_assessments(lesson_id,lesson_revision,size,pass_percent) VALUES('" + lesson + "',1,1,80)");
                        execute(db, "INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES('" + lesson + "',1,1,'" + question + "',1)");
                        execute(db, "UPDATE lesson_revisions SET sealed_at=now() WHERE lesson_id='" + lesson + "'");
                        execute(db, "UPDATE lessons SET published_revision=1 WHERE id='" + lesson + "'");
                    }
                    execute(db, "INSERT INTO users(id,email,password_hash) VALUES('" + userId + "','a@example.test','x'),('" + otherUser + "','b@example.test','x')");
                    execute(db, "INSERT INTO guest_identities(id,credential_hash,created_at) VALUES('" + guestId + "','" + "a".repeat(64) + "',now())");
                    // user: fail (day 1), pass (day 2, the earliest pass), pass again (day 3), on lesson A
                    attempt(db, UUID.randomUUID(), "user_id", userId, lessonA, "2026-12-01T10:00:00Z", 0, false);
                    attempt(db, firstPass, "user_id", userId, lessonA, "2026-12-02T10:00:00Z", 100, true);
                    attempt(db, UUID.randomUUID(), "user_id", userId, lessonA, "2026-12-03T10:00:00Z", 100, true);
                    // user on lesson B: only fails; an unfinished attempt must not count either
                    attempt(db, UUID.randomUUID(), "user_id", userId, lessonB, "2026-12-01T10:00:00Z", 20, false);
                    execute(db, "INSERT INTO assessment_attempts(id,user_id,lesson_id,lesson_revision,started_at,expires_at) VALUES('"
                            + UUID.randomUUID() + "','" + userId + "','" + lessonB + "',1,now(),now()+interval '7 days')");
                    // a guest passing lesson A; another user with nothing
                    attempt(db, UUID.randomUUID(), "guest_id", guestId, lessonA, "2026-12-04T10:00:00Z", 100, true);
                }
                Flyway toV13 = flyway(url, user, password, schema, "13");
                toV13.migrate();
                toV13.validate();
                toV13.migrate();
                try (Connection db = DriverManager.getConnection(url, user, password)) {
                    assertEquals(13, scalar(db, "SELECT count(*) FROM flyway_schema_history WHERE success"));
                    assertEquals(2, scalar(db, "SELECT count(*) FROM lesson_completions"));
                    assertEquals(1, scalar(db, "SELECT count(*) FROM lesson_completions WHERE user_id='" + userId + "' AND lesson_id='" + lessonA
                            + "' AND source='assessment' AND assessment_attempt_id='" + firstPass + "' AND completed_at='2026-12-02T10:00:00Z'"));
                    assertEquals(1, scalar(db, "SELECT count(*) FROM lesson_completions WHERE guest_id='" + guestId + "' AND lesson_id='" + lessonA + "'"));
                    assertEquals(0, scalar(db, "SELECT count(*) FROM lesson_completions WHERE lesson_id='" + lessonB + "'"));
                    assertEquals(0, scalar(db, "SELECT count(*) FROM lesson_activity"));
                    // Constraints: one row per actor and Lesson, exactly one actor, explicit rows carry no attempt.
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_completions(id,user_id,lesson_id,completed_at,source) VALUES('"
                            + UUID.randomUUID() + "','" + userId + "','" + lessonA + "',now(),'explicit')"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_completions(id,lesson_id,completed_at,source) VALUES('"
                            + UUID.randomUUID() + "','" + lessonB + "',now(),'explicit')"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_completions(id,user_id,lesson_id,completed_at,source,assessment_attempt_id) VALUES('"
                            + UUID.randomUUID() + "','" + otherUser + "','" + lessonB + "',now(),'explicit','" + firstPass + "')"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_completions(id,user_id,lesson_id,completed_at,source) VALUES('"
                            + UUID.randomUUID() + "','" + otherUser + "','" + lessonB + "',now(),'bogus')"));
                    // Deleting the Guest removes its completion.
                    execute(db, "DELETE FROM guest_identities WHERE id='" + guestId + "'");
                    assertEquals(0, scalar(db, "SELECT count(*) FROM lesson_completions WHERE guest_id IS NOT NULL"));
                }
            } finally {
                execute(admin, "DROP SCHEMA IF EXISTS " + schema + " CASCADE");
            }
        }
    }

    private void attempt(Connection db, UUID id, String column, UUID actor, UUID lesson, String submittedAt, int score, boolean passed) throws SQLException {
        execute(db, "INSERT INTO assessment_attempts(id," + column + ",lesson_id,lesson_revision,status,started_at,expires_at,submitted_at,ended_at,score_percent,correct_count,total_count,passed) VALUES('"
                + id + "','" + actor + "','" + lesson + "',1,'submitted','" + submittedAt + "'::timestamptz - interval '1 minute','" + submittedAt + "'::timestamptz + interval '7 days','"
                + submittedAt + "','" + submittedAt + "'," + score + "," + (score / 100) + ",1," + passed + ")");
    }

    private Flyway flyway(String url, String user, String password, String schema, String target) {
        return Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration")
                .defaultSchema(schema).schemas(schema).createSchemas(false).target(target).load();
    }

    private void execute(Connection db, String sql) throws SQLException {
        try (Statement statement = db.createStatement()) { statement.execute(sql); }
    }

    private int scalar(Connection db, String sql) throws SQLException {
        try (Statement statement = db.createStatement(); ResultSet rs = statement.executeQuery(sql)) {
            assertTrue(rs.next());
            return rs.getInt(1);
        }
    }
}
